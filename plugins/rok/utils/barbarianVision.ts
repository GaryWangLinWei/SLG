// plugins/rok/utils/barbarianVision.ts
import * as fs from 'fs/promises';
import * as path from 'path';
import sharp from 'sharp';

export interface AxeBox { x: number; y: number; w: number; h: number }
export interface GlyphBox { x: number; y: number; w: number; h: number }

interface Component { minX: number; minY: number; maxX: number; maxY: number; area: number }

/** mask 内 [from, to) 起点范围的 4 邻接连通域（BFS），返回各组件包围盒与面积 */
function componentsIn(mask: Uint8Array, W: number, H: number, from: number, to: number): Component[] {
  const visited = new Uint8Array(W * H);
  const out: Component[] = [];
  for (let start = from; start < to; start++) {
    if (visited[start] || !mask[start]) continue;
    const stack = [start];
    visited[start] = 1;
    let minX = W, minY = H, maxX = 0, maxY = 0, area = 0;
    while (stack.length) {
      const cur = stack.pop()!;
      const cx = cur % W;
      const cy = (cur / W) | 0;
      area++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const neighbors = [cur - 1, cur + 1, cur - W, cur + W];
      for (const nb of neighbors) {
        if (nb < 0 || nb >= W * H || visited[nb] || !mask[nb]) continue;
        if ((nb === cur - 1 && cur % W === 0) || (nb === cur + 1 && (cur + 1) % W === 0)) continue;
        visited[nb] = 1;
        stack.push(nb);
      }
    }
    out.push({ minX, minY, maxX, maxY, area });
  }
  return out;
}

/**
 * 徽章窗口：斧头框 ±2px 横向、框底 -20%h ~ +55%h 纵向，4x 最近邻放大。
 * 阈值均在 4x 尺度上校准（见 spec §徽章等级识别模块）。
 */
export async function extractBadgeWindowPng(screenshot: Buffer, axe: AxeBox): Promise<Buffer | null> {
  try {
    const meta = await sharp(screenshot).metadata();
    const W = meta.width ?? 1600;
    const H = meta.height ?? 900;
    const gx1 = Math.max(0, axe.x - 2);
    const gx2 = Math.min(W, axe.x + axe.w + 2);
    const gy1 = Math.max(0, axe.y + Math.floor(axe.h * 0.8));
    const gy2 = Math.min(H, axe.y + axe.h + Math.floor(axe.h * 0.55));
    if (gx2 - gx1 < 4 || gy2 - gy1 < 4) return null;
    return await sharp(screenshot)
      .extract({ left: gx1, top: gy1, width: gx2 - gx1, height: gy2 - gy1 })
      .resize({ width: (gx2 - gx1) * 4, kernel: 'nearest' })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

/**
 * 白徽章定位（HSV: S<90 且 V>150 最大连通块，开运算去噪）
 * + 暗数字组件（V<130，面积≥250、高≥28，4x 尺度）
 * + 粘连组件垂直投影谷底切分。返回数字组件（含在窗口图内的包围盒），异常/不合规返回 null。
 */
export async function segmentDigitGlyphs(
  badgeWindowPng: Buffer | string,
): Promise<GlyphBox[] | null> {
  try {
    // 支持 Buffer 或图像文件路径（测试 fixture 直接传路径）
    const input = typeof badgeWindowPng === 'string' ? await sharp(badgeWindowPng).png().toBuffer() : badgeWindowPng;
    const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    const px = (i: number) => ({ r: data[i * 3], g: data[i * 3 + 1], b: data[i * 3 + 2] });
    // V = max(R,G,B)，S = (V-min)/V（V=0 时 S=0）
    const V = new Uint8Array(W * H);
    const white = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const { r, g, b } = px(i);
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      V[i] = mx;
      const s = mx === 0 ? 0 : Math.round(((mx - mn) * 255) / mx);
      white[i] = s < 90 && mx > 150 ? 1 : 0;
    }
    // 连通域（4 邻接 BFS，白块），取最大者
    let best: Component | null = null;
    for (const c of componentsIn(white, W, H, 0, W * H)) {
      if (!best || c.area > best.area) best = c;
    }
    if (!best || best.area < 200 || best.maxX - best.minX + 1 < 40 || best.maxY - best.minY + 1 < 24) return null;
    const bh = best.maxY - best.minY + 1;
    // 徽章 bbox 内的暗像素 → 数字组件
    const dark = new Uint8Array(W * H);
    for (let yy = best.minY; yy < best.maxY + 1; yy++) {
      for (let xx = best.minX; xx < best.maxX + 1; xx++) {
        const i = yy * W + xx;
        if (V[i] < 130) dark[i] = 1;
      }
    }
    const comps: GlyphBox[] = [];
    for (const c of componentsIn(dark, W, H, best.minY * W + best.minX, (best.minY + bh) * W)) {
      const w = c.maxX - c.minX + 1;
      const h = c.maxY - c.minY + 1;
      if (c.area >= 250 && h >= 28) comps.push({ x: c.minX, y: c.minY, w, h });
    }
    comps.sort((a, b) => a.x - b.x);
    // 粘连切分：宽 > 高*0.9 的组件按中间 50% 区域最浅列谷切分
    const out: GlyphBox[] = [];
    for (const c of comps) {
      if (c.w > c.h * 0.9) {
        let cut = -1;
        let minVal = Number.POSITIVE_INFINITY;
        const lo = c.x + Math.floor(c.w * 0.25);
        const hi = c.x + Math.floor(c.w * 0.75);
        for (let xx = lo; xx < hi; xx++) {
          let darkCount = 0;
          for (let yy = c.y; yy < c.y + c.h; yy++) if (dark[yy * W + xx]) darkCount++;
          if (darkCount < minVal) {
            minVal = darkCount;
            cut = xx;
          }
        }
        if (cut > 0) {
          out.push({ ...c, w: cut - c.x });
          out.push({ ...c, x: cut, w: c.x + c.w - cut });
          continue;
        }
      }
      out.push(c);
    }
    return out.length >= 1 && out.length <= 2 ? out : null;
  } catch {
    return null;
  }
}

/**
 * INTER_AREA 等价的面积加权缩放（与 cv2.INTER_AREA / 训练预处理一致）。
 * 不用 sharp：sharp 对单通道 raw 输入的 resize 会输出 4 通道且 alpha 语义干扰。
 */
function resizeArea(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh);
  for (let dy = 0; dy < dh; dy++) {
    const sy0 = (dy * sh) / dh;
    const sy1 = ((dy + 1) * sh) / dh;
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = (dx * sw) / dw;
      const sx1 = ((dx + 1) * sw) / dw;
      let sum = 0, wsum = 0;
      for (let sy = Math.floor(sy0); sy < Math.min(sh, Math.ceil(sy1)); sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = Math.floor(sx0); sx < Math.min(sw, Math.ceil(sx1)); sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          sum += src[sy * sw + sx] * wx * wy;
          wsum += wx * wy;
        }
      }
      out[dy * dw + dx] = wsum > 0 ? Math.round(sum / wsum) : 0;
    }
  }
  return out;
}

export interface BadgeReadResult { level: number; confidence: number }

// ---- 阶段 2：等级数字分类器（barbarianLevel.onnx，输入 1x1x32x24，输出 10 类 logits）----
import * as ort from 'onnxruntime-node';
import { getModelsDir } from '../../../core/resourcePath';

/** 单个数字置信度低于该值时视为读不出（阈值由 19 张实机验证图扫描定标：0.8 拦下 5/6 个错读） */
export const LEVEL_CONF_THRESHOLD = 0.8;

let levelSession: ort.InferenceSession | null = null;
async function getLevelSession(): Promise<ort.InferenceSession> {
  if (!levelSession) {
    levelSession = await ort.InferenceSession.create(path.join(getModelsDir(), 'barbarianLevel.onnx'), {
      executionProviders: ['cpu'],
    });
  }
  return levelSession;
}

/**
 * 对徽章窗口内的数字字形做 CNN 分类。
 * 预处理与训练一致：V 通道（max(R,G,B)）→ 裁字形 → 24x32 → 反色（数字白/底黑）。
 * 返回等级字符串与各位最小置信度；字形数为 0 或推理异常返回 null。
 */
export async function classifyGlyphs(win: Buffer, glyphs: GlyphBox[]): Promise<{ level: string; confidence: number } | null> {
  try {
    const session = await getLevelSession();
    const { data, info } = await sharp(win).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const vch = new Uint8Array(info.width * info.height);
    for (let i = 0; i < vch.length; i++) {
      const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
      vch[i] = Math.max(r, g, b);
    }
    let level = '';
    let confidence = 1;
    for (const g of glyphs) {
      const gl = cv2likeCrop(vch, info.width, info.height, g);
      const resized = resizeArea(gl, g.w, g.h, 24, 32);
      const input = new Float32Array(24 * 32);
      for (let i = 0; i < input.length; i++) input[i] = 1.0 - resized[i] / 255.0;
      const tensor = new ort.Tensor('float32', input, [1, 1, 32, 24]);
      const logits = (await session.run({ input: tensor }))[session.outputNames[0]].data as Float32Array;
      const maxLogit = Math.max(...logits);
      const exps = Array.from(logits, (v) => Math.exp(v - maxLogit));
      const sum = exps.reduce((a, b) => a + b, 0);
      let best = 0, bestP = -1;
      exps.forEach((p, d) => { if (p / sum > bestP) { bestP = p / sum; best = d; } });
      level += String(best);
      confidence = Math.min(confidence, bestP);
    }
    return level ? { level, confidence } : null;
  } catch {
    return null;
  }
}

/** 从 V 通道平面裁出字形区域 */
function cv2likeCrop(plane: Uint8Array, W: number, H: number, g: GlyphBox): Uint8Array {
  const out = new Uint8Array(g.w * g.h);
  for (let yy = 0; yy < g.h; yy++) {
    for (let xx = 0; xx < g.w; xx++) {
      out[yy * g.w + xx] = plane[(g.y + yy) * W + (g.x + xx)];
    }
  }
  return out;
}

/**
 * 阶段 1：readLevel 恒返回 null（等级过滤未启用），同时把徽章窗口落盘采集，
 * 供后续人工标注 + CNN 训练（spec §徽章等级识别模块）。
 * 注：只要窗口提取成功即落盘（不要求分割成功）——采集阶段宁多勿漏，标注时再人工剔除。
 */
export class BadgeLevelReader {
  private seq = 0;

  constructor(
    private outDir: string,
    private maxFiles: number = 200,
  ) {}

  async readLevel(screenshot: Buffer, axe: AxeBox, detConfidence: number): Promise<BadgeReadResult | null> {
    try {
      const win = await extractBadgeWindowPng(screenshot, axe);
      if (!win) return null;
      const glyphs = await segmentDigitGlyphs(win);
      await this.collect(win, axe, detConfidence);
      if (!glyphs) return null;
      const res = await classifyGlyphs(win, glyphs);
      if (!res) return null;
      // 置信度低于阈值视为读不出（由调用方按 uncertainMode 配置处理）
      if (res.confidence < LEVEL_CONF_THRESHOLD) return null;
      const level = parseInt(res.level, 10);
      if (!Number.isFinite(level) || level < 1 || level > 55) return null;
      return { level, confidence: res.confidence };
    } catch {
      return null;
    }
  }

  private async collect(winPng: Buffer, axe: AxeBox, detConfidence: number): Promise<void> {
    await fs.mkdir(this.outDir, { recursive: true });
    const existing = (await fs.readdir(this.outDir)).filter((f) => f.endsWith('.png'));
    if (existing.length >= this.maxFiles) return;
    // seq 保证同毫秒内同名不覆盖（Date.now() 精度不足）
    const name = `badge_${Date.now()}_${this.seq++}_${axe.x}_${axe.y}_${Math.round(detConfidence * 100)}.png`;
    await fs.writeFile(path.join(this.outDir, name), winPng);
  }
}

export interface VisionTarget { x: number; y: number; w: number; h: number; conf: number; level: number | null }

/**
 * 截图一次，detectBarbariansWithScreenshot（barbarian.onnx）检测斧头，逐个读徽章等级并三档分类：
 * 命中范围 → 候选；确定不在范围 → 丢弃；读不出 → uncertainMode 决定。
 * 返回候选按「与屏幕中心 (800,450)（即队伍位置）的距离」升序（近的先打）。
 * 检测异常向上抛出，由调用方降级回 search。
 */
export async function collectVisionTargets(
  ctx: any,
  reader: BadgeLevelReader,
  allowedLevels: Set<number>,
  uncertainMode: 'attack' | 'skip',
): Promise<VisionTarget[]> {
  const shot = await ctx.getScreenshot();
  const dets = (await ctx.detectBarbariansWithScreenshot(0.5, shot)) as Array<{
    x: number; y: number; width: number; height: number; confidence: number;
  }>;
  const targets: VisionTarget[] = [];
  for (const d of dets) {
    // Detection 的 x/y 是检测框中心 → 转 AxeBox 左上角
    const axe: AxeBox = {
      x: Math.round(d.x - d.width / 2),
      y: Math.round(d.y - d.height / 2),
      w: Math.round(d.width),
      h: Math.round(d.height),
    };
    const r = await reader.readLevel(shot, axe, d.confidence);
    const level = r?.level ?? null;
    if (level !== null && !allowedLevels.has(level)) continue; // 确定不在范围
    if (level === null && uncertainMode === 'skip') continue;  // 读不出且配置跳过
    targets.push({ ...axe, conf: d.confidence, level });
  }
  // 按与屏幕中心的距离升序（队伍在屏幕中心，近的先打）
  const dist2 = (t: VisionTarget) => (t.x + t.w / 2 - 800) ** 2 + (t.y + t.h / 2 - 450) ** 2;
  targets.sort((a, b) => dist2(a) - dist2(b));
  return targets;
}

/** 劫掠者模式标记框尺寸（实测亮绿区 24×23，白边全框 28×26） */
const RAID_MARKER_W = 24;
const RAID_MARKER_H = 23;
/** 地图可行区：标记只会出现在地图上，顶栏(y<70)/右侧面板(x>1430)/底部聊天(y>760) 的
 *  绿色 UI 按钮（+号、队伍取消键）与标记同色同尺寸，靠区域排除 */
const RAID_MAP_REGION = { x1: 10, y1: 70, x2: 1430, y2: 760 };

/** 8 邻域膨胀 n 轮（桥接被标记中央黑色骷髅劈开的左右绿瓣） */
function dilate8(mask: Uint8Array, W: number, H: number, n: number): Uint8Array {
  let cur = mask;
  for (let k = 0; k < n; k++) {
    const next = new Uint8Array(cur);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (cur[i]) continue;
        if (
          (x > 0 && cur[i - 1]) || (x < W - 1 && cur[i + 1]) ||
          (y > 0 && cur[i - W]) || (y < H - 1 && cur[i + W]) ||
          (x > 0 && y > 0 && cur[i - W - 1]) || (x < W - 1 && y > 0 && cur[i - W + 1]) ||
          (x > 0 && y < H - 1 && cur[i + W - 1]) || (x < W - 1 && y < H - 1 && cur[i + W + 1])
        ) next[i] = 1;
      }
    }
    cur = next;
  }
  return cur;
}

/**
 * 劫掠者模式：颜色分割检测绿色菱形活动标记（不做 YOLO 斧头检测、不识别等级）。
 * 标记绿是极低红通道的饱和 lime 绿（实测 RGB≈20,160,20），与地形绿（红通道 100+）
 * 区分度极高；草地三处对照采样零命中。不用模板匹配：标记锚定世界坐标，
 * 相机取整会带来 ~1px 亚像素位移，24px 小图标逐像素比对置信度会掉到 0.5~0.7 造成漏检。
 * 菱形中央的黑色骷髅会把绿环劈成左右两瓣（4 邻接不连通），先膨胀 2 轮桥接再取连通域，
 * 面积/尺寸过滤按膨胀后组件、bbox 按原始 mask 像素回算（实测定标：bbox 18~32、面积 80~400）。
 * 活动期地图上才会出现劫掠者，搜不到返回空数组由调用方正常收尾。
 */
export async function collectRaiderTargets(ctx: any): Promise<VisionTarget[]> {
  const shot = await ctx.getScreenshot();
  const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    if (g >= 120 && g - r >= 80 && b <= 90) mask[i] = 1;
  }
  const dilated = dilate8(mask, W, H, 2);
  const targets: VisionTarget[] = [];
  for (const c of componentsIn(dilated, W, H, 0, W * H)) {
    const w = c.maxX - c.minX + 1;
    const h = c.maxY - c.minY + 1;
    if (w > 36 || h > 36 || c.area < 100) continue;
    // 从膨胀组件内回算原始 mask 像素的真实 bbox/面积
    let minX = W, minY = H, maxX = -1, maxY = -1, area = 0;
    for (let y = Math.max(0, c.minY); y <= Math.min(H - 1, c.maxY); y++) {
      for (let x = Math.max(0, c.minX); x <= Math.min(W - 1, c.maxX); x++) {
        if (!mask[y * W + x]) continue;
        area++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < 18 || bw > 32 || bh < 18 || bh > 32) continue;
    // 面积下限 110：真标记实测 125~157，虚线路径上的小菱形节点 ~94（实测定标）
    if (area < 110 || area > 400) continue;
    const cx = minX + bw / 2, cy = minY + bh / 2;
    if (cx < RAID_MAP_REGION.x1 || cx > RAID_MAP_REGION.x2) continue;
    if (cy < RAID_MAP_REGION.y1 || cy > RAID_MAP_REGION.y2) continue;
    targets.push({ x: minX, y: minY, w: bw, h: bh, conf: Math.min(1, area / 160), level: null });
  }
  const dist2 = (t: VisionTarget) => (t.x + t.w / 2 - 800) ** 2 + (t.y + t.h / 2 - 450) ** 2;
  targets.sort((a, b) => dist2(a) - dist2(b));
  return targets;
}
