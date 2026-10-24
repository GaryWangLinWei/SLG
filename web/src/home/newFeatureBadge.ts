/**
 * 功能更新红点提示。
 *
 * 维护流程：每次发版改了某功能的面板/行为，把它的功能 id（featureRegistry 里的 id）
 * 加进 NEW_FEATURE_IDS，该功能卡片左上角会显示红点；用户打开过该功能的
 * 参数面板后红点消失（localStorage 记忆，无需按版本管理）。
 */
export const NEW_FEATURE_IDS: readonly string[] = ['quizMode', 'attackRecall', 'silkRoad', 'joinRally', 'rallyFort', 'resourceAid'];

/** 红点颜色：纯红（用户提供），不与语义色 --danger 混用 */
export const NEW_FEATURE_DOT_COLOR = '#ff0000';

const seenKey = (id: string) => `newFeatureSeen:${id}`;

export function hasSeenNewFeature(id: string): boolean {
  try {
    return localStorage.getItem(seenKey(id)) === '1';
  } catch {
    return true; // localStorage 不可用时静默不显示角标
  }
}

export function markNewFeatureSeen(id: string): void {
  try {
    localStorage.setItem(seenKey(id), '1');
  } catch {
    // 存不进去就下次再看一次，无伤大雅
  }
}

/** 是否该显示红点：在更新列表里且用户还没看过 */
export function isNewFeature(id: string): boolean {
  return NEW_FEATURE_IDS.includes(id) && !hasSeenNewFeature(id);
}
