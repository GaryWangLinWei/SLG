import { Fragment } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Info } from 'lucide-react';
import type { PanelFeatures } from '../types';
import { deriveProfileKinds, validateSwitchProfiles } from '../../utils/accountSwitchPlan';
import type { ProfileSwitchMeta } from '../../utils/accountSwitchPlan';
import { openExternalUrl } from '../../utils/openExternalUrl';
import { hasFortTeamConflict } from '../../utils/fortVisit';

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
    <div
      className={`relative rounded-[var(--radius)] border ${locked ? 'border-dashed' : ''}`}
      style={{
        background: locked ? 'var(--bg-subtle)' : 'var(--bg-surface)',
        borderColor: locked
          ? 'var(--border-default)'
          : features.autoSwitchAccount
            ? 'var(--accent)'
            : 'var(--border-default)',
        boxShadow: locked
          ? undefined
          : features.autoSwitchAccount
            ? 'var(--card-shadow), 0 0 0 1px var(--accent-soft), 0 0 12px var(--accent-soft)'
            : 'var(--card-shadow)',
      }}
    >
      {locked && (
        <button
          type="button"
          onClick={() => openExternalUrl('https://slgbot.com')}
          className="absolute -top-1.5 right-3 z-10 flex items-center gap-1 rounded-[var(--radius-full)] px-2 py-0.5 text-[11px] font-bold transition-colors hover:opacity-90"
          style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          title="升级到 Pro 解锁"
        >
          PRO ↗
        </button>
      )}
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full px-4 py-3 flex items-center gap-2 text-left transition-colors rounded-[var(--radius)]"
        >
          <span className="flex items-center gap-1.5 font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
            <span>账号调度：{features.autoSwitchAccount && !locked ? '开启' : '关闭'}</span>
            {/* 外层是 button，嵌套 button 非法；用 role+tabIndex 换取键盘可达性 */}
            <span
              role="button"
              tabIndex={0}
              aria-label="账号调度说明"
              className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-[var(--radius-full)] text-[10px] font-bold leading-none transition-colors"
              style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              onClick={(e) => {
                e.stopPropagation();
                openExternalUrl('https://slgbot.com#qa-account-schedule-modes');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  openExternalUrl('https://slgbot.com#qa-account-schedule-modes');
                }
              }}
            >
              ?
            </span>
          </span>
          <ChevronRight className="ml-auto h-5 w-5" style={{ color: 'var(--text-muted)' }} />
        </button>
      ) : (
        <div className="p-4">
          {/* 头部 */}
          <div className="flex items-center gap-3 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>账号调度</h3>
                <button
                  type="button"
                  aria-label="账号调度说明"
                  onClick={() => openExternalUrl('https://slgbot.com#qa-account-schedule-modes')}
                  className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-[var(--radius-full)] text-[10px] font-bold leading-none transition-colors hover:opacity-70"
                  style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  ?
                </button>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>请先在坐标配置页中添加账号，填入账号编号</p>
            </div>
            <div className="flex-1"></div>
            <select
              value={features.switchMode}
              onChange={(e) => setFeatures({ ...features, switchMode: e.target.value as 'per-round' | 'per-time' | 'fort-mode' | 'combo-gem' })}
              disabled={locked}
              className="text-xs border rounded-[var(--radius)] px-2 py-1 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <option value="per-time">按时间轮换</option>
              <option value="per-round">按轮次轮换</option>
              <option value="fort-mode">寨子模式</option>
              <option value="combo-gem">组合采集</option>
            </select>
            <div className="flex items-center gap-2">
              {locked ? (
                <span className="relative w-10 h-[22px] flex-shrink-0 cursor-not-allowed" title="升级到 Pro 解锁">
                  <span className="absolute inset-0 rounded-[var(--radius-full)]" style={{ background: 'var(--border-default)' }} />
                  <span className="absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-[var(--radius-full)] shadow-sm" />
                </span>
              ) : (
              <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                <input type="checkbox" checked={features.autoSwitchAccount}
                  onChange={(e) => setFeatures({ ...features, autoSwitchAccount: e.target.checked })}
                  className="sr-only" />
                <span
                  className="absolute inset-0 rounded-[var(--radius-full)] transition-colors"
                  style={{ background: features.autoSwitchAccount ? 'var(--accent)' : 'var(--border-default)' }}
                />
                <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-[var(--radius-full)] transition-transform shadow-sm ${features.autoSwitchAccount ? 'translate-x-[18px]' : ''}`} />
              </label>
              )}
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="px-1"
              style={{ color: 'var(--text-muted)' }}
              title="收起"
              aria-label="收起账号调度"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          </div>

          {/* Profile 横向队列 */}
          <div className="rounded-[var(--radius)] p-3">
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
                      <div
                        className="w-44 px-3 py-2.5 rounded-[var(--radius)] border"
                        style={{
                          background: 'var(--bg-surface)',
                          borderColor: isActive ? 'var(--border-strong)' : 'var(--border-default)',
                        }}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-full)] text-[11px] font-semibold"
                            style={{
                              background: 'var(--bg-subtle)',
                              color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                            }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-[var(--radius-full)]"
                              style={{ background: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                            ></span> {isActive ? '当前' : '待切换'}
                          </span>
                          <span className="flex items-center gap-1">
                            {profileName && slotKinds[profileName] === 'role' && typeof profileStarredIndexes[profileName] === 'number' && (
                              <span
                                className="px-1.5 py-0.5 rounded-[var(--radius-sm)] text-[10px] font-semibold"
                                style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                              >
                                角色#{profileStarredIndexes[profileName]}
                              </span>
                            )}
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>#{i + 1}</span>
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
                          className="text-sm font-bold bg-transparent w-full h-[26px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <option value="">-- 不选择 --</option>
                          {/* 槽位指向已被删除的方案时补一个 option。否则 select 的 value 在选项里
                              找不到匹配项，浏览器会把它渲染成空白 —— 脏数据既看不见也点不掉。 */}
                          {profileName && !configNames.includes(profileName) && (
                            <option value={profileName}>{profileName}（方案已删除）</option>
                          )}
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
                              className="w-12 px-1 py-0.5 text-xs border rounded-[var(--radius-sm)] text-center"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
                            />
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>分钟</span>
                          </div>
                        )}
                      </div>
                      {i < maxSwitchSlots - 1 && <span className="text-sm flex-shrink-0 select-none" style={{ color: 'var(--text-muted)' }}>→</span>}
                    </Fragment>
                  );
                });
              })()}

              <span className="text-sm flex-shrink-0 select-none" style={{ color: 'var(--text-muted)' }}>↩</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>循环</span>

              <div className="flex-1"></div>
            </div>
          </div>

          <p className="mt-2 text-xs flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}><Info className="h-3.5 w-3.5" /><span>切号后自动加载对应方案的全部功能设置 · 共 {maxSwitchSlots} 个身份参与轮换{maxSwitchSlots > 2 && import.meta.env.DEV && <span style={{ color: 'var(--text-muted)' }}>（开发模式）</span>}</span></p>
          {(() => {
            const slots = (features.switchProfileIds || []).slice(0, maxSwitchSlots).filter(Boolean);
            // 指向已删除方案的槽位单独成一类：它们在 profileAccountNames 里查不到，
            // 交给 validateSwitchProfiles 只会得到误导性的「未填账号编号」。
            const stale = slots.filter(n => !configNames.includes(n));
            const issues = validateSwitchProfiles(toSwitchMeta(slots.filter(n => configNames.includes(n))));
            if (issues.length === 0 && stale.length === 0) return null;
            const texts = [
              ...stale.map(n => `${n}: 方案不存在，请重新选择`),
              ...issues.map(x => {
                if (x.reason === 'no-account') return `${x.profileName}: 未填账号编号`;
                if (x.reason === 'missing-starred-index') return `${x.profileName}: 同账号多角色需在配置页填星标序号`;
                if (x.reason === 'invalid-starred-index') return `${x.profileName}: 星标序号必须是 ≥1 的整数`;
                return `${x.profileName}: 星标序号与同账号其它方案重复`;
              }),
            ];
            return (
              <p className="mt-1 text-xs flex items-center gap-1" style={{ color: 'var(--danger)' }}>
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                <span>{texts.join('；')}</span>
              </p>
            );
          })()}
          {/* 寨子双角色：开/进同队伍会互相 team_busy，提前给出提示 */}
          {!locked
            && features.autoSwitchAccount
            && features.switchMode === 'fort-mode'
            && features.autoRallyFort
            && features.rallyFortLevel > 0
            && features.joinRallyEnabled
            && hasFortTeamConflict(features) && (
            <p className="mt-1 text-xs flex items-center gap-1" style={{ color: 'var(--danger)' }}>
              <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
              <span>寨子双角色：攻打城寨与加入集结使用同一队伍，会互相 team_busy；请改写其中一个队伍，或给加入集结勾选「使用系统编队」</span>
            </p>
          )}
          {/* 组合采集：会话时长与到时行为（从开始运行起计时，到时停止或切配置继续挂机） */}
          {features.switchMode === 'combo-gem' && (
            <div className="mt-2 rounded-[var(--radius)] p-3" style={{ background: 'var(--bg-surface)' }}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium flex-shrink-0" style={{ color: 'var(--text-primary)' }}>采集时长</span>
                <input
                  type="number"
                  min={0}
                  value={features.comboGemDurationHours ?? 0}
                  onChange={(e) => setFeatures({ ...features, comboGemDurationHours: Math.max(0, Number(e.target.value) || 0) })}
                  disabled={locked}
                  className="w-14 px-1 py-0.5 text-xs border rounded-[var(--radius-sm)] text-center"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
                />
                <span className="text-xs flex-shrink-0" style={{ color: 'var(--text-muted)' }}>小时（0 = 不限制）</span>
                <span className="text-xs flex-shrink-0 ml-2" style={{ color: 'var(--text-primary)' }}>到时后</span>
                <select
                  value={features.comboGemTimeUpAction ?? 'stop'}
                  onChange={(e) => setFeatures({ ...features, comboGemTimeUpAction: e.target.value as 'stop' | 'switch-profile' })}
                  disabled={locked}
                  className="text-xs border rounded-[var(--radius-sm)] px-1 py-0.5"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
                >
                  <option value="stop">完全停止运行</option>
                  <option value="switch-profile">切换配置继续挂机</option>
                </select>
                {features.comboGemTimeUpAction === 'switch-profile' && (
                  <select
                    value={features.comboGemTimeUpProfile ?? ''}
                    onChange={(e) => setFeatures({ ...features, comboGemTimeUpProfile: e.target.value })}
                    disabled={locked}
                    className="text-xs border rounded-[var(--radius-sm)] px-1 py-0.5 max-w-[180px]"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
                  >
                    <option value="">-- 选择目标配置 --</option>
                    {/* 目标指向已删除方案时补一个 option，避免 select 匹配不到 value 渲染成空白 */}
                    {!!features.comboGemTimeUpProfile && !configNames.includes(features.comboGemTimeUpProfile) && (
                      <option value={features.comboGemTimeUpProfile}>{features.comboGemTimeUpProfile}（方案已删除）</option>
                    )}
                    {configNames.map(p => {
                      const accName = (profileAccountNames[p] || '').trim();
                      return (
                        <option key={p} value={p}>{p}{accName ? `（账号 ${accName}）` : ''}</option>
                      );
                    })}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
