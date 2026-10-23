import type { PanelProps } from '../types';

/**
 * 联盟资源援助参数面板。
 *
 * 目标坐标 X/Y + 食物/木材/石料/金币四行运输次数。
 * 全部次数为 0 或坐标未填时卡片 canEnable 会拒绝开启，这里不做额外校验。
 */
export function ResourceAidPanel({ features, setFeatures, disabled }: PanelProps) {
  const dis = disabled || !features.resourceAidEnabled;
  const numCls = "w-16 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50";
  const numStyle = { background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' };
  const counts = features.resourceAidCounts ?? { food: 0, wood: 0, stone: 0, gold: 0 };
  const setCount = (key: 'food' | 'wood' | 'stone' | 'gold', value: number) =>
    setFeatures({ ...features, resourceAidCounts: { ...counts, [key]: Math.max(0, Math.floor(value) || 0) } });
  const clampCoord = (v: number) => Math.max(0, Math.floor(v) || 0);

  return (
    <div className="flex flex-col gap-3">
      <div className={`flex flex-col gap-3 ${features.resourceAidEnabled && !disabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>目标坐标</span>
          <div className="flex items-center gap-1">
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>X</span>
            <input type="number" value={features.resourceAidX ?? 0}
              onChange={(e) => setFeatures({ ...features, resourceAidX: clampCoord(Number(e.target.value)) })}
              disabled={dis} min={0}
              className={numCls} style={numStyle} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Y</span>
            <input type="number" value={features.resourceAidY ?? 0}
              onChange={(e) => setFeatures({ ...features, resourceAidY: clampCoord(Number(e.target.value)) })}
              disabled={dis} min={0}
              className={numCls} style={numStyle} />
          </div>
        </div>

        <div className="flex flex-col gap-1">
          {([['food', '食物'], ['wood', '木材'], ['stone', '石料'], ['gold', '金币']] as const).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between">
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{label}数量</span>
              <input type="number" value={counts[key] ?? 0}
                onChange={(e) => setCount(key, Number(e.target.value))}
                disabled={dis} min={0} step={1}
                className={numCls} style={numStyle} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
