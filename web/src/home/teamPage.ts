import type { TeamPageChoice } from '../../../plugins/rok/homeFeatures';

/** 游戏内队伍页签的三种颜色 */
export const TEAM_PAGE_OPTIONS: Array<{ value: TeamPageChoice; label: string }> = [
  { value: 'gather', label: '蓝' },
  { value: 'attack', label: '红' },
  { value: 'other', label: '黄' },
];

export const isTeamPageChoice = (value: unknown): value is TeamPageChoice =>
  value === 'gather' || value === 'attack' || value === 'other';
