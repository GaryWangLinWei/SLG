/**
 * 宝石采集运行时状态的模块级存储 + setter 注册槽。
 *
 * 与 useHomeLoop 里 logSetter（日志聚合）同一思路：宝石子循环跨越 Home 的
 * 卸载/重挂载持续运行，不能持有某次挂载的 setState——切页回来后旧实例的
 * setter 全部失效，界面就再也收不到更新（前车之鉴：切号清空初始数后永不恢复）。
 * 约定：组件挂载时 subscribeGemStatus 注册、卸载时 unsubscribeGemStatus；
 * 循环内一律通过 setGemStatus 更新，它会同步写模块快照并投递给当前挂载实例。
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

let state: GemStatusState = INITIAL_STATE;
let listener: ((s: GemStatusState) => void) | null = null;

/** 当前快照；组件 useState 初始化时读取，保证切页回来能恢复显示。 */
export function getGemStatus(): GemStatusState {
  return state;
}

/** 合并写入一个字段或多个字段，并投递完整快照给已注册的监听器。 */
export function setGemStatus(patch: Partial<GemStatusState>): void {
  state = { ...state, ...patch };
  if (listener) {
    try { listener(state); } catch { /* 卸载竞态等场景下静默 */ }
  }
}

/** 挂载时注册监听器；返回当前快照供调用方直接初始化 state。 */
export function subscribeGemStatus(fn: (s: GemStatusState) => void): GemStatusState {
  listener = fn;
  return state;
}

/** 卸载时取消注册，避免投递到已卸载实例。 */
export function unsubscribeGemStatus(): void {
  listener = null;
}

/** 清空回初始快照（开始运行 / 停止 / 切号重置共用）。 */
export function resetGemStatus(): void {
  state = INITIAL_STATE;
}
