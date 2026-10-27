/** 一次性排查：复现打野队伍0头像在真实截图上的模板匹配，扫描全部缩放找最优。
 *  用法：npx ts-node scripts/debug-avatar-match.ts */
import sharp from 'sharp';
import * as fs from 'fs/promises';
import { Vision } from '../core/vision/Vision';

const SHOT = 'C:/Users/54459/Desktop/QQ20261027-234404.png';
const TPL = 'C:/Users/54459/.slg-automation/avatars/acc_mqvyd7612tn98q_attack_team0.png';
const STRIP = 'D:/SLG/temp/debug_avatar_strip.png';

async function main() {
  const meta = await sharp(TPL).metadata();
  console.log(`模板: ${meta.width}x${meta.height} channels=${meta.channels}`);

  // 复现 captureQueueStrip 的裁剪区域
  await sharp(SHOT).extract({ left: 1470, top: 180, width: 130, height: 520 }).png().toFile(STRIP);

  const vision = new Vision();
  let best = { scale: 0, conf: 0, x: 0, y: 0, w: 0, h: 0 };
  for (let s = 0.5; s <= 2.001; s += 0.05) {
    const scale = Number(s.toFixed(2));
    const r = await vision.findImage(STRIP, TPL, 0.5, [scale]);
    const tag = r.confidence > best.conf ? ' ←' : '';
    console.log(`scale=${scale.toFixed(2)} conf=${r.confidence.toFixed(3)} at (${r.rect.x},${r.rect.y}) ${r.rect.width}x${r.rect.height}${tag}`);
    if (r.confidence > best.conf) best = { scale, conf: r.confidence, x: r.rect.x, y: r.rect.y, w: r.rect.width, h: r.rect.height };
  }
  console.log(`\n最优: scale=${best.scale} conf=${best.conf.toFixed(3)} at (${best.x},${best.y}) ${best.w}x${best.h}`);
  console.log(`实际使用缩放 [0.9,1.0,1.1] 的判定阈值 0.7 → conf ${best.conf >= 0.7 ? '≥' : '<'} 0.7`);

  // 把最优匹配位置在条带图上框出来，便于人工核对
  if (best.conf > 0.4) {
    const svg = `<svg width="130" height="520"><rect x="${best.x}" y="${best.y}" width="${best.w}" height="${best.h}" fill="none" stroke="red" stroke-width="2"/></svg>`;
    await sharp(STRIP)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png().toFile('D:/SLG/temp/debug_avatar_strip_marked.png');
    console.log('标注图: D:/SLG/temp/debug_avatar_strip_marked.png');
  }
}

main().catch(e => { console.error(e); process.exit(1); });
