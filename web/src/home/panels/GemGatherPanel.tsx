import { Check } from 'lucide-react';
import type { TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';

export function GemGatherPanel({ features, setFeatures, disabled, isLocked }: PanelProps) {
  const gemDisabled = disabled || !features.gemGatherEnabled;
  const style = features.gemGatherStyle ?? 'normal';

  const setWeights = (key: keyof typeof features.gemSearchWeights, value: number) => {
    setFeatures({ ...features, gemSearchWeights: { ...features.gemSearchWeights, [key]: value } });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* ── 共用基础 ── */}
      <div>
        <div className="mb-1 text-[11px] font-bold tracking-wider uppercase flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <span className="w-1 h-1 rounded-[var(--radius-full)]" style={{ background: 'var(--text-muted)' }} />
          基础配置
        </div>

        {/* 派遣队伍 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>派遣队伍</span>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map(teamNum => (
              <label key={teamNum} className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox"
                  checked={features.gemGatherTeams.includes(teamNum)}
                  disabled={gemDisabled}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...features.gemGatherTeams, teamNum].sort((a, b) => a - b)
                      : features.gemGatherTeams.filter((t: number) => t !== teamNum);
                    setFeatures({ ...features, gemGatherTeams: next.length === 0 ? [teamNum] : next });
                  }}
                  className="sr-only" />
                <span
                  className={`w-6 h-6 rounded-[var(--radius-sm)] flex items-center justify-center text-xs font-semibold border ${!features.gemGatherEnabled ? 'opacity-50' : ''}`}
                  style={features.gemGatherTeams.includes(teamNum)
                    ? { background: 'var(--action)', borderColor: 'var(--action)', color: 'var(--action-text)' }
                    : { background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-muted)' }}
                >
                  {teamNum}
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* 队伍页 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>队伍页</span>
          <select
            value={features.gemGatherTeamPage}
            disabled={gemDisabled}
            onChange={(e) => setFeatures({ ...features, gemGatherTeamPage: e.target.value as TeamPageChoice })}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs w-16"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
        </div>
      </div>

      {/* ── 采集方式 ── */}
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap w-16" style={{ color: 'var(--text-secondary)' }}>采集方式</span>
        <select value={style}
          disabled={gemDisabled}
          onChange={(e) => {
            const next = e.target.value as 'normal' | 'share';
            // 切回常规采集时清掉组合采集的角色勾选（两者本就互斥，切走后配置不应残留）
            if (next === 'normal') {
              setFeatures({ ...features, gemGatherStyle: next, shareGemEnabled: false, gemGatherSharedOnly: false });
            } else {
              setFeatures({ ...features, gemGatherStyle: next });
            }
          }}
          className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs"
          style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}>
          <option value="share">组合采集（推荐）</option>
          <option value="normal">常规采集</option>
        </select>
      </div>

      {/* ── 常规采集 ── */}
      {style === 'normal' && (
        <div>
          <div className="mb-1 text-[11px] font-bold tracking-wider uppercase flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
            <span className="w-1 h-1 rounded-[var(--radius-full)]" style={{ background: 'var(--text-muted)' }} />
            常规采集
          </div>

          {/* 模式 */}
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>模式</span>
            <div className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>普通</span>
              {(() => {
                const ratio = features.gemGatherMixRatio ?? 0.5;
                const sliderDisabled = gemDisabled;
                return (
                  <div className={`slider-capsule w-[128px] ${sliderDisabled ? 'is-disabled opacity-60' : ''}`}>
                    <div className="track" />
                    <div className="fill" style={{ width: `${ratio * 100}%` }} />
                    <input type="range" min={0} max={1} step={0.1}
                      value={ratio}
                      disabled={sliderDisabled}
                      onChange={(e) => {
                        const r = Math.min(1, Math.max(0, Number(e.target.value)));
                        const mode = r === 0 ? 'normal' : r === 1 ? 'focus' : 'mixed';
                        setFeatures({ ...features, gemGatherMixRatio: r, gemGatherMode: mode });
                      }} />
                  </div>
                );
              })()}
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>驻扎</span>
            </div>
          </div>

          {/* 运行节奏 */}
          <div className="flex items-center gap-2 mt-2">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>运行节奏</span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>采集</span>
            <input type="number" value={features.gemGatherActiveHours ?? 3}
              onChange={(e) => setFeatures({ ...features, gemGatherActiveHours: Number(e.target.value) })}
              disabled={!features.gemGatherEnabled}
              min={1} max={24}
              className="w-12 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>h，休息</span>
            <input type="number" value={features.gemGatherRestHours ?? 1}
              onChange={(e) => setFeatures({ ...features, gemGatherRestHours: Number(e.target.value) })}
              disabled={!features.gemGatherEnabled}
              min={1} max={24}
              className="w-12 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>h</span>
          </div>

          {/* 最大采集距离 */}
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>最大采集距离</span>
            <div className="flex items-center gap-1">
              <input type="number" value={features.gemGatherMaxDistance ?? 100}
                onChange={(e) => setFeatures({ ...features, gemGatherMaxDistance: Number(e.target.value) })}
                disabled={!features.gemGatherEnabled}
                min={1} max={9999}
                className="w-16 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
              <span className="text-xs w-8" style={{ color: 'var(--text-muted)' }}>公里</span>
            </div>
          </div>

          {/* 滑动后额外等待时间 */}
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs whitespace-nowrap flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              滑动后额外等待
              <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>如识别正常无需调节</span>
            </span>
            <div className="flex items-center gap-1">
              <input type="number" value={features.gemGatherExtraSwipePauseSec ?? 0}
                onChange={(e) => setFeatures({ ...features, gemGatherExtraSwipePauseSec: Math.min(5, Math.max(0, Number(e.target.value) || 0)) })}
                disabled={!features.gemGatherEnabled}
                min={0} max={5} step={0.5}
                className="w-16 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
              <span className="text-xs w-8" style={{ color: 'var(--text-muted)' }}>秒</span>
            </div>
          </div>

          {/* 搜索路径权重 */}
          <div className="mt-2">
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>搜索路径权重</div>
            {(() => {
              const w = features.gemSearchWeights ?? { spiral: 40, reverseSpiral: 40, randomWalk: 10, snake: 10 };
              const total = w.spiral + w.reverseSpiral + w.randomWalk + w.snake;
              const rows: Array<Array<readonly [keyof typeof w, string]>> = [
                [['spiral', '螺旋'], ['reverseSpiral', '反螺旋']],
                [['randomWalk', '随机'], ['snake', '蛇形']],
              ];
              const renderCell = (key: keyof typeof w, label: string) => (
                <label key={String(key)} className="flex items-center gap-1">
                  <span className="text-xs w-12" style={{ color: 'var(--text-secondary)' }}>{label}</span>
                  <input type="number" min={0} max={100} value={w[key]}
                    disabled={!features.gemGatherEnabled}
                    onChange={(e) => setWeights(key, Math.max(0, Number(e.target.value) || 0))}
                    className="w-12 px-1 py-0.5 border rounded-[var(--radius-sm)] text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
                </label>
              );
              return (
                <div className="mt-1.5 flex flex-col gap-1 w-fit">
                  <div className="flex items-center gap-4">
                    {rows[0].map(([k, l]) => renderCell(k, l))}
                  </div>
                  <div className="flex items-center gap-4">
                    {rows[1].map(([k, l]) => renderCell(k, l))}
                    <span className="text-xs tabular-nums ml-2" style={{ color: total === 0 ? 'var(--danger)' : 'var(--text-muted)' }}>合计 {total}</span>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ── 组合采集 ── */}
      {style === 'share' && (
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <span>组合采集</span>
            <span
              role="img"
              aria-label="组合采集说明"
              onClick={() => window.open('https://slgbot.com#qa-account-schedule-modes', '_blank', 'noopener,noreferrer')}
              className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-[var(--radius-full)] text-[10px] font-bold leading-none transition-colors"
              style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              ?
            </span>
          </div>

          {/* 采集分享矿（大号用） */}
          <div className="flex items-center gap-2 mt-2">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius)] text-xs font-semibold cursor-pointer transition-colors ${gemDisabled ? 'opacity-40 cursor-not-allowed' : ''}`}
              style={features.gemGatherSharedOnly
                ? { background: 'var(--warning-bg)', color: 'var(--warning)' }
                : { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <input type="checkbox"
                checked={features.gemGatherSharedOnly}
                onChange={(e) => setFeatures({ ...features, gemGatherSharedOnly: e.target.checked, ...(e.target.checked ? { shareGemEnabled: false } : {}) })}
                disabled={gemDisabled}
                className="sr-only peer" />
              <span className={`w-[18px] h-[18px] rounded-[var(--radius-sm)] border-2 flex items-center justify-center text-[11px] ${
                features.gemGatherSharedOnly ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-[var(--border-strong)]'
              }`}>{features.gemGatherSharedOnly && <Check className="h-3 w-3" />}</span>
              采集分享矿(大号用)
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>不搜矿，只采集小号分享的矿</span>
          </div>

          {/* 分享宝石矿（小号用；与采集分享矿互斥：勾一个自动取消另一个） */}
          <div className="flex items-center gap-2 mt-2">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius)] text-xs font-semibold cursor-pointer transition-colors ${gemDisabled || isLocked('shareGem') ? 'opacity-40 cursor-not-allowed' : ''}`}
              style={features.shareGemEnabled
                ? { background: 'var(--warning-bg)', color: 'var(--warning)' }
                : { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <input type="checkbox"
                checked={features.shareGemEnabled}
                onChange={(e) => setFeatures({ ...features, shareGemEnabled: e.target.checked, ...(e.target.checked ? { gemGatherSharedOnly: false } : {}) })}
                disabled={gemDisabled || isLocked('shareGem')}
                className="sr-only peer" />
              <span className={`w-[18px] h-[18px] rounded-[var(--radius-sm)] border-2 flex items-center justify-center text-[11px] ${
                features.shareGemEnabled ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-[var(--border-strong)]'
              }`}>{features.shareGemEnabled && <Check className="h-3 w-3" />}</span>
              分享宝石矿(小号用)
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>不采集，只分享宝石矿给大号</span>
          </div>

          {/* 搜索停止条件 */}
          <div className="flex items-center gap-2 mt-3">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>搜索停止条件</span>
            <select
              value={features.shareGemStopCondition === 'spiral' ? 'count5' : (features.shareGemStopCondition ?? 'count5')}
              disabled={gemDisabled || !features.shareGemEnabled || isLocked('shareGem')}
              onChange={(e) => setFeatures({ ...features, shareGemStopCondition: e.target.value as 'count5' | 'count10' | 'count15' | 'count100' })}
              className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs disabled:opacity-50"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <option value="count5">分享 5 个矿</option>
              <option value="count10">分享 10 个矿</option>
              <option value="count15">分享 15 个矿</option>
            </select>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>仅用于分享宝石矿</span>
          </div>

          {/* 大号城堡坐标（用于采集分享矿计算最近矿 / 分享宝石矿螺旋起点） */}
          <div className="flex items-center gap-2 mt-2">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>大号城堡坐标</span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>X</span>
            <input type="number"
              className="w-14 px-1 py-1 border rounded-[var(--radius-sm)] text-xs"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
              value={features.gemGatherHomeX ?? 0}
              disabled={gemDisabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled)}
              onChange={(e) => setFeatures({ ...features, gemGatherHomeX: Number(e.target.value) || 0 })} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Y</span>
            <input type="number"
              className="w-14 px-1 py-1 border rounded-[var(--radius-sm)] text-xs"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
              value={features.gemGatherHomeY ?? 0}
              disabled={gemDisabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled)}
              onChange={(e) => setFeatures({ ...features, gemGatherHomeY: Number(e.target.value) || 0 })} />
          </div>

          {/* 拟人滑动：默认开启；部分模拟器 motionevent 通道不稳，可关闭退回普通滑动 */}
          <div className="flex items-center gap-2 mt-3">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius)] text-xs font-semibold cursor-pointer transition-colors ${gemDisabled ? 'opacity-40 cursor-not-allowed' : ''}`}
              style={(features.gemGatherHumanSwipe ?? true)
                ? { background: 'var(--warning-bg)', color: 'var(--warning)' }
                : { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <input type="checkbox"
                checked={features.gemGatherHumanSwipe ?? true}
                onChange={(e) => setFeatures({ ...features, gemGatherHumanSwipe: e.target.checked })}
                disabled={gemDisabled}
                className="sr-only peer" />
              <span className={`w-[18px] h-[18px] rounded-[var(--radius-sm)] border-2 flex items-center justify-center text-[11px] ${
                (features.gemGatherHumanSwipe ?? true) ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-[var(--border-strong)]'
              }`}>{(features.gemGatherHumanSwipe ?? true) && <Check className="h-3 w-3" />}</span>
              拟人滑动
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>勾选后出现卡住或者变慢请取消勾选</span>
          </div>

          {/* 随机事件：勾选后采集过程中低频插入随机看板操作，打散行为指纹 */}
          <div className="flex items-center gap-2 mt-2" title="勾选后，采集过程中有概率执行随机看板操作（查看邮件/排行/道具等），打乱行为指纹">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius)] text-xs font-semibold cursor-pointer transition-colors ${gemDisabled ? 'opacity-40 cursor-not-allowed' : ''}`}
              style={features.gemGatherRandomEvents
                ? { background: 'var(--warning-bg)', color: 'var(--warning)' }
                : { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <input type="checkbox"
                checked={features.gemGatherRandomEvents}
                onChange={(e) => setFeatures({ ...features, gemGatherRandomEvents: e.target.checked })}
                disabled={gemDisabled}
                className="sr-only peer" />
              <span className={`w-[18px] h-[18px] rounded-[var(--radius-sm)] border-2 flex items-center justify-center text-[11px] ${
                features.gemGatherRandomEvents ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-[var(--border-strong)]'
              }`}>{features.gemGatherRandomEvents && <Check className="h-3 w-3" />}</span>
              随机事件
            </label>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>采集过程中插入随机事件，打乱行为指纹</span>
          </div>
        </div>
      )}

      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>推荐默认配置，不要挂全天！日采2000，细水长流。</p>
    </div>
  );
}
