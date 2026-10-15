/**
 * 一次性脚本：从实机截图生成劫掠者标记模板 raid_marker.png（透明背景）。
 * 保留：亮绿菱形 / 白色描边 / 黑色骷髅；其余（地图地形）alpha=0。
 */
import * as fs from 'fs/promises';
import sharp from 'sharp';

const SRC = 'C:/Users/54459/Desktop/QQ20261010-071007.png';
const OUT = 'plugins/rok/templates/raid_marker.png';
const LEFT = 779, TOP = 421, W = 30, H = 29;

async function main() {
  const { data, info } = await sharp(SRC)
    .extract({ left: LEFT, top: TOP, width: W, height: H })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = Buffer.from(data);
  for (let i = 0; i < info.width * info.height; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const brightGreen = g > 120 && g - Math.max(r, b) > 40;      // 亮绿菱形
    const whiteBorder = mn > 170 && mx - mn < 60;                 // 白色描边
    const blackSkull = mx < 80;                                   // 黑色骷髅
    out[i * 4 + 3] = brightGreen || whiteBorder || blackSkull ? 255 : 0;
  }
  await fs.writeFile(OUT, await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer());
  console.log(`written ${OUT}`);
  // 放大预览
  await sharp(OUT).resize({ width: 300, kernel: 'nearest' }).flatten({ background: '#333' }).png().toFile('temp/raid_marker_preview.png');
}
main();
