import {
  setGemStatus, getGemStatus, resetGemStatus, resetAllGemStatus,
  subscribeGemStatus, unsubscribeGemStatus,
} from './gemStatusStore';
import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('gemStatusStore（按 profile 分桶）', () => {
  beforeEach(() => {
    resetAllGemStatus();
    unsubscribeGemStatus();
  });

  it('不同 profile 的状态互不可见', () => {
    setGemStatus('pA', { initialCount: 18310, collectedCount: 986 });
    expect(getGemStatus('pA').initialCount).toBe(18310);
    expect(getGemStatus('pB').initialCount).toBeNull();
    expect(getGemStatus('pB').collectedCount).toBe(0);
  });

  it('未写入过的 profile 返回初始快照', () => {
    const s = getGemStatus('none');
    expect(s.initialCount).toBeNull();
    expect(s.collectedCount).toBe(0);
    expect(s.restCountdown).toBe('');
  });

  it('setGemStatus 合并写入，不动其他字段', () => {
    setGemStatus('pA', { initialCount: 100 });
    setGemStatus('pA', { collectedCount: 5 });
    const s = getGemStatus('pA');
    expect(s.initialCount).toBe(100);
    expect(s.collectedCount).toBe(5);
  });

  it('resetGemStatus 只清单个 profile', () => {
    setGemStatus('pA', { initialCount: 1 });
    setGemStatus('pB', { initialCount: 2 });
    resetGemStatus('pA');
    expect(getGemStatus('pA').initialCount).toBeNull();
    expect(getGemStatus('pB').initialCount).toBe(2);
  });

  it('resetAllGemStatus 清空所有 profile', () => {
    setGemStatus('pA', { initialCount: 1 });
    setGemStatus('pB', { restCountdown: '1h 0m 0s' });
    resetAllGemStatus();
    expect(getGemStatus('pA').initialCount).toBeNull();
    expect(getGemStatus('pB').restCountdown).toBe('');
  });

  it('写入时通知监听者，带回写入的 profile 与完整快照', () => {
    const fn = vi.fn();
    subscribeGemStatus(fn);
    setGemStatus('pA', { collectedCount: 7 });
    expect(fn).toHaveBeenCalledWith('pA', expect.objectContaining({ collectedCount: 7 }));
  });

  it('unsubscribeGemStatus 后不再通知', () => {
    const fn = vi.fn();
    subscribeGemStatus(fn);
    unsubscribeGemStatus();
    setGemStatus('pA', { collectedCount: 7 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('监听者抛错不影响 store 写入', () => {
    subscribeGemStatus(vi.fn(() => { throw new Error('boom'); }));
    expect(() => setGemStatus('pA', { collectedCount: 1 })).not.toThrow();
    expect(getGemStatus('pA').collectedCount).toBe(1);
  });
});
