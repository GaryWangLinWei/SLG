import sharp from 'sharp';
import * as path from 'path';
import * as fs from 'fs';
import { ocrService } from '../../../core/ocr/OcrService';

export interface QuizOption {
  key: 'A' | 'B' | 'C' | 'D';
  text: string;
}

export interface QuizScreen {
  question: string;
  options: QuizOption[];
}

// 1600×900 布局(依据样图 plugins/rok/templates/quiz/sample-practice-feedback.png);若截图尺寸不同按比例缩放坐标
export const QUESTION_REGION = { x: 405, y: 215, w: 780, h: 85 }; // 放宽到两行高度:长题干/换行题此前被截断,导致题库查询不命中
// 题号徽章区(红底白字 Q1/Q2…):红色灰度 ~105、白字 >200,亮色掩码可干净分离数字
export const QUESTION_BADGE_REGION = { x: 360, y: 224, w: 60, h: 48 };
const OPTION_REGIONS: Record<QuizOption['key'], { x: number; y: number; w: number; h: number }> = {
  A: { x: 410, y: 380, w: 465, h: 60 },
  B: { x: 945, y: 380, w: 420, h: 60 },
  C: { x: 410, y: 500, w: 465, h: 60 },
  D: { x: 945, y: 500, w: 420, h: 60 },
};

// 字母徽章采样区(徽章在选项区左上角外侧,含字母):与 letter_a/c.png 模板配套
const BADGE_REGIONS = {
  A: { x: 360, y: 388, w: 45, h: 45 },
  C: { x: 360, y: 511, w: 45, h: 45 },
};

/**
 * 判断截图是否为答题面板:裁出 A/C 两个字母徽章采样区,
 * 交给调用方用 letter_a/letter_c 模板做匹配(两个都命中才算面板)。
 * 返回各徽章裁剪图的临时文件路径,由调用方负责清理。
 */
export async function extractQuizBadgeCrops(
  screenshot: Buffer,
  workDir: string,
  scale: number
): Promise<{ a: string; c: string }> {
  const out = async (region: { x: number; y: number; w: number; h: number }, tag: string) => {
    const p = path.join(workDir, `quiz_badge_${tag}_${Date.now()}.png`);
    await sharp(screenshot)
      .extract({
        left: Math.round(region.x * scale),
        top: Math.round(region.y * scale),
        width: Math.round(region.w * scale),
        height: Math.round(region.h * scale),
      })
      .png()
      .toFile(p);
    return p;
  };
  return { a: await out(BADGE_REGIONS.A, 'a'), c: await out(BADGE_REGIONS.C, 'c') };
}

async function cropText(
  screenshot: Buffer,
  region: { x: number; y: number; w: number; h: number },
  out: string,
  scale: number,
  enhanced = false
): Promise<void> {
  const img = sharp(screenshot).extract({
    left: Math.round(region.x * scale),
    top: Math.round(region.y * scale),
    width: Math.round(region.w * scale),
    height: Math.round(region.h * scale),
  });
  // 增强模式:灰度+拉伸对比度+更大倍率,首读为空时用于重试
  if (enhanced) {
    await img
      .grayscale()
      .normalise()
      .resize({ width: Math.round(region.w * scale) * 3, kernel: 'nearest' })
      .png()
      .toFile(out);
    return;
  }
  await img
    .resize({ width: Math.round(region.w * scale) * 2 }) // 放大提高 OCR 命中
    .png()
    .toFile(out);
}

export async function readQuizScreen(screenshot: Buffer, workDir: string): Promise<QuizScreen | null> {
  try {
    const meta = await sharp(screenshot).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    const qPath = path.join(workDir, `quiz_q_${Date.now()}.png`);
    await cropText(screenshot, QUESTION_REGION, qPath, scale);
    const question = (await ocrService.readChineseText(qPath)).replace(/\s/g, '').trim();
    fs.unlinkSync(qPath);
    if (!question) return null;

    const options: QuizOption[] = [];
    const emptyKeys: QuizOption['key'][] = [];
    for (const key of ['A', 'B', 'C', 'D'] as const) {
      const oPath = path.join(workDir, `quiz_${key}_${Date.now()}.png`);
      await cropText(screenshot, OPTION_REGIONS[key], oPath, scale);
      // 选项文本为中文,eng 模型读出乱码,统一用中文模型
      let text = (await ocrService.readChineseText(oPath)).replace(/\s/g, '').trim();
      if (!text) emptyKeys.push(key);
      fs.unlinkSync(oPath);
      options.push({ key, text });
    }
    // 空选项增强重试:对比度/渲染差异导致首读为空时,灰度+对比拉伸+更大倍率再读一次
    for (const key of emptyKeys) {
      const oPath = path.join(workDir, `quiz_retry_${key}_${Date.now()}.png`);
      await cropText(screenshot, OPTION_REGIONS[key], oPath, scale, true);
      const text = (await ocrService.readChineseText(oPath)).replace(/\s/g, '').trim();
      fs.unlinkSync(oPath);
      const slot = options.find((o) => o.key === key)!;
      slot.text = text;
    }
    return { question, options };
  } catch {
    return null;
  }
}
