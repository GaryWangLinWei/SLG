import type { RefObject } from 'react';
import { ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';

/**
 * 运行日志区。固定 320px 高度常开——已明确不做折叠与拖拽调整。
 * containerRef 由调用方持有，用于日志追加后自动滚到底部。
 */
interface LogPanelProps {
  logs: string[];
  containerRef: RefObject<HTMLDivElement>;
}

export function LogPanel({ logs, containerRef }: LogPanelProps) {
  return (
    <div
      className="rounded-[var(--radius)] border p-4"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', boxShadow: 'var(--card-shadow)' }}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ScrollText className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            运行日志
          </h3>
        </div>
        <Link to="/tasks" className="text-xs" style={{ color: 'var(--text-muted)' }}>
          任务日志
        </Link>
      </div>
      <div
        ref={containerRef}
        className="h-80 overflow-y-auto rounded-[var(--radius-sm)] p-4 font-mono text-sm"
        style={{ background: 'var(--log-bg)' }}
      >
        {logs.length === 0 ? (
          <div
            className="flex h-full items-center justify-center"
            style={{ color: 'var(--log-text)' }}
          >
            等待开始运行...
          </div>
        ) : (
          logs.map((log, i) => (
            <div key={i} className="py-0.5" style={{ color: 'var(--log-text)' }}>
              {log}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
