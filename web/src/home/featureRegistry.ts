import type { ComponentType } from 'react';
import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';
import type { PanelProps, PanelOptions } from './types';
import { DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES } from '../../../plugins/rok/homeFeatures';
import {
  summarizeGemGather,
  summarizeStationBuy,
  summarizeGatherResources,
  summarizeCollectResources,
  summarizeBarbarian,
  summarizeRallyFort,
  summarizeJoinRally,
  summarizeTrainTroops,
  summarizeUpgradeBuildings,
  summarizeResearch,
  summarizeProduceMaterial,
  summarizeDonateTech,
  summarizeResourceAid,
  summarizeWorldChat,
  summarizeReconnect,
  summarizeAutoShield,
  summarizeAttackRecall,
  summarizeSilkRoad,
  summarizeNoConfig,
} from './summaries';
import { GemGatherPanel } from './panels/GemGatherPanel';
import { GatherResourcesPanel } from './panels/GatherResourcesPanel';
import { CollectResourcesPanel } from './panels/CollectResourcesPanel';
import { RallyFortPanel } from './panels/RallyFortPanel';
import { JoinRallyPanel } from './panels/JoinRallyPanel';
import { BarbarianPanel } from './panels/BarbarianPanel';
import { TrainTroopsPanel } from './panels/TrainTroopsPanel';
import { ProduceMaterialPanel } from './panels/ProduceMaterialPanel';
import { UpgradeBuildingsPanel } from './panels/UpgradeBuildingsPanel';
import { ResearchPanel } from './panels/ResearchPanel';
import { DonateAlliancePanel } from './panels/DonateAlliancePanel';
import { ResourceAidPanel } from './panels/ResourceAidPanel';
import { ReconnectPanel } from './panels/ReconnectPanel';
import { AttackRecallPanel } from './panels/AttackRecallPanel';
import { WorldChatPanel } from './panels/WorldChatPanel';
import { StationBuyPanel } from './panels/StationBuyPanel';
import { SilkRoadPanel } from './panels/SilkRoadPanel';

/** HomeFeatures 中所有布尔字段的键名，编译期约束 enabledKey 不会写错 */
export type BooleanFeatureKey = {
  [K in keyof HomeFeatures]: HomeFeatures[K] extends boolean ? K : never;
}[keyof HomeFeatures];

export type FeatureGroupId =
  | 'gather'
  | 'military'
  | 'city'
  | 'alliance'
  | 'hotActivity'
  | 'auxiliary'
  | 'exclusive';

/** 分组标题可用的 lucide 图标名。收成联合类型，拼错在 tsc 阶段就报错。 */
export type GroupIconName = 'Gem' | 'Swords' | 'Hammer' | 'Users' | 'Sparkles' | 'Settings2' | 'Megaphone';

export interface FeatureGroup {
  id: FeatureGroupId;
  title: string;
  /**
   * grid      —— 卡片网格（响应式 1/2/3/4 列）
   * compact   —— 紧凑开关区，一排胶囊
   * exclusive —— 独占模式，单独一区并做视觉区分
   */
  layout: 'grid' | 'compact' | 'exclusive';
  /** lucide-react 图标名，由 FeatureGrid 渲染分组标题时使用 */
  icon: GroupIconName;
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  { id: 'gather', title: '资源采集', layout: 'grid', icon: 'Gem' },
  { id: 'military', title: '军事行动', layout: 'grid', icon: 'Swords' },
  { id: 'city', title: '城内建设', layout: 'grid', icon: 'Hammer' },
  { id: 'alliance', title: '联盟功能', layout: 'grid', icon: 'Users' },
  { id: 'hotActivity', title: '限时活动', layout: 'grid', icon: 'Sparkles' },
  { id: 'auxiliary', title: '辅助开关', layout: 'compact', icon: 'Settings2' },
  { id: 'exclusive', title: '独占模式', layout: 'exclusive', icon: 'Megaphone' },
];

/** 参数面板统一的 props。面板与注册表共用，定义在 ./types 以打断循环依赖。 */
export type { PanelProps } from './types';

export interface FeatureDef {
  id: string;
  group: FeatureGroupId;
  title: string;
  /**
   * 该功能的主开关字段。
   * 断线重连没有布尔开关（间隔为 0 即关闭），故为 null。
   */
  enabledKey: BooleanFeatureKey | null;
  /**
   * 自定义开关写入逻辑。默认按 enabledKey 写一个字段；
   * 自动开盾需要同时写 attackDetectEnabled 和 autoShieldEnabled，故覆盖。
   */
  setEnabled?: (f: HomeFeatures, on: boolean) => HomeFeatures;
  /** 自定义开启判定。默认读 enabledKey；断线重连按间隔是否 > 0 判断，故覆盖。 */
  isOn?: (f: HomeFeatures) => boolean;
  /** 卡片上的只读摘要 */
  summarize: (f: HomeFeatures) => string;
  /** 参数弹窗内容；无参数功能不填。由阶段 5 各任务逐个补上 */
  Panel?: ComponentType<PanelProps>;
  /** 何时禁用本功能的开关。从原 Home.tsx 该功能 JSX 的 disabled 表达式迁移而来 */
  disabledWhen?: (f: HomeFeatures) => boolean;
  /** 永久禁用 + 摘要位置显示的小字（如功能未上线：敬请期待）。设置后开关恒禁用、视为关闭 */
  disabledHint?: string;
  proOnly?: boolean;
  /** 鼠标悬停提示，沿用原 JSX 的 title 文案 */
  tooltip?: string;
  /**
   * 开启前校验。返回提示字符串表示拒绝开启，返回 null 表示放行。
   * 原本写在旧 JSX 的开关 onChange 里，卡片接管开关后必须在这里重建，
   * 否则用户会勾上一个前置条件没配的功能，然后只能靠翻日志才发现没生效。
   */
  canEnable?: (f: HomeFeatures, options: PanelOptions) => string | null;
}

/** 被自动喊话压制的功能：原 JSX 里写的是 disabled={features.autoWorldChat} */
const suppressedByWorldChat = (f: HomeFeatures) => f.autoWorldChat;

/** 自动训练兵种要求这四个建筑全部标记，缺一不可 */
const TRAIN_BUILDINGS = ['兵营', '马厩', '靶场', '攻城武器厂'];

export const FEATURES: FeatureDef[] = [
  // ── 资源采集 ──
  {
    id: 'gemGather',
    group: 'gather',
    title: '智能采集宝石',
    enabledKey: 'gemGatherEnabled',
    summarize: summarizeGemGather,
    Panel: GemGatherPanel,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },
  {
    id: 'gatherResources',
    group: 'gather',
    title: '城外资源采集',
    enabledKey: 'gatherResources',
    summarize: summarizeGatherResources,
    Panel: GatherResourcesPanel,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'collectResources',
    group: 'gather',
    title: '自动收集资源',
    enabledKey: 'collectResources',
    summarize: summarizeCollectResources,
    Panel: CollectResourcesPanel,
    disabledWhen: suppressedByWorldChat,
  },

  // ── 军事行动 ──
  {
    id: 'attackBarbarian',
    group: 'military',
    title: '自动打野',
    enabledKey: 'autoAttackBarbarian',
    summarize: summarizeBarbarian,
    Panel: BarbarianPanel,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },
  {
    id: 'rallyFort',
    group: 'military',
    title: '自动攻打城寨',
    enabledKey: 'autoRallyFort',
    summarize: summarizeRallyFort,
    Panel: RallyFortPanel,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'joinRally',
    group: 'military',
    title: '加入集结',
    enabledKey: 'joinRallyEnabled',
    summarize: summarizeJoinRally,
    Panel: JoinRallyPanel,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },

  // ── 城内建设 ──
  {
    id: 'trainTroops',
    group: 'city',
    title: '自动训练兵种',
    enabledKey: 'trainTroops',
    summarize: summarizeTrainTroops,
    Panel: TrainTroopsPanel,
    disabledWhen: suppressedByWorldChat,
    // 与另外四个 canEnable 不同：要求四个建筑全部标记，且文案只列缺失的那几个
    canEnable: (_f, options) => {
      const missing = TRAIN_BUILDINGS.filter(b => !options.buildingOptions.includes(b));
      return missing.length > 0 ? `请在坐标配置页标记${missing.join('、')}位置` : null;
    },
  },
  {
    id: 'upgradeBuildings',
    group: 'city',
    title: '自动升级建筑',
    enabledKey: 'upgradeBuildings',
    summarize: summarizeUpgradeBuildings,
    Panel: UpgradeBuildingsPanel,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'autoResearch',
    group: 'city',
    title: '自动研究科技',
    enabledKey: 'autoResearch',
    summarize: summarizeResearch,
    Panel: ResearchPanel,
    disabledWhen: suppressedByWorldChat,
    canEnable: (_f, options) =>
      options.buildingOptions.includes('学院') ? null : '请在坐标配置页标记学院位置',
  },
  {
    id: 'produceMaterial',
    group: 'city',
    title: '生产装备材料',
    enabledKey: 'produceMaterialEnabled',
    summarize: summarizeProduceMaterial,
    Panel: ProduceMaterialPanel,
    disabledWhen: suppressedByWorldChat,
    canEnable: (_f, options) =>
      options.buildingOptions.includes('铁匠铺') ? null : '请在坐标配置页标记铁匠铺位置',
  },

  {
    id: 'stationBuy',
    group: 'city',
    title: '驿站购买',
    enabledKey: 'stationBuyEnabled',
    summarize: summarizeStationBuy,
    Panel: StationBuyPanel,
  },

  // ── 联盟功能 ──
  // 帮助盟友与领取领土收益虽然没有参数，仍做成同尺寸卡片，
  // 以保持联盟分组完整。这是对「无参数功能走紧凑区」规则的有意破例。
  {
    id: 'helpTeammates',
    group: 'alliance',
    title: '自动帮助盟友',
    enabledKey: 'helpTeammates',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'claimTerritory',
    group: 'alliance',
    title: '领取联盟领土收益',
    enabledKey: 'claimAllianceTerritoryEnabled',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'donateTech',
    group: 'alliance',
    title: '联盟科技捐献',
    enabledKey: 'donateAllianceTechEnabled',
    summarize: summarizeDonateTech,
    Panel: DonateAlliancePanel,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'resourceAid',
    group: 'alliance',
    title: '资源援助',
    enabledKey: 'resourceAidEnabled',
    summarize: summarizeResourceAid,
    Panel: ResourceAidPanel,
    disabledWhen: suppressedByWorldChat,
    canEnable: (f) =>
      f.resourceAidX > 0 && f.resourceAidY > 0 &&
      (f.resourceAidCounts.food > 0 || f.resourceAidCounts.wood > 0 || f.resourceAidCounts.stone > 0 || f.resourceAidCounts.gold > 0)
        ? null
        : '请先在参数里填写目标坐标和至少一项运输次数',
  },

  // ── 辅助开关（紧凑区）──
  {
    id: 'internationalServer',
    group: 'auxiliary',
    title: '国际服',
    enabledKey: 'internationalServer',
    summarize: summarizeNoConfig,
    tooltip: '勾选后按国际服包名 com.lilithgame.roc.gp 检测/重启游戏',
  },
  {
    id: 'tavernChest',
    group: 'auxiliary',
    title: '领取酒馆宝箱',
    enabledKey: 'claimTavernChestEnabled',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
    // 与迷雾探索一致：启用开关时校验，未标记酒馆则拒绝并提示
    canEnable: (_f, options) =>
      options.buildingOptions.includes('酒馆') ? null : '请在坐标配置页标记酒馆位置',
  },
  {
    id: 'autoExplore',
    group: 'auxiliary',
    title: '迷雾探索',
    enabledKey: 'autoExplore',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
    canEnable: (_f, options) =>
      options.buildingOptions.includes('斥候营地') ? null : '请在坐标配置页标记斥候营地位置',
  },
  {
    id: 'autoCaveExplore',
    group: 'auxiliary',
    title: '山洞探索',
    enabledKey: 'autoCaveExplore',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
    canEnable: (_f, options) =>
      options.buildingOptions.includes('斥候营地') ? null : '请在坐标配置页标记斥候营地位置',
  },
  {
    id: 'autoShield',
    group: 'auxiliary',
    title: '自动开盾',
    enabledKey: 'attackDetectEnabled',
    // 原 JSX 的开关同时写两个字段，这里必须保持一致
    setEnabled: (f, on) => ({ ...f, attackDetectEnabled: on, autoShieldEnabled: on }),
    summarize: summarizeAutoShield,
    tooltip: '受到攻击自动开盾，如果正在执行任务，会等任务结束后开盾',
  },
  {
    id: 'attackRecall',
    group: 'auxiliary',
    title: '受攻击召回',
    enabledKey: 'recallTroopsEnabled',
    summarize: summarizeAttackRecall,
    Panel: AttackRecallPanel,
    tooltip: '受到攻击时召回所有在城外的队伍，并暂停资源/宝石采集一段时间',
  },
  {
    id: 'autoReconnect',
    group: 'auxiliary',
    title: '断线重连',
    enabledKey: null,
    isOn: f => f.autoReconnectIntervalMinutes > 0,
    setEnabled: (f, on) => ({
      ...f,
      autoReconnectIntervalMinutes: on ? DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES : 0,
    }),
    summarize: summarizeReconnect,
    Panel: ReconnectPanel,
    disabledWhen: suppressedByWorldChat,
  },

  // ── 限时活动 ──
  {
    id: 'silkRoad',
    group: 'hotActivity',
    title: '丝绸之路',
    enabledKey: 'silkRoadEnabled',
    summarize: summarizeSilkRoad,
    tooltip: '活动开启自动跟牛车，未开启队伍驻守出发点',
    Panel: SilkRoadPanel,
  },

  // ── 独占模式 ──
  {
    id: 'worldChat',
    group: 'exclusive',
    title: '自动喊话',
    enabledKey: 'autoWorldChat',
    summarize: summarizeWorldChat,
    Panel: WorldChatPanel,
    tooltip: '开启后其他所有功能暂停',
  },
];

/**
 * HomeFeatures 里不作为功能卡片主开关的布尔字段。
 * 分三类：某个功能的子选项、运行控制条上的开关、账号调度。
 * 新增布尔字段时必须在此登记或加进 FEATURES，否则 featureRegistry.test.ts 报红。
 */
export const NON_CARD_BOOLEAN_KEYS: BooleanFeatureKey[] = [
  // 自动攻打城寨的子选项
  'rallyFortDowngrade',
  'rallyFortUsePotion',
  'rallyFortMarauder',
  'rallyFortFallbackTeam',
  'rallyFortAutoTreatment',
  // 自动打野的子选项
  'attackBarbarianUsePotion',
  'attackBarbarianFortressEnabled',
  'attackBarbarianRaidTarget',
  'attackBarbarianAoESkill',
  // 智能采集宝石的子选项
  'shareGemEnabled',
  'gemGatherSharedOnly',
  'gemGatherHumanSwipe',
  'gemGatherRandomEvents',
  // 加入集结的子选项
  'joinRallyTargetFort',
  'joinRallyTargetLohar',
  'joinRallyUsePotion',
  'joinRallyUseDefaultTeam',
  'joinRallyAutoTreatment',
  // 联盟科技捐献的子选项
  'donateAfterMidnight',
  // 驿站购买的子选项
  'stationBuyRow1',
  'stationBuyRow2',
  'stationBuyRow3',
  'stationBuyRow4',
  // 自动开盾由 attackDetectEnabled 统一驱动，这个字段跟着一起写
  'autoShieldEnabled',
  // 运行控制条上的开关，不是功能卡片
  'nightMode',
  // 账号调度条，不是功能卡片
  'autoSwitchAccount',
];

/** 受 PRO 限制的功能卡片 id，必须都能在 FEATURES 里找到 */
export const PRO_CARD_IDS = ['gemGather', 'joinRally', 'attackBarbarian'];
/** 受 PRO 限制但不是功能卡片的能力：账号调度条、宝石面板子选项 */
const PRO_NON_CARD_IDS = ['autoSwitchAccount', 'shareGem'];

/**
 * 受 PRO 授权限制的能力 id，与原 Home.tsx 的 PRO_FEATURES 保持一致。
 */
export const PRO_FEATURE_IDS = [...PRO_CARD_IDS, ...PRO_NON_CARD_IDS];

/**
 * 判断某能力是否因非 PRO 授权而锁定。
 * 命名上刻意区别于 useHomeLoop 返回的 isFeatureLocked(featureId)——
 * 后者已经闭合了 isPro 上下文，组件一律用后者，这个是给 useHomeLoop 内部调的。
 */
export function isProLocked(featureId: string, isPro: boolean): boolean {
  return !isPro && PRO_FEATURE_IDS.includes(featureId);
}

/** 按分组取功能，供 FeatureGrid 渲染 */
export function featuresOfGroup(groupId: FeatureGroupId): FeatureDef[] {
  return FEATURES.filter(d => d.group === groupId);
}

/**
 * 应用某个功能的开关。有 setEnabled 就用它，否则按 enabledKey 写单字段。
 *
 * 泛型是为了保型：调用方传进来的可能是 PanelFeatures（比 HomeFeatures 多两个
 * 会话内字段），返回值必须保持同一类型，否则赋回 setFeatures 会丢字段。
 * 运行时靠对象展开，额外字段本来就会被保留，所以下面两处断言是安全的。
 */
export function applyToggle<T extends HomeFeatures>(def: FeatureDef, f: T, on: boolean): T {
  if (def.setEnabled) return def.setEnabled(f, on) as T;
  if (def.enabledKey === null) return f;
  return { ...f, [def.enabledKey]: on } as T;
}

/**
 * 切换开关前的拦截判定：返回提示字符串表示拒绝，null 表示放行。
 *
 * 抽成纯函数是因为「只在开启时校验、关闭永不拦」这个方向性原本只写在
 * FeatureCard / CompactToggleRow 的 if (next) 里，而组件没有测试——
 * 评审实测把那个包裹去掉后 103 个测试全绿。方向性搬到这里就能被钉住。
 *
 * 关闭永不拦的理由：前置建筑后来被取消标记时，用户必须仍然能关掉这个功能。
 */
export function blockedReason(
  def: FeatureDef,
  f: HomeFeatures,
  options: PanelOptions,
  next: boolean,
): string | null {
  if (!next) return null;
  return def.canEnable?.(f, options) ?? null;
}

/** 读取某个功能当前是否开启。有 isOn 就用它，否则读 enabledKey。 */
export function isFeatureOn(def: FeatureDef, f: HomeFeatures): boolean {
  if (def.isOn) return def.isOn(f);
  return def.enabledKey !== null && Boolean(f[def.enabledKey]);
}
