import { clearCompleted } from '../clearCompleted';
import type { PanelProps } from '../types';

export function UpgradeBuildingsPanel({ features, setFeatures, disabled, options, syncLoopCompleted }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>升级建筑队列</span>
      <div className="flex items-center gap-2 flex-wrap">
        {features.selectedBuildings.map((val: string, i: number) => (
          <select key={i} value={val} disabled={disabled}
            aria-label={`升级建筑 ${i + 1}`}
            onChange={(e) => {
              const next = [...features.selectedBuildings]; next[i] = e.target.value;
              const nextCompleted = [...features.completedBuildings]; nextCompleted[i] = false;
              setFeatures({ ...features, selectedBuildings: next, completedBuildings: nextCompleted });
            }}
            className="px-2 py-1 rounded-[var(--radius-sm)] text-sm border w-20"
            style={{
              background: 'var(--bg-surface)',
              color: features.completedBuildings[i] ? 'var(--accent)' : 'var(--text-primary)',
              borderColor: features.completedBuildings[i] ? 'var(--accent)' : 'var(--border-default)',
            }}>
            <option value="">-</option>
            {options.buildingOptions.map(name => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        ))}
        {features.completedBuildings.some(Boolean) && (
          <button
            disabled={disabled}
            onClick={(e) => {
              e.preventDefault();
              if (disabled) return;
              const { selected, completed } = clearCompleted(features.selectedBuildings, features.completedBuildings);
              syncLoopCompleted('buildings', completed);
              // 原代码用 setFeatures(prev => ...)；这里换成值形式。等价：clearCompleted 的入参
              // 已经取自闭包的 features，所以 prev 与该闭包值必然是同一快照。
              setFeatures({ ...features, selectedBuildings: selected, completedBuildings: completed });
            }}
            className="px-2 py-1 text-xs rounded-[var(--radius)] whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: 'var(--bg-subtle)', color: 'var(--danger)' }}
          >
            清除已完成
          </button>
        )}
      </div>
    </div>
  );
}
