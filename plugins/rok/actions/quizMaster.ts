import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PluginContext } from '../../../core/plugin';
import { QuestionBank } from '../../../core/quiz/QuestionBank';
import { normalizeQuestion, similarity, bigramSimilarity } from '../../../core/quiz/quizMatch';
import { DoubaoClient } from '../../../core/llm/DoubaoClient';
import { loadLicense } from '../../../core/license/LicenseStorage';
import { readQuizScreen } from '../vision/quizOcr';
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
  doubao: DoubaoClient;
  getToken: () => Promise<{ token: string } | null>;
  detectFn?: (screenshot: Buffer, slot: SlotRegion, scale: number) => Promise<'correct' | 'wrong' | 'unknown'>;
  greenSlotFn?: (screenshot: Buffer, scale: number) => Promise<'A' | 'B' | 'C' | 'D' | null>;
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
export function matchOptionText(
  answer: string,
  options: { key: 'A' | 'B' | 'C' | 'D'; text: string }[]
): { key: 'A' | 'B' | 'C' | 'D'; text: string } | null {
  let best: { option: { key: 'A' | 'B' | 'C' | 'D'; text: string }; score: number; ok: boolean } | null = null;
  for (const o of options) {
    if (!o.text) continue;
    if (o.text.includes(answer) || answer.includes(o.text)) return o;
    const jaro = similarity(answer, o.text);
    const dice = bigramSimilarity(answer, o.text);
    // 两通道各自达标才算命中:Dice 0.6(同答案 OCR 噪声实测 0.78+)/Jaro 0.8(维持原阈值)
    const ok = dice >= 0.6 || jaro >= 0.8;
    const score = Math.max(jaro, dice);
    if (!best || ok !== best.ok && ok || ok === best.ok && score > best.score) best = { option: o, score, ok };
  }
  return best && best.ok ? best.option : null;
}

const DEFAULT_DOUBAO_MODEL = 'doubao-seed-1-6-vision-250815';

function resolveModel(ctx: PluginContext): string {
  const file = readQuizFileConfig();
  const rok = ctx.getConfig<any>('rokConfig', {}) as { quizConfig?: { doubaoModel?: string } } | undefined;
  const legacy = ctx.getConfig<any>('quizConfig', {}) as { doubaoModel?: string } | undefined;
  return file.doubaoModel ?? rok?.quizConfig?.doubaoModel ?? legacy?.doubaoModel ?? DEFAULT_DOUBAO_MODEL;
}

function defaultDeps(ctx: PluginContext): QuizDeps {
  const apiKey = resolveApiKey(ctx);
  return {
    bank: new QuestionBank(AUTH_SERVER_URL),
    doubao: new DoubaoClient(apiKey, resolveModel(ctx)),
    getToken: getLicenseToken,
  };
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

export async function runQuizMaster(ctx: PluginContext, depsIn?: QuizDeps): Promise<QuizResult> {
  ctx.log('=== 国士无双答题 ===');
  const deps = depsIn ?? defaultDeps(ctx);

  // 1. 题库预取(无 token 静默跳过)
  const license = await deps.getToken();
  if (license) await deps.bank.refresh(license.token);

  // 2. 截屏 + OCR
  const screenshot = await ctx.getScreenshot();
  const screen = await readQuizScreen(screenshot, os.tmpdir());
  if (!screen || !screen.question) {
    ctx.log('OCR 未能读出题干,放弃本题');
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
    option = matchOptionText(bankAnswer, screen.options);
    bankHitByText = !!option;
  }

  if (!option) {
    if (bankAnswer && !bankHitByText) ctx.log('题库答案无法在 OCR 选项中定位,升级调用豆包…');
    const apiKey = resolveApiKey(ctx);
    if (!apiKey) {
      if (!bankAnswer) {
        ctx.log('题库未命中且未配置豆包 API key');
        await saveDebug(screenshot, 'no_api_key');
        return 'no_api_key';
      }
      ctx.log('未配置豆包 API key,无法兜底定位');
      await saveDebug(screenshot, 'match_fail');
      return 'click_failed';
    }
    if (!bankAnswer) ctx.log('题库未命中,调用豆包…');
    let ai = await deps.doubao.askQuizAnswer(
      screenshot, screen.question, screen.options.map((o) => o.text)
    );
    if (!ai) {
      ctx.log('豆包首次调用失败,重试一次…');
      ai = await deps.doubao.askQuizAnswer(
        screenshot, screen.question, screen.options.map((o) => o.text)
      );
    }
    if (!ai) {
      ctx.log('豆包未返回答案');
      await saveDebug(screenshot, 'ai_fail');
      return bankAnswer ? 'click_failed' : 'no_answer';
    }
    answer = ai.optionTexts?.[ai.answerKey] ?? screen.options.find((o) => o.key === ai.answerKey)?.text ?? ai.answerKey;
    option = screen.options.find((o) => o.key === ai.answerKey) ?? null;
    aiOptionTexts = ai.optionTexts ?? {}; // 豆包读图的四选项原文,入库优先用它(比 OCR 文本准)
    // 豆包读的题干更准,用于入库/匹配;若校准后命中题库而当前走的是 AI 直答,仍按 AI 字母点击
    const aiNormalized = normalizeQuestion(ai.question);
    if (aiNormalized && aiNormalized !== normalized) {
      ctx.log(`豆包校准题干:${ai.question}`);
      normalized = aiNormalized;
      const bankRetry = deps.bank.query(aiNormalized);
      if (bankRetry) {
        bankAnswer = bankRetry;
        ctx.log(`豆包题干命中题库:${bankRetry}`);
      }
    }
    ctx.log(`豆包答案:${ai.answerKey}`);
  }

  if (!option) {
    ctx.log(`答案「${answer}」无法定位到选项,不点击`);
    await saveDebug(screenshot, 'match_fail');
    return 'click_failed';
  }
  const box = SLOT_BOXES[option.key];
  ctx.log(`点击选项 ${option.key}(${option.text})`);
  await ctx.tap(box.x + box.w / 2, box.y + box.h / 2);

  // 5. 反馈判定:红/绿高亮在点击后 ~0.5-1s 出现、超 ~1s 切下一题,故轮询抢拍。
  // 除被点槽位外同时扫绿色槽:自己槽位没抢到红但别槽见绿,同样可判错并拿 revealed 答案。
  const { detectFn = detectFeedback, greenSlotFn = getGreenOptionSlot } = deps;
  let fb: 'correct' | 'wrong' | 'unknown' = 'unknown';
  let fbShot: Buffer = Buffer.alloc(0);
  let scale = 1;
  let greenKey: 'A' | 'B' | 'C' | 'D' | null = null;
  const pollStart = Date.now();
  for (const wait of [0.2, 0.15, 0.2, 0.25, 0.3, 0.3, 0.3]) { // 有效窗口 2s:高亮 ~0.5-1s 出现、超 ~1s 切下一题,超窗后的截图没有价值
    if (Date.now() - pollStart > 2000) break; // 墙钟封顶:截图本身耗时 ~0.5s/张,不设上限会拍出大量无效帧
    await ctx.sleep(wait);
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
  if (fb === 'correct') {
    if (bankAnswer) {
      ctx.log(`答对了 ✓(答案来自题库:${bankAnswer})`);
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
    await deps.bank.reportCorrect(license.token, normalized, reportText, 'revealed');
    ctx.log('已入库(revealed)');
    return 'answered_wrong';
  }
  ctx.log('无法判定对错,不上报');
  await saveDebug(fbShot, 'feedback_unknown');
  return 'answered_wrong';
}
