import type { HomeFeatures, TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';
import { toast } from '../../components/Toast';

type TroopType = HomeFeatures['rallyFortTroopType'];

const TEAM_NUMBERS = [1, 2, 3, 4, 5];

const TROOP_TYPE_OPTIONS: Array<{ value: TroopType; label: string }> = [
  { value: 'any', label: '不限制' },
  { value: 'infantry', label: '步兵' },
  { value: 'cavalry', label: '骑兵' },
  { value: 'archer', label: '弓兵' },
];

export function RallyFortPanel({ features, setFeatures, disabled, options }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* 目标等级 */}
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
      </div>

      {/* 攻击目标：野蛮人城寨 / 劫掠者城寨 互斥（gap-2 与上行一致，勾选框与目标等级输入框左对齐） */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>攻击目标</span>
        <label className={`flex items-center gap-1.5 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
          title="搜索并攻击野蛮人城寨">
          <input type="checkbox" checked={!features.rallyFortMarauder}
            disabled={disabled}
            onChange={() => setFeatures({ ...features, rallyFortMarauder: false })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${!features.rallyFortMarauder ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {!features.rallyFortMarauder && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>野蛮人城寨</span>
        </label>
        <label className={`flex items-center gap-1.5 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
          title="搜索并攻击劫掠者城寨（不设等级）">
          <input type="checkbox" checked={features.rallyFortMarauder}
            disabled={disabled}
            onChange={() => setFeatures({ ...features, rallyFortMarauder: true })}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortMarauder ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.rallyFortMarauder && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>劫掠者城寨</span>
        </label>
      </div>

      {/* 队伍页 + 派遣队伍 */}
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
        <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
        <select value={features.rallyFortTeam}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, rallyFortTeam: Number(e.target.value) })}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
          {TEAM_NUMBERS.map(t => (<option key={t} value={t}>{t}</option>))}
        </select>
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>队伍</span>
      </div>

      {/* 部队推荐单独一行 */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>部队推荐</span>
        <select value={features.rallyFortTroopType}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, rallyFortTroopType: e.target.value as TroopType })}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
          {TROOP_TYPE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
      </div>

      {/* 策略勾选：其他设置 + 降级搜索 + 体力药水 + 自动治疗 同一行（gap-2 与上行一致，勾选框与其他行控件左对齐） */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>其他设置</span>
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
        <label className={`flex items-center gap-1.5 ml-3 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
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
        <label className={`flex items-center gap-1.5 ml-3 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
          title="发起集结成功后自动回城治疗伤兵">
          <input type="checkbox" checked={features.rallyFortAutoTreatment}
            disabled={disabled}
            onChange={(e) => {
              if (e.target.checked && !options.buildingOptions.includes('医院')) {
                toast.warning('请在坐标配置页标记医院位置');
                return;
              }
              setFeatures({ ...features, rallyFortAutoTreatment: e.target.checked });
            }}
            className="sr-only peer" />
          <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortAutoTreatment ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
            {features.rallyFortAutoTreatment && (
              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </span>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>自动治疗</span>
        </label>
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
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>用于队伍返程时发起集结</span>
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
