import { Moon, Smartphone } from 'lucide-react';
import type { RunningControlView } from '../../utils/runningControlView';
import type { PanelFeatures } from '../types';

/**
 * 运行控制条：替代旧的渐变状态横幅。
 * 左侧是状态摘要（状态点 + 状态文字 + 设备/身份/宝石运行时状态），
 * 右侧是夜间下线开关、远程控制和主操作按钮。
 * 主操作按钮的分支逻辑来自旧 Home.tsx 的 renderRunningControl，
 * 具体 handler 由调用方通过 props 注入。
 */
interface RunControlBarProps {
  view: RunningControlView;
  deviceConnected: boolean;
  deviceLoading: boolean;
  activeConfigName: string;
  /** 宝石运行时状态文案，无内容时为 null */
  gemStatus: string | null;
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  onConnect: () => void;
  onRetry: () => void;
  onStart: () => void;
  onStop: () => void;
  onOpenRemoteControl: () => void;
}

/** 次级控件（夜间下线 / 远程控制）共用样式 */
const SECONDARY_CONTROL_CLASS =
  'flex items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1.5 text-xs transition-colors';

/** 主操作按钮共用样式 */
const ACTION_CLASS = 'rounded-[var(--radius-sm)] px-5 py-1.5 text-sm font-medium transition-colors';

function Separator() {
  return (
    <span className="text-xs" style={{ color: 'var(--border-strong)' }}>
      ·
    </span>
  );
}

export function RunControlBar({
  view,
  deviceConnected,
  deviceLoading,
  activeConfigName,
  gemStatus,
  features,
  setFeatures,
  onConnect,
  onRetry,
  onStart,
  onStop,
  onOpenRemoteControl,
}: RunControlBarProps) {
  const running = view.action === 'stop' || view.action === 'stopping';

  const renderAction = () => {
    switch (view.action) {
      case 'connect':
        return (
          <button
            type="button"
            onClick={onConnect}
            disabled={deviceLoading}
            className={`${ACTION_CLASS} disabled:opacity-50`}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            {deviceLoading ? '连接中...' : '连接设备'}
          </button>
        );
      case 'retry':
        return (
          <button
            type="button"
            onClick={onRetry}
            className={ACTION_CLASS}
            style={{ background: 'var(--warning)', color: '#fff' }}
          >
            状态读取失败，点击重试
          </button>
        );
      case 'loading':
        return (
          <button
            type="button"
            disabled
            className={`${ACTION_CLASS} cursor-not-allowed opacity-60`}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            状态读取中...
          </button>
        );
      case 'starting':
        return (
          <button
            type="button"
            disabled
            className={`${ACTION_CLASS} cursor-not-allowed opacity-60`}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            启动中...
          </button>
        );
      case 'stopping':
        return (
          <button
            type="button"
            disabled
            className={`${ACTION_CLASS} cursor-not-allowed opacity-60`}
            style={{ background: 'var(--danger)', color: '#fff' }}
          >
            停止中...
          </button>
        );
      case 'start':
        return (
          <button
            type="button"
            onClick={onStart}
            className={ACTION_CLASS}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            开始运行
          </button>
        );
      case 'stop':
        return (
          <button
            type="button"
            onClick={onStop}
            className={ACTION_CLASS}
            style={{ background: 'var(--danger)', color: '#fff' }}
          >
            停止运行
          </button>
        );
      default: {
        const exhaustive: never = view.action;
        return exhaustive;
      }
    }
  };

  return (
    <div
      className="sticky top-0 z-30 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border px-4 py-3"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className="h-2 w-2 flex-shrink-0 rounded-[var(--radius-full)]"
          style={{
            background: running ? 'var(--accent)' : 'var(--text-muted)',
            boxShadow: running ? '0 0 0 3px var(--accent-soft)' : undefined,
          }}
        />
        <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {view.bannerText}
        </span>

        <Separator />
        <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {deviceConnected ? '设备已连接' : '未连接设备'}
        </span>

        {activeConfigName && (
          <>
            <Separator />
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              身份 {activeConfigName}
            </span>
          </>
        )}

        {gemStatus !== null && (
          <>
            <Separator />
            <span
              className="text-xs"
              style={{ color: 'var(--text-secondary)' }}
              title="已采集数量每 5 分钟更新"
            >
              {gemStatus}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        {deviceConnected && (
          <label
            className={`${SECONDARY_CONTROL_CLASS} cursor-pointer`}
            title="开启后每天 02:00 自动强制关闭游戏，05:00 自动启动游戏，模拟玩家睡觉时段下线，降低被检测风险"
            style={{
              borderColor: features.nightMode ? 'var(--border-strong)' : 'var(--border-default)',
              color: features.nightMode ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={features.nightMode}
              onChange={e => setFeatures({ ...features, nightMode: e.target.checked })}
            />
            <Moon className="h-3.5 w-3.5" />
            <span>夜间下线 02-05点</span>
          </label>
        )}

        <button
          type="button"
          onClick={onOpenRemoteControl}
          className={SECONDARY_CONTROL_CLASS}
          style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span>远程控制</span>
        </button>

        {renderAction()}
      </div>
    </div>
  );
}
