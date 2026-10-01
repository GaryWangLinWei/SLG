import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { PanelFeatures, PanelOptions } from '../types';
import { applyToggle, blockedReason, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { isNewFeature, markNewFeatureSeen, NEW_FEATURE_DOT_COLOR } from '../newFeatureBadge';
import { Toggle } from './Toggle';
import { toast } from '../../components/Toast';

/**
 * 辅助开关的紧凑胶囊。
 * 这些功能是「设一次就忘」的辅助项，给它们和智能采集宝石同等的视觉面积
 * 会误导注意力，所以不做卡片。
 */
interface CompactToggleRowProps {
  defs: FeatureDef[];
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** canEnable 校验用（读 buildingOptions） */
  options: PanelOptions;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

export function CompactToggleRow({
  defs,
  features,
  setFeatures,
  options,
  isLocked,
  onOpenPanel,
}: CompactToggleRowProps) {
  // 红点已读标记：切开关或开面板即消（与 FeatureCard 的规则一致）
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const dismiss = (id: string) => {
    markNewFeatureSeen(id);
    setDismissed(prev => new Set(prev).add(id));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {defs.map(def => {
        const permanentlyDisabled = Boolean(def.disabledHint);
        const on = !permanentlyDisabled && isFeatureOn(def, features);
        const locked = isLocked(def.id);
        const disabled = locked || permanentlyDisabled || Boolean(def.disabledWhen?.(features));
        const summary = def.summarize(features);
        const showDot = isNewFeature(def.id) && !dismissed.has(def.id);
        /** 开启前跑 canEnable 前置校验（关闭永不拦截），与 FeatureCard 一致；失败走非阻塞 toast */
        const handleToggle = (next: boolean) => {
          dismiss(def.id);
          const reason = blockedReason(def, features, options, next);
          if (reason) {
            toast.warning(reason);
            return;
          }
          setFeatures(applyToggle(def, features, next));
        };

        return (
          <div
            key={def.id}
            title={def.tooltip ? `${def.tooltip}\n${summary}` : summary}
            className="relative flex items-center gap-2 rounded-[var(--radius-full)] border px-3 py-1.5"
            style={{
              background: 'var(--bg-surface)',
              borderColor: on ? 'var(--border-strong)' : 'var(--border-default)',
            }}
          >
            {showDot && (
              <span
                className="absolute -left-0.5 -top-0.5 h-2 w-2 rounded-full"
                style={{ background: NEW_FEATURE_DOT_COLOR }}
                title="该功能近期有更新"
              />
            )}
            <span
              className="text-xs font-medium"
              style={{ color: on ? 'var(--text-primary)' : 'var(--text-muted)' }}
            >
              {def.title}
            </span>
            {/*
              断线重连（enabledKey 为 null）刻意不渲染开关，只给齿轮 ——
              它的开关状态由弹窗里的间隔值表达（填 0 即不重连）。
              注意：注册表里它有 setEnabled（写默认间隔 / 归零），那是防御性的，
              避免 applyToggle 静默无操作；但 UI 上不要给它加开关，否则关掉再开会把
              用户填的间隔重置成默认值，看起来像吞掉了输入。
            */}
            {def.enabledKey !== null && (
              <Toggle
                on={on}
                disabled={disabled}
                label={def.title}
                onChange={next => handleToggle(next)}
              />
            )}
            {def.Panel && (
              <button
                type="button"
                title="参数设置"
                aria-label={`${def.title} 参数设置`}
                disabled={locked}
                onClick={() => { dismiss(def.id); onOpenPanel(def); }}
                className="transition-colors disabled:cursor-not-allowed"
                style={{ color: locked ? 'var(--text-disabled)' : 'var(--text-muted)' }}
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
