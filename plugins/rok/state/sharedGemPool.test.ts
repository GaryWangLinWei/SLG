import { sharedGemPool } from './sharedGemPool';

const HOUR = 60 * 60 * 1000;

describe('sharedGemPool', () => {
  beforeEach(() => sharedGemPool.clearAll());

  test('addUnique 去重', () => {
    expect(sharedGemPool.addUnique('A', { x: 100, y: 200 })).toBe(true);
    expect(sharedGemPool.addUnique('A', { x: 100, y: 200 })).toBe(false);
    expect(sharedGemPool.size('A')).toBe(1);
  });

  test('账号隔离', () => {
    sharedGemPool.addUnique('A', { x: 1, y: 2 });
    sharedGemPool.addUnique('B', { x: 3, y: 4 });
    expect(sharedGemPool.size('A')).toBe(1);
    expect(sharedGemPool.size('B')).toBe(1);
    expect(sharedGemPool.has('A', { x: 3, y: 4 })).toBe(false);
  });

  test('pop 出队', () => {
    sharedGemPool.addUnique('A', { x: 1, y: 2 });
    sharedGemPool.addUnique('A', { x: 3, y: 4 });
    expect(sharedGemPool.pop('A')).toMatchObject({ x: 1, y: 2 });
    expect(sharedGemPool.size('A')).toBe(1);
    expect(sharedGemPool.pop('A')).toMatchObject({ x: 3, y: 4 });
    expect(sharedGemPool.pop('A')).toBeUndefined();
  });

  test('pop 后 has 返回 false（消耗语义）', () => {
    sharedGemPool.addUnique('A', { x: 100, y: 200 });
    expect(sharedGemPool.has('A', { x: 100, y: 200 })).toBe(true);
    sharedGemPool.pop('A');
    expect(sharedGemPool.has('A', { x: 100, y: 200 })).toBe(false);
  });

  test('pop 后不可再次 addUnique 同坐标（已消费去重）', () => {
    sharedGemPool.addUnique('A', { x: 100, y: 200 });
    sharedGemPool.pop('A');
    expect(sharedGemPool.addUnique('A', { x: 100, y: 200 })).toBe(false);
    expect(sharedGemPool.size('A')).toBe(0);
  });

  test('restore 撤销消耗：坐标回池且可再次 pop / addUnique', () => {
    sharedGemPool.addUnique('A', { x: 100, y: 200 });
    const c = sharedGemPool.pop('A');
    expect(sharedGemPool.size('A')).toBe(0);
    sharedGemPool.restore('A', c!);
    expect(sharedGemPool.size('A')).toBe(1);
    expect(sharedGemPool.has('A', { x: 100, y: 200 })).toBe(true);
    // 回池后能正常 pop 出来
    expect(sharedGemPool.pop('A')).toMatchObject({ x: 100, y: 200 });
    // 再 restore 后重新分享同坐标也不会重复入池
    sharedGemPool.restore('A', { x: 100, y: 200 });
    sharedGemPool.addUnique('A', { x: 100, y: 200 });
    expect(sharedGemPool.size('A')).toBe(1);
  });

  test('clearAll / clear', () => {
    sharedGemPool.addUnique('A', { x: 1, y: 2 });
    sharedGemPool.addUnique('B', { x: 3, y: 4 });
    sharedGemPool.clear('A');
    expect(sharedGemPool.size('A')).toBe(0);
    expect(sharedGemPool.size('B')).toBe(1);
    sharedGemPool.clearAll();
    expect(sharedGemPool.size('B')).toBe(0);
  });

  test('超过 1 小时的坐标被丢弃', () => {
    sharedGemPool.addUnique('A', { x: 1, y: 2, recordedAt: Date.now() - HOUR - 1000 });
    sharedGemPool.addUnique('A', { x: 3, y: 4, recordedAt: Date.now() - HOUR + 5000 });
    sharedGemPool.addUnique('A', { x: 5, y: 6 });
    expect(sharedGemPool.size('A')).toBe(2);
    expect(sharedGemPool.has('A', { x: 1, y: 2 })).toBe(false);
    expect(sharedGemPool.snapshot('A')).toMatchObject([{ x: 3, y: 4 }, { x: 5, y: 6 }]);
  });

  test('过期坐标不计入 consumed，同坐标可重新入池', () => {
    sharedGemPool.addUnique('A', { x: 1, y: 2, recordedAt: Date.now() - HOUR - 1000 });
    expect(sharedGemPool.size('A')).toBe(0);
    expect(sharedGemPool.addUnique('A', { x: 1, y: 2 })).toBe(true);
    expect(sharedGemPool.size('A')).toBe(1);
  });
});
