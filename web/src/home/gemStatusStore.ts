/**
 * 宝石采集运行时状态的模块级存储（按 profile 分桶）+ setter 注册槽。
 *
 * 与 useHomeLoop 里 logSetter（日志聚合）同一思路：宝石子循环跨越 Home 的
 * 卸载/重挂载持续运行，不能持有某次挂载的 setState——切页回来后旧实例的
 * setter 全部失效，界面就再也收不到更新（前车之鉴：切号清空初始数后永不恢复）。
 * 约定：组件挂载时 subscribeGemStatus 注册、卸载时 unsubscribeGemStatus；
 * 循环内一律通过 setGemStatus 更新，它会同步写对应 profile 的桶并投递给当前挂载实例。
 *
 * 为什么按 profile（activeConfigName）分桶：自动切号切的是配置方案（游戏内身份），
 * currentAccountId 不变。曾经切号时整体清空 initialCount，导致旧号夜里累计的
 * 已采数被抹掉、新号以当前值当初始（表现为"已采 0/当前值"）。分桶后每个
 * 身份各自记 baseline，切号不清、切回即恢复。键用 profile 名：同一 profile
 * 稳定对应同一身份，改 profile 名视为新身份重新计数。
 */
export interface GemStatusState {
  /** 初始宝石数量，未读到时为 null */
  initialCount: number | null;
  /** 已采集数量，每 5 分钟更新 */
  collectedCount: number;
  /** 休息倒计时，非休息中时为空串 */
  restCountdown: string;
}

const INITIAL_STATE: GemStatusState = { initialCount: null, collectedCount: 0, restCountdown: '' };

const states: Record<string, GemStatusState> = {};
let listener: ((profile: string, s: GemStatusState) => void) | null = null;

/** 当前 profile 的快照；未写入过时返回初始值。组件 useState 初始化时读取。 */
export function getGemStatus(profile: string): GemStatusState {
  return states[profile] ?? INITIAL_STATE;
}

/** 合并写入对应 profile 的一个或多个字段，并投递完整快照给已注册的监听器。 */
export function setGemStatus(profile: string, patch: Partial<GemStatusState>): void {
  states[profile] = { ...getGemStatus(profile), ...patch };
  if (listener) {
    try { listener(profile, states[profile]); } catch { /* 卸载竞态等场景下静默 */ }
  }
}

/** 清单个 profile 的桶（该身份下次采集时重新 readCount 作 baseline）。 */
export function resetGemStatus(profile: string): void {
  delete states[profile];
}

/** 清空所有 profile 的桶（开始/停止运行/重连设备共用）。 */
export function resetAllGemStatus(): void {
  for (const k of Object.keys(states)) delete states[k];
}

/** 挂载时注册监听器；回调收到 (profile, 快照)，由订阅方按当前 profile 过滤。 */
export function subscribeGemStatus(fn: (profile: string, s: GemStatusState) => void): void {
  listener = fn;
}

/** 卸载时取消注册，避免投递到已卸载实例。 */
export function unsubscribeGemStatus(): void {
  listener = null;
}
