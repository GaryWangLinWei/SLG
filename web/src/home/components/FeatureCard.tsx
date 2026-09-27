import { Settings2 } from 'lucide-react';
import type { PanelFeatures, PanelOptions } from '../types';
import { applyToggle, blockedReason, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { Toggle } from './Toggle';
import { toast } from '../../components/Toast';
import { openExternalUrl } from '../../utils/openExternalUrl';

/**
 * 功能卡片：固定高度 72px，内容锁成「标题行 + 恰好一行摘要」。
 * 高度由模板决定而不由内容决定——参数一律进弹窗，卡片上不放任何编辑控件。
 * 摘要超长单行截断，完整内容走 title 属性（hover 可见）。
 */
interface FeatureCardProps {
  def: FeatureDef;
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** canEnable 校验用（读 buildingOptions） */
  options: PanelOptions;
  /** PRO 锁定 */
  locked: boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

function ProBadge() {
  return (
    <button
      type="button"
      onClick={() => openExternalUrl('https://slgbot.com')}
      className="absolute -top-1.5 right-2 z-10 flex items-center gap-1 rounded-[var(--radius-full)] px-2 py-0.5 text-[11px] font-bold transition-all hover:scale-105"
      style={{
        background: 'var(--gold)',
        color: 'var(--gold-text)',
        textShadow: 'var(--gold-text-shadow)',
        border: '1px solid var(--gold-border)',
        boxShadow: 'var(--gold-shadow)',
      }}
      title="升级到 Pro 解锁"
    >
      PRO ↗
    </button>
  );
}

export function FeatureCard({ def, features, setFeatures, options, locked, onOpenPanel }: FeatureCardProps) {
  const permanentlyDisabled = Boolean(def.disabledHint);
  const on = !permanentlyDisabled && isFeatureOn(def, features);
  const disabled = locked || permanentlyDisabled || Boolean(def.disabledWhen?.(features));
  const summary = def.disabledHint ?? def.summarize(features);

  /**
   * 开启前跑 canEnable 前置校验（关闭永不拦截）。
   * 校验失败用非阻塞 toast 提示，不打断操作流。
   */
  const handleToggle = (next: boolean) => {
    const reason = blockedReason(def, features, options, next);
    if (reason) {
      toast.warning(reason);
      return;
    }
    setFeatures(applyToggle(def, features, next));
  };

  return (
    <div
      title={def.tooltip}
      className="relative box-border flex h-[72px] flex-col justify-between rounded-[var(--radius)] border px-3.5 py-3 transition-all hover:border-[var(--border-strong)]"
      style={{
        background: 'var(--bg-surface)',
        borderColor: on ? 'var(--accent)' : 'var(--border-default)',
        boxShadow: on
          ? 'var(--card-shadow), 0 0 0 1px var(--accent-soft), 0 0 12px var(--accent-soft)'
          : 'var(--card-shadow)',
      }}
    >
      {locked && <ProBadge />}

      <div className="flex items-center justify-between gap-2">
        <span
          className="truncate text-sm font-semibold"
          style={{ color: on ? 'var(--text-primary)' : 'var(--text-secondary)' }}
        >
          {def.title}
        </span>
        <span className="flex flex-shrink-0 items-center gap-2">
          {def.Panel && (
            <button
              type="button"
              title="参数设置"
              aria-label={`${def.title} 参数设置`}
              disabled={locked}
              onClick={() => onOpenPanel(def)}
              /* p-1.5 + -m-1.5：视觉大小不变，点击热区扩大到 26px */
              className="transition-colors disabled:cursor-not-allowed p-1.5 -m-1.5"
              style={{ color: locked ? 'var(--text-disabled)' : 'var(--text-muted)' }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          )}
          {def.enabledKey !== null && (
            <Toggle
              on={on}
              disabled={disabled}
              label={def.title}
              onChange={next => handleToggle(next)}
            />
          )}
        </span>
      </div>

      {/* 未开启且可开启时用 text-muted（对比度 4.6:1）；仅锁定/被压制才退到 disabled 色；
          disabledHint（如敬请期待）用 amber 高亮，明确传达"占位中" */}
      <div
        className={`truncate text-xs ${def.disabledHint ? 'font-medium text-amber-500' : ''}`}
        title={summary}
        style={{ color: def.disabledHint ? undefined : on ? 'var(--text-secondary)' : disabled ? 'var(--text-disabled)' : 'var(--text-muted)' }}
      >
        {summary}
      </div>
    </div>
  );
}
