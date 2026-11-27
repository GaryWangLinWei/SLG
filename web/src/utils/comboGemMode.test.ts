import {
  shouldFireComboTimeUp,
  resolveComboTimeUpAction,
} from './comboGemMode';

const HOUR_MS = 3600 * 1000;

const base = {
  switchMode: 'combo-gem',
  autoSwitchAccount: true,
  comboGemDurationHours: 4,
};

describe('shouldFireComboTimeUp', () => {
  it('到时（超过时长）返回 true', () => {
    expect(shouldFireComboTimeUp(base, false, 0, 4 * HOUR_MS + 1)).toBe(true);
  });

  it('未到时返回 false', () => {
    expect(shouldFireComboTimeUp(base, false, 0, 4 * HOUR_MS - 1)).toBe(false);
    expect(shouldFireComboTimeUp(base, false, 0, 4 * HOUR_MS)).toBe(true); // 恰好到时算到
  });

  it('时长为 0（不限制）永不到时', () => {
    expect(shouldFireComboTimeUp({ ...base, comboGemDurationHours: 0 }, false, 0, 100 * HOUR_MS)).toBe(false);
    expect(shouldFireComboTimeUp({ ...base, comboGemDurationHours: undefined }, false, 0, 100 * HOUR_MS)).toBe(false);
  });

  it('组合采集未激活（调度关/非 combo 模式/锁定）不到时', () => {
    const t = 5 * HOUR_MS;
    expect(shouldFireComboTimeUp({ ...base, autoSwitchAccount: false }, false, 0, t)).toBe(false);
    expect(shouldFireComboTimeUp({ ...base, switchMode: 'per-round' }, false, 0, t)).toBe(false);
    expect(shouldFireComboTimeUp(base, true, 0, t)).toBe(false);
  });
});

describe('resolveComboTimeUpAction', () => {
  const profiles = ['A', 'B', 'C'];

  it('完全停止（默认）', () => {
    expect(resolveComboTimeUpAction({ ...base, comboGemTimeUpAction: 'stop' }, profiles))
      .toEqual({ action: 'stop' });
    expect(resolveComboTimeUpAction({ ...base }, profiles)).toEqual({ action: 'stop' });
  });

  it('切换配置：目标合法返回 switch', () => {
    expect(resolveComboTimeUpAction({ ...base, comboGemTimeUpAction: 'switch-profile', comboGemTimeUpProfile: 'C' }, profiles))
      .toEqual({ action: 'switch', profile: 'C' });
  });

  it('目标未选降级为停止', () => {
    const d = resolveComboTimeUpAction({ ...base, comboGemTimeUpAction: 'switch-profile', comboGemTimeUpProfile: '' }, profiles);
    expect(d).toEqual({ action: 'stop', reason: '未选择目标配置' });
  });

  it('目标已删除降级为停止', () => {
    const d = resolveComboTimeUpAction({ ...base, comboGemTimeUpAction: 'switch-profile', comboGemTimeUpProfile: 'X' }, profiles);
    expect(d.action).toBe('stop');
    expect((d as any).reason).toContain('不存在');
  });
});
