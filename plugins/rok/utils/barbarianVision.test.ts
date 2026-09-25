// plugins/rok/utils/barbarianVision.test.ts
import * as path from 'path';
import { extractBadgeWindowPng, segmentDigitGlyphs } from './barbarianVision';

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
    expect(meta.height).toBeGreaterThanOrEqual(19 * 4 - 4);
  });
});
