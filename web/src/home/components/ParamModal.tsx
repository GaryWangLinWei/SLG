import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { isFeatureOn, type FeatureDef } from '../featureRegistry';
import type { PanelFeatures, PanelOptions } from '../types';

/**
 * 参数居中弹窗。宽 672px，超高时内部滚动。
 *
 * 参数即时生效——面板内部直接调 setFeatures，不引入草稿态。
 * 理由：草稿态要为 20 个功能各写一份合并逻辑，且会和切号时的 profile
 * 配置加载相互干扰。所以底部只有「完成」，没有「取消」。
 */
interface ParamModalProps {
  def: FeatureDef | null;
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** 透传给面板，供其内部子选项做 PRO 判定 */
  isLocked: (featureId: string) => boolean;
  /** 透传给面板的下拉选项数据 */
  options: PanelOptions;
  /** 透传给面板：把「清除已完成」结果写回调度层的模块级进度记录 */
  syncLoopCompleted: (kind: 'buildings' | 'techs', completed: boolean[]) => void;
  onClose: () => void;
}

export function ParamModal({ def, features, setFeatures, isLocked, options, syncLoopCompleted, onClose }: ParamModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!def) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [def, onClose]);

  useEffect(() => {
    if (!def) return;
    closeButtonRef.current?.focus();
  }, [def]);

  if (!def || !def.Panel) return null;

  const Panel = def.Panel;
  const on = isFeatureOn(def, features);
  const disabled = Boolean(def.disabledHint) || Boolean(def.disabledWhen?.(features));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={def.title}
        className="flex max-h-[80vh] w-full max-w-[672px] flex-col rounded-[var(--radius)] shadow-xl"
        style={{ background: 'var(--bg-surface)' }}
        onClick={e => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {def.title}
            </span>
            <span className="text-xs" style={{ color: on ? 'var(--accent)' : 'var(--text-muted)' }}>
              {on ? '已开启' : '未开启'}
            </span>
          </div>
          <button
            type="button"
            ref={closeButtonRef}
            onClick={onClose}
            aria-label="关闭"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <Panel features={features} setFeatures={setFeatures} disabled={disabled} isLocked={isLocked} options={options} syncLoopCompleted={syncLoopCompleted} />
        </div>

        <div
          className="flex justify-end border-t px-5 py-3"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-[var(--radius-sm)] px-5 py-1.5 text-sm font-medium"
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
