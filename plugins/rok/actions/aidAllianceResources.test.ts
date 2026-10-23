import { nextResourceKey, summarizeRemaining, RESOURCE_ORDER } from './aidAllianceResources';

describe('nextResourceKey', () => {
  it('按固定顺序返回第一个有剩余的资源', () => {
    expect(nextResourceKey({ food: 0, wood: 2, stone: 1, gold: 3 })).toBe(RESOURCE_ORDER[1]);
  });
  it('全部为 0 返回 null', () => {
    expect(nextResourceKey({ food: 0, wood: 0, stone: 0, gold: 0 })).toBeNull();
  });
});

describe('summarizeRemaining', () => {
  it('按顺序拼接各资源剩余次数', () => {
    expect(summarizeRemaining({ food: 2, wood: 0, stone: 1, gold: 0 })).toBe('食物2 木材0 石料1 金币0');
  });
});
