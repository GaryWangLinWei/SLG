import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FEATURES, type HomeFeatures } from '../../../plugins/rok/homeFeatures';
import {
  summarizeGemGather,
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
  summarizeWorldChat,
  summarizeReconnect,
  summarizeAutoShield,
  summarizeNoConfig,
} from './summaries';

/** 用默认配置做基底，只覆盖关心的字段，避免每个用例手写 80 个字段 */
const f = (overrides: Partial<HomeFeatures> = {}): HomeFeatures => ({
  ...DEFAULT_HOME_FEATURES,
  ...overrides,
});

describe('summarizeGemGather', () => {
  it('默认配置（组合采集）且未选角色时给出提示', () => {
    expect(summarizeGemGather(f())).toBe('组合采集 · 未选角色');
  });

  it('常规采集显示模式、队伍、活跃/休息节奏', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal' }))).toBe('普通 · 队伍1 · 3h/1h');
  });

  it('常规采集多队伍按逗号连接', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal', gemGatherMode: 'mixed', gemGatherTeams: [2, 3, 4] })))
      .toBe('混合 · 队伍2,3,4 · 3h/1h');
  });

  it('常规采集专注模式与自定义节奏', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal', gemGatherMode: 'focus', gemGatherActiveHours: 4, gemGatherRestHours: 2 })))
      .toBe('专注 · 队伍1 · 4h/2h');
  });

  it('常规采集没有选队伍时给出提示而不是空串', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal', gemGatherTeams: [] }))).toBe('普通 · 未选队伍 · 3h/1h');
  });

  it('老配置（style 为 normal）勾了分享宝石矿时，摘要改为说明该模式', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal', shareGemEnabled: true }))).toBe('分享宝石矿（小号用）');
  });

  it('常规采集 gemGatherTeams 为 null 时按未选队伍处理而不是抛异常', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'normal', gemGatherTeams: null as unknown as HomeFeatures['gemGatherTeams'] })))
      .toBe('普通 · 未选队伍 · 3h/1h');
  });

  it('组合采集模式按角色展示摘要', () => {
    expect(summarizeGemGather(f({ gemGatherStyle: 'share' }))).toBe('组合采集 · 未选角色');
    expect(summarizeGemGather(f({ gemGatherStyle: 'share', gemGatherSharedOnly: true })))
      .toBe('组合采集 · 采集分享矿（大号用）');
    expect(summarizeGemGather(f({ gemGatherStyle: 'share', shareGemEnabled: true })))
      .toBe('组合采集 · 分享宝石矿（小号用）');
  });
});

describe('summarizeGatherResources', () => {
  it('默认 4 项资源，显示前两项加总数', () => {
    expect(summarizeGatherResources(f())).toBe('农田L5 · 伐木场L4 · 等 4 项');
  });

  it('只有两项时不加总数后缀', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '农田', level: 5 }, { type: '石矿', level: 3 }],
    }))).toBe('农田L5 · 石矿L3');
  });

  it('空 type 的槽位不计入', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '金矿', level: 2 }, { type: '', level: 1 }, { type: '', level: 1 }],
    }))).toBe('金矿L2');
  });

  it('全部未选时给出提示', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '', level: 1 }],
    }))).toBe('未选资源类型');
  });

  it('gatherTasks 为 null 时按未选处理而不是抛异常', () => {
    expect(summarizeGatherResources(f({ gatherTasks: null as unknown as HomeFeatures['gatherTasks'] })))
      .toBe('未选资源类型');
  });
});

describe('summarizeCollectResources', () => {
  it('显示间隔分钟', () => {
    expect(summarizeCollectResources(f({ collectResourcesIntervalMinutes: 30 }))).toBe('每 30 分钟');
  });

  it('默认间隔为 240 分钟', () => {
    expect(summarizeCollectResources(f())).toBe('每 240 分钟');
  });
});

describe('summarizeBarbarian', () => {
  it('默认等级范围', () => {
    expect(summarizeBarbarian(f())).toBe('L3~7 · 5次 · 队伍1');
  });

  it('自定义等级范围', () => {
    expect(summarizeBarbarian(f({ attackBarbarianLevelMin: 3, attackBarbarianLevelMax: 7 }))).toBe('L3~7 · 5次 · 队伍1');
  });

  it('自定义范围与次数、队伍', () => {
    expect(summarizeBarbarian(f({
      attackBarbarianLevelMin: 3,
      attackBarbarianLevelMax: 5,
      attackBarbarianCount: 20,
      attackBarbarianTeam: 3,
    }))).toBe('L3~5 · 20次 · 队伍3');
  });
});

describe('summarizeRallyFort', () => {
  it('等级为 0 表示不限等级', () => {
    expect(summarizeRallyFort(f())).toBe('等级不限 · 队伍1');
  });

  it('指定等级时显示等级', () => {
    expect(summarizeRallyFort(f({ rallyFortLevel: 4, rallyFortTeam: 2 }))).toBe('L4 · 队伍2');
  });

  it('开启备用队伍时追加备用队编号', () => {
    expect(summarizeRallyFort(f({
      rallyFortLevel: 4,
      rallyFortFallbackTeam: true,
      rallyFortFallbackTeamNum: 5,
    }))).toBe('L4 · 队伍1 · 含备用队5');
  });
});

describe('summarizeJoinRally', () => {
  it('默认两个目标都开', () => {
    expect(summarizeJoinRally(f())).toBe('城寨+洛哈尔 · 距离50 · 队伍1');
  });

  it('只开城寨', () => {
    expect(summarizeJoinRally(f({ joinRallyTargetLohar: false })))
      .toBe('城寨 · 距离50 · 队伍1');
  });

  it('两个目标都关时给出提示', () => {
    expect(summarizeJoinRally(f({ joinRallyTargetFort: false, joinRallyTargetLohar: false })))
      .toBe('未选集结目标');
  });

  it('使用默认队伍时不显示队伍编号', () => {
    expect(summarizeJoinRally(f({ joinRallyUseDefaultTeam: true })))
      .toBe('城寨+洛哈尔 · 距离50 · 默认队伍');
  });
});

describe('summarizeTrainTroops', () => {
  it('默认全部为 0，视为未选', () => {
    expect(summarizeTrainTroops(f())).toBe('未选训练建筑');
  });

  it('只列出数量大于 0 的建筑', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 0, '靶场': 2, '攻城武器厂': 0 },
    }))).toBe('兵营/靶场');
  });

  it('开启晋升的建筑数量追加在后面', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 1, '靶场': 0, '攻城武器厂': 0 },
      trainPromote: { '兵营': true, '马厩': false, '靶场': true, '攻城武器厂': false },
    }))).toBe('兵营/马厩 · 1 项晋升');
  });
});

describe('summarizeUpgradeBuildings', () => {
  it('默认 5 个空槽位视为未选', () => {
    expect(summarizeUpgradeBuildings(f())).toBe('未选建筑');
  });

  it('统计非空槽位数量', () => {
    expect(summarizeUpgradeBuildings(f({
      selectedBuildings: ['市政厅', '兵营', '', '', ''],
    }))).toBe('已选 2 个建筑');
  });
});

describe('summarizeResearch', () => {
  it('默认未选科技', () => {
    expect(summarizeResearch(f())).toBe('未选科技');
  });

  it('统计非空槽位数量', () => {
    expect(summarizeResearch(f({
      selectedTechs: ['农业', '', '锻造', '', ''],
    }))).toBe('已选 2 项科技');
  });
});

describe('summarizeProduceMaterial', () => {
  it('翻译材料类型', () => {
    expect(summarizeProduceMaterial(f())).toBe('皮革');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'iron' }))).toBe('铁');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'ebony' }))).toBe('黑檀');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'bone' }))).toBe('骨');
  });
});

describe('summarizeDonateTech', () => {
  it('默认随时捐献', () => {
    expect(summarizeDonateTech(f())).toBe('随时捐献');
  });

  it('开启后只在 0 点之后捐献', () => {
    expect(summarizeDonateTech(f({ donateAfterMidnight: true }))).toBe('0 点之后捐献');
  });
});

describe('summarizeWorldChat', () => {
  it('默认三条空消息', () => {
    expect(summarizeWorldChat(f())).toBe('未填消息 · 每 300 秒');
  });

  it('只统计非空白消息', () => {
    expect(summarizeWorldChat(f({
      worldChatMessages: ['来我们联盟', '   ', '招人'],
      worldChatInterval: 600,
    }))).toBe('2 条消息 · 每 600 秒');
  });
});

describe('summarizeReconnect', () => {
  it('0 分钟表示不重连', () => {
    expect(summarizeReconnect(f({ autoReconnectIntervalMinutes: 0 }))).toBe('不重连');
  });

  it('默认 5 分钟后重连', () => {
    expect(summarizeReconnect(f())).toBe('断线 5 分钟后重连');
  });
});

describe('无参数功能的固定摘要', () => {
  it('自动开盾说明触发条件', () => {
    expect(summarizeAutoShield(f())).toBe('受攻击时自动开盾');
  });

  it('其余无参数功能统一显示无需配置', () => {
    expect(summarizeNoConfig(f())).toBe('无需配置');
  });
});

describe('stale config 降级（不抛异常）', () => {
  // 这些字段来自磁盘配置。对象展开只能补「缺失」的键，救不了「键存在但值为 null」。
  // 而摘要函数在卡片渲染路径上同步调用，一个 TypeError 会让整个首页白屏，
  // 所以这里的契约是：坏数据降级成「未选」文案，绝不抛异常。
  const nullAs = <K extends keyof HomeFeatures>(key: K) =>
    ({ [key]: null } as unknown as Partial<HomeFeatures>);

  it('trainTasks 为 null 时按未选处理', () => {
    expect(summarizeTrainTroops(f(nullAs('trainTasks')))).toBe('未选训练建筑');
  });

  it('trainPromote 为 null 时不影响已选建筑的统计', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 0, '靶场': 0, '攻城武器厂': 0 },
      ...nullAs('trainPromote'),
    }))).toBe('兵营');
  });

  it('selectedBuildings 为 null 时按未选处理', () => {
    expect(summarizeUpgradeBuildings(f(nullAs('selectedBuildings')))).toBe('未选建筑');
  });

  it('selectedTechs 为 null 时按未选处理', () => {
    expect(summarizeResearch(f(nullAs('selectedTechs')))).toBe('未选科技');
  });

  it('worldChatMessages 为 null 时按未填处理', () => {
    expect(summarizeWorldChat(f(nullAs('worldChatMessages')))).toBe('未填消息 · 每 300 秒');
  });

  it('produceMaterialType 为 null 时不渲染出 undefined', () => {
    expect(summarizeProduceMaterial(f(nullAs('produceMaterialType')))).toBe('未选材料');
  });
});
