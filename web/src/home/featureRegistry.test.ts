import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES,
  DEFAULT_HOME_FEATURES,
  type HomeFeatures,
} from '../../../plugins/rok/homeFeatures';
import {
  applyToggle,
  blockedReason,
  FEATURE_GROUPS,
  FEATURES,
  isFeatureOn,
  NON_CARD_BOOLEAN_KEYS,
  PRO_CARD_IDS,
  PRO_FEATURE_IDS,
} from './featureRegistry';
import type { PanelOptions } from './types';

/** 按 id 取注册表条目；取不到直接抛，避免用例悄悄跳过 */
const defOf = (id: string) => {
  const def = FEATURES.find(d => d.id === id);
  if (!def) throw new Error(`注册表里找不到 ${id}`);
  return def;
};

/** 基于默认配置造一份 HomeFeatures */
const f = (overrides: Partial<HomeFeatures> = {}): HomeFeatures => ({
  ...DEFAULT_HOME_FEATURES,
  ...overrides,
});

describe('功能注册表完备性', () => {
  it('每个功能 id 唯一', () => {
    const ids = FEATURES.map(d => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每个功能的 enabledKey 唯一（null 除外）', () => {
    const keys = FEATURES.map(d => d.enabledKey).filter((k): k is NonNullable<typeof k> => k !== null);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每个 enabledKey 在 HomeFeatures 中确实是布尔字段', () => {
    for (const def of FEATURES) {
      if (def.enabledKey === null) continue;
      expect(typeof (DEFAULT_HOME_FEATURES as unknown as Record<string, unknown>)[def.enabledKey])
        .toBe('boolean');
    }
  });

  it('每个功能归属的分组都已定义', () => {
    const groupIds = new Set(FEATURE_GROUPS.map(g => g.id));
    for (const def of FEATURES) {
      expect(groupIds.has(def.group)).toBe(true);
    }
  });

  it('每个分组至少有一个功能', () => {
    for (const group of FEATURE_GROUPS) {
      expect(FEATURES.some(d => d.group === group.id)).toBe(true);
    }
  });

  it('每个功能都有摘要函数，且对默认配置返回非空字符串', () => {
    for (const def of FEATURES) {
      const text = def.summarize(DEFAULT_HOME_FEATURES);
      expect(typeof text, `${def.id} 的 summarize 必须返回字符串`).toBe('string');
      expect(text.length, `${def.id} 的摘要不能为空`).toBeGreaterThan(0);
    }
  });

  /**
   * 这条是整个注册表最有价值的测试。
   *
   * HomeFeatures 里每个布尔字段，要么是某个功能卡片的主开关，要么必须显式登记在
   * NON_CARD_BOOLEAN_KEYS 里（子选项 / 运行控制条 / 账号调度）。
   * 以后有人往 HomeFeatures 加了新开关但忘了在首页接上，这条测试会直接报红。
   */
  it('HomeFeatures 的每个布尔字段都已被分类', () => {
    const booleanKeys = Object.entries(DEFAULT_HOME_FEATURES)
      .filter(([, v]) => typeof v === 'boolean')
      .map(([k]) => k);

    const cardKeys = new Set(FEATURES.map(d => d.enabledKey).filter(Boolean));
    const declared = new Set<string>([...cardKeys, ...NON_CARD_BOOLEAN_KEYS] as string[]);

    const unclassified = booleanKeys.filter(k => !declared.has(k));
    expect(
      unclassified,
      `以下布尔字段既不是卡片开关也没登记为非卡片字段：${unclassified.join(', ')}。` +
      '请在 featureRegistry.ts 里给它加一条 FEATURES 记录，或登记进 NON_CARD_BOOLEAN_KEYS。',
    ).toEqual([]);
  });

  it('NON_CARD_BOOLEAN_KEYS 里不能出现已经是卡片开关的字段', () => {
    const cardKeys = new Set(FEATURES.map(d => d.enabledKey).filter(Boolean));
    const overlap = NON_CARD_BOOLEAN_KEYS.filter(k => cardKeys.has(k));
    expect(overlap).toEqual([]);
  });

  it('NON_CARD_BOOLEAN_KEYS 里不能有 HomeFeatures 中不存在的字段', () => {
    const stale = NON_CARD_BOOLEAN_KEYS.filter(
      k => typeof (DEFAULT_HOME_FEATURES as unknown as Record<string, unknown>)[k] !== 'boolean',
    );
    expect(stale).toEqual([]);
  });
});

describe('PRO 功能', () => {
  it('标记 proOnly 的功能与 PRO_FEATURE_IDS 一致', () => {
    const flagged = FEATURES.filter(d => d.proOnly).map(d => d.id).sort();
    expect(flagged).toEqual(['attackBarbarian', 'gemGather', 'joinRally']);
  });

  it('PRO_FEATURE_IDS 保留了不属于卡片的 PRO 项', () => {
    // autoSwitchAccount 是账号调度条，shareGem 是宝石面板里的子选项，
    // 两者都受 PRO 限制但不是功能卡片，必须保留在这个列表里
    expect(PRO_FEATURE_IDS).toContain('autoSwitchAccount');
    expect(PRO_FEATURE_IDS).toContain('shareGem');
  });

  it('PRO_CARD_IDS 里每个 id 都存在于 FEATURES 且标了 proOnly', () => {
    const byId = new Map(FEATURES.map(d => [d.id, d]));
    for (const id of PRO_CARD_IDS) {
      expect(byId.get(id)?.proOnly, `${id} 不是已注册的 proOnly 卡片`).toBe(true);
    }
  });
});

describe('applyToggle', () => {
  it('普通功能只写自己的 enabledKey', () => {
    const next = applyToggle(defOf('gemGather'), DEFAULT_HOME_FEATURES, true);
    expect(next.gemGatherEnabled).toBe(true);
    // 不应波及别的字段
    expect(next.gatherResources).toBe(DEFAULT_HOME_FEATURES.gatherResources);
  });

  it('自动开盾开启时同时写 attackDetectEnabled 和 autoShieldEnabled', () => {
    const next = applyToggle(defOf('autoShield'), DEFAULT_HOME_FEATURES, true);
    expect(next.attackDetectEnabled).toBe(true);
    expect(next.autoShieldEnabled).toBe(true);
  });

  it('自动开盾关闭时两个字段一起清掉', () => {
    const on = applyToggle(defOf('autoShield'), DEFAULT_HOME_FEATURES, true);
    const off = applyToggle(defOf('autoShield'), on, false);
    expect(off.attackDetectEnabled).toBe(false);
    expect(off.autoShieldEnabled).toBe(false);
  });

  it('断线重连开启时写入默认间隔', () => {
    const next = applyToggle(defOf('autoReconnect'), f({ autoReconnectIntervalMinutes: 0 }), true);
    expect(next.autoReconnectIntervalMinutes).toBe(DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES);
  });

  it('断线重连关闭时间隔归零', () => {
    const next = applyToggle(defOf('autoReconnect'), f({ autoReconnectIntervalMinutes: 5 }), false);
    expect(next.autoReconnectIntervalMinutes).toBe(0);
  });

  it('不修改传入的对象', () => {
    const before = { ...DEFAULT_HOME_FEATURES };
    applyToggle(defOf('gemGather'), DEFAULT_HOME_FEATURES, true);
    expect(DEFAULT_HOME_FEATURES).toEqual(before);
  });
});

describe('isFeatureOn', () => {
  it('普通功能读自己的 enabledKey', () => {
    expect(isFeatureOn(defOf('gemGather'), f({ gemGatherEnabled: true }))).toBe(true);
    expect(isFeatureOn(defOf('gemGather'), f({ gemGatherEnabled: false }))).toBe(false);
  });

  it('自动开盾读 attackDetectEnabled', () => {
    expect(isFeatureOn(defOf('autoShield'), f({ attackDetectEnabled: true }))).toBe(true);
  });

  it('断线重连按间隔大于 0 判断开启', () => {
    expect(isFeatureOn(defOf('autoReconnect'), f({ autoReconnectIntervalMinutes: 5 }))).toBe(true);
  });

  it('断线重连间隔为 0 视为关闭', () => {
    expect(isFeatureOn(defOf('autoReconnect'), f({ autoReconnectIntervalMinutes: 0 }))).toBe(false);
  });

  it('断线重连间隔为负数也视为关闭', () => {
    expect(isFeatureOn(defOf('autoReconnect'), f({ autoReconnectIntervalMinutes: -1 }))).toBe(false);
  });

  /**
   * 面板是被注册表值导入的 .tsx 模块。如果哪天出现运行时循环依赖，
   * 组件在模块求值时会是 undefined，而注册表只会静默持有 Panel: undefined —— 不抛错、测试照绿，
   * 直到 UI 装配时才炸。这条断言把那个窗口关掉。
   */
  it('已登记 Panel 的功能，其 Panel 必须是可渲染的组件', () => {
    for (const def of FEATURES) {
      if (!('Panel' in def)) continue;
      expect(typeof def.Panel, `${def.id} 的 Panel 不是函数（可能是循环依赖导致求值为 undefined）`)
        .toBe('function');
    }
  });
});

/**
 * canEnable 是从旧 JSX 开关 onChange 里搬过来的前置条件校验。
 * 它只在「开启」方向生效，关闭永远不能被拦住——否则用户会被卡在一个开着的
 * 功能上关不掉。文案必须与旧 JSX 的 alert 逐字一致。
 */
describe('开启前置校验 canEnable', () => {
  const opts = (buildingOptions: string[]): PanelOptions => ({
    buildingOptions,
    economicTechs: [],
    militaryTechs: [],
  });

  const cases: Array<{ id: string; building: string; message: string }> = [
    { id: 'autoResearch', building: '学院', message: '请在坐标配置页标记学院位置' },
    { id: 'autoExplore', building: '斥候营地', message: '请在坐标配置页标记斥候营地位置' },
    { id: 'autoCaveExplore', building: '斥候营地', message: '请在坐标配置页标记斥候营地位置' },
    { id: 'produceMaterial', building: '铁匠铺', message: '请在坐标配置页标记铁匠铺位置' },
    { id: 'tavernChest', building: '酒馆', message: '请在坐标配置页标记酒馆位置' },
  ];

  for (const c of cases) {
    it(`${c.id} 缺少${c.building}时拒绝开启并给出原文案`, () => {
      expect(defOf(c.id).canEnable?.(f(), opts([]))).toBe(c.message);
    });

    it(`${c.id} 已标记${c.building}时放行`, () => {
      expect(defOf(c.id).canEnable?.(f(), opts([c.building]))).toBeNull();
    });
  }

  /**
   * 自动训练兵种单列一条：它是建筑类守卫里唯一「要求多个建筑全部标记」且
   * 文案随缺失项变化的。中间那个断言钉住「只列缺失项」——
   * 如果实现退化成固定文案，它和第一个断言不可能同时通过。
   */
  it('自动训练兵种要求四个建筑全部标记，且只提示缺失的那几个', () => {
    const def = defOf('trainTroops');
    expect(def.canEnable?.(f(), opts([]))).toBe('请在坐标配置页标记兵营、马厩、靶场、攻城武器厂位置');
    expect(def.canEnable?.(f(), opts(['兵营', '马厩']))).toBe('请在坐标配置页标记靶场、攻城武器厂位置');
    expect(def.canEnable?.(f(), opts(['兵营', '马厩', '靶场', '攻城武器厂']))).toBeNull();
  });

  /** 受攻击召回与自动开盾是并列独立功能：不设 canEnable 前置守卫 */
  it('受攻击召回无需先开启攻击检测即可开启', () => {
    const def = defOf('attackRecall');
    expect(def.canEnable).toBeUndefined();
    expect(def.canEnable?.({ ...f(), attackDetectEnabled: false }, opts([]))).toBeUndefined();
  });

  /** 资源援助不走建筑使用：目标坐标 + 至少一项运输次数 */
  it('资源援助要求目标坐标和至少一项运输次数', () => {
    const def = defOf('resourceAid');
    expect(def.canEnable?.({ ...f(), resourceAidX: 0, resourceAidY: 0 }, opts([])))
      .toBe('请先在参数里填写目标坐标和至少一项运输次数');
    expect(def.canEnable?.({
      ...f(),
      resourceAidX: 10,
      resourceAidY: 20,
      resourceAidCounts: { food: 1, wood: 0, stone: 0, gold: 0 },
    }, opts([]))).toBeNull();
    // 坐标齐全但运输次数全为 0 仍拒绝
    expect(def.canEnable?.({
      ...f(),
      resourceAidX: 10,
      resourceAidY: 20,
      resourceAidCounts: { food: 0, wood: 0, stone: 0, gold: 0 },
    }, opts([]))).toBe('请先在参数里填写目标坐标和至少一项运输次数');
  });

  /** 多一个 canEnable 就意味着多一处开关拦截，必须是有意添加而不是复制粘贴带进来的 */
  it('只有这八个功能定义了 canEnable', () => {
    const withGuard = FEATURES.filter(d => d.canEnable).map(d => d.id).sort();
    expect(withGuard).toEqual([...cases.map(c => c.id), 'trainTroops', 'resourceAid'].sort());
  });
});

/**
 * blockedReason 把「只在开启时校验、关闭永不拦」的方向性从组件里搬进纯函数。
 * 上面那组用例直接调 canEnable，证明了七个谓词本身，但对方向性一无所知——
 * 评审实测删掉组件里的 if (next) 包裹，103 个测试全绿。这一组就是补上的屏障。
 */
describe('blockedReason', () => {
  const opts = (buildingOptions: string[]): PanelOptions => ({
    buildingOptions,
    economicTechs: [],
    militaryTechs: [],
  });

  it('关闭时永不拦截，即使前置建筑已不存在', () => {
    // 这条是核心：前置建筑被取消标记后，用户必须仍能关掉功能，
    // 否则会被困在一个开着但跑不动的功能上。
    expect(blockedReason(defOf('autoResearch'), f(), opts([]), false)).toBeNull();
    expect(blockedReason(defOf('trainTroops'), f(), opts([]), false)).toBeNull();
  });

  it('开启时前置建筑缺失则拦截并给出提示', () => {
    expect(blockedReason(defOf('autoResearch'), f(), opts([]), true))
      .toBe('请在坐标配置页标记学院位置');
  });

  it('开启时前置建筑齐全则放行', () => {
    expect(blockedReason(defOf('autoResearch'), f(), opts(['学院']), true)).toBeNull();
  });

  it('没有 canEnable 的功能两个方向都放行', () => {
    const def = defOf('helpTeammates');
    expect(def.canEnable).toBeUndefined();
    expect(blockedReason(def, f(), opts([]), true)).toBeNull();
    expect(blockedReason(def, f(), opts([]), false)).toBeNull();
  });
});
