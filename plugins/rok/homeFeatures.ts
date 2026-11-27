export type TeamPageChoice = 'gather' | 'attack' | 'other';

export const DEFAULT_COLLECT_RESOURCES_INTERVAL_MINUTES = 240;
export const MIN_COLLECT_RESOURCES_INTERVAL_MINUTES = 2;

export const DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES = 5;
export const MIN_AUTO_RECONNECT_INTERVAL_MINUTES = 0;

export function getCollectResourcesIntervalSeconds(minutes: number): number {
  const baseMinutes = Number.isFinite(minutes) ? Math.max(MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, minutes) : DEFAULT_COLLECT_RESOURCES_INTERVAL_MINUTES;
  return baseMinutes * 60 * (0.85 + Math.random() * 0.3);
}

export interface HomeFeatures {
  collectResources: boolean;
  collectResourcesIntervalMinutes: number;
  upgradeBuildings: boolean;
  selectedBuildings: string[];
  autoResearch: boolean;
  selectedTechs: string[];
  gatherResources: boolean;
  gatherTasks: { type: string; level: number }[];
  resourceGatherTeamPage: TeamPageChoice;
  trainTroops: boolean;
  trainTasks: Record<string, number>;
  /** 每个建筑是否优先晋升低于目标等级的兵种 */
  trainPromote: Record<string, boolean>;
  autoExplore: boolean;
  autoWorldChat: boolean;
  worldChatMessages: string[];
  worldChatInterval: number;
  helpTeammates: boolean;
  autoReconnectIntervalMinutes: number;
  autoRallyFort: boolean;
  rallyFortLevel: number;
  rallyFortTeam: number;
  rallyFortTeamPage: TeamPageChoice;
  rallyFortDowngrade: boolean;
  rallyFortUsePotion: boolean;
  rallyFortMarauder: boolean;
  rallyFortFallbackTeam: boolean;
  rallyFortFallbackTeamNum: number;
  rallyFortFallbackTroopType: 'any' | 'infantry' | 'cavalry' | 'archer';
  rallyFortTroopType: 'any' | 'infantry' | 'cavalry' | 'archer';
  /** 发起集结成功后自动治疗伤兵（需在坐标配置页标注「医院」） */
  rallyFortAutoTreatment: boolean;
  autoAttackBarbarian: boolean;
  attackBarbarianLevelMin: number;
  attackBarbarianLevelMax: number;
  attackBarbarianCount: number;
  attackBarbarianTeam: number;
  attackBarbarianTeamPage: TeamPageChoice;
  attackBarbarianUsePotion: boolean;
  /** 自动打野循环间隔（分钟）：跑完一批后等待多久再打 */
  attackBarbarianIntervalMinutes: number;
  /** 自动打野循环次数：最多执行多少批，0 表示无限循环 */
  attackBarbarianLoopCount: number;
  /** 打野等级范围：固定 / ±1 / ±2，每次攻击在范围内随机起点 */
  /** 已开启野蛮人城寨：勾选则点野蛮人页签并按等级设级，未勾选则跳过这两步 */
  attackBarbarianFortressEnabled: boolean;
  /** 打野方式：search = 传统滑动搜索，vision = YOLO 视觉检测 */
  attackBarbarianMode: 'search' | 'vision';
  /** vision 模式下等级不确定时的处理：attack = 照打，skip = 跳过 */
  attackBarbarianVisionUncertainLevel: 'attack' | 'skip';
  /** vision 模式打劫掠者：识别绿色菱形活动标记而非野蛮人斧头，不识别等级（活动期才出现劫掠者） */
  attackBarbarianRaidTarget: boolean;
  /** 有范围技能：勾选后驻扎检测做二次确认（更稳），不勾选单次确认（更快） */
  attackBarbarianAoESkill: boolean;
  shareGemEnabled: boolean;
  shareGemStopCondition: 'spiral' | 'count5' | 'count10' | 'count15' | 'count100';
  /** 丝绸之路：轮询活动标记，开启跟牛车，未开启驻守出发点 */
  silkRoadEnabled: boolean;
  silkRoadStartX: number;
  silkRoadStartY: number;
  gemGatherEnabled: boolean;
  gemGatherMode: 'normal' | 'focus' | 'mixed';
  gemGatherTeams: number[];
  gemGatherTeamPage: TeamPageChoice;
  /** 采集方式：常规搜索采集 / 组合采集（大号采分享矿、小号分享矿）。仅驱动面板 UI 展示 */
  gemGatherStyle: 'normal' | 'share';
  gemGatherActiveHours: number;
  gemGatherRestHours: number;
  gemGatherMixRatio: number;
  gemGatherMaxDistance: number;
  gemGatherSharedOnly: boolean;
  gemGatherHomeX: number;
  gemGatherHomeY: number;
  /** 滑动搜索后额外等待秒数（默认 0）。用于慢速模拟器给渲染更长时间 */
  gemGatherExtraSwipePauseSec: number;
  /**
   * 螺旋搜索是否用拟人滑动（单次连续手势 + 曲线轨迹），默认开启。
   * 部分模拟器上 motionevent 通道不稳（表现为滑动超时或 adb 掉线），
   * 取消勾选即退回普通分段滑动。
   */
  gemGatherHumanSwipe: boolean;
  /**
   * 采集时是否低频插入随机看板事件（打散行为指纹）。
   * 默认关闭；勾选后，采集分享矿在定位完成处按 RANDOM_EVENT_CHANCE 概率触发。
   */
  gemGatherRandomEvents: boolean;
  gemSearchWeights: { spiral: number; reverseSpiral: number; randomWalk: number; snake: number };
  autoCaveExplore: boolean;
  nightMode: boolean;
  /** 国际服：勾选后按国际服包名 com.lilithgame.roc.gp 检测/重启游戏 */
  internationalServer: boolean;
  joinRallyEnabled: boolean;
  joinRallyTeam: number;
  joinRallyTeamPage: TeamPageChoice;
  joinRallyTargetFort: boolean;
  joinRallyTargetLohar: boolean;
  joinRallyMaxDistance: number;
  joinRallyUsePotion: boolean;
  joinRallyUseDefaultTeam: boolean;
  /** 加入集结成功后自动治疗伤兵（需在坐标配置页标注「医院」） */
  joinRallyAutoTreatment: boolean;
  produceMaterialEnabled: boolean;
  produceMaterialType: 'leather' | 'iron' | 'ebony' | 'bone';
  claimAllianceTerritoryEnabled: boolean;
  /** 领取酒馆宝箱：进入酒馆开启宝箱，按宝箱余量自适应频率 */
  claimTavernChestEnabled: boolean;
  /** 驿站购买：自动进驿站购买货架 wood/food 商品 */
  stationBuyEnabled: boolean;
  /** 驿站购买-购买第一排资源 */
  stationBuyRow1: boolean;
  /** 驿站购买-购买第二排加速 */
  stationBuyRow2: boolean;
  /** 驿站购买-购买第三排增益 */
  stationBuyRow3: boolean;
  /** 驿站购买-购买第四排道具 */
  stationBuyRow4: boolean;
  donateAllianceTechEnabled: boolean;
  donateAfterMidnight: boolean;
  attackDetectEnabled: boolean;
  autoShieldEnabled: boolean;
  /** 受攻击时召回所有在城外的队伍（依赖攻击检测总闸 attackDetectEnabled） */
  recallTroopsEnabled: boolean;
  /** 召回后资源/宝石采集暂停时长（分钟），宝石无条件包含 */
  attackRecallPauseMinutes: number;
  autoSwitchAccount: boolean;
  switchMode: 'per-round' | 'per-time' | 'fort-mode' | 'combo-gem';
  /** 每个槽位各自的切号间隔（分钟），下标与 switchProfileIds 对应 */
  switchIntervalMinutes: number[];
  switchProfileIds: string[];  // dev: 最多 4 个；prod: 最多 2 个
  /** 组合采集会话总时长（小时），0 = 不限制。到时后按 comboGemTimeUpAction 处理 */
  comboGemDurationHours: number;
  /** 组合采集到时行为：完全停止运行 / 切到指定配置继续挂机并停用账号调度 */
  comboGemTimeUpAction: 'stop' | 'switch-profile';
  /** 到时切往的目标配置方案名（可选全部方案，不限轮换名单内的 A/B） */
  comboGemTimeUpProfile: string;
  /** 已废弃:豆包 API Key/模型移出前端,由本地文件 ~/.slg-automation/quiz.json 提供;字段保留兼容旧配置 */
  quizDoubaoApiKey: string;
  quizDoubaoModel: string;
  /** 联盟资源援助：功能总开关 */
  resourceAidEnabled: boolean;
  /** 联盟资源援助-目标坐标 X */
  resourceAidX: number;
  /** 联盟资源援助-目标坐标 Y */
  resourceAidY: number;
  /** 联盟资源援助-各资源援助数量（食物/木材/石料/金币） */
  resourceAidCounts: { food: number; wood: number; stone: number; gold: number };
}

export const DEFAULT_HOME_FEATURES: HomeFeatures = {
  collectResources: true,
  collectResourcesIntervalMinutes: DEFAULT_COLLECT_RESOURCES_INTERVAL_MINUTES,
  upgradeBuildings: true,
  selectedBuildings: ['', '', '', '', ''],
  autoResearch: false,
  selectedTechs: ['', '', '', '', ''],
  gatherResources: false,
  gatherTasks: [
    { type: '农田', level: 5 },
    { type: '伐木场', level: 4 },
    { type: '石矿', level: 3 },
    { type: '金矿', level: 2 },
    { type: '', level: 1 },
    { type: '', level: 1 },
    { type: '', level: 1 },
  ],
  resourceGatherTeamPage: 'gather',
  trainTroops: false,
  trainTasks: { '兵营': 0, '马厩': 0, '靶场': 0, '攻城武器厂': 0 },
  trainPromote: { '兵营': false, '马厩': false, '靶场': false, '攻城武器厂': false },
  autoExplore: false,
  autoWorldChat: false,
  worldChatMessages: ['', '', ''],
  worldChatInterval: 300,
  helpTeammates: false,
  autoReconnectIntervalMinutes: 5,
  autoRallyFort: false,
  rallyFortLevel: 0,
  rallyFortTeam: 1,
  rallyFortTeamPage: 'attack',
  rallyFortDowngrade: true,
  rallyFortUsePotion: false,
  rallyFortMarauder: false,
  rallyFortFallbackTeam: false,
  rallyFortFallbackTeamNum: 2,
  rallyFortFallbackTroopType: 'any',
  rallyFortTroopType: 'any',
  rallyFortAutoTreatment: false,
  autoAttackBarbarian: false,
  attackBarbarianLevelMin: 3,
  attackBarbarianLevelMax: 7,
  attackBarbarianCount: 5,
  attackBarbarianTeam: 1,
  attackBarbarianTeamPage: 'attack',
  attackBarbarianUsePotion: true,
  attackBarbarianIntervalMinutes: 10,
  attackBarbarianLoopCount: 0,
  attackBarbarianFortressEnabled: true,
  attackBarbarianMode: 'search',
  attackBarbarianVisionUncertainLevel: 'skip',
  attackBarbarianRaidTarget: false,
  attackBarbarianAoESkill: false,
  shareGemEnabled: false,
  shareGemStopCondition: 'spiral',
  silkRoadEnabled: false,
  silkRoadStartX: 0,
  silkRoadStartY: 0,
  gemGatherEnabled: false,
  gemGatherMode: 'normal',
  gemGatherTeams: [1],
  gemGatherTeamPage: 'gather',
  gemGatherStyle: 'share',
  gemGatherActiveHours: 3,
  gemGatherRestHours: 1,
  gemGatherMixRatio: 0.5,
  gemGatherMaxDistance: 100,
  gemGatherSharedOnly: false,
  gemGatherHomeX: 0,
  gemGatherHomeY: 0,
  gemGatherExtraSwipePauseSec: 0,
  gemGatherHumanSwipe: true,
  gemGatherRandomEvents: false,
  gemSearchWeights: { spiral: 40, reverseSpiral: 40, randomWalk: 10, snake: 10 },
  autoCaveExplore: false,
  nightMode: false,
  internationalServer: false,
  joinRallyEnabled: false,
  joinRallyTeam: 1,
  joinRallyTeamPage: 'attack',
  joinRallyTargetFort: true,
  joinRallyTargetLohar: true,
  joinRallyMaxDistance: 50,
  joinRallyUsePotion: false,
  joinRallyUseDefaultTeam: false,
  joinRallyAutoTreatment: false,
  produceMaterialEnabled: false,
  produceMaterialType: 'leather',
  claimAllianceTerritoryEnabled: false,
  claimTavernChestEnabled: false,
  stationBuyEnabled: false,
  stationBuyRow1: true,
  stationBuyRow2: true,
  stationBuyRow3: true,
  stationBuyRow4: true,
  donateAllianceTechEnabled: false,
  donateAfterMidnight: false,
  attackDetectEnabled: false,
  autoShieldEnabled: false,
  recallTroopsEnabled: false,
  attackRecallPauseMinutes: 60,
  autoSwitchAccount: false,
  switchMode: 'per-round',
  switchIntervalMinutes: [30, 30],
  switchProfileIds: ['', ''],
  comboGemDurationHours: 0,
  comboGemTimeUpAction: 'stop',
  comboGemTimeUpProfile: '',
  quizDoubaoApiKey: '',
  quizDoubaoModel: '',
  resourceAidEnabled: false,
  resourceAidX: 0,
  resourceAidY: 0,
  resourceAidCounts: { food: 0, wood: 0, stone: 0, gold: 0 },

};

/**
 * 每个本地账号可保存的坐标配置方案数上限。
 * 前端（Config 页新建按钮 / 计数显示）与后端（ConfigService 创建校验）共用此常量，
 * 避免两处各写一遍数字导致改一处漏一处。
 */
export const MAX_PROFILES = 10;
