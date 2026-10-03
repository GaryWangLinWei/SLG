import { describe, it, expect, beforeEach } from 'vitest';
import {
  getGemStatus,
  setGemStatus,
  subscribeGemStatus,
  unsubscribeGemStatus,
  resetGemStatus,
} from './gemStatusStore';

describe('gemStatusStore', () => {
  beforeEach(() => {
    resetGemStatus();
    unsubscribeGemStatus();
  });

  it('初始快照：无初始数、已采 0、无倒计时', () => {
    expect(getGemStatus()).toEqual({ initialCount: null, collectedCount: 0, restCountdown: '' });
  });

  it('setGemStatus 只合并传入的字段', () => {
    setGemStatus({ initialCount: 100, collectedCount: 0 });
    setGemStatus({ collectedCount: 12 });
    expect(getGemStatus()).toEqual({ initialCount: 100, collectedCount: 12, restCountdown: '' });
  });

  it('订阅后每次 publish 都收到完整快照，返回值可作初始快照', () => {
    const snapshots: ReturnType<typeof getGemStatus>[] = [];
    const initial = subscribeGemStatus((s) => snapshots.push(s));
    expect(initial).toEqual({ initialCount: null, collectedCount: 0, restCountdown: '' });

    setGemStatus({ initialCount: 80 });
    setGemStatus({ collectedCount: 3, restCountdown: '1h 2m 3s' });
    expect(snapshots).toEqual([
      { initialCount: 80, collectedCount: 0, restCountdown: '' },
      { initialCount: 80, collectedCount: 3, restCountdown: '1h 2m 3s' },
    ]);
  });

  it('取消订阅后不再收到更新，但 store 继续更新', () => {
    const snapshots: ReturnType<typeof getGemStatus>[] = [];
    subscribeGemStatus((s) => snapshots.push(s));
    unsubscribeGemStatus();
    setGemStatus({ collectedCount: 7 });
    expect(snapshots).toEqual([]);
    expect(getGemStatus().collectedCount).toBe(7);
  });

  it('监听器抛错不影响 store 更新', () => {
    subscribeGemStatus(() => { throw new Error('unmounted'); });
    expect(() => setGemStatus({ collectedCount: 1 })).not.toThrow();
    expect(getGemStatus().collectedCount).toBe(1);
  });

  it('resetGemStatus 恢复初始快照', () => {
    setGemStatus({ initialCount: 50, collectedCount: 5, restCountdown: '0h 1m 0s' });
    resetGemStatus();
    expect(getGemStatus()).toEqual({ initialCount: null, collectedCount: 0, restCountdown: '' });
  });
});
