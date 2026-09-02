import { useEffect, useState } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';

/**
 * 全局单例 toast：模块级状态 + 订阅广播，不依赖 React Context，
 * 任何组件（包括事件 handler）都能直接 `toast.warning(...)`。
 * 用法：在应用根部挂一次 <ToastHost />，然后随处调用 toast.warning / toast.info。
 */
type ToastKind = 'warning' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const DURATION_MS = 4000;
/** 同屏最多保留的条数，超出时挤掉最早的 */
const MAX_VISIBLE = 3;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<(next: ToastItem[]) => void>();

function emit() {
  for (const listener of listeners) listener(items);
}

function dismiss(id: number) {
  if (!items.some(t => t.id === id)) return;
  items = items.filter(t => t.id !== id);
  emit();
}

function push(kind: ToastKind, message: string) {
  const item: ToastItem = { id: nextId++, kind, message };
  items = [...items.slice(-(MAX_VISIBLE - 1)), item];
  emit();
  window.setTimeout(() => dismiss(item.id), DURATION_MS);
}

export const toast = {
  warning(message: string) {
    push('warning', message);
  },
  info(message: string) {
    push('info', message);
  },
};

const ICONS: Record<ToastKind, typeof AlertTriangle> = {
  warning: AlertTriangle,
  info: Info,
};

export function ToastHost() {
  const [current, setCurrent] = useState<ToastItem[]>(items);

  useEffect(() => {
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);

  if (current.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-4 z-[110] flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4"
    >
      {current.map(t => {
        const Icon = ICONS[t.kind];
        const tone = t.kind === 'warning' ? 'var(--warning)' : 'var(--accent)';
        return (
          <div
            key={t.id}
            className="toast-item pointer-events-auto flex items-start gap-2 rounded-[var(--radius)] border border-l-[3px] px-3.5 py-2.5 shadow-lg"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-default)',
              borderLeftColor: tone,
            }}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: tone }} />
            <p className="flex-1 text-sm leading-snug" style={{ color: 'var(--text-primary)' }}>
              {t.message}
            </p>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => dismiss(t.id)}
              className="shrink-0 transition-colors hover:opacity-70"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
