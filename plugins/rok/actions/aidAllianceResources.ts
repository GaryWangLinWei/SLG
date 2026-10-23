import { PluginContext } from '../../../core/plugin';
import type { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { ensureInWorld } from '../utils/location';
import { locateByCoord } from '../utils/locateCoord';
import { ocrService } from '../../../core/ocr/OcrService';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import * as path from 'path';
import * as fs from 'fs/promises';

export type ResourceKey = 'food' | 'wood' | 'stone' | 'gold';
export type ResourceCounts = Record<ResourceKey, number>;

/** 资源援助面板各资源的固定处理顺序 */
export const RESOURCE_ORDER: ResourceKey[] = ['food', 'wood', 'stone', 'gold'];

export const RESOURCE_LABEL: Record<ResourceKey, string> = {
  food: '食物',
  wood: '木材',
  stone: '石料',
  gold: '金币',
};

/** 各资源滑动条的 Y 坐标（1600x900 资源援助面板） */
export const RESOURCE_SLIDER_Y: Record<ResourceKey, number> = {
  food: 280,
  wood: 389,
  stone: 495,
  gold: 607,
};

export const SLIDER_X_START = 743;
export const SLIDER_X_END = 1206;

export const AID_TEXT_SEARCH_REGION = { x: 100, y: 500, width: 660, height: 220 }; // 目标城市弹窗的按钮带
/** 匹配中心 → 左按钮（资源援助）中心的偏移：模板含两按钮，中心在两按钮之间，资源援助在其左侧 140px */
export const AID_TAP_OFFSET = { dx: -140, dy: 0 };
export const CLOSE_AID_BUTTON = { x: 1368, y: 103 }; // 关闭援助面板
export const CITY_TAP = { x: 800, y: 450 };          // 屏幕中心，点开目标城市
/** 世界界面右上角出征队列计数 "x/5" 的 OCR 区域（同 gatherGem 的队伍数检测） */
export const QUEUE_COUNT_REGION = { x: 1507, y: 169, width: 55, height: 31 };

const TEMPLATE_DIR = getTemplatesDir();
// 模板用"资源援助+增援"双按钮整区（546×81）：两者同底同形，单按钮模板区分度不足
// （整按钮互比差异仅 ~7%）；双按钮整区同时校验弹窗类型，点错目标时按钮组不同会直接失配
const AID_PAIR_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_yuanzhu_pair.png');
const BTN_YUNSHU_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_yunshu.png');
const YUNSHU_THRESHOLD = 0.7;
const AID_PAIR_THRESHOLD = 0.8;

// 匹配失败时的调试截图目录（仅 dev / SLG_DEBUG_CAPTURE=1 写盘，约定同 readCurrentCoord）
const YUANZHU_DEBUG_DIR = path.join(process.cwd(), 'temp', 'debug', 'yuanzhu');

/** 排障留档：按钮匹配失败那一刻的全宽画面带（覆盖弹窗下半部与按钮带），文件名带置信度 */
async function dumpAidMissShot(ctx: PluginContext, confidence: number): Promise<void> {
  if (!isDebugCaptureEnabled()) return;
  try {
    await fs.mkdir(YUANZHU_DEBUG_DIR, { recursive: true });
    const regionPath = await ctx.captureRegion(0, 430, 1600, 320);
    try {
      const dumpPath = path.join(YUANZHU_DEBUG_DIR, `miss_${Date.now()}_conf${confidence.toFixed(3)}.png`);
      await fs.copyFile(regionPath, dumpPath);
      ctx.log(`  [debug] 匹配失败画面已保存: ${dumpPath}`);
    } finally {
      await fs.unlink(regionPath).catch(() => {});
    }
  } catch { /* 调试留档失败不影响主流程 */ }
}

/** 按固定顺序返回第一个有剩余的资源，全部为 0 返回 null */
export function nextResourceKey(counts: ResourceCounts): ResourceKey | null {
  for (const key of RESOURCE_ORDER) {
    if (counts[key] > 0) return key;
  }
  return null;
}

/** 按固定顺序拼接各资源剩余次数，如 "食物2 木材0 石料1 金币0" */
export function summarizeRemaining(counts: ResourceCounts): string {
  return RESOURCE_ORDER.map(key => `${RESOURCE_LABEL[key]}${counts[key]}`).join(' ');
}

/**
 * 解析 OCR 读出的出征队列计数 "x/y"（容忍杂字符与空格）；无法解析返回 null。
 */
export function parseQueueCount(text: string): { used: number; total: number } | null {
  const m = (text || '').match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  const used = parseInt(m[1], 10);
  const total = parseInt(m[2], 10);
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
  return { used, total };
}

/**
 * 通过 OCR 读出征队列计数 "x/y" 判断是否有空闲队伍（x < y 即有空闲）。
 * 区域坐标与解析逻辑同宝石采集的队伍数检测（gatherGem）。
 * OCR 失败按"有空闲"处理：继续走运输流程，让后续环节暴露问题而不是原地空转。
 */
export async function hasIdleTeam(ctx: PluginContext): Promise<boolean> {
  const regionPath = await ctx.captureRegion(QUEUE_COUNT_REGION.x, QUEUE_COUNT_REGION.y, QUEUE_COUNT_REGION.width, QUEUE_COUNT_REGION.height);
  try {
    const text = await ocrService.readTeamCount(regionPath);
    const counts = parseQueueCount(text);
    if (!counts) {
      ctx.log(`  [OCR] 队伍计数解析失败，原文="${text.trim()}"，按有空闲处理`);
      return true;
    }
    const idle = counts.total - counts.used;
    ctx.log(`  [OCR] 队伍计数 ${counts.used}/${counts.total} → ${idle > 0 ? `空闲 ${idle} 队` : '无空闲'}`);
    return idle > 0;
  } catch (e: any) {
    ctx.log(`  [OCR] 队伍计数读取异常: ${e?.message || e}，按有空闲处理`);
    return true;
  } finally {
    await fs.unlink(regionPath).catch(() => {});
  }
}

/**
 * 联盟资源援助：向目标坐标盟友运输食物/木材/石料/金币。
 * 每种资源按次数循环：等空闲队伍 → 定位目标城市 → 拖滑动条 → 点运输。
 * 返回各资源实际剩余（未完成）次数。
 */
export async function aidAllianceResources(
  ctx: PluginContext,
  config: RokConfig,
  target: { x: number; y: number },
  counts: ResourceCounts
): Promise<ResourceCounts> {
  const remaining: ResourceCounts = { ...counts };

  if (nextResourceKey(remaining) === null) {
    ctx.log('没有需要运输的资源');
    return remaining;
  }

  ctx.log(`=== 联盟资源援助 === 目标 (${target.x}, ${target.y})，${summarizeRemaining(remaining)}`);

  let located = false;

  // 步骤2a：首次等待空闲队伍前确保城外视角（不重置视角）。
  // 游戏重启后可能停在城内视图，队列计数条不可见会让空闲检测一直按"无空闲"轮询。
  await ensureInWorld(ctx, config, { resetView: false });

  while (true) {
    const key = nextResourceKey(remaining);
    if (key === null) break;

    // 步骤1：等空闲队伍，每 10s 一次（ctx.sleep 可被停止打断）
    while (!(await hasIdleTeam(ctx))) {
      ctx.log('没有空闲队伍，10s 后重试');
      await ctx.sleep(10);
    }

    // 步骤3：仅首次坐标定位
    if (!located) {
      await locateByCoord(ctx, target.x, target.y);
      located = true;
    }

    // 步骤4：点屏幕中心弹城市菜单
    await ctx.tap(CITY_TAP.x, CITY_TAP.y);
    await ctx.sleep(1);

    // 步骤5：在弹窗按钮带内找"资源援助+增援"双按钮区，点匹配中心左偏 140px 即资源援助
    let aid = await ctx.findImageWithLocation(AID_PAIR_TEMPLATE, AID_PAIR_THRESHOLD, undefined, undefined, undefined, AID_TEXT_SEARCH_REGION);
    if (!aid.found) {
      await ctx.sleep(1.5); // 慢速模拟器渲染延迟
      aid = await ctx.findImageWithLocation(AID_PAIR_TEMPLATE, AID_PAIR_THRESHOLD, undefined, undefined, undefined, AID_TEXT_SEARCH_REGION);
    }
    if (!aid.found) {
      // 找不到就不盲点、不清次数——弹窗可能没弹出来或目标不是盟友，留给外层循环 30s 后整轮重试
      ctx.log(`❌ 未找到资源援助按钮（目标城市弹窗可能未打开或目标非盟友），最佳置信度 ${aid.confidence.toFixed(3)}（阈值 ${AID_PAIR_THRESHOLD}），结束本轮，剩余: ${summarizeRemaining(remaining)}`);
      await dumpAidMissShot(ctx, aid.confidence);
      return remaining;
    }
    ctx.log(`  找到资源援助按钮组 (${aid.x}, ${aid.y})，confidence=${aid.confidence.toFixed(3)}`);
    await ctx.tap(aid.x + AID_TAP_OFFSET.dx, aid.y + AID_TAP_OFFSET.dy);
    await ctx.sleep(1);

    // 步骤6：拖滑动条到最大（普通分段 swipe 即可）
    await ctx.swipe(SLIDER_X_START, RESOURCE_SLIDER_Y[key], SLIDER_X_END, RESOURCE_SLIDER_Y[key], 600);
    await ctx.sleep(0.5);

    // 步骤7：匹配运输按钮，匹配不到先等 1.5s 重试一次（慢速模拟器渲染延迟）
    let btn = await ctx.findImageWithLocation(BTN_YUNSHU_TEMPLATE, YUNSHU_THRESHOLD);
    if (!btn.found) {
      await ctx.sleep(1.5);
      btn = await ctx.findImageWithLocation(BTN_YUNSHU_TEMPLATE, YUNSHU_THRESHOLD);
    }

    // 步骤8
    if (btn.found) {
      await ctx.tap(btn.x, btn.y);
      remaining[key]--;
      ctx.log(`${RESOURCE_LABEL[key]} 运输成功，剩余 ${remaining[key]} 次`);
      await ctx.sleep(2); // 等出征动画
    } else {
      await ctx.tap(CLOSE_AID_BUTTON.x, CLOSE_AID_BUTTON.y);
      remaining[key] = 0;
      ctx.log(`${RESOURCE_LABEL[key]} 资源不足，剩余次数清零`);
      await ctx.sleep(1);
    }
  }

  ctx.log('=== 资源援助完成 ===');
  return remaining;
}
