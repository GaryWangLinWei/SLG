// plugins/rok/utils/barbarianVision.test.ts
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { BadgeLevelReader, extractBadgeWindowPng, segmentDigitGlyphs } from './barbarianVision';

const FIXTURES = path.join(__dirname, '__fixtures__', 'barbarian');

describe('segmentDigitGlyphs', () => {
  it.each([
    ['badge_0.png', 24],
    ['badge_1.png', 20],
    ['badge_2.png', 23],
    ['badge_3.png', 21],
  ])('%s 分割出与等级位数一致的数字组件', async (file, level) => {
    const glyphs = await segmentDigitGlyphs(path.join(FIXTURES, file));
    expect(glyphs).not.toBeNull();
    expect(glyphs!.length).toBe(String(level).length);
  });

  it('纯色图返回 null（无白徽章）', async () => {
    const sharp = (await import('sharp')).default;
    const blank = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 100, g: 180, b: 80 } } }).png().toBuffer();
    expect(await segmentDigitGlyphs(blank)).toBeNull();
  });
});

describe('extractBadgeWindowPng', () => {
  it('按窗口公式裁剪并 4x 放大', async () => {
    const sharp = (await import('sharp')).default;
    const screenshot = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 180, b: 80 } },
    }).png().toBuffer();
    const win = await extractBadgeWindowPng(screenshot, { x: 100, y: 400, w: 30, h: 26 });
    const meta = await sharp(win!).metadata();
    expect(meta.width).toBe((30 + 4) * 4);
    // gy1 = y + floor(h*0.8) = 420, gy2 = y + h + floor(h*0.55) = 440 → 高 20，4x = 80
    expect(meta.height).toBe(20 * 4);
  });
});

describe('BadgeLevelReader（阶段1：采集落盘）', () => {
  const makeScreenshot = async () => {
    const sharp = (await import('sharp')).default;
    return sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 180, b: 80 } },
    }).png().toBuffer();
  };

  it('readLevel 返回 null 并把徽章窗口写入 outDir', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'barb-'));
    const reader = new BadgeLevelReader(outDir);
    const screenshot = await makeScreenshot();
    const r = await reader.readLevel(screenshot, { x: 100, y: 400, w: 30, h: 26 }, 0.9);
    expect(r).toBeNull();
    const files = await fs.readdir(outDir);
    expect(files.filter((f) => f.endsWith('.png')).length).toBe(1);
  });

  it('超过 maxFiles 后不再新增', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'barb-'));
    const reader = new BadgeLevelReader(outDir, 3);
    const screenshot = await makeScreenshot();
    const axe = { x: 100, y: 400, w: 30, h: 26 };
    for (let i = 0; i < 5; i++) await reader.readLevel(screenshot, axe, 0.9);
    const files = await fs.readdir(outDir);
    expect(files.filter((f) => f.endsWith('.png')).length).toBe(3);
  });
});
