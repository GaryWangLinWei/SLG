import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';

/**
 * 功能卡片上的只读摘要。
 *
 * 规则：只放 2-3 项「今天怎么跑」最有区分度的字段（模式 / 队伍 / 节奏）。
 * 最大采集距离、搜索权重、滑动等待这类调一次就忘的参数不要放进摘要——
 * 摘要的职责是让用户扫一眼确认没配错，不是复述全部配置。
 */

const GEM_MODE_LABEL: Record<HomeFeatures['gemGatherMode'], string> = {
  normal: '普通',
  focus: '专注',
  mixed: '混合',
};

export function summarizeGemGather(f: HomeFeatures): string {
  // 分享宝石矿（小号用）与采集互斥：开启时本功能只分享不采集，摘要直接说明模式
  if (f.shareGemEnabled) return '分享宝石矿（小号用）';
  const teamList = f.gemGatherTeams ?? [];
  const teams = teamList.length > 0 ? `队伍${teamList.join(',')}` : '未选队伍';
  return `${GEM_MODE_LABEL[f.gemGatherMode]} · ${teams} · ${f.gemGatherActiveHours}h/${f.gemGatherRestHours}h`;
}

export function summarizeGatherResources(f: HomeFeatures): string {
  const active = (f.gatherTasks ?? []).filter(t => t.type);
  if (active.length === 0) return '未选资源类型';
  const head = active.slice(0, 2).map(t => `${t.type}L${t.level}`).join(' · ');
  return active.length > 2 ? `${head} · 等 ${active.length} 项` : head;
}

export function summarizeCollectResources(f: HomeFeatures): string {
  return `每 ${f.collectResourcesIntervalMinutes} 分钟`;
}

const BARBARIAN_LEVEL_SUFFIX: Record<HomeFeatures['attackBarbarianLevelMode'], string> = {
  fixed: '',
  plusMinus1: '±1',
  plusMinus2: '±2',
};

export function summarizeBarbarian(f: HomeFeatures): string {
  const level = `L${f.attackBarbarianLevel}${BARBARIAN_LEVEL_SUFFIX[f.attackBarbarianLevelMode]}`;
  return `${level} · ${f.attackBarbarianCount}次 · 队伍${f.attackBarbarianTeam}`;
}

export function summarizeRallyFort(f: HomeFeatures): string {
  const level = f.rallyFortLevel > 0 ? `L${f.rallyFortLevel}` : '等级不限';
  const base = `${level} · 队伍${f.rallyFortTeam}`;
  return f.rallyFortFallbackTeam ? `${base} · 含备用队${f.rallyFortFallbackTeamNum}` : base;
}

export function summarizeJoinRally(f: HomeFeatures): string {
  const targets = [
    f.joinRallyTargetFort ? '城寨' : '',
    f.joinRallyTargetLohar ? '洛哈尔' : '',
  ].filter(Boolean).join('+');
  if (!targets) return '未选集结目标';
  const team = f.joinRallyUseDefaultTeam ? '默认队伍' : `队伍${f.joinRallyTeam}`;
  return `${targets} · 距离${f.joinRallyMaxDistance} · ${team}`;
}
