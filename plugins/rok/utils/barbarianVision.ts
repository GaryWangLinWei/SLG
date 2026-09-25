// plugins/rok/utils/barbarianVision.ts
import sharp from 'sharp';

export interface AxeBox { x: number; y: number; w: number; h: number }
export interface GlyphBox { x: number; y: number; w: number; h: number }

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
    // 连通域（4 邻接 BFS，白块）
    const visited = new Uint8Array(W * H);
    let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let start = 0; start < W * H; start++) {
      if (visited[start] || !white[start]) continue;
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
          if (nb < 0 || nb >= W * H || visited[nb] || !white[nb]) continue;
          if ((nb === cur - 1 && cur % W === 0) || (nb === cur + 1 && (cur + 1) % W === 0)) continue;
          visited[nb] = 1;
          stack.push(nb);
        }
      }
      if (area > best.area) best = { area, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    }
    if (best.area < 200 || best.w < 40 || best.h < 24) return null;
    // 徽章 bbox 内的暗像素 → 数字组件
    const dark = new Uint8Array(W * H);
    for (let yy = best.y; yy < best.y + best.h; yy++) {
      for (let xx = best.x; xx < best.x + best.w; xx++) {
        const i = yy * W + xx;
        if (V[i] < 130) dark[i] = 1;
      }
    }
    const visited2 = new Uint8Array(W * H);
    const comps: GlyphBox[] = [];
    for (let start = best.y * W + best.x; start < (best.y + best.h) * W; start++) {
      if (visited2[start] || !dark[start]) continue;
      const stack = [start];
      visited2[start] = 1;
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
          if (nb < 0 || nb >= W * H || visited2[nb] || !dark[nb]) continue;
          if ((nb === cur - 1 && cur % W === 0) || (nb === cur + 1 && (cur + 1) % W === 0)) continue;
          visited2[nb] = 1;
          stack.push(nb);
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (area >= 250 && h >= 28) comps.push({ x: minX, y: minY, w, h });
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
