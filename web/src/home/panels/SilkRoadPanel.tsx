/**
 * 丝绸之路面板：出发点坐标 X/Y。
 * 坐标按 1600×900 游戏画面设计，X 上限 1199、Y 上限 749。
 */
import type { PanelProps } from '../types';

export function SilkRoadPanel({ features, setFeatures, disabled }: PanelProps) {
  const dis = disabled || !features.silkRoadEnabled;
  const numCls = "w-16 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50";
  const numStyle = { background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>出发点坐标</span>
        <div className="flex items-center gap-1">
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>X</span>
          <input type="number" value={features.silkRoadStartX ?? 0}
            onChange={(e) => setFeatures({ ...features, silkRoadStartX: Number(e.target.value) })}
            disabled={dis} min={0} max={1199}
            className={numCls} style={numStyle} />
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Y</span>
          <input type="number" value={features.silkRoadStartY ?? 0}
            onChange={(e) => setFeatures({ ...features, silkRoadStartY: Number(e.target.value) })}
            disabled={dis} min={0} max={749}
            className={numCls} style={numStyle} />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>注意事项</span>
        <span className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>使用前：开启「快捷战斗」，并取消勾选所有可攻击目标，避免误点</span>
        <span className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>使用前：把队伍派往出发点，并保持队伍处于选中状态</span>
        <span className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>不主动攻击劫匪，只跟随牛车获取个人得分</span>
        <span className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>护送完成自动返回出发点，等待下一趟护送</span>
      </div>
    </div>
  );
}
