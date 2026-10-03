import type { PanelProps } from '../types';

/**
 * 受攻击召回参数面板：唯一参数是召回后的采集暂停时长（分钟）。
 * 宝石采集无条件包含，没有单独开关（设计已确认）。
 */
export function AttackRecallPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span className="whitespace-nowrap">召回后采集暂停</span>
        <input
          type="number"
          min={1}
          step={1}
          value={features.attackRecallPauseMinutes}
          disabled={disabled || !features.recallTroopsEnabled}
          aria-label="召回后采集暂停多少分钟"
          onChange={(e) => setFeatures({
            ...features,
            attackRecallPauseMinutes: Math.max(1, Number(e.target.value) || 1),
          })}
          className="w-16 px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        />
        <span className="whitespace-nowrap">分钟</span>
      </div>
    </div>
  );
}
