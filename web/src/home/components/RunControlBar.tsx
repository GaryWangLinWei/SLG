import { useState } from 'react';
import { Moon, Smartphone, GraduationCap } from 'lucide-react';
import type { RunningControlView } from '../../utils/runningControlView';
import type { PanelFeatures } from '../types';
import { isNewFeature, markNewFeatureSeen, NEW_FEATURE_DOT_COLOR } from '../newFeatureBadge';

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
  /** 可切换的配置方案名，为空时「身份」退化为只读文字 */
  configNames: string[];
  /** 切换当前配置方案；运行中禁用（切号循环依赖 activeConfigName） */
  onConfigSwitch: (name: string) => void;
  /** 宝石运行时状态文案，无内容时为 null */
  gemStatus: string | null;
  /** 组合采集剩余时长文案（每秒更新），未在跑组合采集/时长不限时为 null */
  comboTimeLeft: string | null;
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  onConnect: () => void;
  onRetry: () => void;
  onStart: () => void;
  onStop: () => void;
  onOpenRemoteControl: () => void;
  /** 进入答题模式(置顶迷你窗);仅 Electron 环境传入,浏览器不显示该按钮 */
  onEnterQuizMode?: () => void;
  /** 进入答题模式前正在自动连接设备：按钮禁用并显示「连接中…」 */
  quizConnecting?: boolean;
}

/** 次级控件（夜间下线 / 远程控制）共用样式 */
const SECONDARY_CONTROL_CLASS =
  'flex items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1.5 text-xs transition-colors';

/** 主操作按钮共用样式：深蓝灰「指令」按钮（中性深色，不与翠绿运行态/红色停止冲突） */
const ACTION_CLASS = 'btn-primary rounded-[var(--radius-sm)] px-6 py-2 text-sm font-bold';

function Separator() {
  return (
    <span className="text-xs" style={{ color: 'var(--border-strong)' }}>
      ·
    </span>
  );
}

/** 答题模式按钮：点击即消红点（newFeatureBadge 的 quizMode 项，无面板功能的已读入口） */
function QuizModeButton({ onEnter, connecting }: { onEnter: () => void; connecting: boolean }) {
  const [showDot, setShowDot] = useState(() => isNewFeature('quizMode'));
  return (
    <button
      type="button"
      onClick={() => {
        if (showDot) {
          markNewFeatureSeen('quizMode');
          setShowDot(false);
        }
        onEnter();
      }}
      disabled={connecting}
      className={`${SECONDARY_CONTROL_CLASS} relative`}
      title="弹出置顶迷你窗,可叠在游戏画面上答题"
      style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)', opacity: connecting ? 0.5 : undefined }}
    >
      {showDot && (
        <span
          className="absolute left-1 top-1 h-1.5 w-1.5 rounded-full"
          style={{ background: NEW_FEATURE_DOT_COLOR }}
        />
      )}
      <GraduationCap className="h-3.5 w-3.5" />
      <span>{connecting ? '连接中…' : '答题模式'}</span>
    </button>
  );
}

export function RunControlBar({
  view,
  deviceConnected,
  deviceLoading,
  activeConfigName,
  configNames,
  onConfigSwitch,
  gemStatus,
  comboTimeLeft,
  features,
  setFeatures,
  onConnect,
  onRetry,
  onStart,
  onStop,
  onOpenRemoteControl,
  onEnterQuizMode,
  quizConnecting,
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
            className={`${ACTION_CLASS} disabled:cursor-not-allowed`}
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
            className={`${ACTION_CLASS} cursor-not-allowed`}
          >
            状态读取中...
          </button>
        );
      case 'starting':
        return (
          <button
            type="button"
            disabled
            className={`${ACTION_CLASS} cursor-not-allowed`}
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
      className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border px-4 py-3"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', boxShadow: 'var(--card-shadow)' }}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className={`h-2 w-2 flex-shrink-0 rounded-[var(--radius-full)] ${running ? 'status-live' : ''}`}
          style={{ background: running ? undefined : 'var(--text-muted)' }}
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
            {configNames.length > 0 ? (
              <label className="flex items-center gap-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                身份
                <select
                  value={activeConfigName}
                  onChange={(e) => {
                    if (e.target.value !== activeConfigName) onConfigSwitch(e.target.value);
                  }}
                  disabled={running}
                  title={running ? '运行中无法切换配置，请先停止' : undefined}
                  className="rounded-[var(--radius-sm)] border px-1.5 py-0.5 text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  {configNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                身份 {activeConfigName}
              </span>
            )}
          </>
        )}

        {gemStatus !== null && (
          <>
            <Separator />
            <span
              className="text-xs font-medium"
              style={{ color: 'var(--accent)' }}
              title="已采集数量每 5 分钟更新"
            >
              {gemStatus}
            </span>
          </>
        )}

        {comboTimeLeft !== null && (
          <>
            <Separator />
            <span
              className="text-xs"
              style={{ color: 'var(--text-secondary)' }}
              title="组合采集剩余时长，到时后自动停止或切换配置"
            >
              ⏳ 剩余 {comboTimeLeft}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        {/* 常渲染（未连接设备时禁用），避免连接状态变化导致布局跳动 */}
        <label
          className={`${SECONDARY_CONTROL_CLASS} ${deviceConnected ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
          title={
            deviceConnected
              ? '开启后每天 02:00 自动强制关闭游戏，05:00 自动启动游戏，模拟玩家睡觉时段下线，降低被检测风险'
              : '连接设备后可开启'
          }
          style={{
            borderColor: features.nightMode ? 'var(--accent)' : 'var(--border-default)',
            background: features.nightMode ? 'var(--accent-soft)' : undefined,
            color: features.nightMode ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          <input
            type="checkbox"
            className="sr-only"
            disabled={!deviceConnected}
            checked={features.nightMode}
            onChange={e => setFeatures({ ...features, nightMode: e.target.checked })}
          />
          <Moon className="h-3.5 w-3.5" />
          <span>夜间下线 02-05点</span>
        </label>

        <button
          type="button"
          onClick={onOpenRemoteControl}
          className={SECONDARY_CONTROL_CLASS}
          style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span>远程控制</span>
        </button>

        {onEnterQuizMode && <QuizModeButton onEnter={onEnterQuizMode} connecting={Boolean(quizConnecting)} />}

        {renderAction()}
      </div>
    </div>
  );
}
