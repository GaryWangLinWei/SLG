/**
 * 票据签发健康监控（spec §5.2 / §5.8 的签发率告警）。
 *
 * 进程内内存计数，不落库、不新增依赖：
 * - 统计最近 60 分钟内"鉴权成功（activate + heartbeat success）"与"票据签发"的次数；
 * - 若签发为 0 但鉴权成功 > 0 持续 10 分钟，说明私钥未配置/签发逻辑异常，打 ERROR 日志。
 *
 * 只用于运维告警，不参与任何放行判断。
 */

export interface IssuanceHealth {
  authOk: number;
  issued: number;
}

/** 滚动统计窗口：最近 60 分钟 */
export const ISSUANCE_WINDOW_MS = 60 * 60 * 1000;
/** 条件持续 10 分钟才告警 */
export const ISSUANCE_ALERT_AFTER_MS = 10 * 60 * 1000;

export interface IssuanceAlertState {
  /** 条件首次成立的时刻；null 表示当前条件不成立 */
  alertSince: number | null;
  /** 本轮是否已经告警过（避免每分钟重复刷日志） */
  alerted: boolean;
}

export const INITIAL_ALERT_STATE: IssuanceAlertState = { alertSince: null, alerted: false };

/** 统计 timestamps 中落在 (now - windowMs, now] 的条目数（纯函数）。 */
export function countRecent(timestamps: readonly number[], now: number, windowMs: number): number {
  const cutoff = now - windowMs;
  let count = 0;
  for (const ts of timestamps) {
    if (ts > cutoff && ts <= now) count++;
  }
  return count;
}

/** 只保留窗口内的条目，防止数组无限增长（纯函数）。 */
export function pruneRecent(timestamps: readonly number[], now: number, windowMs: number): number[] {
  const cutoff = now - windowMs;
  return timestamps.filter((ts) => ts > cutoff && ts <= now);
}

/**
 * 告警判定（纯函数）：`issued === 0 && authOk > 0` 持续 `alertAfterMs` 才返回 alert=true。
 * 只在首次越过阈值时提醒一次；条件恢复后自动复位。
 */
export function evaluateIssuanceAlert(
  health: IssuanceHealth | null,
  prev: IssuanceAlertState,
  now: number,
  alertAfterMs: number = ISSUANCE_ALERT_AFTER_MS
): { alert: boolean; state: IssuanceAlertState } {
  const condition = !!health && health.authOk > 0 && health.issued === 0;
  if (!condition) {
    return { alert: false, state: INITIAL_ALERT_STATE };
  }
  const alertSince = prev.alertSince ?? now;
  const alert = !prev.alerted && now - alertSince >= alertAfterMs;
  return { alert, state: { alertSince, alerted: prev.alerted || alert } };
}

// ---- 进程内单例状态 ----
let authOkTimestamps: number[] = [];
let issuedTimestamps: number[] = [];
let alertState: IssuanceAlertState = INITIAL_ALERT_STATE;

/** 记录一次鉴权成功（activate/heartbeat success）。 */
export function recordAuthOk(now: number = Date.now()): void {
  authOkTimestamps.push(now);
}

/** 记录一次票据签发成功。 */
export function recordTicketIssued(now: number = Date.now()): void {
  issuedTimestamps.push(now);
}

/**
 * 最近 60 分钟的鉴权成功/签发计数；窗口内没有任何事件时返回 null。
 * 注：只保留窗口内条目，顺带完成裁剪。
 */
export function checkIssuanceHealth(now: number = Date.now()): IssuanceHealth | null {
  authOkTimestamps = pruneRecent(authOkTimestamps, now, ISSUANCE_WINDOW_MS);
  issuedTimestamps = pruneRecent(issuedTimestamps, now, ISSUANCE_WINDOW_MS);
  if (authOkTimestamps.length === 0 && issuedTimestamps.length === 0) return null;
  return { authOk: authOkTimestamps.length, issued: issuedTimestamps.length };
}

/**
 * 供定时器调用：计算窗口计数并（本轮首次越过阈值时）打 ERROR 日志。
 * 返回本次的计数与是否触发了告警，便于上层按需扩展。
 */
export function runIssuanceHealthCheck(now: number = Date.now()): {
  health: IssuanceHealth | null;
  alert: boolean;
} {
  const health = checkIssuanceHealth(now);
  const { alert, state } = evaluateIssuanceAlert(health, alertState, now);
  alertState = state;
  if (alert && health) {
    console.error(`[ticket] ALERT 签发为 0 但鉴权成功 ${health.authOk} 次，请检查私钥/签发逻辑`);
  }
  return { health, alert };
}

/** 仅测试用：重置模块内计数与告警状态。 */
export function __resetIssuanceMonitorForTesting(): void {
  authOkTimestamps = [];
  issuedTimestamps = [];
  alertState = INITIAL_ALERT_STATE;
}
