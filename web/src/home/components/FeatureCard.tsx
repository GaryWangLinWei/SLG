import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { PanelFeatures, PanelOptions } from '../types';
import { applyToggle, blockedReason, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { isNewFeature, markNewFeatureSeen, NEW_FEATURE_DOT_COLOR } from '../newFeatureBadge';
import { Toggle } from './Toggle';
import { toast } from '../../components/Toast';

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

/**
 * proOnly 功能的永久标识，加在卡片标题后面。
 * 锁定与解锁样式一致（金底、不可点击），仅用于区分哪些功能是 PRO 专属。
 */
function ProBadge() {
  return (
    <span
      className="flex-shrink-0 rounded-[var(--radius-full)] px-1.5 py-px text-[10px] font-bold leading-none"
      style={{
        background: 'var(--gold)',
        color: 'var(--gold-text)',
        textShadow: 'var(--gold-text-shadow)',
        border: '1px solid var(--gold-border)',
      }}
      title="Pro 专属功能"
    >
      PRO
    </span>
  );
}

export function FeatureCard({ def, features, setFeatures, options, locked, onOpenPanel }: FeatureCardProps) {
  const permanentlyDisabled = Boolean(def.disabledHint);
  const on = !permanentlyDisabled && isFeatureOn(def, features);
  const disabled = locked || permanentlyDisabled || Boolean(def.disabledWhen?.(features));
  const summary = def.disabledHint ?? def.summarize(features);
  // 红点已读入口：有面板的功能开面板即消；无面板的功能切开关即消（新功能登场场景）
  const [showNewBadge, setShowNewBadge] = useState(() => isNewFeature(def.id));

  const dismissNewBadge = () => {
    if (showNewBadge) {
      markNewFeatureSeen(def.id);
      setShowNewBadge(false);
    }
  };

  const openPanel = () => {
    dismissNewBadge();
    onOpenPanel(def);
  };

  /**
   * 开启前跑 canEnable 前置校验（关闭永不拦截）。
   * 校验失败用非阻塞 toast 提示，不打断操作流。
   */
  const handleToggle = (next: boolean) => {
    dismissNewBadge();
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
      {showNewBadge && (
        <span
          className="absolute left-2 top-2 z-10 h-2 w-2 rounded-full"
          style={{ background: NEW_FEATURE_DOT_COLOR }}
          title="该功能近期有更新，打开参数设置查看"
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="truncate text-sm font-semibold"
            style={{ color: on ? 'var(--text-primary)' : 'var(--text-secondary)' }}
          >
            {def.title}
          </span>
          {def.proOnly && <ProBadge />}
        </div>
        <span className="flex flex-shrink-0 items-center gap-2">
          {def.Panel && (
            <button
              type="button"
              title="参数设置"
              aria-label={`${def.title} 参数设置`}
              disabled={locked}
              onClick={openPanel}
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
