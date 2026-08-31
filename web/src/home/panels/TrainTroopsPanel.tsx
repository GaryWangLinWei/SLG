import type { PanelProps } from '../types';

const TRAIN_TIERS = [1, 2, 3, 4, 5];

const TRAIN_BUILDINGS = ['兵营', '马厩', '靶场', '攻城武器厂'] as const;

export function TrainTroopsPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>各兵种建筑训练等级</span>
        {TRAIN_BUILDINGS.map(building => {
          const tier = (features.trainTasks as Record<string, number>)[building] ?? 0;
          const promote = (features.trainPromote as Record<string, boolean>)[building] ?? false;
          const promoteDisabled = disabled || tier <= 1;
          return (
          <div key={building} className="flex items-center gap-2">
            <span className="text-xs w-20 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{building}</span>
            <select value={tier} disabled={disabled} onChange={(e) => {
              const next = { ...features.trainTasks as Record<string, number>, [building]: Number(e.target.value) };
              setFeatures({ ...features, trainTasks: next });
            }}
            className="px-1 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
              <option value={0}>-</option>
              {TRAIN_TIERS.map(t => (<option key={t} value={t}>T{t}</option>))}
            </select>
            <label className={`relative inline-flex items-center gap-1 ml-4 ${promoteDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
              <input type="checkbox" checked={promote}
                disabled={promoteDisabled}
                onChange={(e) => {
                  const next = { ...features.trainPromote as Record<string, boolean>, [building]: e.target.checked };
                  setFeatures({ ...features, trainPromote: next });
                }}
                className="sr-only peer" />
              <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${promote ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
                {promote && (
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </span>
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>晋升</span>
            </label>
          </div>
          );
        })}
      </div>
      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>勾选晋升，优先晋升低级兵种</span>
    </div>
  );
}
