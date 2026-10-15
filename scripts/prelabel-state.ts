import { YoloDetector } from '../core/vision/YoloDetector';
import { getModelsDir } from '../core/resourcePath';
import * as path from 'path';
import * as fs from 'fs/promises';
import sharp from 'sharp';

// state补充 预标注：对文件夹内每张图跑 state.onnx，输出 YOLO 格式 labels/*.txt + classes.txt，
// 可导入 makesense.ai 人工调整。
// 运行：npx ts-node scripts/prelabel-state.ts [图片目录] [阈值]
// 类别：0=返回 1=采集 2=行军 3=驻扎

const MODEL_PATH = path.join(getModelsDir(), 'state.onnx');
const IMAGE_DIR = process.argv[2] || 'C:/Users/54459/Desktop/state补充';
const THRESHOLD = Number(process.argv[3]) || 0.3;
const OUT_DIR = path.join(IMAGE_DIR, 'prelabel');
const LABELS_DIR = path.join(OUT_DIR, 'labels');
const VIS_DIR = path.join(OUT_DIR, 'vis');

async function main() {
  const files = (await fs.readdir(IMAGE_DIR)).filter(f => /\.png$/i.test(f));
  if (files.length === 0) {
    console.error(`目录无 png: ${IMAGE_DIR}`);
    process.exit(1);
  }
  await fs.mkdir(LABELS_DIR, { recursive: true });
  await fs.mkdir(VIS_DIR, { recursive: true });

  // makesense.ai 导入 YOLO 时按 classes.txt 行号对应类别
  await fs.writeFile(path.join(OUT_DIR, 'classes.txt'), '返回\n采集\n行军\n驻扎\n', 'utf8');

  const detector = await YoloDetector.create(MODEL_PATH);
  let totalBoxes = 0;

  for (const file of files) {
    const imgPath = path.join(IMAGE_DIR, file);
    const dets = await detector.detect(imgPath, THRESHOLD, 0.45, [0, 1, 2, 3]);
    const meta = await sharp(imgPath).metadata();
    const W = meta.width!;
    const H = meta.height!;

    // YOLO: class cx cy w h（归一化）
    const lines = dets
      .map(d => {
        const cx = (d.x / W).toFixed(6);
        const cy = (d.y / H).toFixed(6);
        const bw = (d.width / W).toFixed(6);
        const bh = (d.height / H).toFixed(6);
        return `${d.classIndex} ${cx} ${cy} ${bw} ${bh}`;
      })
      .join('\n');
    await fs.writeFile(
      path.join(LABELS_DIR, file.replace(/\.png$/i, '') + '.txt'),
      lines ? lines + '\n' : '',
      'utf8'
    );
    totalBoxes += dets.length;
    console.log(`${file}: ${dets.length} 框`);

    // 可视化
    let svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`;
    for (const d of dets) {
      const bx = Math.round(d.x - d.width / 2);
      const by = Math.round(d.y - d.height / 2);
      const label = `${d.classIndex} ${(d.confidence * 100).toFixed(0)}%`;
      svg += `<rect x="${bx}" y="${by}" width="${Math.round(d.width)}" height="${Math.round(d.height)}" fill="none" stroke="red" stroke-width="3"/>`;
      svg += `<text x="${bx}" y="${Math.max(20, by - 6)}" font-family="Arial" font-size="20" font-weight="bold" fill="red">${label}</text>`;
    }
    svg += '</svg>';
    await sharp(imgPath)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .toFile(path.join(VIS_DIR, file));
  }

  console.log(`\n完成：${files.length} 张图，共 ${totalBoxes} 框`);
  console.log(`labels: ${LABELS_DIR}`);
  console.log(`可视化: ${VIS_DIR}`);
}

main().catch(e => { console.error(e); process.exit(1); });
