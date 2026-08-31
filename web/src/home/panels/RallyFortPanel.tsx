import { Check } from 'lucide-react';
import type { HomeFeatures, TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';

type TroopType = HomeFeatures['rallyFortTroopType'];

const TEAM_NUMBERS = [1, 2, 3, 4, 5];

const TROOP_TYPE_OPTIONS: Array<{ value: TroopType; label: string }> = [
  { value: 'any', label: '不限制' },
  { value: 'infantry', label: '步兵' },
  { value: 'cavalry', label: '骑兵' },
  { value: 'archer', label: '弓兵' },
];

export function RallyFortPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* 目标等级 + 派遣 */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>目标等级</span>
        <input type="number" min={1} max={15} value={features.rallyFortLevel || ''}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value === '' ? 0 : Math.max(1, Math.min(15, Number(e.target.value)));
            setFeatures({ ...features, rallyFortLevel: v });
          }}
          placeholder="等级"
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
        <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
        <select value={features.rallyFortTeam}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, rallyFortTeam: Number(e.target.value) })}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
          {TEAM_NUMBERS.map(t => (<option key={t} value={t}>{t}</option>))}
        </select>
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>队伍</span>
      </div>

      {/* 策略勾选：勾选框在前 */}
      <div className="flex items-center gap-5">
        <label className={`flex items-center gap-1.5 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
          title="当搜索不到对应等级的城寨后，降级搜索。">
          <input type="checkbox" checked={features.rallyFortDowngrade}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, rallyFortDowngrade: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortDowngrade ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.rallyFortDowngrade && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>降级搜索</span>
        </label>
        <label className={`flex items-center gap-1.5 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
          title="体力不足时自动使用体力药水补充；未勾选则跳过本轮等 75 分钟">
          <input type="checkbox" checked={features.rallyFortUsePotion}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, rallyFortUsePotion: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.rallyFortUsePotion && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>体力不足使用药水</span>
        </label>
        <label title="勾选后，集结目标变成劫掠者城寨"
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius)] text-xs font-medium cursor-pointer transition-colors ${disabled ? 'opacity-50 cursor-not-allowed pointer-events-none' : ''}`}
          style={features.rallyFortMarauder
            ? { background: 'var(--warning-bg)', color: 'var(--warning)' }
            : { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
          <input type="checkbox" checked={features.rallyFortMarauder}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, rallyFortMarauder: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-[16px] h-[16px] rounded-[4px] border-2 flex items-center justify-center text-[11px] leading-none ${
            features.rallyFortMarauder ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-[var(--border-strong)]'
          }`}>{features.rallyFortMarauder && <Check className="h-3 w-3" />}</span>
          劫掠者城寨
        </label>
      </div>

      {/* 队伍页 + 部队推荐 */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>队伍页</span>
        <select
          value={features.rallyFortTeamPage}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, rallyFortTeamPage: e.target.value as TeamPageChoice })}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        >
          {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
        <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>部队推荐</span>
        <select value={features.rallyFortTroopType}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, rallyFortTroopType: e.target.value as TroopType })}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
          {TROOP_TYPE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
      </div>

      {/* 备用队伍 sub-card */}
      <div
        className={`rounded-[var(--radius)] border p-2.5 ${disabled ? 'opacity-50' : ''}`}
        style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)' }}
      >
        <label className={`flex items-center gap-1.5 ${disabled ? 'pointer-events-none' : 'cursor-pointer'}`}
          title="设置备用队伍，主队返回时也能发起集结。">
          <input type="checkbox" checked={features.rallyFortFallbackTeam}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, rallyFortFallbackTeam: e.target.checked })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortFallbackTeam ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.rallyFortFallbackTeam && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs font-medium whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>启用备用队伍</span>
        </label>
        <div className={`flex items-center gap-2 mt-2 pl-5 ${features.rallyFortFallbackTeam ? '' : 'opacity-50 pointer-events-none'}`}>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>第</span>
          <select value={features.rallyFortFallbackTeamNum}
            disabled={disabled || !features.rallyFortFallbackTeam}
            onChange={(e) => setFeatures({ ...features, rallyFortFallbackTeamNum: Number(e.target.value) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            {TEAM_NUMBERS.filter(t => t !== features.rallyFortTeam).map(t => (<option key={t} value={t}>{t}</option>))}
          </select>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>队伍</span>
          <span className="text-xs whitespace-nowrap ml-2" style={{ color: 'var(--text-secondary)' }}>部队推荐</span>
          <select value={features.rallyFortFallbackTroopType}
            disabled={disabled || !features.rallyFortFallbackTeam}
            onChange={(e) => setFeatures({ ...features, rallyFortFallbackTroopType: e.target.value as TroopType })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            {TROOP_TYPE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
        </div>
      </div>
    </div>
  );
}
