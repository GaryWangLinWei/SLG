import sharp from 'sharp';
import * as fs from 'fs/promises';
import {
  attackBarbarian,
  clampLevelRange,
  fallbackOrderWithinRange,
  pickRandomLevel,
  waitForTopZhuzha,
} from './attackBarbarian';

// 预检会走 ocrService.readTeamCount；mock 掉避免真实 OCR。返回有空闲队伍的计数。
jest.mock('../../../core/ocr/OcrService', () => ({
  ocrService: {
    readTeamCount: jest.fn().mockResolvedValue('0/3'),
    readChineseText: jest.fn().mockResolvedValue(''),
  },
}));

// 驻扎蓝环检测：mock 为始终命中（避免依赖真实截图文件）
jest.mock('../utils/zhuzhaRing', () => ({
  ...jest.requireActual('../utils/zhuzhaRing'),
  detectZhuzhaRingFile: jest.fn(async () => ({ found: true, ratio: 0.5 })),
  scoreZhuzhaRing: jest.fn(() => ({ found: true, bluePixels: 10, totalPixels: 20, ratio: 0.5 })),
  findZhuzhaSlots: jest.fn(() => [{ x: 1557, y: 265, ratio: 0.5 }]),
}));

// state.onnx 驻扎队伍定位：mock 为始终命中第一个槽位
jest.mock('../utils/teamStateDetection', () => ({
  detectTeamStates: jest.fn(async () => [{ x: 1580, y: 280, confidence: 0.9 }]),
}));

describe('waitForTopZhuzha 确认次数', () => {
  // 蓝环检测已 mock 为始终命中（zhuzhaRing.scoreZhuzhaRing），detectTopZhuzha 只需 captureRegion 给出可读文件
  function makeZhuzhaCtx() {
    return {
      log: jest.fn(),
      sleep: jest.fn(async () => {}),
      captureRegion: jest.fn(async () => {
        const fp = 'D:/SLG/temp/fake_zhuzha_shot.png';
        const buf = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 100, g: 180, b: 80 } } }).png().toBuffer();
        await fs.writeFile(fp, buf);
        return fp;
      }),
    } as any;
  }

  it('单次确认（doubleConfirm=false）：首次检测到驻扎立即返回，不等二次确认', async () => {
    const ctx = makeZhuzhaCtx();
    const ok = await waitForTopZhuzha(ctx, false, '', 1, false);
    expect(ok).toBe(true);
    const logs = (ctx.log as jest.Mock).mock.calls.map(c => c.join(' '));
    expect(logs.some(l => l.includes('单次确认'))).toBe(true);
    expect(logs.some(l => l.includes('二次确认'))).toBe(false);
    expect(ctx.sleep).not.toHaveBeenCalled(); // 不等 2s 二次确认间隔
  });

  it('二次确认（doubleConfirm=true）：首次检测到后需第二次确认才通过（现有行为）', async () => {
    const ctx = makeZhuzhaCtx();
    const ok = await waitForTopZhuzha(ctx, false, '', 1, true);
    expect(ok).toBe(true);
    const logs = (ctx.log as jest.Mock).mock.calls.map(c => c.join(' '));
    expect(logs.some(l => l.includes('二次确认通过'))).toBe(true);
  });
});

describe('clampLevelRange', () => {
  const cases: Array<[number, number, number[]]> = [
    [10, 10, [10]],
    [9, 11, [9, 10, 11]],
    [8, 12, [8, 9, 10, 11, 12]],
    [1, 2, [1, 2]],           // clamp 下界
    [38, 40, [38, 39, 40]],   // clamp 上界
    [12, 8, [8, 9, 10, 11, 12]], // min>max 自动交换
  ];
  it.each(cases)('范围 %p~%p → %p', (minLevel, maxLevel, expected) => {
    expect(clampLevelRange(minLevel, maxLevel)).toEqual(expected);
  });
});

describe('fallbackOrderWithinRange', () => {
  it('起点 9，范围 9-11：先 9，再 10、11（不越出范围）', () => {
    const range = new Set([9, 10, 11]);
    expect(fallbackOrderWithinRange(9, range)).toEqual([9, 10, 11]);
  });
  it('起点 11，范围 9-11：11,10,9', () => {
    const range = new Set([9, 10, 11]);
    expect(fallbackOrderWithinRange(11, range)).toEqual([11, 10, 9]);
  });
  it('fixed 模式范围只有一个等级', () => {
    const range = new Set([10]);
    expect(fallbackOrderWithinRange(10, range)).toEqual([10]);
  });
  it('±2 范围、起点 8（贴下界）：8 之后按就近，7 不在范围内，所以 9,10,11,12', () => {
    const range = new Set([8, 9, 10, 11, 12]);
    expect(fallbackOrderWithinRange(8, range)).toEqual([8, 9, 10, 11, 12]);
  });
});

describe('pickRandomLevel', () => {
  it('用注入的 rng 选择候选', () => {
    const candidates = [8, 9, 10, 11, 12];
    expect(pickRandomLevel(candidates, () => 0)).toBe(8);
    expect(pickRandomLevel(candidates, () => 0.99)).toBe(12);
    expect(pickRandomLevel(candidates, () => 0.5)).toBe(10);
  });
  it('固定模式候选唯一，必返回该等级', () => {
    expect(pickRandomLevel([10], () => 0.99)).toBe(10);
  });
});

describe('attackBarbarian vision 模式', () => {
  function makeVisionCtx(over: Record<string, any> = {}) {
    return {
      log: jest.fn(),
      getConfig: (k: string, d?: any) => d,
      getScreenshot: jest.fn().mockResolvedValue(Buffer.from('shot')),
      detectImage: jest.fn().mockResolvedValue([]),
      // 预检/驻扎检测 captureRegion 写真实小图（detectTopZhuzha 的 sharp 需要可读文件）
      captureRegion: jest.fn(async () => {
        const fp = 'D:/SLG/temp/fake_shot.png';
        const buf = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 100, g: 180, b: 80 } } }).png().toBuffer();
        await fs.writeFile(fp, buf);
        return fp;
      }),
      detectState: jest.fn(async () => ({ state: 'world', diffs: { city: 0, world: 1 } })),
      tap: jest.fn(async () => {}),
      tapRect: jest.fn(async () => {}),
      sleep: jest.fn(async () => {}),
      swipe: jest.fn(async () => {}),
      // 循环螺旋滑动（sweepMap 用拟人甩动）
      swipeHuman: jest.fn(async () => {}),
      // vision 模式抬高视野：zoomOutToWorld 需要（长按 + 释放 + tequan 校验）
      swipeAndHold: jest.fn(async () => {}),
      releaseHold: jest.fn(async () => {}),
      findImageWithLocation: jest.fn(async () => ({ found: false, confidence: 0 })),
      ...over,
    } as any;
  }

  it('扫描无目标 → not_found', async () => {
    const ctx = makeVisionCtx();
    const collect = jest.fn().mockResolvedValue([]);
    const r = await attackBarbarian(ctx, { resourceCollect: { worldSwitchButton: { x: 82, y: 814 } } } as any, {
      levelMin: 24, levelMax: 24, count: 1, team: 1, teamPage: 'attack', usePotion: false,
      fortressEnabled: false, mode: 'vision',
      visionDeps: { collect },
    } as any);
    expect(r.result).toBe('not_found');
    expect(collect).toHaveBeenCalledTimes(10); // 连续 10 屏无候选后停止扫描
  });

  it('检测异常时回退 search：不抛异常', async () => {
    const ctx = makeVisionCtx();
    (ctx.detectImage as jest.Mock).mockRejectedValue(new Error('model gone'));
    const r = await attackBarbarian(ctx, { resourceCollect: { worldSwitchButton: { x: 82, y: 814 } } } as any, {
      levelMin: 24, levelMax: 24, count: 1, team: 1, teamPage: 'attack', usePotion: false,
      fortressEnabled: false, mode: 'vision',
    } as any);
    // 走真实 collectVisionTargets，detectImage 抛错 → 回退 search，mock ctx 上找不到模板 → not_found
    expect(r.result).toBe('not_found');
  });

  it('vision 无目标 → 不回退搜索面板，直接回城收尾 → not_found', async () => {
    const ctx = makeVisionCtx();
    const collect = jest.fn().mockResolvedValue([]);
    const r = await attackBarbarian(ctx, { resourceCollect: { worldSwitchButton: { x: 82, y: 814 } } } as any, {
      levelMin: 24, levelMax: 24, count: 1, team: 1, teamPage: 'attack', usePotion: false,
      fortressEnabled: false, mode: 'vision',
      visionDeps: { collect },
    } as any);
    expect(r.result).toBe('not_found');
    expect(collect).toHaveBeenCalledTimes(10); // 连续 10 屏无候选后停止扫描
    // 收尾 visionRecallByCastle：点击屏幕中心城堡 (800,450)；不再开搜索面板（无攻击按钮模板点击）
    expect(ctx.tap).toHaveBeenCalledWith(800, 450);
    expect(ctx.findImageWithLocation).not.toHaveBeenCalledWith(expect.stringContaining('btn_attack'), expect.anything(), expect.anything());
  });

  it('直接攻击后切换按钮不可见 → 判定体力不足弹窗并收尾', async () => {
    const target = { x: 700, y: 400, w: 40, h: 40, conf: 0.9, level: 24 };
    const collect = jest.fn().mockResolvedValue([target]);
    let switchCityCalls = 0;
    const ctx = makeVisionCtx({
      // 首攻链路模板命中（攻击按钮/编队按钮，行军后切换按钮首次可见 → marched）；
      // 之后的切换按钮探测均不可见 → 直接攻击阶段判定为体力不足弹窗
      findImageWithLocation: jest.fn(async (tpl: string) => {
        if (tpl.includes('btn_attack')) return { found: true, x: 780, y: 520, confidence: 0.9 };
        if (tpl.includes('btn_biandui')) return { found: true, x: 790, y: 700, confidence: 0.9 };
        if (tpl.includes('switch_in_city')) return { found: ++switchCityCalls === 1, x: 82, y: 814, confidence: 0.95 };
        return { found: false, confidence: 0 };
      }),
      checkButtonStateChange: jest.fn(async () => ({ changed: true, diffPercentage: 0.4 })),
    });
    const r = await attackBarbarian(ctx, { resourceCollect: { worldSwitchButton: { x: 82, y: 814 } } } as any, {
      levelMin: 24, levelMax: 24, count: 2, team: 1, teamPage: 'attack', usePotion: false,
      fortressEnabled: false, mode: 'vision',
      visionDeps: { collect },
    } as any);
    expect(r.result).toBe('stamina_insufficient');
    // 关闭体力不足弹窗 (1363,103)
    expect(ctx.tap).toHaveBeenCalledWith(1363, 103);
    // 判定前轮询过切换按钮模板
    expect((ctx.findImageWithLocation as jest.Mock)).toHaveBeenCalledWith(
      expect.stringContaining('switch_in_city.png'), 0.7,
    );
  });
});
