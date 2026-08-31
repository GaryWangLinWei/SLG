import type { PanelProps } from '../types';

type MaterialType = 'leather' | 'iron' | 'ebony' | 'bone';

const MATERIAL_OPTIONS: Array<{ value: MaterialType; label: string }> = [
  { value: 'leather', label: '皮革' },
  { value: 'iron', label: '铁矿石' },
  { value: 'ebony', label: '乌木' },
  { value: 'bone', label: '兽骨' },
];

export function ProduceMaterialPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>材料种类</span>
        <select
          value={features.produceMaterialType}
          disabled={disabled || !features.produceMaterialEnabled}
          onChange={(e) => setFeatures({ ...features, produceMaterialType: e.target.value as MaterialType })}
          className="px-1.5 py-0.5 border rounded-[var(--radius-sm)] text-xs disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        >
          {MATERIAL_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
      </div>
    </div>
  );
}
