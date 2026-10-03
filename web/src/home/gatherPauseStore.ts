/**
 * 受攻击召回后的采集暂停期，模块级快照（仿 gemStatusStore）：
 * 采集子循环是跨挂载长生命周期 IIFE，读暂停状态必须走模块快照而非闭包。
 * 会话级状态，不持久化；切号/开始/停止由 useHomeLoop 调 clearGatherPause 清零。
 */
export interface GatherPauseState {
  /** 暂停截止时间戳（Date.now() 毫秒），未暂停为 null */
  until: number | null;
  /** 发起暂停的账号 id；只有同账号受影响 */
  accountId: string | null;
}

const INITIAL: GatherPauseState = { until: null, accountId: null };

let state: GatherPauseState = INITIAL;

/** 写入暂停期：时长 clamp 到 ≥1 分钟。重复调用以后一次为准。 */
export function setGatherPause(minutes: number, accountId: string): void {
  const m = Math.max(1, Math.round(minutes) || 1);
  state = { until: Date.now() + m * 60_000, accountId };
}

export function getGatherPause(): GatherPauseState {
  return state;
}

/** 该账号当前是否处于暂停期。 */
export function isGatherPaused(accountId: string): boolean {
  return state.until !== null && state.accountId === accountId && Date.now() < state.until;
}

/** 清零（开始/停止运行/切号共用）。 */
export function clearGatherPause(): void {
  state = INITIAL;
}
