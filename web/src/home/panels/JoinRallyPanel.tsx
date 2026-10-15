import type { TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';
import { toast } from '../../components/Toast';

const TEAM_NUMBERS = [1, 2, 3, 4, 5];

export function JoinRallyPanel({ features, setFeatures, disabled, options }: PanelProps) {
  const rowDisabled = disabled || !features.joinRallyEnabled;
  return (
    <div className="flex flex-col gap-3">
      <div className={`space-y-2 ${features.joinRallyEnabled && !disabled ? '' : 'opacity-50 pointer-events-none'}`}>
        {/* 队伍页 + 派遣队伍 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>队伍页</span>
          <select
            value={features.joinRallyTeamPage}
            disabled={rowDisabled || features.joinRallyUseDefaultTeam}
            onChange={(e) => setFeatures({ ...features, joinRallyTeamPage: e.target.value as TeamPageChoice })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
          <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
          <select
            value={features.joinRallyTeam}
            onChange={(e) => setFeatures({ ...features, joinRallyTeam: Number(e.target.value) })}
            disabled={rowDisabled || features.joinRallyUseDefaultTeam}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            {TEAM_NUMBERS.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>队伍</span>
        </div>

        {/* 集结目标 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>集结目标</span>
          <label className={`flex items-center gap-1.5 ${rowDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={features.joinRallyTargetFort}
              disabled={rowDisabled}
              onChange={(e) => setFeatures({ ...features, joinRallyTargetFort: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetFort ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.joinRallyTargetFort && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>城寨</span>
          </label>
          <label className={`flex items-center gap-1.5 ${rowDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={features.joinRallyTargetLohar}
              disabled={rowDisabled}
              onChange={(e) => setFeatures({ ...features, joinRallyTargetLohar: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetLohar ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.joinRallyTargetLohar && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>洛哈</span>
          </label>
        </div>

        {/* 最大距离 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>最大距离</span>
          <input
            type="number"
            value={features.joinRallyMaxDistance}
            onChange={(e) => setFeatures({ ...features, joinRallyMaxDistance: Math.max(1, Number(e.target.value)) })}
            disabled={rowDisabled}
            min={1}
            max={200}
            className="w-20 px-2 py-1 border rounded-[var(--radius-sm)] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          />
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>公里</span>
        </div>

        {/* 其他设置 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>其他设置</span>
          <label className={`flex items-center gap-1.5 ${rowDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
            title="使用游戏默认的系统编队加入集结，跳过换页和队伍选择">
            <input type="checkbox" checked={features.joinRallyUseDefaultTeam}
              disabled={rowDisabled}
              onChange={(e) => setFeatures({ ...features, joinRallyUseDefaultTeam: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUseDefaultTeam ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.joinRallyUseDefaultTeam && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>使用系统编队</span>
          </label>
          <label className={`flex items-center gap-1.5 ml-3 ${rowDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
            title="加入集结成功后自动回城治疗伤兵">
            <input type="checkbox" checked={features.joinRallyAutoTreatment}
              disabled={rowDisabled}
              onChange={(e) => {
                if (e.target.checked && !options.buildingOptions.includes('医院')) {
                  toast.warning('请在坐标配置页标记医院位置');
                  return;
                }
                setFeatures({ ...features, joinRallyAutoTreatment: e.target.checked });
              }}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyAutoTreatment ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.joinRallyAutoTreatment && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>自动治疗</span>
          </label>
          <label className={`flex items-center gap-1.5 ml-3 ${rowDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
            title="体力不足时自动使用体力药水补充；未勾选则跳过本轮">
            <input type="checkbox" checked={features.joinRallyUsePotion}
              disabled={rowDisabled}
              onChange={(e) => setFeatures({ ...features, joinRallyUsePotion: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.joinRallyUsePotion && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>体力不足使用药水</span>
          </label>
        </div>
      </div>
    </div>
  );
}
