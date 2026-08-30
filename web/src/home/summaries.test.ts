import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FEATURES, type HomeFeatures } from '../../../plugins/rok/homeFeatures';
import {
  summarizeGemGather,
  summarizeGatherResources,
  summarizeCollectResources,
  summarizeBarbarian,
  summarizeRallyFort,
  summarizeJoinRally,
} from './summaries';

/** 用默认配置做基底，只覆盖关心的字段，避免每个用例手写 80 个字段 */
const f = (overrides: Partial<HomeFeatures> = {}): HomeFeatures => ({
  ...DEFAULT_HOME_FEATURES,
  ...overrides,
});

describe('summarizeGemGather', () => {
  it('默认配置显示模式、队伍、活跃/休息节奏', () => {
    expect(summarizeGemGather(f())).toBe('普通 · 队伍1 · 3h/1h');
  });

  it('多队伍按逗号连接', () => {
    expect(summarizeGemGather(f({ gemGatherMode: 'mixed', gemGatherTeams: [2, 3, 4] })))
      .toBe('混合 · 队伍2,3,4 · 3h/1h');
  });

  it('专注模式与自定义节奏', () => {
    expect(summarizeGemGather(f({ gemGatherMode: 'focus', gemGatherActiveHours: 4, gemGatherRestHours: 2 })))
      .toBe('专注 · 队伍1 · 4h/2h');
  });

  it('没有选队伍时给出提示而不是空串', () => {
    expect(summarizeGemGather(f({ gemGatherTeams: [] }))).toBe('普通 · 未选队伍 · 3h/1h');
  });

  it('分享宝石矿模式下不采集，摘要改为说明该模式', () => {
    expect(summarizeGemGather(f({ shareGemEnabled: true }))).toBe('分享宝石矿（小号用）');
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

  it('gemGatherTeams 为 null 时按未选队伍处理而不是抛异常', () => {
    expect(summarizeGemGather(f({ gemGatherTeams: null as unknown as HomeFeatures['gemGatherTeams'] })))
      .toBe('普通 · 未选队伍 · 3h/1h');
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
  it('默认为 ±2 等级模式', () => {
    expect(summarizeBarbarian(f())).toBe('L5±2 · 5次 · 队伍1');
  });

  it('固定等级模式不带后缀', () => {
    expect(summarizeBarbarian(f({ attackBarbarianLevelMode: 'fixed' }))).toBe('L5 · 5次 · 队伍1');
  });

  it('±1 模式与自定义次数、队伍', () => {
    expect(summarizeBarbarian(f({
      attackBarbarianLevelMode: 'plusMinus1',
      attackBarbarianLevel: 4,
      attackBarbarianCount: 20,
      attackBarbarianTeam: 3,
    }))).toBe('L4±1 · 20次 · 队伍3');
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
