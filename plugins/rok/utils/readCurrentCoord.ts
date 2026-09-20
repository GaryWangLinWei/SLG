import { PluginContext } from '../../../core/plugin';
import { ocrService } from '../../../core/ocr/OcrService';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import * as fs from 'fs/promises';
import * as path from 'path';
import sharp from 'sharp';
import { parseCoord } from '../actions/gatherGem';

// 记录坐标时的调试截图保存目录（仅 dev / SLG_DEBUG_CAPTURE=1 时写入）
const COORD_DEBUG_DIR = path.join(process.cwd(), 'temp', 'debug', 'zuobiao');

/**
 * OCR 读取世界地图左上角当前坐标。
 * 返回解析后的坐标；无法提取（标签读错且冒号兜底也失败、OCR 异常）返回 null。
 */
export async function readCurrentCoord(ctx: PluginContext): Promise<{ x: number; y: number } | null> {
  // 完整坐标区 "1361服 X:421 Y:750"：(330,9)-(538,45)，服务器编号完整纳入。
  // 开头的"杂音数字"其实就是 1361服 被截断的尾巴——完整纳入后 X:/Y: 锚定提取
  // 会天然跳过 X: 之前的一切。
  const coordRegionPath = await ctx.captureRegion(330, 9, 208, 36);
  // dev 环境把记录坐标时的截图以识别结果命名留档，便于排查 OCR 误读/区域边界
  const saveDebugShot = async (name: string): Promise<void> => {
    if (!isDebugCaptureEnabled()) return;
    try {
      await fs.mkdir(COORD_DEBUG_DIR, { recursive: true });
      const dumpPath = path.join(COORD_DEBUG_DIR, `coord_${name}.png`);
      await fs.copyFile(coordRegionPath, dumpPath);
      ctx.log(`  [debug] 坐标截图已保存: ${dumpPath}`);
    } catch { /* 调试留档失败不影响主流程 */ }
  };
  // 区域只有 32px 高，白字小字 tesseract 易把 7→T、4→A 还丢数字；放大 3 倍再 OCR
  const ocrPath = coordRegionPath + '.ocr.png';
  await sharp(coordRegionPath).resize({ width: 600, kernel: 'lanczos3' }).toFile(ocrPath);
  try {
    try {
      // 完整文本（含 1361服 前缀）。优先 X/Y 锚定提取（\D* 兼容无空格紧凑格式）；
      // OCR 常把 X/Y 字母本身读错（服→AR、X→%），此时锚定失效，改用"冒号+数字"
      // 组提取（服务器编号 1361 无冒号、不会被误收），取最后两组为 X、Y。
      const coordText = await ocrService.readText(ocrPath);
      const labelMatch = coordText.match(/x\s*[:：]?\s*(\d+)\D*y\s*[:：]?\s*(\d+)/i);
      let cleanText: string | null = null;
      if (labelMatch) {
        cleanText = `X:${labelMatch[1]} Y:${labelMatch[2]}`;
      } else {
        const groups = [...coordText.matchAll(/[:：]\s*(\d+)/g)].map(m => m[1]);
        if (groups.length >= 2) {
          cleanText = `X:${groups[groups.length - 2]} Y:${groups[groups.length - 1]}`;
          ctx.log(`  [坐标] 标签字母读错，改用冒号数字组提取: ${cleanText}（readText="${coordText}"）`);
        }
      }
      if (!cleanText) {
        // 两种提取都失败——宁可返回 null 由调用方兜底，也不返回被服务器编号污染的垃圾坐标。
        ctx.log(`  ⚠️ [坐标] 无法提取坐标（readText="${coordText}"）`);
        await saveDebugShot(`nolabel_${Date.now()}`);
        return null;
      }
      const coordDigits = parseCoord(cleanText);
      if (!coordDigits) return null;
      // cleanText 已规范为 "X:数字 Y:数字"，直接切分为坐标对象
      const m = cleanText.match(/X:(\d+) Y:(\d+)/);
      if (!m) return null;
      const curCoord = { x: parseInt(m[1], 10), y: parseInt(m[2], 10) };
      await saveDebugShot(cleanText);
      return curCoord;
    } catch (e) {
      ctx.log(`  ⚠️ 坐标 OCR 失败: ${(e as Error).message}`);
      await saveDebugShot(`ocr_fail_${Date.now()}`);
      return null;
    }
  } finally {
    await fs.unlink(coordRegionPath).catch(() => {});
    await fs.unlink(ocrPath).catch(() => {});
  }
}
