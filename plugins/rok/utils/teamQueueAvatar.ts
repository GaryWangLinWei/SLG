import * as path from 'path';
import * as fsp from 'fs/promises';
import * as os from 'os';
import sharp from 'sharp';
import { PluginContext } from '../../../core/plugin';
import { Vision } from '../../../core/vision/Vision';

/**
 * 队伍头像指纹：队伍派出后，其统领头像出现在顶部行军队列条；
 * 队伍回城后图标消失。用派出成功时截取的队列图标脸部区域做模板匹配，
 * 即可在不打开任何面板的情况下判断该队伍是否仍在外。
 *
 * 实测数据（1600×900）：正例（行军/集结/返程徽章变化）conf 0.897~1.0，
 * 其他统领图标 conf 0.0，阈值取 0.7 两侧余量充足。
 */

/** 顶部行军队列条（1600×900 屏幕坐标） */
export const QUEUE_STRIP_REGION = { x: 1470, y: 180, width: 130, height: 520 };

/** 队列图标槽位：图标1 左上 (1500,217)，纵向间距约 97（条带内相对坐标） */
export const ICON_SLOTS = [217, 314, 411, 508, 605].map(top => ({
  left: 1500 - QUEUE_STRIP_REGION.x,
  top: top - QUEUE_STRIP_REGION.y,
  width: 72,
  height: 70,
}));

/** 脸部区域在图标内的偏移与尺寸（实测该区域跨徽章状态/光照稳定） */
export const FACE_OFFSET = { x: 8, y: 7 };
export const FACE_SIZE = 56;

/** 队伍仍在外的判定阈值 */
const BUSY_THRESHOLD = 0.7;
/** 槽位与派出前画面匹配低于此值 → 视为新出现的图标 */
const NEW_ICON_CONF_MAX = 0.7;

/** 队伍行军状态：由队列图标右下角徽章颜色区分 */
export type TeamQueueState = 'march_or_rally' | 'returning' | 'unknown';

/**
 * 徽章区域，相对"脸部模板匹配 rect"的偏移与尺寸（比例形式，兼容图标放大态）。
 * rect 是图标脸部 56×56 的匹配位置；脸在图标内偏移 (8,7)、图标 72×70、
 * 徽章中心在图标内约 (55,53) → 相对 rect 左上 = (29,28)，区域 36×36 全包徽章。
 */
const BADGE_REL = { x: 0.52, y: 0.5, size: 0.64 };
/**
 * 徽章颜色分类阈值（在彩色像素内归一化，避免红披风/地图背景稀释）。
 * 实测（0.64 区域）：返程橙占彩色像素 52~70%，蓝旗 77%，绿脚印 75%，红叉 ~98%；
 * 无徽章/干扰基线的橙占比 ~2%。
 */
const BADGE_SHARE_THRESHOLD = 0.4;
/** 彩色像素占区域总面积低于此值 → 没采到徽章信息 */
const BADGE_COLORED_MIN = 0.05;

const vision = new Vision();

export function avatarPathFor(accountId: string | number, team: number): string {
  return path.join(os.homedir(), '.slg-automation', 'avatars', `${accountId}_team${team}.png`);
}

/** 截取顶部行军队列条，返回临时文件路径（调用方负责清理） */
export async function captureQueueStrip(ctx: PluginContext): Promise<string> {
  return ctx.captureRegion(
    QUEUE_STRIP_REGION.x, QUEUE_STRIP_REGION.y,
    QUEUE_STRIP_REGION.width, QUEUE_STRIP_REGION.height,
  );
}

/**
 * 按徽章颜色分类队伍状态：橙箭头=返程，蓝旗/绿脚印/红叉(攻击)=行军或交战中。
 * faceRect 为"脸部模板"在 stripPath 图片内的匹配位置（56×56）。
 */
export async function classifyBadgeState(stripPath: string, faceRect: { x: number; y: number; width: number; height: number }): Promise<TeamQueueState> {
  const size = Math.round(faceRect.width * BADGE_REL.size);
  const { data, info } = await sharp(stripPath)
    .extract({
      left: Math.round(faceRect.x + faceRect.width * BADGE_REL.x),
      top: Math.round(faceRect.y + faceRect.height * BADGE_REL.y),
      width: size,
      height: size,
    })
    .raw().toBuffer({ resolveWithObject: true });
  let orange = 0, blue = 0, green = 0, red = 0, total = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    total++;
    if (r > 180 && g > 90 && g < 190 && b < 110 && r - b > 100) orange++;
    else if (b > 140 && b - r > 60) blue++;
    else if (g > 130 && g - r > 50 && g - b > 50) green++;
    else if (r > 170 && g < 90 && b < 90) red++;
  }
  // 按彩色像素归一化：总占比会被红披风/地图背景稀释（城内放大态橙仅 13% 总占比）
  const colored = orange + blue + green + red;
  if (colored / total < BADGE_COLORED_MIN) return 'unknown';
  if (orange / colored > BADGE_SHARE_THRESHOLD) return 'returning';
  if (blue / colored > BADGE_SHARE_THRESHOLD || green / colored > BADGE_SHARE_THRESHOLD || red / colored > BADGE_SHARE_THRESHOLD) return 'march_or_rally';
  return 'unknown';
}

/**
 * 判断队伍是否仍在外，并识别状态（返程/行军集结）。
 * 无存档时返回 { busy: false }（放行，不影响首次流程）。
 */
export async function checkTeamStatusInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<{ busy: boolean; state: TeamQueueState }> {
  const tpl = avatarPathFor(accountId, team);
  try {
    await fsp.access(tpl);
  } catch {
    return { busy: false, state: 'unknown' }; // 无存档，放行
  }
  const r = await vision.findImage(stripPath, tpl, BUSY_THRESHOLD, [0.9, 1.0, 1.1]);
  if (!r.found) {
    ctx.log(`  [预检] 队伍${team} 头像匹配 conf=${r.confidence.toFixed(3)} → 队伍空闲`);
    return { busy: false, state: 'unknown' };
  }
  let state: TeamQueueState = 'unknown';
  try {
    state = await classifyBadgeState(stripPath, r.rect);
  } catch { /* 徽章分类失败不阻塞，按 unknown 处理 */ }
  ctx.log(`  [预检] 队伍${team} 头像匹配 conf=${r.confidence.toFixed(3)} → 队伍仍在外 (${state})`);
  return { busy: true, state };
}

/**
 * 判断队伍是否仍在外：队列条中匹配已存档的头像模板。
 * 无存档时返回 false（放行，不影响首次流程）。
 */
export async function checkTeamBusyInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<boolean> {
  return (await checkTeamStatusInStrip(ctx, stripPath, accountId, team)).busy;
}

/**
 * 从"派出前/派出后"两张队列条中找出新出现的图标槽位：
 * 对每个槽位裁出图标，与派出前整条匹配——新图标在旧画面里找不到，置信度最低。
 * 无新增（或找不到低置信槽位）返回 null。
 */
export async function detectNewIconSlot(afterPath: string, beforePath: string): Promise<number | null> {
  let bestSlot = -1;
  let bestConf = 1;
  for (let i = 0; i < ICON_SLOTS.length; i++) {
    const s = ICON_SLOTS[i];
    const cand = path.join(path.dirname(afterPath), `slot_${i}_${Date.now()}.png`);
    await sharp(afterPath).extract({ left: s.left, top: s.top, width: s.width, height: s.height }).toFile(cand);
    try {
      const r = await vision.findImage(beforePath, cand, 0, [1.0]);
      if (r.confidence < bestConf) {
        bestConf = r.confidence;
        bestSlot = i;
      }
    } finally {
      await fsp.unlink(cand).catch(() => {});
    }
  }
  return bestSlot >= 0 && bestConf < NEW_ICON_CONF_MAX ? bestSlot : null;
}

/**
 * 派出成功后留档队伍头像：对比派出前后的队列条找新图标，
 * 截其脸部区域存到 ~/.slg-automation/avatars/{accountId}_team{team}.png。
 */
export async function captureTeamAvatar(
  ctx: PluginContext,
  accountId: string | number,
  team: number,
  beforeStripPath: string,
): Promise<boolean> {
  await ctx.sleep(2); // 等队列图标出现
  const afterPath = await captureQueueStrip(ctx);
  try {
    const slot = await detectNewIconSlot(afterPath, beforeStripPath);
    if (slot === null) {
      ctx.log(`  [留档] 未检测到新队列图标，跳过头像留档`);
      return false;
    }
    const s = ICON_SLOTS[slot];
    const dest = avatarPathFor(accountId, team);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(afterPath)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
    ctx.log(`  [留档] 队伍${team} 头像已保存 (槽位${slot + 1})`);
    return true;
  } finally {
    await fsp.unlink(afterPath).catch(() => {});
  }
}
