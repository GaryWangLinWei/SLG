import { Fragment } from 'react';
import { Info } from 'lucide-react';
import type { PanelFeatures } from '../types';
import { deriveProfileKinds, validateSwitchProfiles } from '../../utils/accountSwitchPlan';
import type { ProfileSwitchMeta } from '../../utils/accountSwitchPlan';

/**
 * 账号调度条：不是 18 个功能卡之一，而是运行控制栏与功能网格之间的独立一层。
 * 自带 PRO 徽章与锁定（卡片级 PRO 由 FeatureCard 处理，这里不是卡片，所以自己拿）。
 *
 * MAX_SWITCH_SLOTS / normalizeIntervals / toSwitchMeta 都走 props：
 * 组件直接 import useHomeLoop 会连带求值那个 2756 行的调度模块及其模块级可变状态。
 */
interface AccountScheduleBarProps {
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** PRO 锁定，由调用方传 isFeatureLocked('autoSwitchAccount') 的结果 */
  locked: boolean;
  expanded: boolean;
  setExpanded: (v: boolean) => void;
  /** = useHomeLoop 的 MAX_SWITCH_SLOTS，用 prop 传避免常量在两处漂移 */
  maxSwitchSlots: number;
  activeConfigName: string;
  configNames: string[];
  profileAccountNames: Record<string, string>;
  profileStarredIndexes: Record<string, number | undefined>;
  handleConfigSwitch: (name: string) => void;
  toSwitchMeta: (names: string[]) => ProfileSwitchMeta[];
  normalizeIntervals: (raw: unknown) => number[];
}

export function AccountScheduleBar({
  features,
  setFeatures,
  locked,
  expanded,
  setExpanded,
  maxSwitchSlots,
  activeConfigName,
  configNames,
  profileAccountNames,
  profileStarredIndexes,
  handleConfigSwitch,
  toSwitchMeta,
  normalizeIntervals,
}: AccountScheduleBarProps) {
  return (
    <div className={`rounded-xl mb-4 relative ${locked ? 'bg-amber-50/60 border-2 border-amber-300 border-dashed' : features.autoSwitchAccount ? 'bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-300' : 'bg-white border border-slate-200'}`}>
      {locked && (
        <div className="absolute -top-1.5 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-amber-200 flex items-center gap-1 z-10"
          title="升级到 Pro 解锁">
          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.37 2.448a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.37-2.448a1 1 0 00-1.176 0l-3.37 2.448c-.784.57-1.838-.197-1.539-1.118l1.287-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z" /></svg>
          PRO
        </div>
      )}
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-amber-100/40 transition-colors rounded-xl"
        >
          <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-white text-sm shadow ${locked ? 'bg-amber-300' : 'bg-amber-400'}`}>🔀</span>
          <span className="flex items-center gap-1.5 font-semibold text-sm text-slate-800">
            <span>账号调度：{features.autoSwitchAccount && !locked ? '开启' : '关闭'}</span>
            <span
              role="img"
              aria-label="账号调度说明"
              title="在两个账号配置方案之间自动切换。按时间轮换：到达设定时长后切号；按轮次轮换：完成设定轮数后切号；寨子模式：根据城寨任务结果切号；组合采集：小号分享宝石矿、大号采集分享矿。连体号：在同一游戏账号的主号与连体角色间切换（配置页把类型设为&quot;连体号&quot;并填主号编号）；触发时机仍由上方模式决定。"
              className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold leading-none text-slate-500 transition-colors hover:bg-cyan-100 hover:text-cyan-700"
              onClick={(e) => {
                e.stopPropagation();
                window.open('https://slgbot.com#qa-account-schedule-modes', '_blank', 'noopener,noreferrer');
              }}
            >
              ?
            </span>
          </span>
          <span className="ml-auto text-amber-600 text-2xl leading-none">▸</span>
        </button>
      ) : (
        <div className="p-4">
          {/* 头部 */}
          <div className="flex items-center gap-3 mb-3">
            <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-white text-base shadow ${locked ? 'bg-amber-300' : 'bg-amber-400'}`}>🔀</span>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="font-bold text-sm text-slate-800">账号调度</h3>
                <span
                  role="img"
                  aria-label="账号调度说明"
                  title="在两个账号配置方案之间自动切换。按时间轮换：到达设定时长后切号；按轮次轮换：完成设定轮数后切号；寨子模式：根据城寨任务结果切号；组合采集：小号分享宝石矿、大号采集分享矿。连体号：在同一游戏账号的主号与连体角色间切换（配置页把类型设为&quot;连体号&quot;并填主号编号）；触发时机仍由上方模式决定。"
                  onClick={() => window.open('https://slgbot.com#qa-account-schedule-modes', '_blank', 'noopener,noreferrer')}
                  className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold leading-none text-slate-500 transition-colors hover:bg-cyan-100 hover:text-cyan-700"
                >
                  ?
                </span>
              </div>
              <p className="text-xs text-amber-700">请先在坐标配置页中添加账号，填入账号编号</p>
            </div>
            <div className="flex-1"></div>
            <select
              value={features.switchMode}
              onChange={(e) => setFeatures({ ...features, switchMode: e.target.value as 'per-round' | 'per-time' | 'fort-mode' | 'combo-gem' })}
              disabled={locked}
              className="text-xs bg-white border border-amber-300 rounded px-2 py-1 text-amber-700 font-medium focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-300 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="per-time">按时间轮换</option>
              <option value="per-round">按轮次轮换</option>
              <option value="fort-mode">寨子模式</option>
              <option value="combo-gem">组合采集</option>
            </select>
            <div className="flex items-center gap-2">
              {locked ? (
                <span className="relative w-10 h-[22px] flex-shrink-0 cursor-not-allowed" title="升级到 Pro 解锁">
                  <span className="absolute inset-0 rounded-full bg-slate-200" />
                  <span className="absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full shadow-sm" />
                </span>
              ) : (
              <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                <input type="checkbox" checked={features.autoSwitchAccount}
                  onChange={(e) => setFeatures({ ...features, autoSwitchAccount: e.target.checked })}
                  className="sr-only" />
                <span className={`absolute inset-0 rounded-full transition-colors ${features.autoSwitchAccount ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoSwitchAccount ? 'translate-x-[18px]' : ''}`} />
              </label>
              )}
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="text-amber-600 hover:text-amber-700 px-1 text-2xl leading-none"
              title="收起"
            >▾</button>
          </div>

          {/* Profile 横向队列 */}
          <div className="bg-white/70 rounded-lg p-3">
            <div className="flex items-center gap-2 flex-wrap">
              {(() => {
                const ids: string[] = (features.switchProfileIds || []).slice(0, maxSwitchSlots);
                while (ids.length < maxSwitchSlots) ids.push('');
                // 不随槽位变化的部分只算一次：baseMeta 供各槽位的假设列表复用
                const baseMeta = toSwitchMeta(ids);
                const slotKinds = deriveProfileKinds(baseMeta);
                return ids.map((profileName: string, i: number) => {
                  const isActive = !!profileName && profileName === activeConfigName && features.autoSwitchAccount;
                  const others = ids.filter((_: string, j: number) => j !== i);
                  const isPer = features.switchMode === 'per-time';
                  return (
                    <Fragment key={i}>
                      <div className={`w-44 px-3 py-2.5 rounded-lg ${isActive ? 'bg-emerald-50 border-2 border-emerald-500 shadow -translate-y-0.5' : 'bg-white border-2 border-slate-200 hover:border-amber-300'}`}>
                        <div className="flex items-center justify-between mb-1">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-slate-400'}`}></span> {isActive ? '当前' : '待切换'}
                          </span>
                          <span className="flex items-center gap-1">
                            {profileName && slotKinds[profileName] === 'role' && typeof profileStarredIndexes[profileName] === 'number' && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-100 text-violet-700">
                                角色#{profileStarredIndexes[profileName]}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-300">#{i + 1}</span>
                          </span>
                        </div>
                        <select
                          value={profileName}
                          onChange={(e) => {
                            const v = e.target.value;
                            const next = ids.slice();
                            next[i] = v;
                            setFeatures({ ...features, switchProfileIds: next });
                            if (v && v !== activeConfigName) handleConfigSwitch(v);
                          }}
                          className="text-sm font-bold text-slate-800 bg-transparent w-full h-[26px] focus:outline-none"
                        >
                          <option value="">-- 不选择 --</option>
                          {configNames.filter(p => !others.includes(p)).map(p => {
                            // 把 p 放进当前槽位后的假设列表，用统一校验判断这个选择是否可行
                            const hypothetical = ids.slice();
                            hypothetical[i] = p;
                            const issues = validateSwitchProfiles(toSwitchMeta(hypothetical));
                            const own = issues.find(x => x.profileName === p);
                            const accName = (profileAccountNames[p] || '').trim();
                            const starIdx = profileStarredIndexes[p];
                            let suffix = '';
                            if (own?.reason === 'no-account') suffix = '（未填编号）';
                            else if (own?.reason === 'missing-starred-index') suffix = '（需填星标序号）';
                            else if (own?.reason === 'invalid-starred-index') suffix = '（星标序号非法）';
                            else if (own?.reason === 'duplicate-starred-index') suffix = '（星标序号重复）';
                            else if (typeof starIdx === 'number') suffix = `（账号 ${accName} · 星标#${starIdx}）`;
                            else if (accName) suffix = `（账号 ${accName}）`;
                            return (
                              <option key={p} value={p} disabled={!!own}>
                                {p}{suffix}
                              </option>
                            );
                          })}
                        </select>
                        {isPer && (
                          <div className="flex items-center gap-1 mt-1">
                            <input
                              type="number"
                              min={1}
                              value={normalizeIntervals(features.switchIntervalMinutes)[i]}
                              onChange={(e) => {
                                const cur = normalizeIntervals(features.switchIntervalMinutes);
                                cur[i] = Math.max(1, parseInt(e.target.value, 10) || 30);
                                setFeatures({ ...features, switchIntervalMinutes: cur });
                              }}
                              className="w-12 px-1 py-0.5 text-xs bg-white border border-slate-200 rounded text-center"
                            />
                            <span className="text-xs text-slate-400">分钟</span>
                          </div>
                        )}
                      </div>
                      {i < maxSwitchSlots - 1 && <span className="text-amber-500 text-sm flex-shrink-0 select-none">→</span>}
                    </Fragment>
                  );
                });
              })()}

              <span className="text-amber-500 text-sm flex-shrink-0 select-none">↩</span>
              <span className="text-xs text-amber-500/70">循环</span>

              <div className="flex-1"></div>
            </div>
          </div>

          <p className="mt-2 text-xs text-amber-600/70 flex items-center gap-1"><Info className="h-3.5 w-3.5" /><span>切号后自动加载对应方案的全部功能设置 · 共 {maxSwitchSlots} 个身份参与轮换{maxSwitchSlots > 2 && <span className="text-amber-500">（开发模式）</span>}</span></p>
          {(() => {
            const issues = validateSwitchProfiles(toSwitchMeta((features.switchProfileIds || []).slice(0, maxSwitchSlots)));
            if (issues.length === 0) return null;
            const texts = issues.map(x => {
              if (x.reason === 'no-account') return `${x.profileName}: 未填账号编号`;
              if (x.reason === 'missing-starred-index') return `${x.profileName}: 同账号多角色需在配置页填星标序号`;
              if (x.reason === 'invalid-starred-index') return `${x.profileName}: 星标序号必须是 ≥1 的整数`;
              return `${x.profileName}: 星标序号与同账号其它方案重复`;
            });
            return <p className="mt-1 text-xs text-rose-600">⚠️ {texts.join('；')}</p>;
          })()}
        </div>
      )}
    </div>
  );
}
