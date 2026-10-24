/**
 * 功能更新红点提示。
 *
 * 维护流程：每次发版改了某功能的面板/行为，把它的功能 id（featureRegistry 里的 id）
 * 加进 NEW_FEATURE_IDS，该功能卡片左上角显示红点；用户打开过该功能的参数面板后
 * 红点消失（localStorage 记忆）。同一功能再次更新时，把 FEATURE_VERSIONS 里的
 * 版本号 +1，红点会对所有人重新出现（已读记忆带版本号，旧记忆自然失效）。
 */
export const NEW_FEATURE_IDS: readonly string[] = ['quizMode', 'attackRecall', 'silkRoad', 'joinRally', 'rallyFort', 'resourceAid'];

/** 每个功能当前的红点版本：更新过某功能就把它的版本 +1 让红点重新出现 */
const FEATURE_VERSIONS: Record<string, number> = { quizMode: 2 };

/** 红点颜色：纯红（用户提供），不与语义色 --danger 混用 */
export const NEW_FEATURE_DOT_COLOR = '#ff0000';

const seenKey = (id: string) => `newFeatureSeen:${id}:v${FEATURE_VERSIONS[id] ?? 1}`;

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
