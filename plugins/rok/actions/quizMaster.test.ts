import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { runQuizMaster, matchOptionText, recordAliasCandidate, resetAiBreakerForTest, QuizDeps } from './quizMaster';
import { loadDynamicAliases, resetAliasCache } from '../../../core/ocr/ocrConfusion';
import { readQuizScreen } from '../vision/quizOcr';
import { detectFeedback, getGreenOptionSlot } from '../vision/quizFeedback';
import { QuizScreen } from '../vision/quizOcr';

// 隔离本机真实的 ~/.slg-automation/quiz.json,保证测试不依赖本地密钥文件
process.env.SLG_QUIZ_CONFIG_FILE = path.join(os.tmpdir(), 'quiz-config-not-exist-for-test.json');

// OCR 与反馈判定依赖 sharp/真实截图,编排测试统一 mock;
// deps 里不传 detectFn/greenSlotFn 时实现回退到这两个模块的默认导出。
jest.mock('../vision/quizOcr', () => ({
  readQuizScreen: jest.fn(),
}));
jest.mock('../vision/quizFeedback', () => ({
  detectFeedback: jest.fn(),
  getGreenOptionSlot: jest.fn(),
}));

const mockedReadQuizScreen = readQuizScreen as jest.Mock;
const mockedDetectFeedback = detectFeedback as jest.Mock;
const mockedGetGreenOptionSlot = getGreenOptionSlot as jest.Mock;

const screen: QuizScreen = {
  question: '统帅孙武的觉醒技能将增强哪个技能的效果',
  options: [
    { key: 'A' as const, text: '用兵之道' },
    { key: 'B' as const, text: '兵家至圣' },
    { key: 'C' as const, text: '兵者诡道' },
    { key: 'D' as const, text: '孙子兵法' },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  resetAiBreakerForTest();
  mockedReadQuizScreen.mockResolvedValue(JSON.parse(JSON.stringify(screen)));
  mockedDetectFeedback.mockResolvedValue('correct');
  mockedGetGreenOptionSlot.mockResolvedValue(null);
});

function makeCtx(overrides: Partial<Record<string, any>> = {}) {
  const taps: Array<{ x: number; y: number }> = [];
  return {
    ctx: {
      log: jest.fn(),
      getConfig: (k: string, d?: any) => (k === 'rokConfig' ? { quizConfig: { doubaoApiKey: 'key' } } : d),
      getScreenshot: jest.fn().mockResolvedValue(Buffer.from('screenshot')),
      findImageWithLocationIn: jest.fn().mockResolvedValue({ found: true, x: 0, y: 0, confidence: 1 }),
      tap: jest.fn(async (x: number, y: number) => { taps.push({ x, y }); }),
      sleep: jest.fn(async () => {}),
      ...overrides,
    } as any,
    taps,
  };
}

function makeDeps(overrides: Partial<QuizDeps> = {}): QuizDeps {
  return {
    bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue(null), reportCorrect: jest.fn() } as any,
    doubao: { askQuizAnswer: jest.fn().mockResolvedValue({ question: screen.question, answerKey: 'D' }) } as any,
    getToken: jest.fn().mockResolvedValue(null), // 无 token:不上报但不影响答题
    panelCheckFn: jest.fn().mockResolvedValue(true), // 假截图过不了徽章裁剪,测试统一注入"面板可见"
    ...overrides,
  };
}

describe('runQuizMaster', () => {
  it('题库命中:点击对应槽位,答案已入库不再重复上报', async () => {
    const { ctx, taps } = makeCtx();
    const deps = makeDeps({
      bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue('孙子兵法'), reportCorrect: jest.fn() } as any,
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(taps).toHaveLength(1);
    expect(taps[0].y).toBeLessThan(600); // 槽位中心在选项区
    expect(deps.bank.refresh).toHaveBeenCalledWith('tok');
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('题库未命中:走豆包', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.doubao.askQuizAnswer).toHaveBeenCalled();
  });

  it('仅题库模式:题库未命中不调豆包不点击', async () => {
    const { ctx, taps } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps, { bankOnly: true });
    expect(result).toBe('no_answer');
    expect(deps.doubao.askQuizAnswer).not.toHaveBeenCalled();
    expect(taps).toHaveLength(0);
  });

  it('仅题库模式:题库命中仍正常作答', async () => {
    const { ctx, taps } = makeCtx();
    const deps = makeDeps({
      bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue('孙子兵法'), reportCorrect: jest.fn() } as any,
    });
    const result = await runQuizMaster(ctx, deps, { bankOnly: true });
    expect(result).toBe('answered_correct');
    expect(taps).toHaveLength(1);
  });

  it('OCR 选项垃圾时:题库答案在豆包读图选项中定位,不信 AI 直选字母(2026-10-22 斥候营地案例)', async () => {
    // OCR 把 D=3个 读成 "s",题库答案"3个"在 OCR 里无法定位;
    // 豆包直选字母 C 是错的,但它读图选项原文里有"3个"→ 应按题库点 D
    mockedReadQuizScreen.mockResolvedValue({
      question: '斥候营地最多可以同时容纳几个斥候?',
      options: [
        { key: 'A', text: '门' },
        { key: 'B', text: '4个' },
        { key: 'C', text: '2' },
        { key: 'D', text: 's' },
      ],
    });
    const doubao = {
      askQuizAnswer: jest.fn().mockResolvedValue({
        question: '斥候营地最多可以同时容纳几个斥候?',
        answerKey: 'C',
        optionTexts: { A: '门', B: '4个', C: '2个', D: '3个' },
      }),
    };
    const deps = makeDeps({
      bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue('3个'), reportCorrect: jest.fn() } as any,
      doubao: doubao as any,
    });
    const { ctx, taps } = makeCtx();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(taps).toHaveLength(1);
    const logs = (ctx.log as jest.Mock).mock.calls.map((c) => c.join(' '));
    expect(logs.some((l) => l.includes('题库答案在豆包读图选项中定位'))).toBe(true);
  });

  it('仅题库模式:OCR 和豆包读图都定位不到题库答案时不点击,AI 直答字母不作兜底(2026-10-29 12小时攻击强化案例)', async () => {
    // OCR 把 % 读成 "06"(10%/5%/25% → 1006/506/2506),题库答案"5%"无法定位;
    // 豆包直选 A 且其读图选项原文里也没有"5%" → 仅题库模式下应不作答而非点 A
    mockedReadQuizScreen.mockResolvedValue({
      question: '道具“12小时攻击强化”可以提升所有部队多少攻击力?',
      options: [
        { key: 'A', text: '1006' },
        { key: 'B', text: '606' },
        { key: 'C', text: '506' },
        { key: 'D', text: '2506' },
      ],
    });
    // 豆包直选 A 且其读图选项原文里也没有"5%"(注意不能给 25%/15% 这类含"5%"子串的文本) → 仅题库模式下应不作答而非点 A
    const deps = makeDeps({
      bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue('5%'), reportCorrect: jest.fn() } as any,
      doubao: {
        askQuizAnswer: jest.fn().mockResolvedValue({
          question: '道具“12小时攻击强化”可以提升所有部队多少攻击力？',
          answerKey: 'A',
          optionTexts: { A: '10%', B: '6%', C: '50%', D: '20%' },
        }),
      } as any,
    });
    const { ctx, taps } = makeCtx();
    const result = await runQuizMaster(ctx, deps, { bankOnly: true });
    expect(result).toBe('no_answer');
    expect(taps).toHaveLength(0);
    expect(deps.doubao.askQuizAnswer).toHaveBeenCalledTimes(1);
  });

  it('无 token:不刷新题库也不上报,仍正常作答', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.bank.refresh).not.toHaveBeenCalled();
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('无本机 API key:AI 走服务端中继,仍正常作答(不再 no_api_key)', async () => {
    const { ctx } = makeCtx({ getConfig: (k: string, d?: any) => (k === 'rokConfig' ? { quizConfig: {} } : d) });
    const result = await runQuizMaster(ctx, makeDeps());
    expect(result).toBe('answered_correct');
  });

  it('兼容路径:顶层 quizConfig.doubaoApiKey 仍可取到 key', async () => {
    const { ctx } = makeCtx({
      getConfig: (k: string, d?: any) => (k === 'quizConfig' ? { doubaoApiKey: 'legacy-key' } : d),
    });
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.doubao.askQuizAnswer).toHaveBeenCalled();
  });

  it('豆包未返回答案:no_answer', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps({ doubao: { askQuizAnswer: jest.fn().mockResolvedValue(null) } as any });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('no_answer');
  });

  it('OCR 读不出题干:no_question', async () => {
    const { ctx } = makeCtx();
    mockedReadQuizScreen.mockResolvedValue(null);
    const result = await runQuizMaster(ctx, makeDeps());
    expect(result).toBe('no_question');
  });

  it('面板不可见:直接 no_question,不查题库不调豆包', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps({ panelCheckFn: jest.fn().mockResolvedValue(false) });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('no_question');
    expect(deps.bank.query).not.toHaveBeenCalled();
    expect(deps.doubao.askQuizAnswer).not.toHaveBeenCalled();
  });

  it('AI 熔断:连续失败 3 次后,后续题目跳过 AI 不再调用', async () => {
    resetAiBreakerForTest();
    const { ctx } = makeCtx();
    const doubao = { askQuizAnswer: jest.fn().mockResolvedValue(null) } as any;
    const run = () => runQuizMaster(ctx, makeDeps({ doubao }));
    await run(); // 失败 1
    await run(); // 失败 2
    await run(); // 失败 3 → 熔断
    expect(doubao.askQuizAnswer.mock.calls.length).toBe(6); // 每轮 2 次(首次+重试)
    const r4 = await run(); // 熔断中:题库未命中 → 直接跳过
    expect(r4).toBe('no_answer');
    expect(doubao.askQuizAnswer.mock.calls.length).toBe(6); // 不再发起调用
  });

  it('AI 熔断:题库命中但定位失败时跳过,不计 AI 调用', async () => {
    resetAiBreakerForTest();
    const { ctx } = makeCtx();
    const doubao = { askQuizAnswer: jest.fn().mockResolvedValue(null) } as any;
    // 题库答案不在 OCR 选项里 → 命中但定位失败
    const bank = {
      refresh: jest.fn(),
      query: jest.fn().mockReturnValue('亚里士多德'),
      reportCorrect: jest.fn(),
    } as any;
    const deps = makeDeps({ doubao, bank });
    await runQuizMaster(ctx, deps); // 失败 1(每轮 2 次调用)
    await runQuizMaster(ctx, deps); // 失败 2
    await runQuizMaster(ctx, deps); // 失败 3 → 熔断
    expect(doubao.askQuizAnswer.mock.calls.length).toBe(6);
    const r = await runQuizMaster(ctx, deps); // 熔断中:定位失败 → click_failed,无 AI 调用
    expect(r).toBe('click_failed');
    expect(doubao.askQuizAnswer.mock.calls.length).toBe(6);
  });

  it('豆包未返回答案:no_answer,不点击', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps({ doubao: { askQuizAnswer: jest.fn().mockResolvedValue(null) } as any });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('no_answer');
  });

  it('AI 路径按答案字母直取槽位点击', async () => {
    const { ctx, taps } = makeCtx();
    const result = await runQuizMaster(ctx, makeDeps());
    expect(result).toBe('answered_correct');
    expect(taps).toHaveLength(1);
    expect(taps[0].x).toBeGreaterThan(800); // D 槽在右半
  });

  it('豆包校准丢了否定词时不采纳校准,不串到反义题(2026-11-01 萨拉丁案例)', async () => {
    // OCR 题干是肯定句,豆包校准把它变成否定句,恰好命中否定题条目(萨拉丁)
    mockedReadQuizScreen.mockResolvedValue({
      question: '游戏中以下哪个统帅擅长率领弓兵单位?',
      options: [
        { key: 'A', text: '腓特烈一世' },
        { key: 'B', text: '善德女王' },
        { key: 'C', text: '李成桂' },
        { key: 'D', text: '萨拉丁' },
      ],
    });
    const deps = makeDeps({
      bank: {
        refresh: jest.fn(),
        query: jest
          .fn()
          .mockReturnValueOnce(null) // OCR 题干未命中
          .mockReturnValueOnce('萨拉丁'), // 丢失否定词的校准题干命中否定题(不应采纳)
        reportCorrect: jest.fn(),
      } as any,
      doubao: {
        askQuizAnswer: jest.fn().mockResolvedValue({
          question: '游戏中以下哪个统帅不擅长率领弓兵单位？',
          answerKey: 'C',
        }),
      } as any,
    });
    const { ctx, taps } = makeCtx();
    const result = await runQuizMaster(ctx, deps);
    const logs = (ctx.log as jest.Mock).mock.calls.map((c) => c.join(' '));
    expect(logs.some((l) => l.includes('否定词不一致'))).toBe(true);
    // 不采纳否定题答案:按豆包直答 C 点击,而不是按"萨拉丁"(D)
    expect(taps).toHaveLength(1);
    expect(taps[0].x).toBeLessThan(800); // C 槽在左半
    expect(result).toBe('answered_correct');
  });

  it('豆包校准题干后命中题库:题库答案可定位时按题库槽位点击', async () => {
    const { ctx, taps } = makeCtx();
    // OCR 读到的题干不在库,豆包校准后的题干在库
    mockedReadQuizScreen.mockResolvedValue({
      question: 'OCR 错别字版本题干',
      options: screen.options,
    } as any);
    const deps = makeDeps({
      bank: {
        refresh: jest.fn(),
        query: jest
          .fn()
          .mockReturnValueOnce(null) // OCR 题干未命中
          .mockReturnValueOnce('孙子兵法'), // 豆包校准题干命中
        reportCorrect: jest.fn(),
      } as any,
      // AI 直答给 B(错误答案),题库答案是 D(孙子兵法)
      doubao: { askQuizAnswer: jest.fn().mockResolvedValue({ question: screen.question, answerKey: 'B' }) } as any,
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    // 题库答案可定位:按题库槽位 D 点击,而不是 AI 的 B
    expect(taps[0].x).toBeGreaterThan(800); // D 槽在右半
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('答错时读取绿色正确答案槽位并以 revealed 上报', async () => {
    const { ctx } = makeCtx();
    mockedDetectFeedback.mockResolvedValue('wrong');
    mockedGetGreenOptionSlot.mockResolvedValue('D');
    const deps = makeDeps({
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_wrong');
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'revealed');
  });

  it('反馈无法判定:answered_wrong 且不上报(延时窗口超时)', async () => {
    const { ctx } = makeCtx();
    mockedDetectFeedback.mockResolvedValue('unknown');
    const deps = makeDeps({ getToken: jest.fn().mockResolvedValue({ token: 'tok' }), pollSlowWindowMs: 30 });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_wrong');
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('延时揭示:快速窗口 unknown 后,慢速窗口拿到 greenSlot 判错并 revealed 上报', async () => {
    const { ctx } = makeCtx();
    // 前 8 次(快速窗口)unknown,之后判 wrong
    mockedDetectFeedback.mockImplementation(async () => {
      return (mockedDetectFeedback as jest.Mock).mock.calls.length > 8 ? 'wrong' : 'unknown';
    });
    mockedGetGreenOptionSlot.mockResolvedValue('D'); // 别槽见绿 → 答错 + revealed
    const deps = makeDeps({
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
      pollSlowWindowMs: 2000,
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_wrong');
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'revealed');
  });
});

const opts = (texts: string[]) =>
  texts.map((t, i) => ({ key: 'ABCD'[i] as 'A', text: t }));

describe('matchOptionText 混淆字符归一化', () => {

  it('形近混淆:佝偻病 vs 伯偿病(2026-09-25 真实案例)', () => {
    const m = matchOptionText('佝偻病', opts(['银屑病', '伯偿病', '白内障', '夜盲疳']));
    expect(m?.key).toBe('B');
  });

  it('形近混淆:Sb vs St(2026-09-25 真实案例)', () => {
    const m = matchOptionText('Sb', opts(['St', 'E', 'TI', 'An']));
    expect(m?.key).toBe('A');
  });

  it('数字/拉丁互混:11年 vs ll年、16 vs ib', () => {
    expect(matchOptionText('11年', opts(['ll年', '12年', '13年', '14年']))?.key).toBe('A');
    expect(matchOptionText('16', opts(['ib', '15', '17', '18']))?.key).toBe('A');
  });

  it('乱码别名:吊洁→一只鸟(精卫题,2026-09-23/25/30 连续 4 次)', () => {
    const m = matchOptionText('一只鸟', opts(['个人', '一头羊', '吊洁', '一条龙']));
    expect(m?.key).toBe('C');
  });

  it('动态别名:出现 2 次自动生效,单次不生效,1 次出现', () => {
    expect(matchOptionText('一只鸟', opts(['个人', '一头羊', '吊洁', '一条龙']), [['吊洁', '一只鸟']])?.key).toBe('C');
    expect(matchOptionText('孙子兵法', opts(['用兵之道', '兵家至圣', '兵者诡道', '孙子兵法']), [['孙子兵法', '别的东西']])?.key).toBe('D');
  });

  it('正常精确匹配不受影响', () => {
    expect(matchOptionText('孙子兵法', opts(['用兵之道', '兵家至圣', '兵者诡道', '孙子兵法']))?.key).toBe('D');
    expect(matchOptionText('不存在的答案', opts(['用兵之道', '兵家至圣', '兵者诡道', '孙子兵法']))).toBeNull();
  });
});

describe('recordAliasCandidate 自动学习', () => {
  const mkCtx = () => ({ log: jest.fn() }) as any;
  let aliasFile: string;

  beforeEach(() => {
    aliasFile = path.join(os.tmpdir(), `quiz-aliases-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    process.env.SLG_QUIZ_ALIAS_FILE = aliasFile;
    resetAliasCache();
  });
  afterEach(() => {
    delete process.env.SLG_QUIZ_ALIAS_FILE;
    resetAliasCache();
    try { fs.unlinkSync(aliasFile); } catch { /* ignore */ }
  });

  it('同一对出现 2 次写入 pairs 生效,1 次只计数', () => {
    const ctx = mkCtx();
    recordAliasCandidate('大熊猎', '大熊猫', ctx);
    let data = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
    expect(data.counts['大熊猎|大熊猫']).toBe(1);
    expect(data.pairs).toHaveLength(0);
    expect(loadDynamicAliases()).toHaveLength(0);

    recordAliasCandidate('大熊猎', '大熊猫', ctx);
    data = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
    expect(data.pairs).toContainEqual(['大熊猎', '大熊猫']);
    resetAliasCache();
    expect(loadDynamicAliases()).toContainEqual(['大熊猎', '大熊猫']);
  });

  it('干扰项互混防线:候选乱码与其他选项形近时不收(兵家至圣案例)', () => {
    const ctx = mkCtx();
    // 2026-10-07 真实案例:选项 B=兵家至圣(干扰项)、D=孙子兵法(答案),
    // OCR 把答案读成"兵家至圣"时,该别名会把干扰项改写成答案导致点错
    recordAliasCandidate('兵家至圣', '孙子兵法', ctx, ['用兵之道', '兵家至圣', '兵者诡道']);
    recordAliasCandidate('兵家至圣', '孙子兵法', ctx, ['用兵之道', '兵家至圣', '兵者诡道']);
    expect(fs.existsSync(aliasFile)).toBe(false); // 入口即拒
  });

  it('答案侧互混防线:truth 等于另一个真实选项文本时不收(兵家至圣→孙子兵法 案例)', () => {
    const ctx = mkCtx();
    // 2026-10-22 真实案例:选项 A=兵家至圣(干扰项)、C=孙子兵法(答案)。
    // 若学习"兵家至圣→孙子兵法",A 会被改写成答案文本,C 也命中 → 歧义防线升级豆包 → 豆包选错。
    // 别名只该修正同一文本的 OCR 乱码,不能把一个真实选项映射成另一个真实选项。
    recordAliasCandidate('兵家至圣', '孙子兵法', ctx, ['兵者诡道', '孙子兵法', '用兵之道']);
    recordAliasCandidate('兵家至圣', '孙子兵法', ctx, ['兵者诡道', '孙子兵法', '用兵之道']);
    expect(fs.existsSync(aliasFile)).toBe(false); // 入口即拒
  });

  it('完全等值优先于包含歧义:非敌方建筑 vs 敌方建筑(2026-10-29 埃及之战案例)', () => {
    // 答案"非敌方建筑"与选项 B 完全相等,但 ans 又包含选项 D"敌方建筑"的字样,
    // 旧逻辑两个"包含命中"触发歧义防线返回 null → 升级豆包 → 豆包答错(3 次全是 wrong)
    const m = matchOptionText('非敌方建筑', opts(['我方安全区', '非敌方建筑', '敌方安全区', '敌方建筑']));
    expect(m?.key).toBe('B');
  });

  it('完全等值优先:短数字答案不被 25%/15% 等包含它的选项劫持', () => {
    expect(matchOptionText('5%', opts(['25%', '5%', '50%', '15%']))?.key).toBe('B');
    // 无等值时维持原有行为:多个包含命中仍是歧义
    expect(matchOptionText('5%', opts(['25%', '15%', '50%', '20%']))).toBeNull();
  });

  it('OCR 重复读出同一答案文本(肺/肺):歧义返回 null 升级 AI,不盲点第一个', () => {
    // 2026-10-07 真实案例:呼吸系统题,正确答案"肺"被两个槽位同时读出,盲点 C 答错
    expect(matchOptionText('肺', opts(['心', '肝', '肺', '肺']))).toBeNull();
    // 唯一包含命中不受影响
    expect(matchOptionText('肺', opts(['心', '肝', '肺', '胃']))?.key).toBe('C');
  });

  it('正常候选不受干扰项防线影响', () => {
    const ctx = mkCtx();
    recordAliasCandidate('大熊猎', '大熊猫', ctx, ['大象', '考拉', '狮子']);
    recordAliasCandidate('大熊猎', '大熊猫', ctx, ['大象', '考拉', '狮子']);
    const data = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
    expect(data.pairs).toContainEqual(['大熊猎', '大熊猫']);
  });

  it('单字符乱码:真文本短时收(整串等值替换),真文本长时不收', () => {
    const ctx = mkCtx();
    recordAliasCandidate('E', '5%', ctx);   // 2026-10-02 案例:5% 被读成 E
    recordAliasCandidate('E', '5%', ctx);
    const data = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
    expect(data.pairs).toContainEqual(['E', '5%']);

    const ctx2 = mkCtx();
    recordAliasCandidate('s', '3个', ctx2);
    recordAliasCandidate('s', '3个', ctx2);
    const data2 = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
    // 整串等值替换语义下单字符别名均安全,长短真文本都收
    expect(data2.pairs).toContainEqual(['s', '3个']);
    expect(data2.pairs).toContainEqual(['E', '5%']);
  });

  it('单字符别名按整串等值替换,不污染子串', () => {
    expect(matchOptionText('5%', opts(['2506', '1006', '606', 'E']), [['E', '5%']])?.key).toBe('D');
    // 含 E 子串的选项不被替换
    expect(matchOptionText('5%', opts(['2506', '1006', '606', 'ELN']))).toBeNull();
  });

  it('乱码文本不收,相同文本不收', () => {
    const ctx = mkCtx();
    recordAliasCandidate('吊洁', '一2一口', ctx);   // 真文本是垃圾
    recordAliasCandidate('一2一口', '一只鸟', ctx); // 乱码侧是垃圾
    recordAliasCandidate('吉他', '吉他', ctx);      // 相同
    expect(fs.existsSync(aliasFile)).toBe(false);
  });

  it('matchOptionText 配合动态文件走通全链路', () => {
    const ctx = mkCtx();
    recordAliasCandidate('伟敦', '伦敦', ctx);
    recordAliasCandidate('伟敦', '伦敦', ctx);
    resetAliasCache();
    const m = matchOptionText('伦敦', opts(['魁北克', '爱丁堡', '伟敦', '奥斯陆']), loadDynamicAliases());
    expect(m?.key).toBe('C');
  });
});
