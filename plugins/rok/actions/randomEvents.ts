import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { ensureBottomBarState } from '../utils/location';

/**
 * 每个采集间隙插入随机事件的概率（低频）。可调：0 关闭，1 每次都插。
 * 接线点据此判定是否调用 maybePlayRandomEvent。
 */
export const RANDOM_EVENT_CHANCE = 0.1;

/**
 * 随机行为库：玩家在城外在线时会做的一些无意义操作，用于打散固定的采集行指纹。
 *
 * 8 个事件（步骤与坐标由用户给定，全部按 1600×900 设计）：
 *   1. 查看道具  2. 查看统帅  3. 查看邮件  4. 查看执政官资料
 *   5. 查看排行榜  6. 查看击杀积分  7. 查看任务  8. 查看活动
 *
 * 每个事件是自包含的流程：进入 → 若干随机操作 → 退出。底部栏展开/收回复用
 * utils/location 的 ensureBottomBarState（含模板检测，失败不阻断，推进流程）。
 * 失败一律 try/catch 记日志，绝不让随机事件拖垮采集主流程。
 */

// ---------- 工具 ----------

const chance = (p: number): boolean => Math.random() < p;
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

/** 所有「停留/等待 2-5 秒」的统一入口（ctx.sleep 自带拟人抖动） */
async function dwell(ctx: PluginContext): Promise<void> {
  await ctx.sleep(2, 5);
}

/** 展开底部栏（检测失败不阻断，继续后续点击） */
async function expandBar(ctx: PluginContext): Promise<void> {
  const ok = await ensureBottomBarState(ctx, 'expanded');
  if (!ok) ctx.log('  [随机事件] 底部栏展开检测失败，仍继续');
}

/** 收回底部栏（按事件给定的概率调用，见各事件收尾） */
async function collapseBar(ctx: PluginContext): Promise<void> {
  const ok = await ensureBottomBarState(ctx, 'collapsed');
  if (!ok) ctx.log('  [随机事件] 底部栏收回检测失败');
}

interface Rect {
  x1: number; y1: number; x2: number; y2: number;
}
function pointInRect(r: Rect): { x: number; y: number } {
  return { x: r.x1 + Math.random() * (r.x2 - r.x1), y: r.y1 + Math.random() * (r.y2 - r.y1) };
}

/** 在区域内从随机起点做一次随机向上的拟人滑动（终点保持在区域内、起点上方） */
async function humanSwipeUp(ctx: PluginContext, r: Rect): Promise<void> {
  const p = pointInRect(r);
  const rise = Math.random() * (p.y - r.y1);            // 向上 0 ~ (到顶边)
  const tx = r.x1 + Math.random() * (r.x2 - r.x1);
  const ty = p.y - rise;
  await ctx.swipeHuman(p.x, p.y, tx, ty, 350 + Math.random() * 300, { mode: 'fling' });
}

/** 区域内随机一点点击 */
async function tapInRect(ctx: PluginContext, r: Rect): Promise<void> {
  const p = pointInRect(r);
  await ctx.tap(p.x, p.y);
}

// ---------- 坐标表（1600×900） ----------

// 事件 1 查看道具
const ITEM_BTN = { x: 1036, y: 835 };           // 底部栏「道具」
const ITEM_TABS = [
  { x: 532, y: 101 },                           // 道具面板顶部页签（分类 1）
  { x: 806, y: 105 },                           // 页签 2
  { x: 1010, y: 114 },                          // 页签 3
  { x: 1246, y: 108 },                          // 页签 4
];
const ITEM_STAT_BTN = { x: 1519, y: 775 };      // 「统计」按钮
const ITEM_STAT_CLOSE = { x: 1366, y: 107 };    // 关闭统计
const ITEM_CLOSE = { x: 1393, y: 105 };         // 关闭道具面板

// 事件 2 查看统帅
const COMMANDER_BTN = { x: 1290, y: 833 };      // 底部栏「统帅」
const COMMANDER_SLOTS = [
  { x: 93, y: 244 }, { x: 253, y: 232 }, { x: 94, y: 419 },
  { x: 243, y: 396 }, { x: 96, y: 587 }, { x: 235, y: 582 },
];
const COMMANDER_APPEARANCE_BTN = { x: 1443, y: 765 };  // 10% 概率进入外观
const COMMANDER_APPEARANCE_CLOSE = { x: 55, y: 53 };
const COMMANDER_CLOSE = { x: 48, y: 59 };       // 关闭统帅界面

// 事件 3 查看邮件
const MAIL_BTN = { x: 1406, y: 832 };           // 底部栏「邮件」
const MAIL_TABS = [{ x: 532, y: 52 }, { x: 711, y: 58 }];
const MAIL_LIST_REGION: Rect = { x1: 108, y1: 219, x2: 478, y2: 745 };
const MAIL_MAIN_CLOSE = { x: 1534, y: 58 };     // 关闭信件

// 事件 4/5/6 共用的左上执政官入口
const GOVERNOR_ENTRY = { x: 61, y: 58 };

// 事件 4 查看执政官资料
const GOVERNOR_TABS = [{ x: 230, y: 748 }, { x: 694, y: 741 }, { x: 909, y: 746 }];
const GOVERNOR_MORE_CLOSE = { x: 1396, y: 61 }; // 关闭更多信息
const GOVERNOR_CLOSE = { x: 1455, y: 92 };      // 关闭执政官界面

// 事件 5 查看排行榜
const RANK_SUMMARY_BTN = { x: 481, y: 750 };    // 排行榜总览
const RANK_TABS = [
  { x: 269, y: 508 }, { x: 276, y: 254 }, { x: 356, y: 740 },  // 50/25/25
];
const RANK_TAB_CLOSE = { x: 1395, y: 58 };      // 关闭排行榜界面
const RANK_SUMMARY_CLOSE = { x: 1395, y: 63 };  // 关闭排行榜总览

// 事件 6 查看击杀积分
const KILL_POINTS_BTN = { x: 869, y: 306 };
const KILL_CLOSE = { x: 1452, y: 88 };

// 事件 7 查看任务
const QUEST_ENTRY = { x: 49, y: 264 };
const QUEST_ITEM = { x: 141, y: 392 };
const QUEST_CLOSE = { x: 1365, y: 108 };

// 事件 8 查看活动
const EVENT_TEMPLATE = path.join(getTemplatesDir(), 'btn_huodong.png'); // 活动入口模板,位置不固定
const EVENT_SWIPE_REGION: Rect = { x1: 246, y1: 138, x2: 488, y2: 421 };
const EVENT_TAP_REGION: Rect = { x1: 226, y1: 99, x2: 490, y2: 751 };
const EVENT_CLOSE = { x: 1387, y: 56 };

// ---------- 8 个事件 ----------
// 每个 run 执行一个事件，包一层日志前缀；所有异常由 playRandomEvent 兜住。

async function viewItems(ctx: PluginContext): Promise<void> {
  await expandBar(ctx);
  await ctx.tap(ITEM_BTN.x, ITEM_BTN.y);        // 展开底部栏后点「道具」
  await ctx.sleep(1);

  // 5 个分支各 20%：什么都不做 / 点 4 个页签之一，均停留 2-5s
  const r = Math.random();
  if (r < 0.2) {
    await dwell(ctx);
  } else {
    const i = Math.min(Math.floor((r - 0.2) / 0.2), 3);
    await ctx.tap(ITEM_TABS[i].x, ITEM_TABS[i].y);
    await dwell(ctx);
  }

  // 「什么都不做」与「第一个页签」这两种情况（前 40%），再 20% 追加看统计
  if (r < 0.4 && chance(0.2)) {
    await ctx.tap(ITEM_STAT_BTN.x, ITEM_STAT_BTN.y);
    await dwell(ctx);
    await ctx.tap(ITEM_STAT_CLOSE.x, ITEM_STAT_CLOSE.y);
  }

  await ctx.tap(ITEM_CLOSE.x, ITEM_CLOSE.y);    // 关闭道具面板
  if (chance(0.8)) await collapseBar(ctx);      // 80% 收回底部栏
}

async function viewCommander(ctx: PluginContext): Promise<void> {
  await expandBar(ctx);
  await ctx.tap(COMMANDER_BTN.x, COMMANDER_BTN.y);   // 底部栏「统帅」
  await ctx.sleep(1);

  const slot = pick(COMMANDER_SLOTS);
  await ctx.tap(slot.x, slot.y);                // 随机点一个统帅槽位
  await ctx.sleep(1);

  if (chance(0.1)) {                            // 10% 进入外观再退出
    await ctx.tap(COMMANDER_APPEARANCE_BTN.x, COMMANDER_APPEARANCE_BTN.y);
    await dwell(ctx);
    await ctx.tap(COMMANDER_APPEARANCE_CLOSE.x, COMMANDER_APPEARANCE_CLOSE.y);
    await ctx.sleep(0.5);                       // 等外观面板关闭动画结束，避免连续点击踩到转场
  }

  await ctx.tap(COMMANDER_CLOSE.x, COMMANDER_CLOSE.y);  // 关闭统帅界面
  if (chance(0.8)) await collapseBar(ctx);
}

async function viewMail(ctx: PluginContext): Promise<void> {
  await expandBar(ctx);
  await ctx.tap(MAIL_BTN.x, MAIL_BTN.y);        // 底部栏「邮件」
  await ctx.sleep(1);

  const r = Math.random();                      // 50% 什么都不做，25/25% 点两个页签
  if (r >= 0.5) {
    const tab = r < 0.75 ? MAIL_TABS[0] : MAIL_TABS[1];
    await ctx.tap(tab.x, tab.y);
    await ctx.sleep(0.8);
  }

  const swipeCount = Math.floor(Math.random() * 3);   // 0-2 次随机上滑
  for (let i = 0; i < swipeCount; i++) {
    await humanSwipeUp(ctx, MAIL_LIST_REGION);
    await ctx.sleep(0.6);
  }

  await tapInRect(ctx, MAIL_LIST_REGION);       // 区域内随机点一封信
  await dwell(ctx);
  await ctx.tap(MAIL_MAIN_CLOSE.x, MAIL_MAIN_CLOSE.y); // 关闭信件
  await ctx.sleep(0.6);

  if (chance(0.8)) await collapseBar(ctx);
}

async function viewGovernor(ctx: PluginContext): Promise<void> {
  await ctx.tap(GOVERNOR_ENTRY.x, GOVERNOR_ENTRY.y);   // 左上打开执政官界面
  await ctx.sleep(1);

  const tab = pick(GOVERNOR_TABS);
  await ctx.tap(tab.x, tab.y);                  // 随机一个资料页
  await dwell(ctx);
  await ctx.tap(GOVERNOR_MORE_CLOSE.x, GOVERNOR_MORE_CLOSE.y); // 关闭更多信息
  await ctx.sleep(0.5);
  await ctx.tap(GOVERNOR_CLOSE.x, GOVERNOR_CLOSE.y);    // 关闭执政官界面
}

async function viewRanking(ctx: PluginContext): Promise<void> {
  await ctx.tap(GOVERNOR_ENTRY.x, GOVERNOR_ENTRY.y);
  await ctx.sleep(1);
  await ctx.tap(RANK_SUMMARY_BTN.x, RANK_SUMMARY_BTN.y); // 排行榜总览
  await ctx.sleep(1);

  const r = Math.random();                      // 50/25/25 三个排行榜
  const tab = r < 0.5 ? RANK_TABS[0] : r < 0.75 ? RANK_TABS[1] : RANK_TABS[2];
  await ctx.tap(tab.x, tab.y);
  await ctx.sleep(1);

  await ctx.tap(RANK_TAB_CLOSE.x, RANK_TAB_CLOSE.y);    // 关闭排行榜界面
  await ctx.sleep(0.5);
  await ctx.tap(RANK_SUMMARY_CLOSE.x, RANK_SUMMARY_CLOSE.y); // 关闭排行榜总览
  await ctx.sleep(0.5);
  await ctx.tap(GOVERNOR_CLOSE.x, GOVERNOR_CLOSE.y);    // 关闭执政官界面
}

async function viewKillPoints(ctx: PluginContext): Promise<void> {
  await ctx.tap(GOVERNOR_ENTRY.x, GOVERNOR_ENTRY.y);
  await ctx.sleep(1);
  await ctx.tap(KILL_POINTS_BTN.x, KILL_POINTS_BTN.y);  // 查看击杀积分
  await ctx.sleep(1);
  await ctx.tap(KILL_CLOSE.x, KILL_CLOSE.y);    // 关闭执政官界面
}

async function viewQuests(ctx: PluginContext): Promise<void> {
  await ctx.tap(QUEST_ENTRY.x, QUEST_ENTRY.y);  // 打开任务界面
  await ctx.sleep(1);

  if (chance(0.9)) {                            // 90% 点一个任务，10% 什么都不做
    await ctx.tap(QUEST_ITEM.x, QUEST_ITEM.y);
    await dwell(ctx);
  } else {
    await dwell(ctx);
  }

  await ctx.tap(QUEST_CLOSE.x, QUEST_CLOSE.y);  // 关闭任务界面
}

async function viewEvents(ctx: PluginContext): Promise<void> {
  // 活动入口位置不固定:模板识别,识别不到直接放弃本事件
  const tapped = await ctx.tapImage(EVENT_TEMPLATE, 0.85);
  if (!tapped) {
    ctx.log('  [随机事件] 未识别到活动入口按钮,跳过本次');
    return;
  }
  await ctx.sleep(1);

  const swipeCount = 1 + Math.floor(Math.random() * 2);  // 1-2 次上滑
  for (let i = 0; i < swipeCount; i++) {
    await humanSwipeUp(ctx, EVENT_SWIPE_REGION);
    await ctx.sleep(0.6);
  }

  await tapInRect(ctx, EVENT_TAP_REGION);       // 区域内随机点击
  await dwell(ctx);
  await ctx.tap(EVENT_CLOSE.x, EVENT_CLOSE.y);  // 关闭活动界面
}

// ---------- 注册表与入口 ----------

export type RandomEventName =
  | 'view_items' | 'view_commander' | 'view_mail' | 'view_governor'
  | 'view_ranking' | 'view_kill_points' | 'view_quests' | 'view_events';

export type RandomEventDef = {
  title: string;
  run: (ctx: PluginContext) => Promise<void>;
};

export const RANDOM_EVENTS: Record<RandomEventName, RandomEventDef> = {
  view_items:     { title: '查看道具', run: viewItems },
  view_commander: { title: '查看统帅', run: viewCommander },
  view_mail:      { title: '查看邮件', run: viewMail },
  view_governor:  { title: '查看执政官资料', run: viewGovernor },
  view_ranking:   { title: '查看排行榜', run: viewRanking },
  view_kill_points: { title: '查看击杀积分', run: viewKillPoints },
  view_quests:    { title: '查看任务', run: viewQuests },
  view_events:    { title: '查看活动', run: viewEvents },
};

/**
 * 播放指定随机事件。任何异常都被吞掉并记日志，绝不让随机事件崩掉采集主流程。
 */
export async function playRandomEvent(ctx: PluginContext, name: RandomEventName): Promise<void> {
  const def = RANDOM_EVENTS[name];
  ctx.log(`[随机事件] 开始：${def.title}`);
  try {
    await def.run(ctx);
  } catch (e) {
    ctx.log(`[随机事件] ${def.title} 失败（已忽略，继续）：${(e as Error).message ?? e}`);
  }
  ctx.log(`[随机事件] 结束：${def.title}`);
}

/**
 * 等概率随机抽取一个事件并播放。返回播放的事件名；未播放返回 null。
 * 用于在采集的步间插入：`maybePlayRandomEvent(ctx)` 按需调用即可。
 */
export async function maybePlayRandomEvent(ctx: PluginContext): Promise<RandomEventName | null> {
  const names = Object.keys(RANDOM_EVENTS) as RandomEventName[];
  const name = pick(names);
  await playRandomEvent(ctx, name);
  return name;
}