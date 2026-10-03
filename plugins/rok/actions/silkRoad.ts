import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { ensureInWorld } from '../utils/location';
import { locateByCoord } from '../utils/locateCoord';
import { readCurrentCoord } from '../utils/readCurrentCoord';
import { getTemplatesDir } from '../../../core/resourcePath';
import * as path from 'path';

// 到达判定阈值（格）。与测试用例的 4.9/5 边界对应。
export const ARRIVE_DISTANCE = 5;

export type SilkRoadDecision = 'follow' | 'wait' | 'march';

/**
 * 丝绸之路单轮决策。纯函数，方便单测。
 * - 活动开启 → follow（跟牛车）
 * - 活动未开启：距出发点 <ARRIVE_DISTANCE → wait；OCR 失败（null）视为超距离；
 *   超距离时若队伍已在前往中 → wait，否则 → march
 * - 出发点未配置 (0,0) 时不出征（坐标搜索 (0,0) 无意义），只等待
 */
export function decideSilkRoadAction(opts: {
  activityOpen: boolean;
  distToStart: number | null;
  goingToStart: boolean;
  startUnset?: boolean;
}): SilkRoadDecision {
  if (opts.activityOpen) return 'follow';
  if (opts.startUnset) return 'wait';
  if (opts.distToStart !== null && opts.distToStart < ARRIVE_DISTANCE) return 'wait';
  if (opts.goingToStart) return 'wait';
  return 'march';
}

const OXCART_ICON_TEMPLATE = path.join(getTemplatesDir(), 'event', 'sichouzhilu', 'icon_niuche.png');
// 丝绸之路活动信息遮挡弹窗（世界地图上），出现时需先点掉。
// 只保留中间黄色菱形（四角透明），避免透明底受周边环境色影响漏检
const COVER_INFO_TEMPLATE = path.join(getTemplatesDir(), 'event', 'sichouzhilu', 'cover_info_diamond.png');
// 世界地图上丝绸之路活动入口按钮（1600×900）
const LOCATE_OXCART_BUTTON = { x: 672, y: 81 };
const SCREEN_CENTER = { x: 800, y: 450 };
const STEP_WAIT_SECONDS = 8;

export interface SilkRoadParams {
  startX: number;
  startY: number;
  /** 队伍是否已在前往出发点途中（由前端子循环按出征后 90s 时限判定） */
  goingToStart: boolean;
}

export interface SilkRoadOutcome {
  activityOpen: boolean;
  /** 本轮是否执行了一次出征 */
  marched: boolean;
}

/**
 * 丝绸之路单轮检测：
 * 先识别 cover_info.png 遮挡信息，有则点掉；
 * 识别到 icon_niuche.png（活动开启）→ 点 (672,81) 定位牛车 → 点屏幕中心跟车 → 等 8s；
 * 识别不到 → OCR 当前坐标判距 → 按决策等待或出征出发点。
 * 每轮结束由调用方（前端子循环）立即发起下一轮，节奏由内部 8s 等待决定。
 */
export async function runSilkRoadCheck(
  ctx: PluginContext,
  config: RokConfig,
  params: SilkRoadParams
): Promise<SilkRoadOutcome> {
  await ensureInWorld(ctx, config, { resetView: false });
  const startUnset = params.startX === 0 && params.startY === 0;

  // 先处理活动信息遮挡弹窗：有点掉后再识别牛车标记。
  // 搜索限定在世界地图右上角活动按钮区域；模板是菱形，× 关闭按钮在其左侧 ~40px
  const COVER_INFO_REGION = { x: 1175, y: 53, width: 67, height: 60 };
  const cover = await ctx.findImageWithLocation(COVER_INFO_TEMPLATE, 0.85, undefined, undefined, undefined, COVER_INFO_REGION);
  if (cover.found) {
    const closeX = cover.x - 40;
    ctx.log(`[丝绸之路] 检测到遮挡信息（置信度 ${cover.confidence.toFixed(3)}），点击关闭 (${closeX},${cover.y})`);
    await ctx.tap(closeX, cover.y);
    await ctx.sleep(1);
  } else {
    ctx.log(`[丝绸之路] 无遮挡信息，best=${cover.confidence.toFixed(3)}`);
  }

  const mark = await ctx.findImageWithLocation(OXCART_ICON_TEMPLATE, 0.85);
  if (mark.found) {
    ctx.log(`[丝绸之路] 活动开启（置信度 ${mark.confidence.toFixed(3)}），定位牛车`);
    await ctx.tap(LOCATE_OXCART_BUTTON.x, LOCATE_OXCART_BUTTON.y);
    await ctx.sleep(1);
    await ctx.tap(SCREEN_CENTER.x, SCREEN_CENTER.y);
    await ctx.sleep(STEP_WAIT_SECONDS);
    return { activityOpen: true, marched: false };
  }

  const cur = startUnset ? null : await readCurrentCoord(ctx);
  const dist = cur ? Math.hypot(cur.x - params.startX, cur.y - params.startY) : null;
  const decision = decideSilkRoadAction({
    activityOpen: false,
    distToStart: dist,
    goingToStart: params.goingToStart,
    startUnset,
  });

  if (decision === 'march') {
    ctx.log(`[丝绸之路] 距出发点 ${dist === null ? '未知(OCR失败)' : dist.toFixed(0)}，前往 (${params.startX},${params.startY})`);
    await locateByCoord(ctx, params.startX, params.startY);
    await ctx.sleep(1);
    await ctx.tap(SCREEN_CENTER.x, SCREEN_CENTER.y);
    await ctx.sleep(2);
    return { activityOpen: false, marched: true };
  }

  const reason = startUnset
    ? '出发点未配置'
    : dist === null
      ? '坐标未确认(OCR失败)'
      : `距出发点 ${dist.toFixed(0)}`;
  ctx.log(`[丝绸之路] 活动未开启，${reason}，等待 ${STEP_WAIT_SECONDS}s`);
  await ctx.sleep(STEP_WAIT_SECONDS);
  return { activityOpen: false, marched: false };
}
