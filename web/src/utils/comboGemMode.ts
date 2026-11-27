export interface ComboGemFeatures {
  autoSwitchAccount: boolean;
  switchMode: string;
}

export function isComboGemActive(features: ComboGemFeatures, locked: boolean): boolean {
  return features.autoSwitchAccount && features.switchMode === 'combo-gem' && !locked;
}

/** 组合采集时长相关字段（HomeFeatures 的子集，便于纯函数测试） */
export interface ComboGemTimeUpFeatures {
  switchMode: string;
  autoSwitchAccount: boolean;
  comboGemDurationHours?: number;
  comboGemTimeUpAction?: 'stop' | 'switch-profile';
  comboGemTimeUpProfile?: string;
}

/**
 * 组合采集会话是否已到时。
 * 条件：组合采集激活（调度开 + combo-gem 模式）+ 时长 > 0（0 = 不限制）+ 已到时。
 * @param startedAtMs 会话开始时刻（monotonicNow()，毫秒）
 */
export function shouldFireComboTimeUp(
  features: ComboGemTimeUpFeatures,
  locked: boolean,
  startedAtMs: number,
  nowMs: number
): boolean {
  if (!isComboGemActive(features, locked)) return false;
  const hours = Number(features.comboGemDurationHours) || 0;
  if (hours <= 0) return false;
  return nowMs - startedAtMs >= hours * 3600 * 1000;
}

export type ComboTimeUpDecision =
  | { action: 'stop'; reason?: string }
  | { action: 'switch'; profile: string };

/**
 * 解析到时行为。目标配置 C 可选全部已保存方案（不限轮换名单内的 A/B）；
 * C 未选或方案已删除时降级为完全停止（附原因，供日志）。
 */
export function resolveComboTimeUpAction(
  features: ComboGemTimeUpFeatures,
  allProfileNames: string[]
): ComboTimeUpDecision {
  const profile = (features.comboGemTimeUpProfile || '').trim();
  if (features.comboGemTimeUpAction === 'switch-profile') {
    if (!profile) {
      return { action: 'stop', reason: '未选择目标配置' };
    }
    if (!allProfileNames.includes(profile)) {
      return { action: 'stop', reason: `目标配置 "${profile}" 不存在（可能已删除）` };
    }
    return { action: 'switch', profile };
  }
  return { action: 'stop' };
}
