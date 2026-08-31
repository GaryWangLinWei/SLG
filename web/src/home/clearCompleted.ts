// web/src/home/clearCompleted.ts
//
// 「清除已完成」按钮的纯列表逻辑：丢掉已完成和空槽位，剩余项前移，补空位到 5 槽。
// 单独成文件是因为面板需要它，而从 useHomeLoop.ts 导入会让加载面板的测试
// 连带求值整个调度模块（含其模块级可变状态）。这里没有任何依赖。

export function clearCompleted(
  selected: string[],
  completed: boolean[]
): { selected: string[]; completed: boolean[] } {
  // Keep only uncompleted non-empty items
  const remaining = selected.filter((_, i) => !completed[i] && selected[i] !== '');
  // Pad to 5 slots
  const newSelected = [...remaining, ...Array(5 - remaining.length).fill('')] as string[];
  const newCompleted = newSelected.map(() => false) as boolean[];
  return { selected: newSelected, completed: newCompleted };
}
