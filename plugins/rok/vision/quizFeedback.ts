import sharp from 'sharp';
import { SlotRegion, SLOT_BOXES } from './quizSlots';

export type QuizFeedback = 'correct' | 'wrong' | 'unknown';

export { SLOT_BOXES } from './quizSlots';

interface AvgColor {
  r: number;
  g: number;
  b: number;
}

async function averageColor(screenshot: Buffer, region: SlotRegion, scale: number): Promise<AvgColor> {
  const { data, info } = await sharp(screenshot)
    .extract({
      left: Math.round(region.x * scale),
      top: Math.round(region.y * scale),
      width: Math.round(region.w * scale),
      height: Math.round(region.h * scale),
    })
    .resize(4, 4, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let r = 0,
    g = 0,
    b = 0;
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) {
    r += data[i * 3];
    g += data[i * 3 + 1];
    b += data[i * 3 + 2];
  }
  return { r: r / n, g: g / n, b: b / n };
}

function classify(c: AvgColor): QuizFeedback {
  if (c.g > 110 && c.g > c.r * 1.5 && c.g > c.b * 1.5) return 'correct';
  if (c.r > 110 && c.r > c.g * 1.8 && c.r > c.b * 1.8) return 'wrong';
  return 'unknown';
}

// 判定依据:答对框底色偏绿(g 远高于 r/b),答错框底色偏红(r 远高于 g/b),未着色时三者接近。
// 整框判不出时,再采槽位左缘竖条判定 —— 答对/答错是整框变色,答对时屏幕中央的奖励弹窗
// 可能遮挡槽位中右部,但左缘通常露出;奖励不存在时左缘也是普通底色,不影响 unknown 判定。
export async function detectFeedback(screenshot: Buffer, slot: SlotRegion, scale: number): Promise<QuizFeedback> {
  const full = classify(await averageColor(screenshot, slot, scale));
  if (full !== 'unknown') return full;
  const leftStrip: SlotRegion = { x: slot.x, y: slot.y + slot.h * 0.25, w: slot.w * 0.18, h: slot.h * 0.5 };
  return classify(await averageColor(screenshot, leftStrip, scale));
}

// 答错时用于读出正确答案所在的绿色槽位
export async function getGreenOptionSlot(screenshot: Buffer, scale: number): Promise<'A' | 'B' | 'C' | 'D' | null> {
  for (const key of ['A', 'B', 'C', 'D'] as const) {
    if ((await detectFeedback(screenshot, SLOT_BOXES[key], scale)) === 'correct') return key;
  }
  return null;
}

// 奖励宝箱固定出现区域(1600×900,宝箱亮绿边框特征),见用户实测截图 2026-09-16
const CHEST_REGION = { x: 710, y: 330, w: 160, h: 120 };

/**
 * 检测奖励宝箱是否出现。宝箱只在答对时弹出,颜色判定全 unknown 时的最终兜底:
 * 统计区域内亮绿像素占比(宝箱边框),普通羊皮纸底色不含这种高饱和亮绿。
 */
export async function detectRewardChest(screenshot: Buffer, scale: number): Promise<boolean> {
  const { data, info } = await sharp(screenshot)
    .extract({
      left: Math.round(CHEST_REGION.x * scale),
      top: Math.round(CHEST_REGION.y * scale),
      width: Math.round(CHEST_REGION.w * scale),
      height: Math.round(CHEST_REGION.h * scale),
    })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let brightGreen = 0;
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    if (g > 140 && g > r * 1.3 && g > b * 1.3) brightGreen++;
  }
  return brightGreen / n > 0.05;
}
