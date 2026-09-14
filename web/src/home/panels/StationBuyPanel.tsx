/**
 * 驿站购买面板：4 个排勾选框。
 * 勾选框样式遵循仓库规范：sr-only peer 隐藏 input + 自绘方框（选中 amber-500），
 * 外层 label 随主开关禁用（disabled 态给 label 而非 input）。
 */
import { PanelProps } from '../types';

const ROWS: Array<{ key: 'stationBuyRow1' | 'stationBuyRow2' | 'stationBuyRow3' | 'stationBuyRow4'; label: string }> = [
  { key: 'stationBuyRow1', label: '购买第一排资源' },
  { key: 'stationBuyRow2', label: '购买第二排加速' },
  { key: 'stationBuyRow3', label: '购买第三排增益' },
  { key: 'stationBuyRow4', label: '购买第四排道具' },
];

export function StationBuyPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>谨慎使用，建议开启宝石使用确认。</p>
      {ROWS.map(({ key, label }) => (
        <label key={key} className={`flex items-center gap-2 ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            className="sr-only peer"
            checked={features[key]}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, [key]: e.target.checked })}
          />
          <span className="w-4 h-4 rounded border flex items-center justify-center peer-checked:bg-amber-500 peer-checked:border-amber-500 peer-checked:text-white bg-white border-[var(--border-strong)]">
            {features[key] && (
              <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 8.5l3.5 3.5L13 5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
          <span className="text-sm">{label}</span>
        </label>
      ))}
    </div>
  );
}
