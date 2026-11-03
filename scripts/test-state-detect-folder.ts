import { YoloDetector } from '../core/vision/YoloDetector';
import { getModelsDir } from '../core/resourcePath';
import * as path from 'path';
import * as fs from 'fs/promises';
import sharp from 'sharp';

// 批量测试 state.onnx：对目录内所有图片做 5 类状态检测，画红框 + 类别/置信度，存到 <dir>/detected/。
// 运行：npx ts-node scripts/test-state-detect-folder.ts [目录] [阈值]

const MODEL_PATH = path.join(getModelsDir(), 'state.onnx');
const DIR = process.argv[2] || 'C:/Users/54459/Desktop/Test';
const THRESHOLD = Number(process.argv[3]) || 0.3;
const OUT_DIR = path.join(DIR, 'detected');

const CLASS_NAMES: Record<number, string> = {
  0: '返回', 1: '采集', 2: '行军', 3: '驻扎', 4: '集结',
};
const COLORS: Record<number, string> = {
  0: '#e74c3c', 1: '#2ecc71', 2: '#3498db', 3: '#f39c12', 4: '#9b59b6',
};

async function main() {
  const files = (await fs.readdir(DIR)).filter(f => /\.(png|jpe?g)$/i.test(f)).sort();
  if (!files.length) { console.error(`目录无图片: ${DIR}`); process.exit(1); }
  await fs.mkdir(OUT_DIR, { recursive: true });

  const detector = await YoloDetector.create(MODEL_PATH);
  for (const file of files) {
    const imgPath = path.join(DIR, file);
    const dets = await detector.detect(imgPath, THRESHOLD, 0.45, [0, 1, 2, 3, 4]);
    const meta = await sharp(imgPath).metadata();
    const W = meta.width!, H = meta.height!;

    console.log(`\n${file}（${dets.length} 个）`);
    let svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`;
    for (const d of dets) {
      const bx = Math.round(d.x - d.width / 2);
      const by = Math.round(d.y - d.height / 2);
      const bw = Math.round(d.width), bh = Math.round(d.height);
      const name = CLASS_NAMES[d.classIndex] ?? `cls${d.classIndex}`;
      const color = COLORS[d.classIndex] ?? '#ff00ff';
      const label = `${name} ${(d.confidence * 100).toFixed(0)}%`;
      console.log(`  [${name}] 中心(${Math.round(d.x)},${Math.round(d.y)}) 框 ${bw}x${bh} 置信度 ${(d.confidence * 100).toFixed(1)}%`);
      svg += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="none" stroke="red" stroke-width="4"/>`;
      svg += `<rect x="${bx}" y="${Math.max(0, by - 28)}" width="${label.length * 18 + 12}" height="28" fill="${color}" opacity="0.9"/>`;
      svg += `<text x="${bx + 5}" y="${Math.max(21, by - 7)}" font-family="Arial" font-size="22" font-weight="bold" fill="white">${label}</text>`;
    }
    svg += '</svg>';
    await sharp(imgPath)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .toFile(path.join(OUT_DIR, file));
  }
  console.log(`\n结果图已保存: ${OUT_DIR}`);
}

main().catch(e => { console.error(e); process.exit(1); });
