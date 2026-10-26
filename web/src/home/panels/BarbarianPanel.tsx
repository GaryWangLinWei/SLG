import type { HomeFeatures, TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import { toast } from '../../components/Toast';
import { openExternalUrl } from '../../utils/openExternalUrl';
import type { PanelProps } from '../types';

const TEAM_NUMBERS = [1, 2, 3, 4, 5];
// 派遣队伍选项：0 = 所有队伍（固定全选按钮），1~5 = 单队
const TEAM_OPTIONS = [{ value: 0, label: '所有' }, ...TEAM_NUMBERS.map(t => ({ value: t, label: String(t) }))];

export function BarbarianPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className={`flex flex-col gap-3 ${features.autoAttackBarbarian && !disabled ? '' : 'opacity-50 pointer-events-none'}`}>
        {/* 搜索方式 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>搜索方式</span>
          <select value={features.attackBarbarianMode}
            disabled={disabled}
            onChange={(e) => {
              const mode = e.target.value as HomeFeatures['attackBarbarianMode'];
              if (mode === 'vision' && features.attackBarbarianMode !== 'vision') {
                toast.warning('图像识别需要在游戏中开启快捷战斗');
              }
              // 劫掠者仅 vision 模式生效：切回搜索面板时自动重置为普通野怪；
              // 「所有」队伍仅 vision 模式可用：搜索面板模式下重置回队伍 1
              if (mode !== 'vision' && (features.attackBarbarianRaidTarget || features.attackBarbarianTeam === 0)) {
                setFeatures({
                  ...features,
                  attackBarbarianMode: mode,
                  attackBarbarianRaidTarget: false,
                  attackBarbarianTeam: features.attackBarbarianTeam === 0 ? 1 : features.attackBarbarianTeam,
                });
                return;
              }
              setFeatures({ ...features, attackBarbarianMode: mode });
            }}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            <option value="search">搜索面板</option>
            <option value="vision">图像识别</option>
          </select>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>搜索无法刷新野怪后，请使用图像识别。图像识别模式需开启快捷战斗</span>
          <button
            type="button"
            aria-label="图像识别设置说明"
            onClick={() => openExternalUrl('https://slgbot.com#qa-barbarian-vision')}
            className="inline-flex h-4 w-4 flex-shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-full)] text-[10px] font-bold leading-none transition-colors hover:opacity-70"
            style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            ?
          </button>
        </div>
        {/* 攻击对象：普通野怪 / 劫掠者（互斥） */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>攻击对象</span>
          <label className={`relative inline-flex items-center gap-1.5 ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={!features.attackBarbarianRaidTarget}
              disabled={disabled}
              onChange={(e) => { if (e.target.checked) setFeatures({ ...features, attackBarbarianRaidTarget: false }); }}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${!features.attackBarbarianRaidTarget ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {!features.attackBarbarianRaidTarget && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>普通野怪</span>
          </label>
          <label className={`relative inline-flex items-center gap-1.5 ${disabled || features.attackBarbarianMode !== 'vision' ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={features.attackBarbarianRaidTarget}
              disabled={disabled || features.attackBarbarianMode !== 'vision'}
              onChange={(e) => { if (e.target.checked) setFeatures({ ...features, attackBarbarianRaidTarget: true }); }}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianRaidTarget ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.attackBarbarianRaidTarget && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>劫掠者</span>
          </label>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>劫掠者仅图像识别模式可用</span>
        </div>
        {/* 野蛮人等级范围（劫掠者模式不显示） */}
        {!features.attackBarbarianRaidTarget && (
          <div className="flex items-center gap-2">
            <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>等级范围</span>
            <input type="number" min={1} max={55}
              value={features.attackBarbarianLevelMin}
              disabled={disabled}
              onChange={(e) => setFeatures({ ...features, attackBarbarianLevelMin: Math.min(55, Math.max(1, Number(e.target.value) || 1)) })}
              className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>~</span>
            <input type="number" min={1} max={55}
              value={features.attackBarbarianLevelMax}
              disabled={disabled}
              onChange={(e) => setFeatures({ ...features, attackBarbarianLevelMax: Math.min(55, Math.max(1, Number(e.target.value) || 1)) })}
              className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
            <span className="text-xs" style={{ color: 'var(--text-primary)' }}>级</span>
          </div>
        )}

        {/* 每轮打野次数 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>每轮打野</span>
          <input type="number" min={1}
            value={features.attackBarbarianCount}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianCount: Math.max(1, Number(e.target.value) || 1) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-xs" style={{ color: 'var(--text-primary)' }}>次数</span>
        </div>

        {/* 循环间隔 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>循环间隔</span>
          <input type="number" min={1} value={features.attackBarbarianIntervalMinutes}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianIntervalMinutes: Math.max(1, Number(e.target.value) || 1) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>分钟</span>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>跑完一轮后等待时间，请确保等待时间内队伍能返回城堡</span>
        </div>

        {/* 循环次数 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>循环次数</span>
          <input type="number" min={0} value={features.attackBarbarianLoopCount}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianLoopCount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最多打多少轮，0表示无限循环</span>
        </div>

        {/* 派遣队伍 + 队伍页 */}
        <div className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>派遣第</span>
          <select value={features.attackBarbarianTeam}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, attackBarbarianTeam: Number(e.target.value) })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-14" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
            {TEAM_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value} disabled={opt.value === 0 && features.attackBarbarianMode === 'search'}>{opt.label}</option>
            ))}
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

        {/* 有范围技能 */}
        <div className="flex items-center gap-2">
          <label className={`relative inline-flex items-center ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={features.attackBarbarianAoESkill}
              disabled={disabled}
              onChange={(e) => setFeatures({ ...features, attackBarbarianAoESkill: e.target.checked })}
              className="sr-only peer" />
            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianAoESkill ? 'bg-amber-500 border-amber-500' : 'bg-white border-[var(--border-strong)]'}`}>
              {features.attackBarbarianAoESkill && (
                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
          </label>
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>有范围技能</span>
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
