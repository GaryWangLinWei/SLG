// plugins/rok/utils/barbarianVision.ts
import * as fs from 'fs/promises';
import * as os from 'os';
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

export interface BadgeReadResult { level: number; confidence: number }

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
      // 阶段 2 接入点：glyphs + win 喂分类器。当前仅采集。
      await this.collect(win, axe, detConfidence);
      return null;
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
 * 截图一次，detectImage 检测斧头（barbarian.onnx），逐个读徽章等级并三档分类：
 * 命中范围 → 候选；确定不在范围 → 丢弃；读不出 → uncertainMode 决定。
 * 返回候选按检测置信度降序。检测异常向上抛出，由调用方降级回 search。
 */
export async function collectVisionTargets(
  ctx: any,
  reader: BadgeLevelReader,
  allowedLevels: Set<number>,
  uncertainMode: 'attack' | 'skip',
): Promise<VisionTarget[]> {
  const shot = await ctx.getScreenshot();
  const tmp = path.join(os.tmpdir(), `vision-${Date.now()}.png`);
  await fs.writeFile(tmp, shot);
  try {
    const dets = (await ctx.detectImage(tmp, 0.5)) as Array<{
      x: number; y: number; width: number; height: number; confidence: number;
    }>;
    // 按检测置信度降序处理，保证候选排序稳定
    const sorted = [...dets].sort((a, b) => b.confidence - a.confidence);
    const targets: VisionTarget[] = [];
    for (const d of sorted) {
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
    targets.sort((a, b) => b.conf - a.conf);
    return targets;
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}
