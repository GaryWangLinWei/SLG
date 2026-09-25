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
const QUESTION_REGION = { x: 405, y: 215, w: 780, h: 85 }; // 放宽到两行高度:长题干/换行题此前被截断,导致题库查询不命中
const OPTION_REGIONS: Record<QuizOption['key'], { x: number; y: number; w: number; h: number }> = {
  A: { x: 410, y: 380, w: 465, h: 60 },
  B: { x: 945, y: 380, w: 420, h: 60 },
  C: { x: 410, y: 500, w: 465, h: 60 },
  D: { x: 945, y: 500, w: 420, h: 60 },
};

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
