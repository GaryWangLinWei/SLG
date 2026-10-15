import sharp from 'sharp';
import { collectRaiderTargets } from './barbarianVision';

/** 造一帧合成截图：深色地形上画指定 bbox 的 lime 绿菱形（RGB≈20,160,20，与实机标记一致）。
 *  菱形而非实心方块：真实标记绿色连通域面积约 160px（bbox 24×23 的内切菱形）。 */
async function makeShot(blobs: Array<{ x: number; y: number; w: number; h: number }>): Promise<Buffer> {
  const W = 400, H = 300;
  const raw = Buffer.alloc(W * H * 3, 40); // 深灰地形
  for (const b of blobs) {
    const cy = b.y + (b.h - 1) / 2;
    for (let y = b.y; y < b.y + b.h; y++) {
      const halfW = Math.max(1, Math.round((b.w / 2) * (1 - Math.abs(y - cy) / (b.h / 2 + 0.5))));
      for (let x = Math.round(b.x + b.w / 2 - halfW); x <= Math.round(b.x + b.w / 2 + halfW); x++) {
        const i = (y * W + x) * 3;
        raw[i] = 20; raw[i + 1] = 160; raw[i + 2] = 24;
      }
    }
  }
  return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}

describe('collectRaiderTargets', () => {
  it('检出两个合法标记并按与屏幕中心距离升序', async () => {
    // 屏幕 400×300，中心 (200,150)。近块 (210,140)，远块 (60,100)，都在地图区(y≥70)内
    const shot = await makeShot([
      { x: 60, y: 100, w: 24, h: 23 },
      { x: 210, y: 140, w: 24, h: 23 },
    ]);
    const ctx = { getScreenshot: jest.fn().mockResolvedValue(shot) };
    const targets = await collectRaiderTargets(ctx);
    expect(targets).toHaveLength(2);
    // 近的先打
    expect(targets[0].x).toBe(210);
    expect(targets[0].y).toBe(140);
    expect(targets[1].x).toBe(60);
    // 不识别等级
    expect(targets[0].level).toBeNull();
  });

  it('地图区域外的绿色块被排除（顶栏/侧栏 UI 按钮）', async () => {
    const shot = await makeShot([{ x: 210, y: 10, w: 24, h: 23 }]);
    const ctx = { getScreenshot: jest.fn().mockResolvedValue(shot) };
    expect(await collectRaiderTargets(ctx)).toEqual([]);
  });

  it('过滤过小的绿色块（虚线路径节点等）', async () => {
    const shot = await makeShot([
      { x: 100, y: 100, w: 10, h: 10 },
      { x: 200, y: 150, w: 24, h: 23 },
    ]);
    const ctx = { getScreenshot: jest.fn().mockResolvedValue(shot) };
    const targets = await collectRaiderTargets(ctx);
    expect(targets).toHaveLength(1);
    expect(targets[0].x).toBe(200);
  });

  it('地形绿（红通道高）不触发检测', async () => {
    const W = 400, H = 300;
    const raw = Buffer.alloc(W * H * 3, 0);
    for (let i = 0; i < W * H; i++) { raw[i * 3] = 120; raw[i * 3 + 1] = 160; raw[i * 3 + 2] = 60; } // 黄绿草地
    // 中间画一块草地色大块
    for (let y = 130; y < 170; y++) for (let x = 190; x < 230; x++) {
      const i = (y * W + x) * 3;
      raw[i] = 120; raw[i + 1] = 170; raw[i + 2] = 70;
    }
    const shot = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const ctx = { getScreenshot: jest.fn().mockResolvedValue(shot) };
    expect(await collectRaiderTargets(ctx)).toEqual([]);
  });
});
