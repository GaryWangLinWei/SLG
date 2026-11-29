/**
 * action → 授权 tier 映射（spec §5.5）。
 *
 * 原则：「入口动作锁能力、内部管线放行」。只有前端 5 个 PRO 功能的入口 action
 * 标为 pro；被基础版空跑循环复用的动作（如 `clear-shared-gem-pool` 每次开始运行
 * 都无条件创建、`read-gem-count`/`read-queue-overview` 被多个循环共用）必须保持 free，
 * 否则基础版会被打断。
 *
 * 未登记的 action 一律视为 free（`requiredTierFor` 的兜底），避免误伤新动作；
 * 但 `actionTiers.test.ts` 的快照断言要求本表键集与 `RiseOfKingdomsPlugin.actions`
 * 的 id 全集完全一致 —— 新增 action 必须先归类，否则测试失败（防 PRO 动作静默漏锁）。
 */
export type ActionTier = 'free' | 'pro';

export const ACTION_TIER: Record<string, ActionTier> = {
  // ===== PRO（7 个入口动作）=====
  'gem-gather': 'pro',
  'gem-gather-focus': 'pro',
  'share-gem': 'pro',
  'gather-shared-gem': 'pro',
  'join-rally': 'pro',
  'attack-barbarian': 'pro',
  'switch-account': 'pro',

  // ===== FREE：采集 / 城建 / 科技 / 训练 =====
  'collect-resources': 'free',
  'upgrade-buildings': 'free',
  'gather-resources': 'free',
  'loop-collect': 'free',
  'loop-upgrade': 'free',
  'research-tech': 'free',
  'research-tech-queue': 'free',
  'train-troops': 'free',
  'produce-equip-material': 'free',

  // ===== FREE：联盟 / 日常 =====
  'help-teammates': 'free',
  'claim-alliance-territory': 'free',
  'claim-tavern-chest': 'free',
  'buy-station-goods': 'free',
  'donate-alliance-tech': 'free',
  'aid-alliance-resources': 'free',
  'send-world-chat': 'free',
  'read-queue-overview': 'free',
  'quiz-master': 'free',

  // ===== FREE：探索 / 山洞 =====
  'explore': 'free',
  'cave-explore': 'free',
  'reset-cave-explore': 'free',

  // ===== FREE：打城寨 / 伤兵 / 随机事件 =====
  'rally-fort': 'free',
  'rally-fort-spiral': 'free',
  'collect-wounded': 'free',
  'silk-road-check': 'free',

  // ===== FREE：分享矿池（每次开始运行都会创建，必须 free）=====
  'read-gem-count': 'free',
  'collect-shared-gem-coords': 'free',
  'clear-shared-gem-pool': 'free',

  // ===== FREE：被攻击检测 / 开盾 / 召回 =====
  'check-attack': 'free',
  'auto-shield': 'free',
  'recall-all-troops': 'free',

  // ===== FREE：生命周期与底部菜单 =====
  'ensure-bottom-bar': 'free',
  'kill-game': 'free',
  'launch-game': 'free',
  'check-game-running': 'free',
  'solve-captcha': 'free',
  'detect-barbarian': 'free',

  // ===== FREE：随机事件手动测试 action（动态注册，共 8 个）=====
  'random-event-view_items': 'free',
  'random-event-view_commander': 'free',
  'random-event-view_mail': 'free',
  'random-event-view_governor': 'free',
  'random-event-view_ranking': 'free',
  'random-event-view_kill_points': 'free',
  'random-event-view_quests': 'free',
  'random-event-view_events': 'free',
};

/** 查询 action 所需 tier；未登记一律 free。 */
export function requiredTierFor(actionId: string): ActionTier {
  return ACTION_TIER[actionId] ?? 'free';
}

/**
 * 在本地后端需要 Pro tier 的 action 被非 pro 许可证调用时抛出。
 * 路由层把它映射为 403 LICENSE_TIER_REQUIRED，远程 WS 入口转成可读错误。
 */
export class LicenseTierRequiredError extends Error {
  readonly actionId: string;

  constructor(actionId: string) {
    super(`该功能需要 Pro 授权: ${actionId}`);
    this.name = 'LicenseTierRequiredError';
    this.actionId = actionId;
    // 编译到 ES5 时 instanceof 仍可靠（target 是 ES2022，这里只是防御）
    Object.setPrototypeOf(this, LicenseTierRequiredError.prototype);
  }
}
