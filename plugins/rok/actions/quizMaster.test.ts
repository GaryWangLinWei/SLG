import * as os from 'os';
import * as path from 'path';
import { runQuizMaster, QuizDeps } from './quizMaster';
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
  detectRewardChest: jest.fn(),
}));

const mockedReadQuizScreen = readQuizScreen as jest.Mock;
const mockedDetectFeedback = detectFeedback as jest.Mock;
const mockedGetGreenOptionSlot = getGreenOptionSlot as jest.Mock;
const mockedDetectRewardChest = require('../vision/quizFeedback').detectRewardChest as jest.Mock;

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
  mockedReadQuizScreen.mockResolvedValue(JSON.parse(JSON.stringify(screen)));
  mockedDetectFeedback.mockResolvedValue('correct');
  mockedGetGreenOptionSlot.mockResolvedValue(null);
  mockedDetectRewardChest.mockResolvedValue(false);
});

function makeCtx(overrides: Partial<Record<string, any>> = {}) {
  const taps: Array<{ x: number; y: number }> = [];
  return {
    ctx: {
      log: jest.fn(),
      getConfig: (k: string, d?: any) => (k === 'rokConfig' ? { quizConfig: { doubaoApiKey: 'key' } } : d),
      getScreenshot: jest.fn().mockResolvedValue(Buffer.from('screenshot')),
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
    rewardFn: jest.fn().mockResolvedValue(false), // 默认无奖励弹窗,避免影响对错判定
    ...overrides,
  };
}

describe('runQuizMaster', () => {
  it('题库命中:点击对应槽位,上报题库', async () => {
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
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'ai');
  });

  it('题库未命中:走豆包', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.doubao.askQuizAnswer).toHaveBeenCalled();
  });

  it('无 token:不刷新题库也不上报,仍正常作答', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.bank.refresh).not.toHaveBeenCalled();
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('无 API key 且题库未命中:no_api_key(真实 rokConfig.quizConfig 形状)', async () => {
    const { ctx } = makeCtx({ getConfig: (k: string, d?: any) => (k === 'rokConfig' ? { quizConfig: {} } : d) });
    const result = await runQuizMaster(ctx, makeDeps());
    expect(result).toBe('no_api_key');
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

  it('豆包校准题干后命中题库则改用题库答案', async () => {
    const { ctx } = makeCtx();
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
      doubao: { askQuizAnswer: jest.fn().mockResolvedValue({ question: screen.question, answerKey: 'B' }) } as any,
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'ai');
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

  it('反馈无法判定:answered_wrong 且不上报', async () => {
    const { ctx } = makeCtx();
    mockedDetectFeedback.mockResolvedValue('unknown');
    const deps = makeDeps({ getToken: jest.fn().mockResolvedValue({ token: 'tok' }) });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_wrong');
    expect(deps.bank.reportCorrect).not.toHaveBeenCalled();
  });

  it('颜色全 unknown 但检测到奖励宝箱:判定答对并入库', async () => {
    const { ctx } = makeCtx();
    mockedDetectFeedback.mockResolvedValue('unknown');
    mockedGetGreenOptionSlot.mockResolvedValue(null);
    const deps = makeDeps({
      rewardFn: jest.fn().mockResolvedValue(true),
      getToken: jest.fn().mockResolvedValue({ token: 'tok' }),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.bank.reportCorrect).toHaveBeenCalledTimes(1);
  });
});
