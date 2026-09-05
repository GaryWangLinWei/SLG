import { PluginContext } from '../../../core/plugin/PluginContext';

/**
 * 随机事件库：纯只读的 UI 操作，用于在采集流程步骤之间插入，打乱行为序列的规律性。
 *
 * 每个操作的模式都是：点图标 → 等 1-2s → 点返回/关闭。
 * 不改变任何游戏状态（不领取、不使用、不确认）。
 *
 * 坐标基于 1600×900 分辨率，需要根据实际布局调整。
 * 所有 tap 走 ctx.tap（AdbDevice 自带 ±7px 坐标抖动）。
 */

// ── UI 元素坐标（世界地图视角下，需根据实际布局调整） ──
const UI = {
  /** 底部栏 */
  mail:        { x: 130,  y: 835 },   // 邮件
  ranking:     { x: 250,  y: 835 },   // 排行榜
  alliance:    { x: 1164, y: 835 },   // 联盟（已确认）
  inventory:   { x: 1300, y: 835 },   // 背包
  hero:        { x: 1400, y: 835 },   // 英雄
  event:       { x: 1500, y: 835 },   // 活动
  /** 返回按钮（各页面通用） */
  back:        { x: 60,   y: 60 },    // 左上角返回
  close:       { x: 1392, y: 56 },    // 右上角关闭（联盟页等用这个）
};

interface IdleAction {
  name: string;
  run: (ctx: PluginContext) => Promise<void>;
}

/** 打开一个页面 → 看一眼 → 返回 */
async function openAndReturn(
  ctx: PluginContext,
  label: string,
  openAt: { x: number; y: number },
  closeAt: { x: number; y: number },
): Promise<void> {
  ctx.log(`  [闲聊] ${label}`);
  await ctx.tap(openAt.x, openAt.y);
  await ctx.sleep(1 + Math.random() * 1.5);
  await ctx.tap(closeAt.x, closeAt.y);
  await ctx.sleep(0.5 + Math.random() * 0.5);
}

const ACTIONS: IdleAction[] = [
  {
    name: '查看邮件',
    run: (ctx) => openAndReturn(ctx, '查看邮件', UI.mail, UI.back),
  },
  {
    name: '查看排行榜',
    run: (ctx) => openAndReturn(ctx, '查看排行榜', UI.ranking, UI.back),
  },
  {
    name: '查看联盟信息',
    run: (ctx) => openAndReturn(ctx, '查看联盟信息', UI.alliance, UI.close),
  },
  {
    name: '查看背包',
    run: (ctx) => openAndReturn(ctx, '查看背包', UI.inventory, UI.back),
  },
  {
    name: '查看英雄',
    run: (ctx) => openAndReturn(ctx, '查看英雄', UI.hero, UI.back),
  },
  {
    name: '查看活动',
    run: (ctx) => openAndReturn(ctx, '查看活动', UI.event, UI.back),
  },
  {
    name: '滑动地图',
    run: async (ctx) => {
      ctx.log('  [闲聊] 滑动地图');
      const dx = (Math.random() * 2 - 1) * 200;
      const dy = (Math.random() * 2 - 1) * 120;
      const cx = 800 + Math.round((Math.random() * 2 - 1) * 100);
      const cy = 450 + Math.round((Math.random() * 2 - 1) * 60);
      await ctx.swipe(cx, cy, cx + dx, cy + dy, 500);
      await ctx.sleep(0.8 + Math.random() * 0.7);
    },
  },
  {
    name: '缩放地图',
    run: async (ctx) => {
      ctx.log('  [闲聊] 缩放地图');
      // 捏合缩小（两指从近到远）
      await ctx.pinch(750, 420, 850, 480, 650, 380, 950, 520, 500);
      await ctx.sleep(0.8 + Math.random() * 0.5);
      // 恢复（两指从远到近）
      await ctx.pinch(650, 380, 950, 520, 750, 420, 850, 480, 500);
      await ctx.sleep(0.5 + Math.random() * 0.5);
    },
  },
];

let lastActionIndex = -1;

/**
 * 以一定概率插入 0-2 个随机只读操作。
 *
 * 调用时机：采集流程的步骤间隙。
 * 概率分布：60% 插 1 个，25% 插 2 个，15% 不插。
 * 不连续两次选同一个操作。
 */
export async function maybeInsertIdleAction(ctx: PluginContext): Promise<void> {
  const roll = Math.random();
  let count: number;
  if (roll < 0.15) count = 0;
  else if (roll < 0.75) count = 1;
  else count = 2;

  for (let i = 0; i < count; i++) {
    // 不连续选同一个
    let idx = Math.floor(Math.random() * ACTIONS.length);
    if (idx === lastActionIndex) {
      idx = (idx + 1) % ACTIONS.length;
    }
    lastActionIndex = idx;
    await ACTIONS[idx].run(ctx);
    if (i < count - 1) {
      await ctx.sleep(0.5 + Math.random() * 1.5);
    }
  }
}
