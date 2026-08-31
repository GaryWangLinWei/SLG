import { describe, it, expect } from 'vitest';
import { formatGemStatus } from './gemStatus';

describe('formatGemStatus', () => {
  it('功能未开启且无休息倒计时时不显示', () => {
    expect(formatGemStatus({ enabled: false, initialCount: 100, collectedCount: 12, restCountdown: '' })).toBe(null);
  });

  it('还没读到初始数量时不显示采集进度', () => {
    expect(formatGemStatus({ enabled: true, initialCount: null, collectedCount: 0, restCountdown: '' })).toBe(null);
  });

  it('开启且已有初始数量时显示采集进度', () => {
    expect(formatGemStatus({ enabled: true, initialCount: 100, collectedCount: 12, restCountdown: '' })).toBe('宝石 已采 12/100');
  });

  it('休息中时追加倒计时', () => {
    expect(formatGemStatus({ enabled: true, initialCount: 100, collectedCount: 12, restCountdown: '3:20' })).toBe('宝石 已采 12/100 · 休息中 3:20');
  });

  it('开关刚关掉但循环还没收尾时仍显示休息倒计时', () => {
    expect(formatGemStatus({ enabled: false, initialCount: null, collectedCount: 0, restCountdown: '3:20' })).toBe('休息中 3:20');
  });

  it('采集数为 0 也要显示，不能当假值省略', () => {
    expect(formatGemStatus({ enabled: true, initialCount: 80, collectedCount: 0, restCountdown: '' })).toBe('宝石 已采 0/80');
  });
});
