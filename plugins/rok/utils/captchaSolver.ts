import * as path from 'path';
import * as fs from 'fs/promises';
import * as os from 'os';
import sharp from 'sharp';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';

/**
 * 滑块拼图验证自动求解（游戏登录/加载时弹出的"请拖动滑块完成拼图"）。
 *
 * 原理（基于真机样本离线验证，样本见开发期 temp/captcha_debug）：
 * - 弹窗几何固定：拼图区 (573,252) 454×296、滑块轨道带 y 560-645、刷新按钮 (648,692)。
 * - 拼图片中心 = 滑块按钮中心（1:1 跟随），因此拖动距离 = 孔洞中心 - 按钮中心。
 * - 孔洞定位：高通+梯度取边缘图后，以按钮为中心的竖条作模板做二维 NCC——
 *   拼图片与孔洞同形同纹理（提亮 vs 压暗，NCC 对线性亮度差免疫），轮廓对齐即主峰。
 * - 已知弱点：个别图有纯色矩形诱饵会骗过边缘 NCC（84AF 样本偏差 21px）；
 *   单次命中率约 75-85%，靠"失败→点刷新换新图重试"闭环兜底，超限转人工。
 */

const TEMPLATE_DIR = getTemplatesDir();
const CAPTCHA_TITLE = path.join(TEMPLATE_DIR, 'captcha_title.png');
const FAIL_BANNER = path.join(TEMPLATE_DIR, 'captcha_fail_banner.png');

/** 拼图区（屏幕坐标，1600×900） */
const PUZZLE = { x: 573, y: 252, w: 454, h: 296 };
/** 滑块轨道检测带 */
const TRACK_BAND = { x: 560, y: 560, w: 480, h: 85 };
/** 失败后刷新按钮中心 */
const REFRESH_BUTTON = { x: 648, y: 692 };
const NCC_THRESHOLD = 0.2;   // 边缘 NCC 有效峰下限（实测正确峰 0.22-0.81）
const DARK_BAND_X = 100;     // 降采样坐标下孔洞搜索 x 起点（= 原 200，孔洞必在右半）

export interface CaptchaSolveResult {
  solved: boolean;
  attempts: number;
}

interface ButtonPos { cx: number; cy: number; }

/** 在轨道带内检测蓝色滑块按钮中心 */
export async function detectSliderButton(imagePath: string): Promise<ButtonPos | null> {
  const band = await sharp(imagePath).extract({ left: TRACK_BAND.x, top: TRACK_BAND.y, width: TRACK_BAND.w, height: TRACK_BAND.h })
    .raw().toBuffer({ resolveWithObject: true });
  const W = band.info.width, H = band.info.height, C = band.info.channels, D = band.data;
  let minX = -1, maxX = -1, minY = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * C, r = D[i], g = D[i + 1], b = D[i + 2];
    if (b > 180 && b > r + 40 && g > 80) {
      // 注意必须取真正的 min/max，不能用"扫描顺序第一个"——
      // 按行优先扫描时第一个蓝像素在按钮顶部圆弧上，x 不是最小值（实测偏 18px）
      if (minX < 0 || x < minX) minX = x;
      if (maxX < 0 || x > maxX) maxX = x;
      if (minY < 0 || y < minY) minY = y;
      if (maxY < 0 || y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { cx: TRACK_BAND.x + (minX + maxX) / 2, cy: TRACK_BAND.y + (minY + maxY) / 2 };
}

/**
 * 边缘图 NCC 求孔洞中心。
 * 从同一张截图的拼图区取灰度 → 大模糊差分取高通 → 梯度幅值（轮廓突出、纹理弱化），
 * 以按钮为中心的竖条（拼图片所在）作模板在右侧全域滑 NCC，峰值 = 孔洞。
 */
export async function detectHoleCenter(imagePath: string, btn: ButtonPos): Promise<{ cx: number; cy: number; ncc: number } | null> {
  const g = sharp(imagePath).extract({ left: PUZZLE.x, top: PUZZLE.y, width: PUZZLE.w, height: PUZZLE.h }).greyscale();
  const D = await g.clone().raw().toBuffer();
  const B = await g.clone().blur(8).raw().toBuffer();
  const W = PUZZLE.w, H = PUZZLE.h;
  const HP = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) HP[i] = Math.abs(B[i] - D[i]);
  const E = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    E[y * W + x] = Math.abs(HP[y * W + x + 1] - HP[y * W + x - 1]) + Math.abs(HP[(y + 1) * W + x] - HP[(y - 1) * W + x]);
  }
  // 2× 均值降采样提速
  const w2 = Math.floor(W / 2), h2 = Math.floor(H / 2);
  const S = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    S[y * w2 + x] = Math.min(255, (E[(2 * y) * W + 2 * x] + E[(2 * y) * W + 2 * x + 1] + E[(2 * y + 1) * W + 2 * x] + E[(2 * y + 1) * W + 2 * x + 1]) / 4);
  }
  const TW = 55, TH = 39; // 降采样后的模板尺寸（原 110×78，覆盖拼图片）
  const tx0 = Math.max(0, Math.round((btn.cx - PUZZLE.x) / 2) - 27);
  if (tx0 + TW > w2) return null;
  const tVals = new Float32Array(TW * TH);
  let tSum = 0, tSq = 0;
  for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) { const v = S[y * w2 + tx0 + x]; tVals[y * TW + x] = v; tSum += v; tSq += v * v; }
  const tN = TW * TH, tMean = tSum / tN, tVar = tSq / tN - tMean * tMean;
  if (tVar < 1) return null;
  let best: { ncc: number; sx: number; oy: number } | null = null;
  for (let oy = 0; oy + TH <= h2; oy++) {
    for (let sx = DARK_BAND_X; sx + TW <= w2; sx++) {
      let sSum = 0, sSq = 0, cross = 0;
      for (let y = 0; y < TH; y++) {
        const rb = (oy + y) * w2 + sx, tb = y * TW;
        for (let x = 0; x < TW; x++) { const v = S[rb + x]; sSum += v; sSq += v * v; cross += v * tVals[tb + x]; }
      }
      const sMean = sSum / tN, sVar = sSq / tN - sMean * sMean;
      if (sVar < 1) continue;
      const ncc = (cross / tN - tMean * sMean) / Math.sqrt(tVar * sVar);
      if (!best || ncc > best.ncc) best = { ncc, sx, oy };
    }
  }
  if (!best || best.ncc < NCC_THRESHOLD) return null;
  return { cx: PUZZLE.x + best.sx * 2 + 55, cy: PUZZLE.y + best.oy * 2 + 39, ncc: best.ncc };
}

/** 弹窗是否存在（标题模板匹配） */
async function isCaptchaPresent(ctx: PluginContext, shotPath: string): Promise<boolean> {
  const r = await ctx.findImageWithLocationIn(shotPath, CAPTCHA_TITLE, 0.7, [0.9, 1.0, 1.1]);
  return r.found;
}

/** 失败横幅是否存在 */
async function isFailedAttempt(ctx: PluginContext, shotPath: string): Promise<boolean> {
  const r = await ctx.findImageWithLocationIn(shotPath, FAIL_BANNER, 0.7, [0.9, 1.0, 1.1]);
  return r.found;
}

/**
 * 检测并求解滑块验证。
 * 返回 true 表示当前存在验证且已处理（解出或尝试耗尽）；false 表示没有验证弹窗。
 */
export async function solveCaptchaIfPresent(ctx: PluginContext, maxAttempts = 5): Promise<boolean> {
  const shotPath = path.join(os.tmpdir(), `captcha-check-${Date.now()}.png`);
  try {
    const buf = await ctx.getScreenshot();
    await fs.writeFile(shotPath, buf);
    if (!(await isCaptchaPresent(ctx, shotPath))) return false;
  } catch (e) {
    ctx.log(`[验证码] 截图/检测异常: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  } finally {
    await fs.unlink(shotPath).catch(() => {});
  }

  ctx.log(`[验证码] 检测到滑块拼图验证，开始自动求解（最多 ${maxAttempts} 次）`);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // 失败重试时先点刷新换新图
    if (attempt > 1) {
      await ctx.tap(REFRESH_BUTTON.x, REFRESH_BUTTON.y);
      await ctx.sleep(1.5);
    }
    const shotPath = path.join(os.tmpdir(), `captcha-solve-${Date.now()}.png`);
    let solvedNow = false;
    try {
      const buf = await ctx.getScreenshot();
      await fs.writeFile(shotPath, buf);
      if (!(await isCaptchaPresent(ctx, shotPath))) {
        ctx.log(`[验证码] 第 ${attempt - 1} 次尝试后验证已消失 ✅`);
        return true;
      }
      const btn = await detectSliderButton(shotPath);
      if (!btn) {
        ctx.log(`[验证码] 第 ${attempt} 次: 未检测到滑块按钮`);
        continue;
      }
      const hole = await detectHoleCenter(shotPath, btn);
      if (!hole) {
        ctx.log(`[验证码] 第 ${attempt} 次: 未定位到孔洞`);
        continue;
      }
      const drag = Math.round(hole.cx - btn.cx);
      if (drag <= 0 || drag > 340) {
        ctx.log(`[验证码] 第 ${attempt} 次: 拖动距离异常 (${drag}px)，跳过`);
        continue;
      }
      ctx.log(`[验证码] 第 ${attempt} 次: 按钮 (${Math.round(btn.cx)},${Math.round(btn.cy)})，孔洞 ncc=${hole.ncc.toFixed(3)}，拖动 ${drag}px`);
      // 拟人拖动：贝塞尔曲线 + 随机时长，落点带 ±2px 自然误差
      const targetX = btn.cx + drag + (Math.random() * 4 - 2);
      const targetY = btn.cy + (Math.random() * 4 - 2);
      await ctx.swipeHuman(Math.round(btn.cx), Math.round(btn.cy), Math.round(targetX), Math.round(targetY), 600 + Math.floor(Math.random() * 500));
      await ctx.sleep(1.5);
      // 结果判定：弹窗消失 = 成功；出现失败横幅 = 失败重试；仅剩弹窗无横幅 = 可能成功
      const checkPath = path.join(os.tmpdir(), `captcha-result-${Date.now()}.png`);
      try {
        const rbuf = await ctx.getScreenshot();
        await fs.writeFile(checkPath, rbuf);
        if (!(await isCaptchaPresent(ctx, checkPath))) {
          ctx.log(`[验证码] ✅ 第 ${attempt} 次求解成功`);
          solvedNow = true;
          return true;
        }
        if (await isFailedAttempt(ctx, checkPath)) {
          ctx.log(`[验证码] ❌ 第 ${attempt} 次失败（验证失败横幅），刷新重试`);
        } else {
          // 无横幅但弹窗仍在：多见于拼图未吸附成功但横幅已消失的瞬间，按失败处理
          ctx.log(`[验证码] ❌ 第 ${attempt} 次后弹窗仍在，刷新重试`);
        }
      } finally {
        await fs.unlink(checkPath).catch(() => {});
      }
    } catch (e) {
      ctx.log(`[验证码] 第 ${attempt} 次异常: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      await fs.unlink(shotPath).catch(() => {});
      if (solvedNow) return true;
    }
  }
  ctx.log(`[验证码] ⚠️ ${maxAttempts} 次尝试均未通过，需人工处理`);
  return true;
}
