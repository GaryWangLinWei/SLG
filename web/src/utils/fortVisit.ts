/**
 * 寨子模式双角色（两个号都能开、都能进）的访问状态机。
 *
 * 纯函数，不依赖 React / 定时器，供 useHomeLoop 的 fort-mode 调度使用。
 * 一轮访问（切号到某 profile 到再次切走）内的语义：
 *  - 先进后开：先尝试 join-rally（无论成功失败都算已尝试），再尝试 rally-fort；
 *  - join 完成本身不切号；
 *  - rally 成功才切号；rally 失败留在本号按 CD 重试；
 *  - join 若在等待上限内没有完成，rally 仍继续（best-effort）。
 */

export type FortVisitMode = 'off' | 'rally-only' | 'join-only' | 'dual';
export type FortVisitSource = 'join-rally' | 'rally-fort';

/** 双角色下 rally 等待 join 的最长时间：超过则直接开自己的集结 */
export const FORT_VISIT_WAIT_MS = 3 * 60 * 1000;
/** 寨子模式兜底（长时间无动作时强制切号）的默认时长 */
export const FORT_FALLBACK_MS = 20 * 60 * 1000;

export interface FortVisitFeatures {
  autoSwitchAccount: boolean;
  switchMode: string;
  autoWorldChat: boolean;
  autoRallyFort: boolean;
  rallyFortLevel: number;
  joinRallyEnabled: boolean;
  rallyFortTeam: number;
  joinRallyTeam: number;
  joinRallyUseDefaultTeam: boolean;
}

export interface FortVisitLocks {
  autoSwitchAccountLocked: boolean;
  joinRallyLocked: boolean;
}

export interface FortVisitState {
  profile: string;
  mode: FortVisitMode;
  createdAt: number;
  joinAttempted: boolean;
  joinSucceeded: boolean;
  rallyAttempted: boolean;
  rallySucceeded: boolean;
  /** 等待 join 已超时：后续轮次不再重复等待 */
  joinWaitExpired: boolean;
  lastActivityAt: number | null;
}

export function detectFortVisitMode(f: FortVisitFeatures, locks: FortVisitLocks): FortVisitMode {
  if (!f.autoSwitchAccount || locks.autoSwitchAccountLocked) return 'off';
  if (f.switchMode !== 'fort-mode' || f.autoWorldChat) return 'off';
  const rally = f.autoRallyFort && f.rallyFortLevel > 0;
  const join = f.joinRallyEnabled && !locks.joinRallyLocked;
  if (rally && join) return 'dual';
  if (rally) return 'rally-only';
  if (join) return 'join-only';
  return 'off';
}

export function createFortVisitState(profile: string, mode: FortVisitMode, now: number): FortVisitState {
  return {
    profile,
    mode,
    createdAt: now,
    joinAttempted: false,
    joinSucceeded: false,
    rallyAttempted: false,
    rallySucceeded: false,
    joinWaitExpired: false,
    lastActivityAt: null,
  };
}

/** profile 或 mode 变化时重建状态；否则原样返回（保持引用）。 */
export function syncFortVisitState(
  state: FortVisitState,
  profile: string,
  mode: FortVisitMode,
  now: number,
): FortVisitState {
  if (state.profile === profile && state.mode === mode) return state;
  return createFortVisitState(profile, mode, now);
}

/** 记录一次 join/rally 结果；返回新对象，不改入参。 */
export function noteFortVisitAction(
  state: FortVisitState,
  source: FortVisitSource,
  isSuccess: boolean,
  now: number,
): FortVisitState {
  const next: FortVisitState = { ...state, lastActivityAt: now };
  if (source === 'join-rally') {
    next.joinAttempted = true;
    next.joinSucceeded = isSuccess;
  } else {
    next.rallyAttempted = true;
    next.rallySucceeded = isSuccess;
  }
  return next;
}

export function expireJoinWait(state: FortVisitState): FortVisitState {
  if (state.joinWaitExpired) return state;
  return { ...state, joinWaitExpired: true };
}

/**
 * 当前动作完成后是否应立即切号。
 * dual：只有 rally 成功才切；join 完成不切；rally 失败留在本号重试。
 * 单功能模式保持原有行为。
 */
export function shouldSwitchAfterAction(
  _state: FortVisitState,
  mode: FortVisitMode,
  source: FortVisitSource,
  isSuccess: boolean,
): boolean {
  if (mode === 'dual') return source === 'rally-fort' && isSuccess;
  if (mode === 'rally-only') return source === 'rally-fort' && isSuccess;
  if (mode === 'join-only') return source === 'join-rally';
  return false;
}

/** dual 下 rally 是否需要继续等待 join 完成（不持锁、不消耗 CD）。 */
export function shouldWaitForJoin(
  state: FortVisitState,
  now: number,
  waitMs: number = FORT_VISIT_WAIT_MS,
): boolean {
  if (state.mode !== 'dual') return false;
  if (state.joinAttempted || state.joinWaitExpired) return false;
  return now < state.createdAt + waitMs;
}

/** 兜底定时器是否应延后：dual 且处于 rally 重试 CD 内时，不强制切号。 */
export function shouldDeferFallback(mode: FortVisitMode, retryUntil: number, now: number): boolean {
  if (mode !== 'dual') return false;
  return retryUntil > 0 && now < retryUntil;
}

/** 双角色下开集结与入集结使用同一队伍（且未用系统编队）会造成互相 team_busy。 */
export function hasFortTeamConflict(f: {
  rallyFortTeam: number;
  joinRallyTeam: number;
  joinRallyUseDefaultTeam: boolean;
}): boolean {
  if (f.joinRallyUseDefaultTeam) return false;
  return f.rallyFortTeam === f.joinRallyTeam;
}
