import { describe, expect, it } from 'vitest';
import { clearCompleted } from './clearCompleted';

describe('clearCompleted', () => {
  it('丢掉已完成的项，剩余项前移', () => {
    expect(clearCompleted(
      ['市政厅', '兵营', '靶场', '', ''],
      [false, true, false, false, false],
    )).toEqual({
      selected: ['市政厅', '靶场', '', '', ''],
      completed: [false, false, false, false, false],
    });
  });

  it('空槽位也被丢掉，不占位置', () => {
    expect(clearCompleted(
      ['', '兵营', '', '', ''],
      [false, false, false, false, false],
    )).toEqual({
      selected: ['兵营', '', '', '', ''],
      completed: [false, false, false, false, false],
    });
  });

  it('全部已完成时返回 5 个空槽', () => {
    expect(clearCompleted(
      ['市政厅', '兵营', '', '', ''],
      [true, true, false, false, false],
    )).toEqual({
      selected: ['', '', '', '', ''],
      completed: [false, false, false, false, false],
    });
  });

  it('输出恒为 5 槽，且 completed 全部重置为 false', () => {
    const out = clearCompleted(
      ['a', 'b', 'c', 'd', 'e'],
      [false, false, false, false, false],
    );
    expect(out.selected).toHaveLength(5);
    expect(out.completed).toEqual([false, false, false, false, false]);
  });
});
