import type { PanelProps } from '../types';

/**
 * 断线重连参数面板。
 *
 * 这个功能没有布尔开关：注册表里 enabledKey 为 null，isOn 读
 * autoReconnectIntervalMinutes > 0。所以下面这个数字框就是唯一的开关，
 * 填 0 即关闭——不要在这里补一个 Toggle。
 *
 * 原 JSX 里数字框夹在「断线」和「分钟后重连」两个词之间，那就是它全部的标签；
 * 卡片标题现在只写「断线重连」，所以这两个词必须随控件一起搬过来。
 */
export function ReconnectPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span className="whitespace-nowrap">断线</span>
        <input
          type="number"
          min={0}
          step={1}
          value={features.autoReconnectIntervalMinutes}
          disabled={disabled}
          aria-label="断线多少分钟后重连"
          onChange={(e) => setFeatures({
            ...features,
            autoReconnectIntervalMinutes: Math.max(0, Number(e.target.value) || 0),
          })}
          className="w-16 px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        />
        <span className="whitespace-nowrap">分钟后重连</span>
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>（0表示不重连）</span>
      </div>
    </div>
  );
}
