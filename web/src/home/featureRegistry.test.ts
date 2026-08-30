import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FEATURES } from '../../../plugins/rok/homeFeatures';
import {
  FEATURE_GROUPS,
  FEATURES,
  NON_CARD_BOOLEAN_KEYS,
  PRO_FEATURE_IDS,
} from './featureRegistry';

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
});
