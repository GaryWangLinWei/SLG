import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import * as fsp from 'fs/promises';
import sharp from 'sharp';
import { getTemplatesDir } from '../../../core/resourcePath';
import { scoreZhuzhaRing, ZHUZHA_RING_RECT, ZHUZHA_RING_RECT_RAISED, ZhuzhaSlot } from './zhuzhaRing';
import { ensureInCity, ensureInWorld } from './location';
import { detectTeamStates, DetectedState } from './teamStateDetection';

const TEMPLATE_DIR = getTemplatesDir();

/** 驻扎帐篷图标中心 → 头像的偏移（图标在头像右下角） */
export const AVATAR_OFFSET = { dx: -25, dy: -25 };
/** 召回部队按钮（点开队伍信息面板后） */
export const RECALL_BUTTON = { x: 924, y: 570 };

/**
 * 截图并检测第一个（最上方）槽位头像右下角的驻扎蓝环。
 * 自动打野关注的队伍只会出现在第一个槽位，蓝环在该头像右下角是固定位置
 * （ZHUZHA_RING_RECT 那一小条），因此只检测这一个固定区域，不沿列滑动、
 * 也不扫其他槽位——避免误取下方其他队伍驻扎槽而拉错队伍。
 * ONNX 对该形态置信度过低，改用圆环上弧蓝色像素判定，见 utils/zhuzhaRing。
 * 返回命中时其坐标即圆环中心；未命中返回 null。
 */
/**
 * 检测最上方槽位的驻扎状态。
 * raised=true：图像识别模式抬高视野后，右侧队伍列下移，圆环在 (1557,297)；
 * raised=false（默认）：常规视野，圆环在 (1557,265)（校准位）。
 */
export async function detectTopZhuzha(ctx: PluginContext, raised: boolean = false): Promise<ZhuzhaSlot | null> {
  const shot = await ctx.captureRegion(0, 0, 1600, 900);
  try {
    const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const rect = raised ? ZHUZHA_RING_RECT_RAISED : ZHUZHA_RING_RECT;
    const r = scoreZhuzhaRing(data, info.width, 3, rect);
    if (!r.found) return null;
    return {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      ratio: r.ratio,
    };
  } catch {
    return null;
  } finally {
    await fsp.unlink(shot).catch(() => {});
  }
}

/** 末次攻击后：点开最上方驻扎队伍并召回部队 */
/** 召回驻扎部队。raised=true：图像识别模式抬高视野后，圆环在下移位 (1557,297) */
export async function recallTopGarrison(ctx: PluginContext, raised: boolean = false): Promise<boolean> {
  const found = await detectTopZhuzha(ctx, raised);
  if (!found) {
    ctx.log(`  ⚠️ 未在最上方槽位找到驻扎队伍，跳过召回`);
    return false;
  }
  // 蓝环位置加偏移点头像（与发起进攻一致）
  await ctx.tap(
    Math.round(found.x + AVATAR_OFFSET.dx),
    Math.round(found.y + AVATAR_OFFSET.dy)
  );
  await ctx.sleep(1.5);
  ctx.log(`  点击召回部队 (${RECALL_BUTTON.x},${RECALL_BUTTON.y})`);
  await ctx.tap(RECALL_BUTTON.x, RECALL_BUTTON.y);
  await ctx.sleep(1.5);
  return true;
}
