import { Settings2 } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import { applyToggle, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { Toggle } from './Toggle';

/**
 * 功能卡片：固定高度 72px，内容锁成「标题行 + 恰好一行摘要」。
 * 高度由模板决定而不由内容决定——参数一律进弹窗，卡片上不放任何编辑控件。
 * 摘要超长单行截断，完整内容走 title 属性（hover 可见）。
 */
interface FeatureCardProps {
  def: FeatureDef;
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** PRO 锁定 */
  locked: boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

export function ProBadge() {
  return (
    <span
      className="absolute -top-1.5 right-2 z-10 flex items-center gap-1 rounded-[var(--radius-full)] px-2 py-0.5 text-[11px] font-bold"
      style={{
        background: 'var(--warning)',
        color: '#fff',
      }}
      title="升级到 Pro 解锁"
    >
      PRO
    </span>
  );
}

export function FeatureCard({ def, features, setFeatures, locked, onOpenPanel }: FeatureCardProps) {
  const on = isFeatureOn(def, features);
  const disabled = locked || Boolean(def.disabledWhen?.(features));
  const summary = def.summarize(features);

  return (
    <div
      title={def.tooltip}
      className="relative box-border flex h-[72px] flex-col justify-between rounded-[var(--radius)] border px-3.5 py-3 transition-colors"
      style={{
        background: 'var(--bg-surface)',
        borderColor: on ? 'var(--border-strong)' : 'var(--border-default)',
      }}
    >
      {locked && <ProBadge />}

      <div className="flex items-center justify-between gap-2">
        <span
          className="truncate text-sm font-semibold"
          style={{ color: on ? 'var(--text-primary)' : 'var(--text-muted)' }}
        >
          {def.title}
        </span>
        <span className="flex flex-shrink-0 items-center gap-2">
          {def.Panel && (
            <button
              type="button"
              title="参数设置"
              aria-label={`${def.title} 参数设置`}
              disabled={disabled}
              onClick={() => onOpenPanel(def)}
              className="transition-colors disabled:cursor-not-allowed"
              style={{ color: disabled ? 'var(--text-disabled)' : 'var(--text-muted)' }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          )}
          {def.enabledKey !== null && (
            <Toggle
              on={on}
              disabled={disabled}
              label={def.title}
              onChange={next => setFeatures(applyToggle(def, features, next))}
            />
          )}
        </span>
      </div>

      <div
        className="truncate text-xs"
        title={summary}
        style={{ color: on ? 'var(--text-secondary)' : 'var(--text-disabled)' }}
      >
        {summary}
      </div>
    </div>
  );
}
