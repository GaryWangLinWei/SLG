// 到达判定阈值（格）。与测试用例的 4.9/5 边界对应。
export const ARRIVE_DISTANCE = 5;

export type SilkRoadDecision = 'follow' | 'wait' | 'march';

/**
 * 丝绸之路单轮决策。纯函数，方便单测。
 * - 活动开启 → follow（跟牛车）
 * - 活动未开启：距出发点 <ARRIVE_DISTANCE → wait；OCR 失败（null）视为超距离；
 *   超距离时若队伍已在前往中 → wait，否则 → march
 * - 出发点未配置 (0,0) 时不出征（坐标搜索 (0,0) 无意义），只等待
 */
export function decideSilkRoadAction(opts: {
  activityOpen: boolean;
  distToStart: number | null;
  goingToStart: boolean;
  startUnset?: boolean;
}): SilkRoadDecision {
  if (opts.activityOpen) return 'follow';
  if (opts.startUnset) return 'wait';
  if (opts.distToStart !== null && opts.distToStart < ARRIVE_DISTANCE) return 'wait';
  if (opts.goingToStart) return 'wait';
  return 'march';
}
