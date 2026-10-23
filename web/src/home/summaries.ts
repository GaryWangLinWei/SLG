import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';

/**
 * 功能卡片上的只读摘要。
 *
 * 规则：只放 2-3 项「今天怎么跑」最有区分度的字段（模式 / 队伍 / 节奏）。
 * 最大采集距离、搜索权重、滑动等待这类调一次就忘的参数不要放进摘要——
 * 摘要的职责是让用户扫一眼确认没配错，不是复述全部配置。
 *
 * 降级契约：这些字段来自磁盘配置，可能出现「键存在但值为 null」——对象展开只能补
 * 缺失的键，救不了 null。而摘要函数在卡片渲染路径上同步调用，一个 TypeError 会让
 * 整个首页白屏。所以本模块的契约是：坏数据降级成「未选」文案，绝不抛异常。
 *
 * 每个摘要函数都收一个完整的 HomeFeatures，即使用不到（无参数功能），
 * 以便统一挂进功能注册表的 summarize 签名。
 */

const GEM_MODE_LABEL: Record<HomeFeatures['gemGatherMode'], string> = {
  normal: '普通',
  focus: '专注',
  mixed: '混合',
};

export function summarizeGemGather(f: HomeFeatures): string {
  // 组合采集：面板上由「采集方式」下拉选择，摘要说明所选角色（大号采分享矿 / 小号分享矿）
  if ((f.gemGatherStyle ?? 'normal') === 'share') {
    if (f.shareGemEnabled) return '组合采集 · 分享宝石矿（小号用）';
    if (f.gemGatherSharedOnly) return '组合采集 · 采集分享矿（大号用）';
    return '组合采集 · 未选角色';
  }
  // 分享宝石矿（小号用）与采集互斥：开启时本功能只分享不采集，摘要直接说明模式（老配置兜底）
  if (f.shareGemEnabled) return '分享宝石矿（小号用）';
  const teamList = f.gemGatherTeams ?? [];
  const teams = teamList.length > 0 ? `队伍${teamList.join(',')}` : '未选队伍';
  return `${GEM_MODE_LABEL[f.gemGatherMode]} · ${teams} · ${f.gemGatherActiveHours}h/${f.gemGatherRestHours}h`;
}

/** 驿站购买：显示勾选的排；全不勾时提示 */
export function summarizeStationBuy(f: HomeFeatures): string {
  const names = ['资源', '加速', '增益', '道具'];
  const flags = [f.stationBuyRow1, f.stationBuyRow2, f.stationBuyRow3, f.stationBuyRow4];
  const selected = names.filter((_, i) => flags[i]);
  return selected.length > 0 ? `购买：${selected.join('、')}` : '未选择排';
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

export function summarizeBarbarian(f: HomeFeatures): string {
  const level = `L${f.attackBarbarianLevelMin}~${f.attackBarbarianLevelMax}`;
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

export function summarizeTrainTroops(f: HomeFeatures): string {
  // trainPromote 可能为 null，而下面要按建筑名索引它
  const promote = f.trainPromote ?? {};
  // 顺序跟随 trainTasks 的键序，即 DEFAULT_HOME_FEATURES 的声明顺序
  const active = Object.entries(f.trainTasks ?? {})
    .filter(([, count]) => count > 0)
    .map(([name]) => name);
  if (active.length === 0) return '未选训练建筑';
  const promoted = active.filter(name => promote[name]).length;
  const head = active.join('/');
  return promoted > 0 ? `${head} · ${promoted} 项晋升` : head;
}

export function summarizeUpgradeBuildings(f: HomeFeatures): string {
  const n = (f.selectedBuildings ?? []).filter(Boolean).length;
  return n > 0 ? `已选 ${n} 个建筑` : '未选建筑';
}

export function summarizeResearch(f: HomeFeatures): string {
  const n = (f.selectedTechs ?? []).filter(Boolean).length;
  return n > 0 ? `已选 ${n} 项科技` : '未选科技';
}

const MATERIAL_LABEL: Record<HomeFeatures['produceMaterialType'], string> = {
  leather: '皮革',
  iron: '铁',
  ebony: '黑檀',
  bone: '骨',
};

export function summarizeProduceMaterial(f: HomeFeatures): string {
  // 整个返回值就是一次查表，没有外层文字包裹：漏掉兜底会把 "undefined" 显示到卡片上
  return MATERIAL_LABEL[f.produceMaterialType] ?? '未选材料';
}

export function summarizeDonateTech(f: HomeFeatures): string {
  return f.donateAfterMidnight ? '0 点之后捐献' : '随时捐献';
}

export function summarizeWorldChat(f: HomeFeatures): string {
  const n = (f.worldChatMessages ?? []).filter(m => m.trim()).length;
  const every = `每 ${f.worldChatInterval} 秒`;
  return n > 0 ? `${n} 条消息 · ${every}` : `未填消息 · ${every}`;
}

export function summarizeReconnect(f: HomeFeatures): string {
  // 断线重连没有布尔开关，间隔为 0 即表示关闭
  return f.autoReconnectIntervalMinutes <= 0
    ? '不重连'
    : `断线 ${f.autoReconnectIntervalMinutes} 分钟后重连`;
}

export function summarizeAutoShield(_f: HomeFeatures): string {
  return '受攻击时自动开盾';
}

export function summarizeAttackRecall(f: HomeFeatures): string {
  if (!f.recallTroopsEnabled) return '未开启';
  return `召回后采集暂停 ${f.attackRecallPauseMinutes} 分钟`;
}

/** 丝绸之路：出发点坐标，null 降级成 0 */
export function summarizeSilkRoad(f: HomeFeatures): string {
  return `出发点 (${f.silkRoadStartX ?? 0},${f.silkRoadStartY ?? 0})`;
}

/** 资源援助：目标坐标 + 四项运输次数；未配置（坐标 0,0 或四项全 0）降级成「未配置」 */
export function summarizeResourceAid(f: HomeFeatures): string {
  const counts = f.resourceAidCounts ?? { food: 0, wood: 0, stone: 0, gold: 0 };
  const anyCount = (counts.food ?? 0) > 0 || (counts.wood ?? 0) > 0 || (counts.stone ?? 0) > 0 || (counts.gold ?? 0) > 0;
  if (!((f.resourceAidX ?? 0) > 0 && (f.resourceAidY ?? 0) > 0) || !anyCount) return '未配置';
  return `(${f.resourceAidX},${f.resourceAidY}) 食${counts.food} 木${counts.wood} 石${counts.stone} 金${counts.gold}`;
}

/** 帮助盟友、领取领土收益、领取酒馆宝箱、迷雾探索、山洞探索：确实没有任何参数 */
export function summarizeNoConfig(_f: HomeFeatures): string {
  return '无需配置';
}
