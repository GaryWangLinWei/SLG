import { describe, it, expect, beforeEach } from 'vitest';
import {
  setGatherPause, getGatherPause, isGatherPaused, clearGatherPause,
} from './gatherPauseStore';

describe('gatherPauseStore', () => {
  beforeEach(() => clearGatherPause());

  it('写入后 isGatherPaused 只对同账号生效', () => {
    setGatherPause(60, 'acc-1');
    expect(isGatherPaused('acc-1')).toBe(true);
    expect(isGatherPaused('acc-2')).toBe(false);
  });

  it('未写入时处于非暂停态', () => {
    expect(getGatherPause().until).toBeNull();
    expect(isGatherPaused('acc-1')).toBe(false);
  });

  it('clearGatherPause 清空', () => {
    setGatherPause(60, 'acc-1');
    clearGatherPause();
    expect(getGatherPause().until).toBeNull();
    expect(isGatherPaused('acc-1')).toBe(false);
  });

  it('时长 ≤0 被 clamp 到 ≥1 分钟', () => {
    setGatherPause(0, 'acc-1');
    setGatherPause(-5, 'acc-1');
    const s = getGatherPause();
    expect(s.until).not.toBeNull();
    // 两次写入都应产生一个未来的截止时间（≥1 分钟窗口内）
    expect(s.until as number).toBeGreaterThan(Date.now());
  });
});
