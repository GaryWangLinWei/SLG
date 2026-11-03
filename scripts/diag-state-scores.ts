import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { getModelsDir } from '../core/resourcePath';
import * as path from 'path';

// 诊断 state.onnx 单点原始类别分数：看某坐标附近的 anchor 对各类的评分。
// 运行：npx ts-node scripts/diag-state-scores.ts <图片> <x> <y> [半径]

const MODEL = path.join(getModelsDir(), 'state.onnx');
const IMG = process.argv[2];
const TX = Number(process.argv[3]);
const TY = Number(process.argv[4]);
const RADIUS = Number(process.argv[5]) || 14;
const NAMES = ['返回', '采集', '行军', '驻扎', '集结'];

async function main() {
  const session = await ort.InferenceSession.create(MODEL, { executionProviders: ['cpu'] });
  const size = 640;
  const meta = await sharp(IMG).metadata();
  const W = meta.width!, H = meta.height!;
  const scale = size / Math.max(W, H);
  const nw = Math.round(W * scale), nh = Math.round(H * scale);
  const padX = Math.floor((size - nw) / 2), padY = Math.floor((size - nh) / 2);
  const { data } = await sharp(IMG).resize(nw, nh)
    .extend({ top: padY, bottom: size - nh - padY, left: padX, right: size - nw - padX, background: { r: 114, g: 114, b: 114 } })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const area = size * size;
  const chw = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    chw[i] = data[i * 3] / 255;
    chw[area + i] = data[i * 3 + 1] / 255;
    chw[2 * area + i] = data[i * 3 + 2] / 255;
  }
  const feeds: Record<string, ort.Tensor> = { [session.inputNames[0]]: new ort.Tensor('float32', chw, [1, 3, size, size]) };
  const out = await session.run(feeds);
  const t = out[session.outputNames[0]];
  const raw = t.data as Float32Array;
  const dims = t.dims;
  const anchors = dims[2], ch = dims[1];
  const nc = ch - 4;

  // 原图坐标 → letterbox 坐标
  const mx = TX * scale + padX, my = TY * scale + padY;
  const rows: { d: number; cx: number; cy: number; w: number; h: number; scores: number[] }[] = [];
  for (let a = 0; a < anchors; a++) {
    const cx = raw[a], cy = raw[anchors + a];
    const d = Math.hypot(cx - mx, cy - my);
    if (d > RADIUS * scale) continue;
    const scores: number[] = [];
    for (let c = 0; c < nc; c++) scores.push(raw[(4 + c) * anchors + a]);
    rows.push({ d, cx, cy, w: raw[2 * anchors + a], h: raw[3 * anchors + a], scores });
  }
  rows.sort((a, b) => Math.max(...b.scores) - Math.max(...a.scores));
  console.log(`目标原图坐标 (${TX},${TY})，letterbox(${mx.toFixed(1)},${my.toFixed(1)})，半径 ${RADIUS}px`);
  for (const r of rows.slice(0, 8)) {
    const best = r.scores.indexOf(Math.max(...r.scores));
    const all = r.scores.map((s, i) => `${NAMES[i]}=${s.toFixed(3)}`).join(' ');
    console.log(`  anchor d=${r.d.toFixed(1)} 框${r.w.toFixed(0)}x${r.h.toFixed(0)} 最高=${NAMES[best]}  ${all}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
