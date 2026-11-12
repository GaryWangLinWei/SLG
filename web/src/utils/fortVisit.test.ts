import {
  FORT_FALLBACK_MS,
  FORT_VISIT_WAIT_MS,
  createFortVisitState,
  detectFortVisitMode,
  expireJoinWait,
  hasFortTeamConflict,
  noteFortVisitAction,
  shouldDeferFallback,
  shouldSwitchAfterAction,
  shouldWaitForJoin,
  syncFortVisitState,
  type FortVisitFeatures,
  type FortVisitLocks,
} from './fortVisit';

const baseFeatures = (over: Partial<FortVisitFeatures> = {}): FortVisitFeatures => ({
  autoSwitchAccount: true,
  switchMode: 'fort-mode',
  autoWorldChat: false,
  autoRallyFort: true,
  rallyFortLevel: 5,
  joinRallyEnabled: true,
  rallyFortTeam: 1,
  joinRallyTeam: 2,
  joinRallyUseDefaultTeam: false,
  ...over,
});

const noLocks: FortVisitLocks = { autoSwitchAccountLocked: false, joinRallyLocked: false };

describe('detectFortVisitMode', () => {
  test('双功能都可用 → dual', () => {
    expect(detectFortVisitMode(baseFeatures(), noLocks)).toBe('dual');
  });

  test('join-rally 被 PRO 锁 → rally-only', () => {
    expect(detectFortVisitMode(baseFeatures(), { ...noLocks, joinRallyLocked: true })).toBe('rally-only');
  });

  test('未勾加入集结 → rally-only', () => {
    expect(detectFortVisitMode(baseFeatures({ joinRallyEnabled: false }), noLocks)).toBe('rally-only');
  });

  test('未勾攻打城寨 → join-only', () => {
    expect(detectFortVisitMode(baseFeatures({ autoRallyFort: false }), noLocks)).toBe('join-only');
  });

  test('城寨等级为 0 → join-only', () => {
    expect(detectFortVisitMode(baseFeatures({ rallyFortLevel: 0 }), noLocks)).toBe('join-only');
  });

  test('自动切号关闭 → off', () => {
    expect(detectFortVisitMode(baseFeatures({ autoSwitchAccount: false }), noLocks)).toBe('off');
  });

  test('自动切号被 PRO 锁 → off', () => {
    expect(detectFortVisitMode(baseFeatures(), { ...noLocks, autoSwitchAccountLocked: true })).toBe('off');
  });

  test.each(['per-round', 'per-time', 'combo-gem'])('非寨子模式 %s → off', (mode) => {
    expect(detectFortVisitMode(baseFeatures({ switchMode: mode }), noLocks)).toBe('off');
  });

  test('worldChat 独占 → off', () => {
    expect(detectFortVisitMode(baseFeatures({ autoWorldChat: true }), noLocks)).toBe('off');
  });

  test('两个功能都关闭 → off', () => {
    expect(detectFortVisitMode(baseFeatures({ autoRallyFort: false, joinRallyEnabled: false }), noLocks)).toBe('off');
  });
});

describe('fort visit 状态创建与重置', () => {
  test('create 初始化全部标记', () => {
    const s = createFortVisitState('A', 'dual', 1000);
    expect(s).toEqual({
      profile: 'A',
      mode: 'dual',
      createdAt: 1000,
      joinAttempted: false,
      joinSucceeded: false,
      rallyAttempted: false,
      rallySucceeded: false,
      joinWaitExpired: false,
      lastActivityAt: null,
    });
  });

  test('同 profile 同 mode → 原状态不变', () => {
    const s = createFortVisitState('A', 'dual', 1000);
    expect(syncFortVisitState(s, 'A', 'dual', 2000)).toBe(s);
  });

  test('profile 变化 → 重置', () => {
    const s = noteFortVisitAction(createFortVisitState('A', 'dual', 1000), 'join-rally', true, 1100);
    const next = syncFortVisitState(s, 'B', 'dual', 2000);
    expect(next.profile).toBe('B');
    expect(next.joinAttempted).toBe(false);
    expect(next.rallyAttempted).toBe(false);
  });

  test('mode 变化 → 重置（运行中改开关）', () => {
    const s = syncFortVisitState(createFortVisitState('A', 'dual', 1000), 'A', 'rally-only', 2000);
    expect(s.mode).toBe('rally-only');
    expect(s.joinAttempted).toBe(false);
    expect(s.rallyAttempted).toBe(false);
    expect(s.createdAt).toBe(2000);
  });
});

describe('noteFortVisitAction + shouldSwitchAfterAction', () => {
  const start = () => createFortVisitState('A', 'dual', 1000);

  test('join 成功：记录尝试与结果，不切号', () => {
    const s = noteFortVisitAction(start(), 'join-rally', true, 1100);
    expect(s.joinAttempted).toBe(true);
    expect(s.joinSucceeded).toBe(true);
    expect(s.lastActivityAt).toBe(1100);
    expect(shouldSwitchAfterAction(s, 'dual', 'join-rally', true)).toBe(false);
  });

  test('join 失败：也算已尝试，不切号', () => {
    const s = noteFortVisitAction(start(), 'join-rally', false, 1100);
    expect(s.joinAttempted).toBe(true);
    expect(s.joinSucceeded).toBe(false);
    expect(shouldSwitchAfterAction(s, 'dual', 'join-rally', false)).toBe(false);
  });

  test('先 join 后 rally 成功 → 切号', () => {
    let s = noteFortVisitAction(start(), 'join-rally', true, 1100);
    s = noteFortVisitAction(s, 'rally-fort', true, 1200);
    expect(s.rallyAttempted).toBe(true);
    expect(s.rallySucceeded).toBe(true);
    expect(shouldSwitchAfterAction(s, 'dual', 'rally-fort', true)).toBe(true);
  });

  test('先 join 后 rally 失败 → 不切号（留在本号重试）', () => {
    let s = noteFortVisitAction(start(), 'join-rally', true, 1100);
    s = noteFortVisitAction(s, 'rally-fort', false, 1200);
    expect(s.rallyAttempted).toBe(true);
    expect(s.rallySucceeded).toBe(false);
    expect(shouldSwitchAfterAction(s, 'dual', 'rally-fort', false)).toBe(false);
  });

  test('join 未尝试、rally 先成功 → 切号', () => {
    const s = noteFortVisitAction(start(), 'rally-fort', true, 1100);
    expect(shouldSwitchAfterAction(s, 'dual', 'rally-fort', true)).toBe(true);
  });

  test('join 未尝试、rally 先失败 → 不切号', () => {
    const s = noteFortVisitAction(start(), 'rally-fort', false, 1100);
    expect(shouldSwitchAfterAction(s, 'dual', 'rally-fort', false)).toBe(false);
  });

  test('rally-only 回退：成功切、失败不切', () => {
    const s = createFortVisitState('A', 'rally-only', 1000);
    expect(shouldSwitchAfterAction(s, 'rally-only', 'rally-fort', true)).toBe(true);
    expect(shouldSwitchAfterAction(s, 'rally-only', 'rally-fort', false)).toBe(false);
    expect(shouldSwitchAfterAction(s, 'rally-only', 'join-rally', true)).toBe(false);
  });

  test('join-only 回退：成败都切', () => {
    const s = createFortVisitState('A', 'join-only', 1000);
    expect(shouldSwitchAfterAction(s, 'join-only', 'join-rally', true)).toBe(true);
    expect(shouldSwitchAfterAction(s, 'join-only', 'join-rally', false)).toBe(true);
  });

  test('off 永不切', () => {
    const s = createFortVisitState('A', 'off', 1000);
    expect(shouldSwitchAfterAction(s, 'off', 'join-rally', true)).toBe(false);
    expect(shouldSwitchAfterAction(s, 'off', 'rally-fort', true)).toBe(false);
  });
});

describe('shouldWaitForJoin / expireJoinWait', () => {
  test('dual 未尝试且未超时 → 等待', () => {
    const s = createFortVisitState('A', 'dual', 1000);
    expect(shouldWaitForJoin(s, 1000 + FORT_VISIT_WAIT_MS - 1)).toBe(true);
  });

  test('到达等待上限 → 不再等待', () => {
    const s = createFortVisitState('A', 'dual', 1000);
    expect(shouldWaitForJoin(s, 1000 + FORT_VISIT_WAIT_MS)).toBe(false);
  });

  test('join 已尝试 → 不再等待', () => {
    const s = noteFortVisitAction(createFortVisitState('A', 'dual', 1000), 'join-rally', false, 1100);
    expect(shouldWaitForJoin(s, 1200)).toBe(false);
  });

  test('超时标记后不再等待（避免每轮重复等）', () => {
    let s = createFortVisitState('A', 'dual', 1000);
    s = expireJoinWait(s);
    expect(s.joinWaitExpired).toBe(true);
    expect(shouldWaitForJoin(s, 2000)).toBe(false);
  });

  test('非 dual 不等待', () => {
    expect(shouldWaitForJoin(createFortVisitState('A', 'rally-only', 1000), 1000)).toBe(false);
    expect(shouldWaitForJoin(createFortVisitState('A', 'join-only', 1000), 1000)).toBe(false);
  });
});

describe('shouldDeferFallback', () => {
  test('dual 且仍在重试 CD 内 → 延后', () => {
    expect(shouldDeferFallback('dual', 5000, 2000)).toBe(true);
  });

  test('已超过重试时间 → 不延后', () => {
    expect(shouldDeferFallback('dual', 5000, 5000)).toBe(false);
    expect(shouldDeferFallback('dual', 5000, 6000)).toBe(false);
  });

  test('非 dual 不延后', () => {
    expect(shouldDeferFallback('rally-only', 5000, 2000)).toBe(false);
  });

  test('没有重试计划（0）不延后', () => {
    expect(shouldDeferFallback('dual', 0, 2000)).toBe(false);
  });

  test('兜底常量存在', () => {
    expect(FORT_FALLBACK_MS).toBe(20 * 60 * 1000);
  });
});

describe('hasFortTeamConflict', () => {
  test('同队伍且未勾系统编队 → 冲突', () => {
    expect(hasFortTeamConflict({ rallyFortTeam: 1, joinRallyTeam: 1, joinRallyUseDefaultTeam: false })).toBe(true);
  });

  test('不同队伍 → 不冲突', () => {
    expect(hasFortTeamConflict({ rallyFortTeam: 1, joinRallyTeam: 2, joinRallyUseDefaultTeam: false })).toBe(false);
  });

  test('勾了系统编队 → 不校验', () => {
    expect(hasFortTeamConflict({ rallyFortTeam: 1, joinRallyTeam: 1, joinRallyUseDefaultTeam: true })).toBe(false);
  });
});
