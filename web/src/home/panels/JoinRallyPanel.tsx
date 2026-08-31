import type { TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';

const TEAM_NUMBERS = [1, 2, 3, 4, 5];

export function JoinRallyPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className={`space-y-2 ${features.joinRallyEnabled && !disabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={features.joinRallyUseDefaultTeam}
            disabled={disabled || !features.joinRallyEnabled}
            onChange={(e) => setFeatures({ ...features, joinRallyUseDefaultTeam: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUseDefaultTeam ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.joinRallyUseDefaultTeam && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>使用系统编队</span>
        </label>

        <div className="flex items-center gap-2">
          <span className="text-xs w-12" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
          <select
            value={features.joinRallyTeam}
            onChange={(e) => setFeatures({ ...features, joinRallyTeam: Number(e.target.value) })}
            disabled={disabled || !features.joinRallyEnabled || features.joinRallyUseDefaultTeam}
            className={`px-2 py-1 border rounded-[var(--radius-sm)] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${features.joinRallyUseDefaultTeam ? 'opacity-50 cursor-not-allowed' : ''}`}
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)', width: '50px' }}>
            {TEAM_NUMBERS.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <span className="text-xs w-8" style={{ color: 'var(--text-secondary)' }}>队伍</span>
          <span className="text-xs w-12 ml-2" style={{ color: 'var(--text-secondary)' }}>队伍页</span>
          <select
            value={features.joinRallyTeamPage}
            disabled={disabled || !features.joinRallyEnabled || features.joinRallyUseDefaultTeam}
            onChange={(e) => setFeatures({ ...features, joinRallyTeamPage: e.target.value as TeamPageChoice })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs w-12" style={{ color: 'var(--text-secondary)' }}>集结目标</span>
          <div className="flex items-center gap-4">
            <label
              className={`flex items-center gap-1.5 ${!features.joinRallyEnabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
            >
              <input type="checkbox" checked={features.joinRallyTargetFort}
                disabled={disabled || !features.joinRallyEnabled}
                onChange={(e) => setFeatures({ ...features, joinRallyTargetFort: e.target.checked })}
                className="sr-only peer" />
              <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetFort ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
                {features.joinRallyTargetFort && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
              </span>
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>城寨</span>
            </label>
            <label
              className={`flex items-center gap-1.5 ${!features.joinRallyEnabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
            >
              <input type="checkbox" checked={features.joinRallyTargetLohar}
                disabled={disabled || !features.joinRallyEnabled}
                onChange={(e) => setFeatures({ ...features, joinRallyTargetLohar: e.target.checked })}
                className="sr-only peer" />
              <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetLohar ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
                {features.joinRallyTargetLohar && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
              </span>
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>洛哈</span>
            </label>
            <label className={`flex items-center gap-1.5 ml-2 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
              title="体力不足时自动使用体力药水补充；未勾选则跳过本轮">
              <input type="checkbox" checked={features.joinRallyUsePotion}
                disabled={disabled || !features.joinRallyEnabled}
                onChange={(e) => setFeatures({ ...features, joinRallyUsePotion: e.target.checked })}
                className="sr-only peer" />
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>体力不足使用药水</span>
              <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
                {features.joinRallyUsePotion && (
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </span>
            </label>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs w-12" style={{ color: 'var(--text-secondary)' }}>最大距离</span>
          <input
            type="number"
            value={features.joinRallyMaxDistance}
            onChange={(e) => setFeatures({ ...features, joinRallyMaxDistance: Math.max(1, Number(e.target.value)) })}
            disabled={disabled || !features.joinRallyEnabled}
            min={1}
            max={200}
            className="w-16 px-2 py-1 border rounded-[var(--radius-sm)] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          />
          <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>公里</span>
        </div>
      </div>
    </div>
  );
}
