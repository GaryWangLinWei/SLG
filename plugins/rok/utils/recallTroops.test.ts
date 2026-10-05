import { recallAllTeams } from './recallTroops';
import { DetectedState } from './teamStateDetection';

const config = {} as any;

function makeCtx() {
  return {
    log: jest.fn(),
    sleep: jest.fn(async () => {}),
    tap: jest.fn(async () => {}),
  } as any;
}

function det(state: DetectedState['state'], x: number, y: number): DetectedState {
  return { state, x, y, confidence: 0.9 };
}

/** detect 返回队列；每次调用出队一个，队尾元素无限重复 */
function makeDetect(queue: DetectedState[][]) {
  let i = 0;
  return jest.fn(async () => queue[Math.min(i++, queue.length - 1)]);
}

const noopEnsure = jest.fn(async () => {});

describe('recallAllTeams', () => {
  it('两个不同坐标的队伍逐个召回，返回 recalled', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265), det('caiji', 1556, 312)],
      [det('zhuzha', 1556, 312)],
      [],
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(4); // 每队 2 次：头像 + 召回按钮
  });

  it('首次检测无队伍，返回 no_teams 且不点击', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([[]]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(result).toBe('no_teams');
    expect(ctx.tap).not.toHaveBeenCalled();
  });

  it('召回后同一坐标仍在（防重入）：跳过重复坐标，只召回一次', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265)],
      [det('zhuzha', 1556, 265)], // 同一坐标仍在 → 跳过 → 无可点 → 结束
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(2);
  });

  it('召回后同队残影漂移 10px（<15 阈值）：视为同一队伍跳过，只召回一次', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265)],
      [det('zhuzha', 1556, 275)], // y 相差 10px，位置漂移残影 → 跳过
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(2);
  });

  it('召回后新目标偏移 20px（≥15 阈值）：视为新队伍召回', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265)],
      [det('caiji', 1556, 285)], // y 相差 20px → 新队伍
      [],
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(4);
  });

  it('最多处理 5 个队伍', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 220)],
      [det('caiji', 1556, 270)],
      [det('totarget', 1556, 320)],
      [det('zhuzha', 1556, 370)],
      [det('caiji', 1556, 420)],
      [det('zhuzha', 1556, 470)], // 第 6 个不应被处理
    ]);
    await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure });
    expect(ctx.tap).toHaveBeenCalledTimes(10);
  });

  it('模板命中召回按钮：点击匹配位置而非固定坐标', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([[det('caiji', 1556, 265)], []]);
    const locateRecallButton = jest.fn(async () => ({ x: 900, y: 610 }));
    await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure, locateRecallButton });
    expect(ctx.tap).toHaveBeenCalledWith(1556 - 25, 265 - 25); // 头像
    expect(ctx.tap).toHaveBeenCalledWith(900, 610);            // 模板位置
    expect(ctx.tap).not.toHaveBeenCalledWith(924, 570);       // 不走固定坐标
  });

  it('模板未命中：回退固定坐标 RECALL_BUTTON', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([[det('zhuzha', 1556, 265)], []]);
    const locateRecallButton = jest.fn(async () => null);
    await recallAllTeams(ctx, config, { detect, ensureInCityFn: noopEnsure, locateRecallButton });
    expect(ctx.tap).toHaveBeenCalledWith(924, 570);
  });

  it('回城内抛错，返回 failed', async () => {
    const ctx = makeCtx();
    const result = await recallAllTeams(ctx, config, {
      detect: makeDetect([[]]),
      ensureInCityFn: jest.fn(async () => { throw new Error('boom'); }),
    });
    expect(result).toBe('failed');
    expect(ctx.log).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
