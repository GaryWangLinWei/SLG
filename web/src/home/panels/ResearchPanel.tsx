import { clearCompleted } from '../clearCompleted';
import { TechSelect } from '../components/TechSelect';
import type { PanelProps } from '../types';

export function ResearchPanel({ features, setFeatures, disabled, options, syncLoopCompleted }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>研究科技队列</span>
      <div className="flex items-center gap-2 flex-wrap">
        {features.selectedTechs.map((val: string, i: number) => (
          <TechSelect key={i} value={val}
            onChange={(v) => {
              const next = [...features.selectedTechs]; next[i] = v;
              const nextCompleted = [...features.completedTechs]; nextCompleted[i] = false;
              setFeatures({ ...features, selectedTechs: next, completedTechs: nextCompleted });
            }}
            excludeValues={[]}
            economicTechs={options.economicTechs}
            militaryTechs={options.militaryTechs}
            completed={features.completedTechs[i]}
            disabled={disabled}
          />
        ))}
        {features.completedTechs.some(Boolean) && (
          <button
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              const { selected, completed } = clearCompleted(features.selectedTechs, features.completedTechs);
              syncLoopCompleted('techs', completed);
              // 原代码用 setFeatures(prev => ...)；这里换成值形式。等价：clearCompleted 的入参
              // 已经取自闭包的 features，所以 prev 与该闭包值必然是同一快照。
              setFeatures({ ...features, selectedTechs: selected, completedTechs: completed });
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
