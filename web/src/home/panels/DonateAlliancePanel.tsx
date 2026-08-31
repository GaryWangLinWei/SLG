import type { PanelProps } from '../types';

/**
 * 联盟科技捐献参数面板。
 *
 * 只有「0点之后捐献」一个子选项。同容器里的自动帮助盟友 / 领取联盟领土收益
 * 本来就没有参数，各自作为无参数卡片存在，不进这个面板。
 */
export function DonateAlliancePanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className={`flex items-center gap-2 ${(features.donateAllianceTechEnabled && !disabled) ? '' : 'opacity-50 pointer-events-none'}`}>
        <label className={`relative inline-flex items-center ${(!features.donateAllianceTechEnabled || disabled) ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input type="checkbox" checked={features.donateAfterMidnight}
            disabled={!features.donateAllianceTechEnabled || disabled}
            onChange={(e) => setFeatures({ ...features, donateAfterMidnight: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.donateAfterMidnight ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.donateAfterMidnight && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="ml-2 text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>0点之后捐献</span>
        </label>
      </div>
    </div>
  );
}
