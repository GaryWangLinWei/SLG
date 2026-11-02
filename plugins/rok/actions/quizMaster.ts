import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { PluginContext } from '../../../core/plugin';
import { QuestionBank } from '../../../core/quiz/QuestionBank';
import { normalizeQuestion, similarity, bigramSimilarity } from '../../../core/quiz/quizMatch';
import type { DoubaoClient } from '../../../core/llm/DoubaoClient';
import { DoubaoRelayClient } from '../../../core/llm/DoubaoRelayClient';
import { loadLicense } from '../../../core/license/LicenseStorage';
import { readQuizScreen, extractQuizBadgeCrops, QUESTION_REGION, QUESTION_BADGE_REGION } from '../vision/quizOcr';
import { canonicalizeOcr, applyGarbledAliases, loadDynamicAliases, getAliasFilePath } from '../../../core/ocr/ocrConfusion';
import { getTemplatesDir } from '../../../core/resourcePath';
import { SLOT_BOXES, SlotRegion } from '../vision/quizSlots';
import { detectFeedback, getGreenOptionSlot } from '../vision/quizFeedback';
import sharp from 'sharp';

// 与 core/license/LicenseService.ts 保持同一来源(env 可覆盖)
const AUTH_SERVER_URL = process.env.AUTH_SERVER_URL || 'http://106.15.11.158:3456';

export type QuizResult =
  | 'answered_correct' | 'answered_wrong' | 'no_question'
  | 'no_answer' | 'no_api_key' | 'click_failed';

export interface QuizDeps {
  bank: QuestionBank;
  doubao: DoubaoClient | DoubaoRelayClient;
  getToken: () => Promise<{ token: string } | null>;
  detectFn?: (screenshot: Buffer, slot: SlotRegion, scale: number) => Promise<'correct' | 'wrong' | 'unknown'>;
  greenSlotFn?: (screenshot: Buffer, scale: number) => Promise<'A' | 'B' | 'C' | 'D' | null>;
  /** 答题面板可见性检测(A/C 徽章模板匹配),测试注入用 */
  panelCheckFn?: (screenshot: Buffer) => Promise<boolean>;
  /** 延时揭示窗口总时长 ms(从点击算起,默认 22000),测试注入用 */
  pollSlowWindowMs?: number;
}

async function getLicenseToken(): Promise<{ token: string } | null> {
  try {
    const stored = await loadLicense();
    return stored ? { token: stored.token } : null;
  } catch {
    return null;
  }
}

/**
 * 读取豆包 API key。
 * 主路径:TaskService 合成后的 ctx config 形如 `{ rokConfig: { quizConfig: { doubaoApiKey } } }`;
 * 兼容路径:顶层 `quizConfig.doubaoApiKey`(历史形状 / 直接传入 action 参数的场景)。
 */
/** 本地文件 ~/.slg-automation/quiz.json:{"doubaoApiKey":"...","doubaoModel":"..."},不进前端界面 */
function readQuizFileConfig(): { doubaoApiKey?: string; doubaoModel?: string } {
  try {
    const file = process.env.SLG_QUIZ_CONFIG_FILE ?? path.join(os.homedir(), '.slg-automation', 'quiz.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function resolveApiKey(ctx: PluginContext): string {
  const file = readQuizFileConfig();
  const rok = ctx.getConfig<any>('rokConfig', {}) as { quizConfig?: { doubaoApiKey?: string } } | undefined;
  const legacy = ctx.getConfig<any>('quizConfig', {}) as { doubaoApiKey?: string } | undefined;
  return file.doubaoApiKey ?? rok?.quizConfig?.doubaoApiKey ?? legacy?.doubaoApiKey ?? '';
}

/**
 * 答案文本与选项匹配:先精确包含,再双通道兜底取最优——
 * Dice 大字符组(阈值 0.6,同答案 OCR 噪声实测 0.78+、不同选项恒 0)优先,Jaro(阈值 0.8)兜底短串。
 */

/** 垃圾答案检测:混入孤立数字的乱码(一2一口)或过短的非中文串(o/AB)不入库 */
function isGarbageAnswer(t: string): boolean {
  if (!t) return true;
  const cjk = (t.match(/[一-鿿]/g) ?? []).length;
  const digits = (t.match(/[0-9]/g) ?? []).length;
  if (cjk === 0 && digits === 0 && t.length < 4) return true;
  if (cjk > 0 && digits > 0) {
    // 合法数字答案形如 116年/4支/75-76年:数字必须连续且在开头或结尾贴单位
    return !/^([0-9]+[一-鿿]*|[一-鿿]*[0-9]+)$/.test(t);
  }
  return false;
}
/**
 * 自动学习乱码别名:豆包兜底答对(或 revealed 揭晓)后,把
 * (被点中选项的 OCR 文本 → 正确答案文本) 记入 ~/.slg-automation/quiz-aliases.json。
 * 同一对出现 ≥2 次写入 pairs 生效,matchOptionText 每题动态加载(60s 缓存)。
 * 防污染:单字符乱码不收(replaceAll 会误伤其他选项)、垃圾文本不收、上限 100 对。
 * 返回"本次是否新激活"(新激活时调用方上报云端共享)。
 */
export function recordAliasCandidate(
  ocrText: string,
  truth: string,
  ctx: PluginContext,
  otherOptionTexts: string[] = []
): boolean {
  try {
    const x = (ocrText ?? '').trim().replace(/\s/g, '');
    const y = (truth ?? '').trim().replace(/\s/g, '');
    if (!x || !y || x === y) return false;
    // 坏编码防线:含孤立代理项/替换符的字符串会使别名表污染(曾致已激活条目被顶掉),直接拒收
    // eslint-disable-next-line no-control-regex
    if (/[\ud800-\udfff�\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x + y)) return false;
    // 单字符乱码(如 5% 被读成 E)仅当真文本足够短时收,配合 applyGarbledAliases 的整串等值替换,不会误伤子串
    if (x.length === 1 && y.length > 4) return false;
    if (x.length < 1 || x.length > 12 || y.length > 16) return false;
    if (isGarbageAnswer(y)) return false;
    if (x.length > 1 && isGarbageAnswer(x)) return false; // 单字符乱码(如 5%→E)不按垃圾拦截
    // 干扰项互混防线:别名生效方式是 replaceAll(X→Y),若本题其他选项文本包含 X,
    // 会被连带改写成答案文本导致点错(如四个选项都是孙武技能名)——按包含关系拒收
    for (const t of otherOptionTexts) {
      const other = canonicalizeOcr((t ?? '').trim().replace(/\s/g, ''));
      if (!other) continue;
      if (other.includes(x) || x.includes(other)) return false;
      // 答案侧防线:truth 若与另一个选项文本相同/包含,说明 X 与它本是两个真实选项,
      // 别名会把干扰项改写成答案文本(2026-10-22 事故:兵家至圣→孙子兵法,选项 A 被抹成 C)
      if (other.includes(y) || y.includes(other)) return false;
    }
    const file = getAliasFilePath();
    let data: { counts: Record<string, number>; pairs: Array<[string, string]> } = { counts: {}, pairs: [] };
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 首次创建 */ }
    data.counts ??= {};
    data.pairs ??= [];
    const key = `${x}|${y}`;
    data.counts[key] = (data.counts[key] ?? 0) + 1;
    let activated = false;
    if (data.counts[key] >= 2 && !data.pairs.some(([g]) => g === x)) {
      data.pairs.push([x, y]);
      if (data.pairs.length > 100) data.pairs = data.pairs.slice(-100);
      activated = true;
      ctx.log(`[别名学习] "${x}"→"${y}" 已生效(出现 ${data.counts[key]} 次)`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    return activated;
  } catch { /* 学习失败不影响答题 */ }
  return false;
}

export function matchOptionText(
  answer: string,
  options: { key: 'A' | 'B' | 'C' | 'D'; text: string }[],
  dynamicAliases: Array<[string, string]> = []
): { key: 'A' | 'B' | 'C' | 'D'; text: string } | null {
  // 混淆归一化:先做乱码别名替换(整串,静态表+动态学习表),再过混淆字符表,让
  // "佝偻病 vs 伯偿病"、"Sb vs St"、"吊洁 vs 一只鸟"这类稳定形近混淆先等价掉
  const ans = applyGarbledAliases(canonicalizeOcr(answer), dynamicAliases);
  // 第一优先:完全等值(归一化后)。等值命中直接定位,不进入包含级比对——
  // 2026-10-29 埃及之战案例:答案"非敌方建筑"与选项 B 完全相等,但 ans 又包含
  // 选项 D"敌方建筑"的字样,两个"包含命中"触发歧义防线返回 null → 升级豆包 → 点错。
  // 多个等值仍是歧义(OCR 重复读出同一文本,如"肺/肺"案例)。
  const eqHits = options.filter((o) => o.text && applyGarbledAliases(canonicalizeOcr(o.text), dynamicAliases) === ans);
  if (eqHits.length === 1) return { key: eqHits[0].key, text: eqHits[0].text };
  if (eqHits.length > 1) return null;
  let best: { option: { key: 'A' | 'B' | 'C' | 'D'; text: string }; score: number; ok: boolean } | null = null;
  let exactHits = 0; // 包含级命中数:>1 说明多个选项都匹配同一答案(OCR 重复读出,如"肺/肺"),歧义
  for (const o of options) {
    if (!o.text) continue;
    const text = applyGarbledAliases(canonicalizeOcr(o.text), dynamicAliases);
    if (text.includes(ans) || ans.includes(text)) {
      exactHits++;
      continue;
    }
    const jaro = similarity(ans, text);
    const dice = bigramSimilarity(ans, text);
    // 两通道各自达标才算命中:Dice 0.6(同答案 OCR 噪声实测 0.78+)/Jaro 0.8(维持原阈值)
    const ok = dice >= 0.6 || jaro >= 0.8;
    const score = Math.max(jaro, dice);
    if (!best || ok !== best.ok && ok || ok === best.ok && score > best.score) best = { option: o, score, ok };
  }
  // 歧义防线:多个选项都包含同一答案文本时,无法确定哪个槽位是真的(另一个是 OCR 误读的干扰项),
  // 盲点会答错——返回 null 升级豆包读图,由 AI 按字母点正确的槽位
  if (exactHits > 1) return null;
  if (exactHits === 1) {
    const exact = options.find((o) => {
      if (!o.text) return false;
      const text = applyGarbledAliases(canonicalizeOcr(o.text), dynamicAliases);
      return text.includes(ans) || ans.includes(text);
    });
    return exact ?? null;
  }
  return best && best.ok ? best.option : null;
}

/** 否定词极性:OCR 题干与 AI 校准题干的否定词存在性不一致时,校准结果不可信 */
const NEGATION_MARKERS = /[不没非]/;

export function differsInNegation(a: string, b: string): boolean {
  return NEGATION_MARKERS.test(a) !== NEGATION_MARKERS.test(b);
}

const DEFAULT_DOUBAO_MODEL = 'doubao-seed-1-6-vision-250815';

function resolveModel(ctx: PluginContext): string {
  const file = readQuizFileConfig();
  const rok = ctx.getConfig<any>('rokConfig', {}) as { quizConfig?: { doubaoModel?: string } } | undefined;
  const legacy = ctx.getConfig<any>('quizConfig', {}) as { doubaoModel?: string } | undefined;
  return file.doubaoModel ?? rok?.quizConfig?.doubaoModel ?? legacy?.doubaoModel ?? DEFAULT_DOUBAO_MODEL;
}

function defaultDeps(ctx: PluginContext): QuizDeps {
  // AI 统一走服务端中继(全平台共用服务端 key);本机 quiz.json 配了 key 时作为中继故障的直连回退
  const file = readQuizFileConfig();
  return {
    bank: new QuestionBank(AUTH_SERVER_URL),
    doubao: new DoubaoRelayClient(AUTH_SERVER_URL, file.doubaoApiKey, file.doubaoModel),
    getToken: getLicenseToken,
  };
}

/**
 * 判断当前画面是否为答题面板:裁出 A/C 字母徽章采样区,
 * 用 letter_a/letter_c 模板匹配(两个都命中才算,误判概率趋零)。
 * 模板来自 plugins/rok/templates/quiz/letter_a.png / letter_c.png。
 */
async function checkQuizPanelVisible(ctx: PluginContext, screenshot: Buffer): Promise<boolean> {
  let crops: { a: string; c: string } | null = null;
  try {
    crops = await extractQuizBadgeCrops(screenshot, os.tmpdir(), 1);
    const tplA = path.join(getTemplatesDir(), 'quiz', 'letter_a.png');
    const tplC = path.join(getTemplatesDir(), 'quiz', 'letter_c.png');
    const [ra, rc] = await Promise.all([
      ctx.findImageWithLocationIn(crops.a, tplA, 0.75),
      ctx.findImageWithLocationIn(crops.c, tplC, 0.75),
    ]);
    return ra.found && rc.found;
  } catch {
    return false;
  } finally {
    if (crops) {
      await fsp.unlink(crops.a).catch(() => {});
      await fsp.unlink(crops.c).catch(() => {});
    }
  }
}

/**
 * 提取指定区域的文字掩码(用于题面切换检测)。
 * mode 'dark':深色笔画像素(题干深字浅底);mode 'bright':亮色像素(Q 徽章红底白字,红色灰度 ~105 被排除)。
 * 返回位图与命中像素数;提取失败返回 null(调用方按"未变化"处理,继续等待)。
 */
async function regionTextMask(
  buf: Buffer,
  region: { x: number; y: number; w: number; h: number },
  scale: number,
  mode: 'dark' | 'bright'
): Promise<{ data: Uint8Array; count: number } | null> {
  try {
    const { data } = await sharp(buf)
      .extract({
        left: Math.round(region.x * scale),
        top: Math.round(region.y * scale),
        width: Math.round(region.w * scale),
        height: Math.round(region.h * scale),
      })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const mask = new Uint8Array(data.length);
    let count = 0;
    for (let i = 0; i < data.length; i++) {
      const hit = mode === 'dark' ? data[i] < 120 : data[i] > 200;
      if (hit) {
        mask[i] = 1;
        count++;
      }
    }
    return { data: mask, count };
  } catch {
    return null;
  }
}

/** 两个文字掩码的差异率:|A⊕B| / |A∪B|。同一题 ≈0,换了题即使字数相同也 >0.4 */
function maskDiffRatio(a: { data: Uint8Array; count: number }, b: { data: Uint8Array; count: number }): number {
  if (a.data.length !== b.data.length) return 1;
  let xor = 0;
  let union = 0;
  for (let i = 0; i < a.data.length; i++) {
    const av = a.data[i];
    const bv = b.data[i];
    if (av !== bv) xor++;
    if (av || bv) union++;
  }
  return union === 0 ? 0 : xor / union;
}

async function saveDebug(screenshot: Buffer, tag: string): Promise<void> {
  // 仅 dev 留档;生产(NODE_ENV=production)不写盘
  if (process.env.NODE_ENV === 'production') return;
  try {
    const dir = path.join(process.cwd(), 'temp', 'debug', 'quiz');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `quiz_${tag}_${Date.now()}.png`), screenshot);
  } catch { /* 留档失败不影响主流程 */ }
}

/**
 * AI 熔断:豆包连续失败达阈值后进入熔断,期间仅用题库
 * (命中的照常答,匹配不上/定位失败的直接跳过),不再发起注定失败的 AI 请求。
 * 熔断跨答题轮次持续;距上次失败超过冷却期(10 分钟)后放行一次试探,
 * 额度恢复即自动退出熔断。计数仅在 AI 成功时清零。
 */
const AI_FAILURE_SKIP_THRESHOLD = 3;
const AI_FAILURE_PROBE_MS = 10 * 60_000;
let aiFailures = 0;
let aiLastFailureAt = 0;

/** 测试钩子:重置熔断状态 */
export function resetAiBreakerForTest(): void {
  aiFailures = 0;
  aiLastFailureAt = 0;
}

export async function runQuizMaster(ctx: PluginContext, depsIn?: QuizDeps, options?: { bankOnly?: boolean }): Promise<QuizResult> {
  ctx.log('=== 国士无双答题 ===');
  const deps = depsIn ?? defaultDeps(ctx);

  // 1. 题库预取(无 token 静默跳过)
  const license = await deps.getToken();
  if (license) {
    await deps.bank.refresh(license.token);
    await deps.bank.refreshAliases?.(license.token);
  }

  // 1.5 动态乱码别名(云端共享层 + 本地自动学习层)
  const dynAliases = [...(deps.bank.getAliases?.() ?? []), ...loadDynamicAliases()];

  // 2. 截屏 + 面板判定(A/C 字母徽章模板匹配,两者都命中才算答题面板)
  const screenshot = await ctx.getScreenshot();
  const onPanel = deps.panelCheckFn ? await deps.panelCheckFn(screenshot) : await checkQuizPanelVisible(ctx, screenshot);
  const screen = await readQuizScreen(screenshot, os.tmpdir());
  if (!onPanel) {
    ctx.log('未检测到答题界面,请在答题面板进行答题后再点');
    await saveDebug(screenshot, 'ocr_fail');
    return 'no_question';
  }
  // 面板在但题干读不出(OCR 问题):同样无法作答,但提示措辞区分开
  if (!screen || !screen.question) {
    ctx.log('答题界面已确认,但题干 OCR 失败,放弃本题');
    await saveDebug(screenshot, 'ocr_fail');
    return 'no_question';
  }
  ctx.log(`题目:${screen.question}`);
  ctx.log(`选项:${screen.options.map((o) => `${o.key}=${o.text}`).join(' | ')}`);

  // 3. 题库 → 豆包。选项顺序会打乱,题库答案文本必须靠 OCR 选项文本定位;
  //    OCR 选项是噪声时文本定位失败,升级调豆包(读图返回字母,不依赖 OCR)。
  let normalized = normalizeQuestion(screen.question);
  let bankAnswer = deps.bank.query(normalized);
  let option: { key: 'A' | 'B' | 'C' | 'D'; text: string } | null = null;
  let answer = bankAnswer ?? '';
  let bankHitByText = false;
  let aiOptionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};

  if (bankAnswer) {
    ctx.log(`题库命中:${bankAnswer}`);
    option = matchOptionText(bankAnswer, screen.options, dynAliases);
    bankHitByText = !!option;
  }

  if (!option) {
    // 仅题库模式:题库未命中就不作答——不调 AI、不点击,等题目超时切下一题。
    // 题库命中时不受此开关影响:AI 只当"眼睛"帮定位题库答案,答案仍出自题库。
    if (options?.bankOnly && !bankAnswer) {
      ctx.log('题库未命中,仅题库模式不作答');
      return 'no_answer';
    }
    // AI 熔断:连续失败达阈值且仍在冷却期内,仅用题库,不再发起 AI 请求
    const breakerOpen = aiFailures >= AI_FAILURE_SKIP_THRESHOLD && Date.now() - aiLastFailureAt < AI_FAILURE_PROBE_MS;
    if (breakerOpen) {
      ctx.log(`AI调试中,跳过本题(仅题库模式,连续失败 ${aiFailures} 次)`);
      return bankAnswer ? 'click_failed' : 'no_answer';
    }
    if (bankAnswer && !bankHitByText) ctx.log('题库答案无法在 OCR 选项中定位,升级调用豆包…');
    // AI 统一走服务端中继,key 在服务端,客户端不再需要本机 key 门禁
    if (!bankAnswer) ctx.log('题库未命中,调用豆包…');
    const aiToken = license?.token;
    let ai = await deps.doubao.askQuizAnswer(
      screenshot, screen.question, screen.options.map((o) => o.text), aiToken
    );
    if (!ai) {
      ctx.log('豆包首次调用失败,重试一次…');
      ai = await deps.doubao.askQuizAnswer(
        screenshot, screen.question, screen.options.map((o) => o.text), aiToken
      );
    }
    if (!ai) {
      aiFailures++;
      aiLastFailureAt = Date.now();
      const relayErr = (deps.doubao as any).lastError;
      ctx.log(`豆包未返回答案(连续失败 ${aiFailures}/${AI_FAILURE_SKIP_THRESHOLD})${relayErr ? ` 中继详情: ${relayErr}` : ''}`);
      await saveDebug(screenshot, 'ai_fail');
      return bankAnswer ? 'click_failed' : 'no_answer';
    }
    aiFailures = 0;
    answer = ai.optionTexts?.[ai.answerKey] ?? screen.options.find((o) => o.key === ai.answerKey)?.text ?? ai.answerKey;
    option = screen.options.find((o) => o.key === ai.answerKey) ?? null;
    aiOptionTexts = ai.optionTexts ?? {}; // 豆包读图的四选项原文,入库优先用它(比 OCR 文本准)
    // 豆包读的题干更准,用于入库/匹配
    const aiNormalized = normalizeQuestion(ai.question);
    if (aiNormalized && aiNormalized !== normalized) {
      // 否定词极性守卫:校准丢"不/没/非"会把肯定题串到反义题上(2026-11-01 萨拉丁案例:
      // "擅长率领弓兵"被校准成"不擅长率领弓兵",命中否定题拿错答案)
      if (differsInNegation(normalized, aiNormalized)) {
        ctx.log(`豆包校准题干否定词不一致,不采纳校准:${ai.question}`);
      } else {
        ctx.log(`豆包校准题干:${ai.question}`);
        normalized = aiNormalized;
        const bankRetry = deps.bank.query(aiNormalized);
        if (bankRetry) {
          bankAnswer = bankRetry;
          ctx.log(`豆包题干命中题库:${bankRetry}`);
        }
      }
    }
    // 题库答案(历史验证)优先于 AI 直答的字母:先在 OCR 选项里定位;
    // 定位不到再用豆包读图返回的选项原文定位。
    // 2026-10-22 斥候营地案例:OCR 把 D=3个 读成 "s",题库在 OCR 里无法定位;
    // 豆包直选字母 C 是错的,但豆包读图选项里有"3个"→ 用它定位后按题库点击 D。
    // 即"豆包当眼睛读文本,题库当大脑定答案",豆包的判断只作最后兜底。
    if (bankAnswer) {
      const bankOptOcr = matchOptionText(bankAnswer, screen.options, dynAliases);
      if (bankOptOcr) {
        option = bankOptOcr;
        answer = bankAnswer;
        ctx.log(`题库答案可定位,按题库点击 ${bankOptOcr.key}(${bankOptOcr.text})`);
      } else {
        const aiOptList = (['A', 'B', 'C', 'D'] as const)
          .filter((k) => aiOptionTexts[k])
          .map((k) => ({ key: k, text: aiOptionTexts[k]! }));
        const bankOptAi = matchOptionText(bankAnswer, aiOptList, dynAliases);
        if (bankOptAi) {
          option = bankOptAi;
          answer = bankAnswer;
          ctx.log(`题库答案在豆包读图选项中定位,按题库点击 ${bankOptAi.key}(${bankOptAi.text})`);
        }
      }
    }
    ctx.log(`豆包答案:${ai.answerKey}`);
  }

  // 仅题库模式:答案必须出自题库定位(OCR 选项或豆包读图选项原文),豆包直答字母不作兜底。
  // 2026-10-29 "12小时攻击强化"案例:OCR 把 % 读成 "06",题库答案"5%"两边都定位不到,
  // 旧逻辑点了豆包直答的错误字母;定位不到就不点击,等题目超时切下一题。
  if (options?.bankOnly && bankAnswer && answer !== bankAnswer) {
    ctx.log('题库答案无法定位到选项,仅题库模式不作答');
    return 'no_answer';
  }

  if (!option) {
    ctx.log(`答案「${answer}」无法定位到选项,不点击`);
    await saveDebug(screenshot, 'match_fail');
    return 'click_failed';
  }
  const box = SLOT_BOXES[option.key];
  ctx.log(`点击选项 ${option.key}(${option.text})`);
  await ctx.tap(box.x + box.w / 2, box.y + box.h / 2);

  // 5. 反馈判定:点击后答案高亮只显示 ~1s 随即自动切题——帧率是生死线。
  // 不加任何 sleep,让截图延迟(~0.4s/张)自然成为帧间隔,1s 窗口内能拍 2-3 帧;
  // 任何 sleep 都可能让帧跨过揭示窗口(2026-10-09 案例:5 帧全部错过 1s 反馈)。
  // 除被点槽位外同时扫绿色槽:自己槽位没抢到红但别槽见绿,同样可判错并拿 revealed 答案。
  const { detectFn = detectFeedback, greenSlotFn = getGreenOptionSlot } = deps;
  let fb: 'correct' | 'wrong' | 'unknown' = 'unknown';
  let fbShot: Buffer = Buffer.alloc(0);
  let scale = 1;
  let greenKey: 'A' | 'B' | 'C' | 'D' | null = null;
  const pollStart = Date.now();
  while (Date.now() - pollStart < 2000) { // 墙钟封顶 2s,无 sleep 连拍
    fbShot = await ctx.getScreenshot();
    scale = 1;
    try {
      const meta = await sharp(fbShot).metadata();
      if (meta.width) scale = meta.width / 1600;
    } catch { /* 读失败按 1 处理 */ }
    fb = await detectFn(fbShot, SLOT_BOXES[option.key], scale);
    if (fb !== 'unknown') break;
    greenKey = await greenSlotFn(fbShot, scale);
    if (greenKey) {
      fb = 'wrong'; // 自己槽位未变色但别槽见绿 → 答错(极少数漏检按错处理,无害)
      break;
    }
  }
  // 延时揭示窗口:2s 内无高亮 → 可能是初试/终试(全服同题,~15s 倒计时后才揭示)。
  // 揭示只停留 ~1s,帧间隔必须 ≤0.5s:用 0.15s 短 sleep(实际帧率由截图耗时决定,~0.5s/帧)。
  // 总墙钟 pollSlowWindowMs(默认 22s,从点击算起)封顶。
  // 期间用题干文字掩码 XOR 检测"是否已切到下一题":日常形式漏拍时 ~1s 即退出,不空等。
  if (fb === 'unknown') {
    ctx.log('未立即揭示,等待全场倒计时…(初试/终试形式)');
    const slowTotal = deps.pollSlowWindowMs ?? 22000;
    let switchStreak = 0;
    let switched = false;
    let baseStem: { data: Uint8Array; count: number } | null = null;
    const frameLog: string[] = []; // 每帧判定摘要,无法判定时随日志输出诊断
    const frameShots: Buffer[] = []; // 最后 3 帧留档
    let frameIdx = 0;
    try {
      let baseScale = 1;
      const meta = await sharp(screenshot).metadata();
      if (meta.width) baseScale = meta.width / 1600;
      baseStem = await regionTextMask(screenshot, QUESTION_REGION, baseScale, 'dark');
    } catch { /* 基线失败则不做切换检测 */ }
    while (Date.now() - pollStart < slowTotal) {
      await ctx.sleep(0.15);
      fbShot = await ctx.getScreenshot();
      scale = 1;
      try {
        const meta = await sharp(fbShot).metadata();
        if (meta.width) scale = meta.width / 1600;
      } catch { /* 读失败按 1 处理 */ }
      fb = await detectFn(fbShot, SLOT_BOXES[option.key], scale);
      if (fb !== 'unknown') break;
      greenKey = await greenSlotFn(fbShot, scale);
      if (greenKey) {
        fb = 'wrong';
        break;
      }
      frameIdx++;
      frameShots.push(fbShot);
      if (frameShots.length > 3) frameShots.shift();
      // 题面已切换(本题倒计时耗尽,游戏自动揭示正确答案并切下一题)→ 提前退出,
      // 退出后立即快速连拍扫描绿槽,抓取揭示画面做 revealed 学习(见下方 switch 分支)。
      // 双信号精简为题干掩码单信号(实测 badgeXOR 无增量信号,还拖慢帧率至 1.8s/帧,
      // 曾恰好跨过 1s 的揭示窗口);需连续 2 帧变化才确认,避开答对时的瞬态闪光。
      const stem = baseStem && baseStem.count > 0 ? await regionTextMask(fbShot, QUESTION_REGION, scale, 'dark') : null;
      const changed = stem && baseStem ? maskDiffRatio(baseStem, stem) > 0.3 : false;
      frameLog.push(`f${frameIdx}@${Math.round((Date.now() - pollStart) / 100) / 10}s own=${fb} green=${greenKey ?? '-'} stemXOR=${stem && baseStem ? maskDiffRatio(baseStem, stem).toFixed(2) : '-'}`);
      if (changed) {
        switchStreak++;
        if (switchStreak >= 2) {
          switched = true;
          ctx.log(`题面已切换,退出等待(判定为日常形式漏拍) [${frameLog.slice(-2).join(' | ')}]`);
          break;
        }
      } else {
        switchStreak = 0;
      }
    }
    // 切题确认后游戏会短暂展示正确答案(~1s):快速连拍 3 帧扫描绿槽,
    // 抓到则按 revealed 处理(题库未收录的题由此学习正确答案)。
    // 常规慢速帧因掩码计算间隔 ~1.8s,曾恰好跨过 1s 的揭示窗口(2026-10-09 案例)。
    if (fb === 'unknown' && switched) {
      for (let i = 0; i < 3; i++) {
        fbShot = await ctx.getScreenshot();
        scale = 1;
        try {
          const meta = await sharp(fbShot).metadata();
          if (meta.width) scale = meta.width / 1600;
        } catch { /* 读失败按 1 处理 */ }
        greenKey = await greenSlotFn(fbShot, scale);
        if (greenKey) {
          fb = 'wrong';
          break;
        }
        await ctx.sleep(0.1);
      }
    }
    if (fb === 'unknown' && frameLog.length > 0) {
      ctx.log(`[轮询诊断] ${frameLog.length} 帧未识别,摘要: ${frameLog.slice(-6).join(' | ')}`);
      // 留档最后 3 帧,供人工检查轮询期间画面到底是什么
      try {
        const dir = path.join(process.cwd(), 'temp', 'debug', 'quiz');
        fs.mkdirSync(dir, { recursive: true });
        frameShots.forEach((f2, i) => {
          fs.writeFileSync(path.join(dir, `poll_frame_${Date.now()}_${i}.png`), f2);
        });
      } catch { /* 留档失败不影响主流程 */ }
    }
  }
  if (fb === 'correct') {
    // 全平台答题事件统计(fire-and-forget)
    if (license) {
      void deps.bank.reportEvent?.(license.token, normalized, option.text, 'correct', bankAnswer ? 'bank' : 'ai');
    }
    if (bankAnswer) {
      ctx.log(`答对了 ✓(答案来自题库:${bankAnswer})`);
      // 走到这说明题库答案没能在 OCR 选项里定位(点了 AI 字母):记录乱码别名候选
      const others = screen.options.filter((o) => o.key !== option.key).map((o) => o.text);
      if (recordAliasCandidate(option.text, bankAnswer, ctx, others) && license) {
        void deps.bank.reportAlias?.(license.token, option.text.trim().replace(/\s/g, ''), bankAnswer);
      }
      return 'answered_correct';
    }
    ctx.log('答对了 ✓');
    if (!license) {
      ctx.log('未连接许可,不入库');
      return 'answered_correct';
    }
    // 入库答案文本优先级:豆包读图原文 > 被点选项 OCR 文本;乱码文本不入库污染题库
    const reportText = aiOptionTexts[option.key] ?? option.text;
    if (isGarbageAnswer(reportText)) {
      ctx.log(`答案文本疑似乱码(${reportText}),不入库`);
      return 'answered_correct';
    }
    await deps.bank.reportCorrect(license.token, normalized, reportText, 'ai');
    ctx.log('已入库');
    return 'answered_correct';
  }
  if (fb === 'wrong') {
    ctx.log('答错了 ✗');
    if (license) {
      void deps.bank.reportEvent?.(license.token, normalized, option.text, 'wrong', bankAnswer ? 'bank' : 'ai');
    }
    const revealed = greenKey ?? (await greenSlotFn(fbShot, scale));
    if (!license) {
      ctx.log('未连接许可,正确答案不入库');
      return 'answered_wrong';
    }
    if (!revealed) {
      ctx.log('未能读取揭晓的正确答案,不入库');
      return 'answered_wrong';
    }
    // 入库答案文本优先级:豆包读图原文 > 绿槽 OCR 文本
    const reportText = aiOptionTexts[revealed] ?? screen.options.find((o) => o.key === revealed)?.text;
    if (!reportText) {
      ctx.log('未能读取正确答案文本,不入库');
      return 'answered_wrong';
    }
    ctx.log(`正确答案是 ${revealed}(${reportText})`);
    if (isGarbageAnswer(reportText)) {
      ctx.log('答案文本疑似乱码,不入库');
      return 'answered_wrong';
    }
    // revealed 揭晓的正确选项若是 OCR 乱码,同样学习别名(下次该题命中题库时可定位)
    const revealedOcrText = screen.options.find((o) => o.key === revealed)?.text;
    const revealedOthers = screen.options.filter((o) => o.key !== revealed).map((o) => o.text);
    if (revealedOcrText && recordAliasCandidate(revealedOcrText, reportText, ctx, revealedOthers) && license) {
      void deps.bank.reportAlias?.(license.token, revealedOcrText.trim().replace(/\s/g, ''), reportText);
    }
    await deps.bank.reportCorrect(license.token, normalized, reportText, 'revealed');
    ctx.log('已入库(revealed)');
    return 'answered_wrong';
  }
  ctx.log('无法判定对错,不上报');
  if (license) {
    void deps.bank.reportEvent?.(license.token, normalized, option.text, 'unknown', 'unknown');
  }
  await saveDebug(fbShot, 'feedback_unknown');
  return 'answered_wrong';
}
