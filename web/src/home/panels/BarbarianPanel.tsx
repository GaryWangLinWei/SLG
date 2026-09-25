import type { HomeFeatures, TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';

type LevelMode = HomeFeatures['attackBarbarianLevelMode'];

const TEAM_NUMBERS = [1, 2, 3, 4, 5];

const LEVEL_MODE_OPTIONS: Array<{ value: LevelMode; label: string }> = [
  { value: 'fixed', label: '固定' },
  { value: 'plusMinus1', label: '±1' },
  { value: 'plusMinus2', label: '±2' },
];

export function BarbarianPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className={`flex flex-col gap-3 ${features.autoAttackBarbarian && !disabled ? '' : 'opacity-50 pointer-events-none'}`}>
        {/* 搜索方式 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>搜索方式</span>
          <select value={features.attackBarbarianMode}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianMode: e.target.value as HomeFeatures['attackBarbarianMode'] })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            <option value="search">搜索面板</option>
            <option value="vision">视野识别</option>
          </select>
        </div>
        {features.attackBarbarianMode === 'vision' && (
          <>
            {/* 扫描屏数 */}
            <div className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>扫描屏数</span>
              <input type="number" min={0} max={12}
                value={features.attackBarbarianVisionMaxSweeps}
                disabled={disabled}
                onChange={(e) => setFeatures({ ...features, attackBarbarianVisionMaxSweeps: Math.max(0, Math.min(12, Number(e.target.value) || 0)) })}
                className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
            </div>
            {/* 读不出等级时 */}
            <div className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>读不出等级时</span>
              <select value={features.attackBarbarianVisionUncertainLevel}
                disabled={disabled}
                onChange={(e) => setFeatures({ ...features, attackBarbarianVisionUncertainLevel: e.target.value as HomeFeatures['attackBarbarianVisionUncertainLevel'] })}
                className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
                <option value="attack">照常攻击</option>
                <option value="skip">跳过</option>
              </select>
            </div>
          </>
        )}

        {/* 野蛮人等级 + 次数 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>野蛮人等级</span>
          <input type="number" min={1} max={55}
            value={features.attackBarbarianLevel}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianLevel: Math.min(55, Math.max(1, Number(e.target.value) || 1)) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>次数</span>
          <input type="number" min={1}
            value={features.attackBarbarianCount}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianCount: Math.max(1, Number(e.target.value) || 1) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-20" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
        </div>

        {/* 派遣队伍 + 队伍页 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
          <select value={features.attackBarbarianTeam}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianTeam: Number(e.target.value) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            {TEAM_NUMBERS.map(t => (<option key={t} value={t}>{t}</option>))}
          </select>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>队伍</span>
          <span className="text-xs whitespace-nowrap ml-3" style={{ color: 'var(--text-secondary)' }}>队伍页</span>
          <select
            value={features.attackBarbarianTeamPage}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianTeamPage: e.target.value as TeamPageChoice })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
        </div>

        {/* 打野等级范围 */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>等级范围</span>
            <select value={features.attackBarbarianLevelMode}
              disabled={disabled}
              onChange={(e) => setFeatures({ ...features, attackBarbarianLevelMode: e.target.value as LevelMode })}
              className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
              {LEVEL_MODE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
            </select>
          </div>
          <span className="text-[11px] pl-6" style={{ color: 'var(--text-muted)' }}>建议选择加减等级打野，防止一直打同一等级的野怪，跑太远</span>
        </div>

        {/* 循环间隔 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>循环间隔</span>
          <input type="number" min={1} value={features.attackBarbarianIntervalMinutes}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianIntervalMinutes: Math.max(1, Number(e.target.value) || 1) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>分钟</span>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>跑完一批后等待多久再打</span>
        </div>

        {/* 循环次数 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>循环次数</span>
          <input type="number" min={0} value={features.attackBarbarianLoopCount}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianLoopCount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最多打多少批，0 表示无限循环</span>
        </div>

        {/* 使用体力药水 */}
        <div className="flex items-center gap-2">
          <label className={`relative inline-flex items-center ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={features.attackBarbarianUsePotion}
              disabled={disabled}
              onChange={(e) => setFeatures({ ...features, attackBarbarianUsePotion: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.attackBarbarianUsePotion && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
          </label>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>行动力不足时使用体力药水</span>
        </div>

        {/* 已开启野蛮人城寨 */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <label className={`relative inline-flex items-center ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
              <input type="checkbox" checked={features.attackBarbarianFortressEnabled}
                disabled={disabled}
                onChange={(e) => setFeatures({ ...features, attackBarbarianFortressEnabled: e.target.checked })}
                className="sr-only peer" />
              <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianFortressEnabled ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
                {features.attackBarbarianFortressEnabled && (
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </span>
            </label>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>已开启野蛮人城寨</span>
          </div>
          <span className="text-[11px] pl-6" style={{ color: 'var(--text-muted)' }}>新区未开启野蛮人城寨之前，界面不一样，需要取消勾选</span>
        </div>
      </div>
    </div>
  );
}
