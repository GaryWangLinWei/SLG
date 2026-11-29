import { ACTION_TIER, requiredTierFor } from './actionTiers';
import { RiseOfKingdomsPlugin } from '../../plugins/rok';

/** spec §5.5：PRO 只覆盖前端 5 个 PRO 功能的入口动作（共 7 个 action id）。 */
const PRO_ACTION_IDS = [
  'gem-gather',
  'gem-gather-focus',
  'share-gem',
  'gather-shared-gem',
  'join-rally',
  'attack-barbarian',
  'switch-account',
];

describe('ACTION_TIER 快照', () => {
  it('覆盖插件注册的全部 action（新增 action 必须先归类，否则会静默漏锁）', () => {
    const pluginActionIds = RiseOfKingdomsPlugin.actions.map(a => a.id).sort();
    expect(pluginActionIds).toEqual(Object.keys(ACTION_TIER).sort());
  });

  it('PRO id 恰好是 spec §5.5 列出的 7 个', () => {
    const proKeys = Object.keys(ACTION_TIER).filter(id => ACTION_TIER[id] === 'pro').sort();
    expect(proKeys).toEqual([...PRO_ACTION_IDS].sort());
  });

  it.each(PRO_ACTION_IDS)('%s 标记为 pro', (id) => {
    expect(ACTION_TIER[id]).toBe('pro');
    expect(requiredTierFor(id)).toBe('pro');
  });

  it.each(['clear-shared-gem-pool', 'read-gem-count', 'quiz-master'])('%s 必须保持 free', (id) => {
    expect(ACTION_TIER[id]).toBe('free');
    expect(requiredTierFor(id)).toBe('free');
  });

  it('未登记的 action 默认 free（防误伤）', () => {
    expect(requiredTierFor('some-future-action')).toBe('free');
  });
});
