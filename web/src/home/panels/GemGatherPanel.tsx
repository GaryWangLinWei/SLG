import { useState } from 'react';
import { Check } from 'lucide-react';
import type { TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../types';

export function GemGatherPanel({ features, setFeatures, disabled, isLocked }: PanelProps) {
  const [showGemAdvanced, setShowGemAdvanced] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      {/* ── 基础配置 ── */}
      <div>
        <div className="mb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase flex items-center gap-1.5">
          <span className="w-1 h-1 rounded-full bg-emerald-400" />
          基础配置
        </div>

        {/* 派遣队伍 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-slate-500 whitespace-nowrap">派遣队伍</span>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map(teamNum => (
              <label key={teamNum} className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox"
                  checked={features.gemGatherTeams.includes(teamNum)}
                  disabled={disabled || !features.gemGatherEnabled}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...features.gemGatherTeams, teamNum].sort((a, b) => a - b)
                      : features.gemGatherTeams.filter((t: number) => t !== teamNum);
                    setFeatures({ ...features, gemGatherTeams: next.length === 0 ? [teamNum] : next });
                  }}
                  className="sr-only" />
                <span className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-semibold border ${features.gemGatherTeams.includes(teamNum) ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-slate-100 border-slate-200 text-slate-400'} ${!features.gemGatherEnabled ? 'opacity-50' : ''}`}>
                  {teamNum}
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* 队伍页 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-slate-500 whitespace-nowrap">队伍页</span>
          <select
            value={features.gemGatherTeamPage}
            disabled={disabled || !features.gemGatherEnabled}
            onChange={(e) => setFeatures({ ...features, gemGatherTeamPage: e.target.value as TeamPageChoice })}
            className="px-2 py-1 bg-white border border-slate-200 rounded text-xs w-16"
          >
            {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
        </div>

        {/* 模式 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-slate-500 whitespace-nowrap">模式</span>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 whitespace-nowrap">普通</span>
            {(() => {
              const ratio = features.gemGatherMixRatio ?? 0.5;
              const sliderDisabled = !features.gemGatherEnabled || disabled;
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
            <span className="text-xs text-slate-500 whitespace-nowrap">驻扎</span>
          </div>
        </div>

        {/* 运行节奏 */}
        <div className="flex items-center justify-between mt-2">
          <span className="text-xs text-slate-500 whitespace-nowrap">运行节奏</span>
          <div className="flex items-center gap-1">
            <span className="text-xs text-slate-400">采集</span>
            <input type="number" value={features.gemGatherActiveHours ?? 3}
              onChange={(e) => setFeatures({ ...features, gemGatherActiveHours: Number(e.target.value) })}
              disabled={!features.gemGatherEnabled}
              min={1} max={24}
              className="w-12 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
            <span className="text-xs text-slate-400">h，休息</span>
            <input type="number" value={features.gemGatherRestHours ?? 1}
              onChange={(e) => setFeatures({ ...features, gemGatherRestHours: Number(e.target.value) })}
              disabled={!features.gemGatherEnabled}
              min={1} max={24}
              className="w-12 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
            <span className="text-xs text-slate-400">h</span>
          </div>
        </div>
      </div>

      {/* ── 高级策略（可折叠） ── */}
      <div>
        <button type="button"
          onClick={() => setShowGemAdvanced(v => !v)}
          className="mb-1 w-full flex items-center justify-between text-[11px] font-bold tracking-wider text-slate-400 uppercase hover:text-slate-500 transition-colors">
          <span className="flex items-center gap-1.5">
            <span className="w-1 h-1 rounded-full bg-cyan-400" />
            高级策略
          </span>
          <span className={`transition-transform ${showGemAdvanced ? 'rotate-180' : ''}`}>▼</span>
        </button>

        {showGemAdvanced && (
          <>
            {/* 最大采集距离 */}
            <div className="flex items-center justify-between mt-2">
              <span className="text-xs text-slate-500 whitespace-nowrap">最大采集距离</span>
              <div className="flex items-center gap-1">
                <input type="number" value={features.gemGatherMaxDistance ?? 100}
                  onChange={(e) => setFeatures({ ...features, gemGatherMaxDistance: Number(e.target.value) })}
                  disabled={!features.gemGatherEnabled}
                  min={1} max={9999}
                  className="w-16 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
                <span className="text-xs text-slate-400 w-8">公里</span>
              </div>
            </div>

            {/* 滑动后额外等待时间 */}
            <div className="flex items-center justify-between mt-2">
              <span className="text-xs text-slate-500 whitespace-nowrap flex items-center gap-2">
                滑动后额外等待
                <span className="text-xs text-slate-400 font-normal">如识别正常无需调节</span>
              </span>
              <div className="flex items-center gap-1">
                <input type="number" value={features.gemGatherExtraSwipePauseSec ?? 0}
                  onChange={(e) => setFeatures({ ...features, gemGatherExtraSwipePauseSec: Math.min(5, Math.max(0, Number(e.target.value) || 0)) })}
                  disabled={!features.gemGatherEnabled}
                  min={0} max={5} step={0.5}
                  className="w-16 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
                <span className="text-xs text-slate-400 w-8">秒</span>
              </div>
            </div>

            {/* 搜索路径权重 */}
            <div className="mt-2">
              <div className="text-xs text-slate-500">搜索路径权重</div>
              {(() => {
                const w = features.gemSearchWeights ?? { spiral: 40, reverseSpiral: 40, randomWalk: 10, snake: 10 };
                const total = w.spiral + w.reverseSpiral + w.randomWalk + w.snake;
                const rows: Array<Array<readonly [keyof typeof w, string]>> = [
                  [['spiral', '螺旋'], ['reverseSpiral', '反螺旋']],
                  [['randomWalk', '随机'], ['snake', '蛇形']],
                ];
                const renderCell = (key: keyof typeof w, label: string) => (
                  <label key={String(key)} className="flex items-center gap-1">
                    <span className="text-xs text-slate-500 w-12">{label}</span>
                    <input type="number" min={0} max={100} value={w[key]}
                      disabled={!features.gemGatherEnabled}
                      onChange={(e) => setFeatures({ ...features, gemSearchWeights: { ...w, [key]: Math.max(0, Number(e.target.value) || 0) } })}
                      className="w-12 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
                  </label>
                );
                return (
                  <div className="mt-1.5 flex flex-col gap-1 w-fit">
                    <div className="flex items-center gap-4">
                      {rows[0].map(([k, l]) => renderCell(k, l))}
                    </div>
                    <div className="flex items-center gap-4">
                      {rows[1].map(([k, l]) => renderCell(k, l))}
                      <span className={`text-xs tabular-nums ml-2 ${total === 0 ? 'text-red-500' : 'text-slate-400'}`}>合计 {total}</span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* 拟人滑动：默认开启；部分模拟器 motionevent 通道不稳，可关闭退回普通滑动 */}
            <div className="flex items-center gap-3 mt-2">
              <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                (features.gemGatherHumanSwipe ?? true)
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              } ${(!features.gemGatherEnabled) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                <input type="checkbox"
                  checked={features.gemGatherHumanSwipe ?? true}
                  onChange={(e) => setFeatures({ ...features, gemGatherHumanSwipe: e.target.checked })}
                  disabled={!features.gemGatherEnabled}
                  className="sr-only peer" />
                <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                  (features.gemGatherHumanSwipe ?? true) ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-transparent'
                }`}>{(features.gemGatherHumanSwipe ?? true) && <Check className="h-3 w-3" />}</span>
                拟人滑动
              </label>
              <span className="text-xs text-slate-400">勾选后出现卡住或者变慢请取消勾选</span>
            </div>

            {/* 组合采集 */}
            <div className="mt-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 font-semibold">
                <span>组合采集</span>
                <span
                  role="img"
                  aria-label="组合采集说明"
                  title="大号勾选“采集分享矿”，从聊天中读取并采集小号分享的宝石矿；小号勾选“分享宝石矿”，只搜索并把宝石矿坐标分享给大号。两项互斥。"
                  onClick={() => window.open('https://slgbot.com#qa-account-schedule-modes', '_blank', 'noopener,noreferrer')}
                  className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold leading-none text-slate-500 transition-colors hover:bg-cyan-100 hover:text-cyan-700"
                >
                  ?
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 mt-2">
              <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                features.gemGatherSharedOnly
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              } ${(!features.gemGatherEnabled) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                <input type="checkbox"
                  checked={features.gemGatherSharedOnly}
                  onChange={(e) => setFeatures({ ...features, gemGatherSharedOnly: e.target.checked, ...(e.target.checked ? { shareGemEnabled: false } : {}) })}
                  disabled={!features.gemGatherEnabled}
                  className="sr-only peer" />
                <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                  features.gemGatherSharedOnly ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-slate-300 text-transparent'
                }`}>{features.gemGatherSharedOnly && <Check className="h-3 w-3" />}</span>
                采集分享矿(大号用)
              </label>
              <span className="text-xs text-slate-400">不搜矿，只采集小号分享的矿</span>
            </div>

            {/* 分享宝石矿（与采集分享矿互斥：勾一个自动取消另一个） */}
            <div className="flex items-center gap-3 mt-2">
              <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                features.shareGemEnabled
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              } ${(!features.gemGatherEnabled || isLocked('shareGem')) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                <input type="checkbox"
                  checked={features.shareGemEnabled}
                  onChange={(e) => setFeatures({ ...features, shareGemEnabled: e.target.checked, ...(e.target.checked ? { gemGatherSharedOnly: false } : {}) })}
                  disabled={!features.gemGatherEnabled || isLocked('shareGem')}
                  className="sr-only peer" />
                <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                  features.shareGemEnabled ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-slate-300 text-transparent'
                }`}>{features.shareGemEnabled && <Check className="h-3 w-3" />}</span>
                分享宝石矿(小号用)
              </label>
              <span className="text-xs text-slate-400">不采集，只分享宝石矿给大号</span>
            </div>

            {/* 搜索停止条件 */}
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-slate-500 whitespace-nowrap">搜索停止条件</span>
              <select
                value={features.shareGemStopCondition === 'spiral' ? 'count5' : (features.shareGemStopCondition ?? 'count5')}
                disabled={!features.gemGatherEnabled || !features.shareGemEnabled || isLocked('shareGem')}
                onChange={(e) => setFeatures({ ...features, shareGemStopCondition: e.target.value as 'count5' | 'count10' | 'count15' | 'count100' })}
                className="px-2 py-1 border border-slate-300 rounded text-xs bg-white disabled:opacity-50"
              >
                <option value="count5">分享 5 个矿</option>
                <option value="count10">分享 10 个矿</option>
                <option value="count15">分享 15 个矿</option>
              </select>
              <span className="text-xs text-slate-400">仅用于分享宝石矿</span>
            </div>

            {/* 大号城堡坐标（用于采集分享矿计算最近矿 / 分享宝石矿螺旋起点） */}
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-slate-500 whitespace-nowrap">大号城堡坐标</span>
              <span className="text-xs text-slate-400">X</span>
              <input type="number"
                className="w-14 px-1 py-1 border border-slate-300 rounded text-xs"
                value={features.gemGatherHomeX ?? 0}
                disabled={!features.gemGatherEnabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled)}
                onChange={(e) => setFeatures({ ...features, gemGatherHomeX: Number(e.target.value) || 0 })} />
              <span className="text-xs text-slate-400">Y</span>
              <input type="number"
                className="w-14 px-1 py-1 border border-slate-300 rounded text-xs"
                value={features.gemGatherHomeY ?? 0}
                disabled={!features.gemGatherEnabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled)}
                onChange={(e) => setFeatures({ ...features, gemGatherHomeY: Number(e.target.value) || 0 })} />
            </div>
          </>
        )}
      </div>

      <p className="text-xs text-slate-400">推荐默认配置，不要挂全天！日采2000，细水长流。</p>
    </div>
  );
}
