import { YoloDetector } from '../core/vision/YoloDetector';
import { getModelsDir } from '../core/resourcePath';
import * as path from 'path';
import * as fs from 'fs/promises';
import sharp from 'sharp';

// stateAdd 预标注：用当前 state.onnx（4 类）跑检测，输出 makesense.ai 可直接导入的单个 labels.txt。
// 新类「集结」(索引 4) 只写入标签名，不预标注，由人工补。
// 运行：npx ts-node scripts/prelabel-state-add.ts [图片目录] [阈值]

const MODEL_PATH = path.join(getModelsDir(), 'state.onnx');
const IMAGE_DIR = process.argv[2] || 'C:/Users/54459/Desktop/stateAdd';
const THRESHOLD = Number(process.argv[3]) || 0.3;
const OUT_DIR = path.join(IMAGE_DIR, 'prelabel');
const LABELS_DIR = path.join(OUT_DIR, 'labels');
const VIS_DIR = path.join(OUT_DIR, 'vis');

// 索引必须与后续训练数据集一致
const CLASS_NAMES = ['返回', '采集', '行军', '驻扎', '集结'];

async function main() {
  const files = (await fs.readdir(IMAGE_DIR)).filter(f => /\.png$/i.test(f)).sort();
  if (files.length === 0) {
    console.error(`目录无 png: ${IMAGE_DIR}`);
    process.exit(1);
  }
  await fs.mkdir(LABELS_DIR, { recursive: true });
  await fs.mkdir(VIS_DIR, { recursive: true });

  const detector = await YoloDetector.create(MODEL_PATH);
  let totalBoxes = 0;
  const blocks: string[] = [];

  for (const file of files) {
    const imgPath = path.join(IMAGE_DIR, file);
    const dets = await detector.detect(imgPath, THRESHOLD, 0.45, [0, 1, 2, 3]);
    const meta = await sharp(imgPath).metadata();
    const W = meta.width!;
    const H = meta.height!;

    const lines = dets.map(d => {
      const cx = (d.x / W).toFixed(6);
      const cy = (d.y / H).toFixed(6);
      const bw = (d.width / W).toFixed(6);
      const bh = (d.height / H).toFixed(6);
      return `${d.classIndex} ${cx} ${cy} ${bw} ${bh}`;
    });

    await fs.writeFile(
      path.join(LABELS_DIR, file.replace(/\.png$/i, '') + '.txt'),
      lines.length ? lines.join('\n') + '\n' : '',
      'utf8'
    );
    // makesense 格式：文件名一行 + 标注行
    blocks.push([file, ...lines].join('\n'));
    totalBoxes += dets.length;
    console.log(`${file}: ${dets.length} 框`);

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

  // 标签名在文件头且必须唯一；集结留空给人工标
  await fs.writeFile(
    path.join(OUT_DIR, 'labels.txt'),
    // 类名区和标注区之间必须空行分隔，否则 makesense 会把整个文件当类名解析
    [...CLASS_NAMES, '', ...blocks].join('\n') + '\n',
    'utf8'
  );

  console.log(`\n完成：${files.length} 张图，共 ${totalBoxes} 框`);
  console.log(`导入文件: ${path.join(OUT_DIR, 'labels.txt')}`);
  console.log(`可视化: ${VIS_DIR}`);
}

main().catch(e => { console.error(e); process.exit(1); });
