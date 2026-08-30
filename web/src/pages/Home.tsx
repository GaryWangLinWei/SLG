import { useState, useEffect, useRef, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, TeamPageChoice } from '../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../home/teamPage';
import { useHomeLoop, MAX_SWITCH_SLOTS, clearCompleted, setLoopCompletedBuildings, setLoopCompletedTechs } from '../home/useHomeLoop';
import { deriveProfileKinds, validateSwitchProfiles } from '../utils/accountSwitchPlan';

function TechSelect({ value, onChange, excludeValues, economicTechs, militaryTechs, completed }: {
  value: string;
  onChange: (v: string) => void;
  excludeValues: string[];
  economicTechs: string[];
  militaryTechs: string[];
  completed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'economic' | 'military' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveTab(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const isExcluded = (name: string) => excludeValues.includes(name) && name !== value;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => { setOpen(!open); setActiveTab(null); }}
        className={`px-2 py-1 bg-gray-50 rounded text-sm border w-24 text-left truncate flex items-center justify-between ${completed ? 'text-green-600 border-green-500' : 'border-gray-300'}`}
      >
        <span className="truncate">{completed && value ? `✅ ${value}` : (value || <span className="text-gray-400">-</span>)}</span>
        {value && (
          <span className="ml-1 text-gray-400 hover:text-gray-700 flex-shrink-0" onClick={(e) => { e.stopPropagation(); onChange(''); }}>×</span>
        )}
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-48 bg-white border border-gray-300 rounded shadow-lg max-h-80 overflow-y-auto">
          <button
            onClick={() => setActiveTab(activeTab === 'economic' ? null : 'economic')}
            className="w-full text-left px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-blue-50 border-b border-gray-200 sticky top-0 bg-white"
          >
            {activeTab === 'economic' ? '▼' : '▶'} 经济科技
          </button>
          {activeTab === 'economic' && economicTechs.filter(t => !isExcluded(t)).map(name => (
            <button
              key={name}
              onClick={() => { onChange(name); setOpen(false); setActiveTab(null); }}
              className={`w-full text-left px-5 py-1 text-sm hover:bg-blue-50 ${name === value ? 'text-blue-600' : ''}`}
            >{name}</button>
          ))}
          <button
            onClick={() => setActiveTab(activeTab === 'military' ? null : 'military')}
            className="w-full text-left px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-blue-50 border-b border-gray-200 sticky top-0 bg-white"
          >
            {activeTab === 'military' ? '▼' : '▶'} 军事科技
          </button>
          {activeTab === 'military' && militaryTechs.filter(t => !isExcluded(t)).map(name => (
            <button
              key={name}
              onClick={() => { onChange(name); setOpen(false); setActiveTab(null); }}
              className={`w-full text-left px-5 py-1 text-sm hover:bg-blue-50 ${name === value ? 'text-blue-600' : ''}`}
            >{name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function HomePage() {
  // 必须无条件调用，且在 !currentAccountId 早返回之前——详见 useHomeLoop 定义处注释
  const {
    DEFAULT_FEATURES,
    accountScheduleExpanded,
    activeConfigName,
    buildingOptions,
    configNames,
    currentAccountId,
    deviceConnected,
    deviceLoading,
    economicTechs,
    features,
    gemCollectedCount,
    gemInitialCount,
    gemRestCountdown,
    handleConfigSwitch,
    handleConnectDevice,
    handleOpenRemoteControl,
    handleSavePassword,
    handleStartAll,
    handleStop,
    isFeatureLocked,
    loadRunningIntent,
    logContainerRef,
    logs,
    militaryTechs,
    normalizeIntervals,
    passwordError,
    passwordInput,
    passwordModal,
    passwordSaving,
    profileAccountNames,
    profileStarredIndexes,
    remoteCodeModal,
    remoteInfo,
    remoteInfoError,
    remoteInfoLoading,
    runningControlView,
    runningIntent,
    setAccountScheduleExpanded,
    setFeatures,
    setPasswordError,
    setPasswordInput,
    setPasswordModal,
    setRemoteCodeModal,
    setShowExtraGatherSlots,
    setShowGemAdvanced,
    showExtraGatherSlots,
    showGemAdvanced,
    toSwitchMeta,
  } = useHomeLoop();

  const RESOURCE_TYPES = ['农田', '伐木场', '石矿', '金矿'];
  const RESOURCE_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const TRAIN_TIERS = [1, 2, 3, 4, 5];
  const renderTeamPageSelect = (value: TeamPageChoice, onChange: (value: TeamPageChoice) => void, disabled: boolean = false) => (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as TeamPageChoice)}
      className="px-2 py-1 bg-white border border-slate-200 rounded text-xs w-16"
    >
      {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
    </select>
  );

  const renderRunningControl = () => {
    switch (runningControlView.action) {
      case 'connect':
        return <button onClick={handleConnectDevice} disabled={deviceLoading} className="px-8 py-3 bg-gradient-to-r from-emerald-500 to-emerald-400 text-white font-bold rounded-full hover:from-emerald-600 hover:to-emerald-500 transition-all disabled:opacity-50 shadow-lg shadow-emerald-500/30">{deviceLoading ? '连接中...' : '连接设备'}</button>;
      case 'retry':
        return <button onClick={loadRunningIntent} className="px-8 py-3 bg-amber-500 text-white font-bold rounded-full hover:bg-amber-600 transition-all shadow-lg shadow-amber-500/30">状态读取失败，点击重试</button>;
      case 'loading':
        return <button disabled className="px-8 py-3 bg-slate-400 text-white font-bold rounded-full cursor-not-allowed opacity-70">状态读取中...</button>;
      case 'starting':
        return <button disabled className="px-8 py-3 bg-slate-400 text-white font-bold rounded-full cursor-not-allowed opacity-70">启动中...</button>;
      case 'stopping':
        return <button disabled className="px-8 py-3 bg-red-500 text-white font-bold rounded-full transition-all shadow-lg shadow-red-500/30 disabled:opacity-70 disabled:cursor-not-allowed">停止中...</button>;
      case 'start':
        return <button onClick={() => void handleStartAll()} className="px-8 py-3 bg-gradient-to-r from-emerald-500 to-emerald-400 text-white font-bold rounded-full hover:from-emerald-600 hover:to-emerald-500 transition-all shadow-lg shadow-emerald-500/30 flex items-center gap-2"><span>▶</span> 开始运行</button>;
      case 'stop':
        return <button onClick={handleStop} className="px-8 py-3 bg-red-500 text-white font-bold rounded-full hover:bg-red-600 transition-all shadow-lg shadow-red-500/30">停止运行</button>;
      default: {
        const exhaustiveAction: never = runningControlView.action;
        return exhaustiveAction;
      }
    }
  };

  if (!currentAccountId) {
    return (
      <div className="max-w-4xl mx-auto p-6 text-center py-20">
        <p className="text-xl text-slate-500 mb-4">请先创建配置</p>
        <p className="text-sm text-slate-400 mb-6">需要配置建筑坐标后才能开始运行</p>
        <Link to="/config" className="px-6 py-3 bg-emerald-500 text-white rounded-full hover:bg-emerald-600 inline-block shadow-lg shadow-emerald-500/30">
          新建配置
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800">
      <div className="max-w-4xl mx-auto p-6">
        {/* Status banner */}
        <div className="bg-gradient-to-r from-emerald-50 to-emerald-100 border border-emerald-300 rounded-xl p-4 flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center text-white text-xl shadow-lg shadow-emerald-500/30">🎮</div>
            <div>
              <h3 className="font-semibold text-slate-800">{runningControlView.bannerText}</h3>
              <p className="text-sm text-slate-500">{deviceConnected ? '设备已连接' : '未连接设备'}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleOpenRemoteControl}
              className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded text-sm"
            >
              📱 远程控制
            </button>
            {deviceConnected && (
              <label
                className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer"
                title="开启后每天 02:00 自动强制关闭游戏，05:00 自动启动游戏，模拟玩家睡觉时段下线，降低被检测风险"
              >
                <input type="checkbox" checked={features.nightMode}
                  onChange={e => setFeatures({ ...features, nightMode: e.target.checked })}
                  className="w-4 h-4 accent-emerald-500" />
                <span>🌙 夜间下线 02-05点</span>
              </label>
            )}
            {renderRunningControl()}
          </div>
        </div>

        {/* 账号调度独立层 */}
        <div className={`rounded-xl mb-4 relative ${isFeatureLocked('autoSwitchAccount') ? 'bg-amber-50/60 border-2 border-amber-300 border-dashed' : features.autoSwitchAccount ? 'bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-300' : 'bg-white border border-slate-200'}`}>
          {isFeatureLocked('autoSwitchAccount') && (
            <div className="absolute -top-1.5 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-amber-200 flex items-center gap-1 z-10"
              title="升级到 Pro 解锁">
              <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.37 2.448a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.37-2.448a1 1 0 00-1.176 0l-3.37 2.448c-.784.57-1.838-.197-1.539-1.118l1.287-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z" /></svg>
              PRO
            </div>
          )}
          {!accountScheduleExpanded ? (
            <button
              type="button"
              onClick={() => setAccountScheduleExpanded(true)}
              className="w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-amber-100/40 transition-colors rounded-xl"
            >
              <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-white text-sm shadow ${isFeatureLocked('autoSwitchAccount') ? 'bg-amber-300' : 'bg-amber-400'}`}>🔀</span>
              <span className="flex items-center gap-1.5 font-semibold text-sm text-slate-800">
                <span>账号调度：{features.autoSwitchAccount && !isFeatureLocked('autoSwitchAccount') ? '开启' : '关闭'}</span>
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
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-white text-base shadow ${isFeatureLocked('autoSwitchAccount') ? 'bg-amber-300' : 'bg-amber-400'}`}>🔀</span>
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
                  disabled={isFeatureLocked('autoSwitchAccount')}
                  className="text-xs bg-white border border-amber-300 rounded px-2 py-1 text-amber-700 font-medium focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <option value="per-time">按时间轮换</option>
                  <option value="per-round">按轮次轮换</option>
                  <option value="fort-mode">寨子模式</option>
                  <option value="combo-gem">组合采集</option>
                </select>
                <div className="flex items-center gap-2">
                  {isFeatureLocked('autoSwitchAccount') ? (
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
                  onClick={() => setAccountScheduleExpanded(false)}
                  className="text-amber-600 hover:text-amber-700 px-1 text-2xl leading-none"
                  title="收起"
                >▾</button>
              </div>

              {/* Profile 横向队列 */}
              <div className="bg-white/70 rounded-lg p-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {(() => {
                    const ids: string[] = (features.switchProfileIds || []).slice(0, MAX_SWITCH_SLOTS);
                    while (ids.length < MAX_SWITCH_SLOTS) ids.push('');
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
                          {i < MAX_SWITCH_SLOTS - 1 && <span className="text-amber-500 text-sm flex-shrink-0 select-none">→</span>}
                        </Fragment>
                      );
                    });
                  })()}

                  <span className="text-amber-500 text-sm flex-shrink-0 select-none">↩</span>
                  <span className="text-xs text-amber-500/70">循环</span>

                  <div className="flex-1"></div>
                </div>
              </div>

              <p className="mt-2 text-xs text-amber-600/70">💡 切号后自动加载对应方案的全部功能设置 · 共 {MAX_SWITCH_SLOTS} 个身份参与轮换{MAX_SWITCH_SLOTS > 2 && <span className="text-amber-500">（开发模式）</span>}</p>
              {(() => {
                const issues = validateSwitchProfiles(toSwitchMeta((features.switchProfileIds || []).slice(0, MAX_SWITCH_SLOTS)));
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

        {/* Feature settings card */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-6 mb-6">
          <div className="flex items-center gap-3 mb-5">
            <span className="w-7 h-7 bg-emerald-100 rounded-lg flex items-center justify-center text-sm">⚙️</span>
            <h3 className="text-lg font-bold text-slate-800">功能设置</h3>
            {currentAccountId && configNames.length > 0 && (
              <select
                value={activeConfigName}
                onChange={e => handleConfigSwitch(e.target.value)}
                disabled={runningIntent}
                title={runningIntent ? '运行中无法切换配置，请先停止' : undefined}
                className="ml-auto px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 focus:outline-none focus:border-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {configNames.map(n => <option key={n} value={n}>📐 {n}</option>)}
              </select>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">

            {/* 智能采集宝石 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border relative ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' : isFeatureLocked('gemGather') ? 'bg-amber-50/60 border-amber-300 border-dashed' : features.gemGatherEnabled ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              {isFeatureLocked('gemGather') && (
                <div className="absolute -top-1.5 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-amber-200 flex items-center gap-1"
                  title="升级到 Pro 解锁">
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.37 2.448a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.37-2.448a1 1 0 00-1.176 0l-3.37 2.448c-.784.57-1.838-.197-1.539-1.118l1.287-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z" /></svg>
                  PRO
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800">
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-base ${isFeatureLocked('gemGather') ? 'bg-amber-100' : 'bg-cyan-100'}`}>💎</span>
                  自动采集宝石
                </span>
                {isFeatureLocked('gemGather') ? (
                  <span className="relative w-10 h-[22px] flex-shrink-0 cursor-not-allowed" title="升级到 Pro 解锁">
                    <span className="absolute inset-0 rounded-full bg-slate-200" />
                    <span className="absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full shadow-sm" />
                  </span>
                ) : (
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.gemGatherEnabled} disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, gemGatherEnabled: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.gemGatherEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.gemGatherEnabled ? 'translate-x-[18px]' : ''}`} />
                </label>
                )}
              </div>
              {/* ── 基础配置 ── */}
              <div className="mt-3 mb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase flex items-center gap-1.5">
                <span className="w-1 h-1 rounded-full bg-emerald-400" />
                基础配置
              </div>

              {/* 派遣队伍 */}
              <div className="flex items-center justify-between mt-2">
                <span className="text-xs text-slate-500 whitespace-nowrap">派遣队伍</span>
                <div className="flex items-center gap-1">
                  {[1,2,3,4,5,6,7].map(teamNum => (
                    <label key={teamNum} className="flex items-center gap-1 cursor-pointer">
                      <input type="checkbox"
                        checked={features.gemGatherTeams.includes(teamNum)}
                        disabled={features.autoWorldChat || !features.gemGatherEnabled || isFeatureLocked('gemGather')}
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
                {renderTeamPageSelect(features.gemGatherTeamPage, (v) => setFeatures({ ...features, gemGatherTeamPage: v }), features.autoWorldChat || !features.gemGatherEnabled || isFeatureLocked('gemGather'))}
              </div>

              {/* 模式 */}
              <div className="flex items-center justify-between mt-2">
                <span className="text-xs text-slate-500 whitespace-nowrap">模式</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 whitespace-nowrap">普通</span>
                  {(() => {
                    const ratio = features.gemGatherMixRatio ?? 0.5;
                    const disabled = !features.gemGatherEnabled || isFeatureLocked('gemGather') || features.autoWorldChat;
                    return (
                      <div className={`slider-capsule w-[128px] ${disabled ? 'is-disabled opacity-60' : ''}`}>
                        <div className="track" />
                        <div className="fill" style={{ width: `${ratio * 100}%` }} />
                        <input type="range" min={0} max={1} step={0.1}
                          value={ratio}
                          disabled={disabled}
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
                    disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
                    min={1} max={24}
                    className="w-12 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
                  <span className="text-xs text-slate-400">h，休息</span>
                  <input type="number" value={features.gemGatherRestHours ?? 1}
                    onChange={(e) => setFeatures({ ...features, gemGatherRestHours: Number(e.target.value) })}
                    disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
                    min={1} max={24}
                    className="w-12 px-1 py-0.5 bg-white border border-slate-200 rounded text-xs text-slate-700 text-center focus:outline-none focus:border-cyan-500 disabled:opacity-50" />
                  <span className="text-xs text-slate-400">h</span>
                </div>
              </div>

              {/* ── 高级策略（可折叠） ── */}
              <button type="button"
                onClick={() => setShowGemAdvanced(v => !v)}
                className="mt-4 mb-1 w-full flex items-center justify-between text-[11px] font-bold tracking-wider text-slate-400 uppercase hover:text-slate-500 transition-colors">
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
                        disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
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
                        disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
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
                            disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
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
                    } ${(!features.gemGatherEnabled || isFeatureLocked('gemGather')) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                      <input type="checkbox"
                        checked={features.gemGatherHumanSwipe ?? true}
                        onChange={(e) => setFeatures({ ...features, gemGatherHumanSwipe: e.target.checked })}
                        disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
                        className="sr-only peer" />
                      <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                        (features.gemGatherHumanSwipe ?? true) ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-transparent'
                      }`}>✓</span>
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
                    } ${(!features.gemGatherEnabled || isFeatureLocked('gemGather')) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                      <input type="checkbox"
                        checked={features.gemGatherSharedOnly}
                        onChange={(e) => setFeatures({ ...features, gemGatherSharedOnly: e.target.checked, ...(e.target.checked ? { shareGemEnabled: false } : {}) })}
                        disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather')}
                        className="sr-only peer" />
                      <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                        features.gemGatherSharedOnly ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-slate-300 text-transparent'
                      }`}>✓</span>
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
                    } ${(!features.gemGatherEnabled || isFeatureLocked('gemGather') || isFeatureLocked('shareGem')) ? 'opacity-40 cursor-not-allowed' : ''}`}>
                      <input type="checkbox"
                        checked={features.shareGemEnabled}
                        onChange={(e) => setFeatures({ ...features, shareGemEnabled: e.target.checked, ...(e.target.checked ? { gemGatherSharedOnly: false } : {}) })}
                        disabled={!features.gemGatherEnabled || isFeatureLocked('gemGather') || isFeatureLocked('shareGem')}
                        className="sr-only peer" />
                      <span className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center text-[11px] ${
                        features.shareGemEnabled ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-slate-300 text-transparent'
                      }`}>✓</span>
                      分享宝石矿(小号用)
                    </label>
                    <span className="text-xs text-slate-400">不采集，只分享宝石矿给大号</span>
                  </div>

                  {/* 搜索停止条件 */}
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-xs text-slate-500 whitespace-nowrap">搜索停止条件</span>
                    <select
                      value={features.shareGemStopCondition === 'spiral' ? 'count5' : (features.shareGemStopCondition ?? 'count5')}
                      disabled={!features.gemGatherEnabled || !features.shareGemEnabled || isFeatureLocked('gemGather') || isFeatureLocked('shareGem')}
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
                      disabled={!features.gemGatherEnabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled) || isFeatureLocked('gemGather')}
                      onChange={(e) => setFeatures({ ...features, gemGatherHomeX: Number(e.target.value) || 0 })} />
                    <span className="text-xs text-slate-400">Y</span>
                    <input type="number"
                      className="w-14 px-1 py-1 border border-slate-300 rounded text-xs"
                      value={features.gemGatherHomeY ?? 0}
                      disabled={!features.gemGatherEnabled || (!features.gemGatherSharedOnly && !features.shareGemEnabled) || isFeatureLocked('gemGather')}
                      onChange={(e) => setFeatures({ ...features, gemGatherHomeY: Number(e.target.value) || 0 })} />
                  </div>
                </>
              )}
              {gemRestCountdown && (
                <p className="text-xs text-amber-600 mt-1">💤 休息中 剩余 {gemRestCountdown}</p>
              )}
              {features.gemGatherEnabled && gemInitialCount !== null && (
                <div className="flex items-center gap-4 mt-1.5 text-xs text-slate-500">
                  <span>初始数量：<span className="text-slate-700 font-medium">{gemInitialCount}</span></span>
                  <span>已采集数量：<span className="text-cyan-600 font-medium">{gemCollectedCount}</span><span className="text-slate-400">（每5分钟更新）</span></span>
                </div>
              )}
              {isFeatureLocked('gemGather') ? (
                <p className="text-xs text-amber-600 mt-1.5 flex items-center gap-1">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                  升级到 Pro 解锁宝石采集
                </p>
              ) : (
                <p className="text-xs text-slate-400 mt-1.5">推荐默认配置，不要挂全天！日采2000，细水长流。</p>
              )}
            </div>

            {/* 城外资源采集 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' :features.gatherResources ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-amber-100 rounded-lg flex items-center justify-center text-base">🌾</span>城外资源采集</span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.gatherResources} disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, gatherResources: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.gatherResources ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.gatherResources ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="grid grid-cols-5 gap-1 mt-2">
                {features.gatherTasks.slice(0, 5).map((task: { type: string; level: number }, i: number) => (
                  <div key={i} className="flex flex-col gap-1">
                    <select value={task.type} disabled={features.autoWorldChat} onChange={(e) => {
                      const next = [...features.gatherTasks]; next[i] = { ...next[i], type: e.target.value };
                      setFeatures({ ...features, gatherTasks: next });
                    }}
                    className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                      <option value="">-</option>
                      {RESOURCE_TYPES.map(t => (<option key={t} value={t}>{t}</option>))}
                    </select>
                    <select value={task.level} disabled={features.autoWorldChat} onChange={(e) => {
                      const next = [...features.gatherTasks]; next[i] = { ...next[i], level: Number(e.target.value) };
                      setFeatures({ ...features, gatherTasks: next });
                    }}
                    className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                      {RESOURCE_LEVELS.map(l => (<option key={l} value={l}>Lv.{l}</option>))}
                    </select>
                  </div>
                ))}
              </div>
              {/* 队伍6-7 折叠区 */}
              {(() => {
                const extraConfigured = features.gatherTasks.slice(5, 7).filter((t: { type: string }) => t.type).length;
                return (
                  <>
                    <button type="button"
                      onClick={() => setShowExtraGatherSlots(v => !v)}
                      className="flex items-center gap-1.5 mt-1.5 text-xs text-slate-500 hover:text-slate-700 transition-colors">
                      <span>队伍 6-7</span>
                      {extraConfigured > 0 && (
                        <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] font-bold">
                          {extraConfigured}
                        </span>
                      )}
                      <span className={`transition-transform ${showExtraGatherSlots ? 'rotate-180' : ''}`}>▼</span>
                    </button>
                    {showExtraGatherSlots && (
                      <div className="grid grid-cols-5 gap-1 mt-1.5">
                        {features.gatherTasks.slice(5, 7).map((task: { type: string; level: number }, idx: number) => {
                          const i = idx + 5;
                          return (
                            <div key={i} className="flex flex-col gap-1">
                              <select value={task.type} disabled={features.autoWorldChat} onChange={(e) => {
                                const next = [...features.gatherTasks]; next[i] = { ...next[i], type: e.target.value };
                                setFeatures({ ...features, gatherTasks: next });
                              }}
                              className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                                <option value="">-</option>
                                {RESOURCE_TYPES.map(t => (<option key={t} value={t}>{t}</option>))}
                              </select>
                              <select value={task.level} disabled={features.autoWorldChat} onChange={(e) => {
                                const next = [...features.gatherTasks]; next[i] = { ...next[i], level: Number(e.target.value) };
                                setFeatures({ ...features, gatherTasks: next });
                              }}
                              className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                                {RESOURCE_LEVELS.map(l => (<option key={l} value={l}>Lv.{l}</option>))}
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="flex items-center gap-2 mt-1.5">
                <span className="text-xs text-slate-400 whitespace-nowrap">队伍页</span>
                {renderTeamPageSelect(features.resourceGatherTeamPage, (v) => setFeatures({ ...features, resourceGatherTeamPage: v }), features.autoWorldChat)}
              </div>
            </div>

            {/* 自动攻打城寨 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border relative ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' : features.autoRallyFort ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-red-100 rounded-lg flex items-center justify-center text-base">🏰</span>自动攻打城寨</span>
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={features.autoRallyFort}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, autoRallyFort: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoRallyFort ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoRallyFort ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="flex flex-col mt-2 -mx-4">
                {/* 目标等级 + 派遣 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">目标等级</span>
                  <input type="number" min={1} max={15} value={features.rallyFortLevel || ''}
                    disabled={features.autoWorldChat}
                    onChange={(e) => {
                      const v = e.target.value === '' ? 0 : Math.max(1, Math.min(15, Number(e.target.value)));
                      setFeatures({ ...features, rallyFortLevel: v });
                    }}
                    placeholder="等级"
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-20" />
                  <span className="text-xs text-slate-500 whitespace-nowrap ml-3">派遣第</span>
                  <select value={features.rallyFortTeam}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, rallyFortTeam: Number(e.target.value) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-14">
                    {[1,2,3,4,5].map(t => (<option key={t} value={t}>{t}</option>))}
                  </select>
                  <span className="text-xs text-slate-700 whitespace-nowrap">队伍</span>
                </div>

                {/* 策略勾选：勾选框在前 */}
                <div className="flex items-center gap-5 px-4 py-2.5 border-t border-slate-100">
                  <label className={`flex items-center gap-1.5 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
                    title="当搜索不到对应等级的城寨后，降级搜索。">
                    <input type="checkbox" checked={features.rallyFortDowngrade}
                      disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, rallyFortDowngrade: e.target.checked })}
                      className="sr-only peer" />
                    <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortDowngrade ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                      {features.rallyFortDowngrade && (
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                    <span className="text-xs text-slate-700 whitespace-nowrap">降级搜索</span>
                  </label>
                  <label className={`flex items-center gap-1.5 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
                    title="体力不足时自动使用体力药水补充；未勾选则跳过本轮等 75 分钟">
                    <input type="checkbox" checked={features.rallyFortUsePotion}
                      disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, rallyFortUsePotion: e.target.checked })}
                      className="sr-only peer" />
                    <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                      {features.rallyFortUsePotion && (
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                    <span className="text-xs text-slate-700 whitespace-nowrap">体力不足使用药水</span>
                  </label>
                  <label title="勾选后，集结目标变成劫掠者城寨"
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    features.rallyFortMarauder
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
                  } ${features.autoWorldChat ? 'opacity-50 cursor-not-allowed pointer-events-none' : ''}`}>
                    <input type="checkbox" checked={features.rallyFortMarauder}
                      disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, rallyFortMarauder: e.target.checked })}
                      className="sr-only peer" />
                    <span className={`w-[16px] h-[16px] rounded-[4px] border-2 flex items-center justify-center text-[11px] leading-none ${
                      features.rallyFortMarauder ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-transparent'
                    }`}>✓</span>
                    劫掠者城寨
                  </label>
                </div>

                {/* 队伍页 + 部队推荐 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">队伍页</span>
                  {renderTeamPageSelect(features.rallyFortTeamPage, (v) => setFeatures({ ...features, rallyFortTeamPage: v }), features.autoWorldChat)}
                  <span className="text-xs text-slate-500 whitespace-nowrap ml-3">部队推荐</span>
                  <select value={features.rallyFortTroopType}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, rallyFortTroopType: e.target.value as any })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-20">
                    <option value="any">不限制</option>
                    <option value="infantry">步兵</option>
                    <option value="cavalry">骑兵</option>
                    <option value="archer">弓兵</option>
                  </select>
                </div>

                {/* 备用队伍 sub-card */}
                <div className="px-4 pt-2 pb-1">
                  <div className={`rounded-lg border border-[#f0f0f3] bg-[#fafafc] p-2.5 ${features.autoWorldChat ? 'opacity-50' : ''}`}>
                    <label className={`flex items-center gap-1.5 ${features.autoWorldChat ? 'pointer-events-none' : 'cursor-pointer'}`}
                      title="设置备用队伍，主队返回时也能发起集结。">
                      <input type="checkbox" checked={features.rallyFortFallbackTeam}
                        disabled={features.autoWorldChat}
                        onChange={(e) => setFeatures({ ...features, rallyFortFallbackTeam: e.target.checked })}
                        className="sr-only peer" />
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors flex-shrink-0 ${features.rallyFortFallbackTeam ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                        {features.rallyFortFallbackTeam && (
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                      <span className="text-xs font-medium text-slate-700 whitespace-nowrap">启用备用队伍</span>
                    </label>
                    <div className={`flex items-center gap-2 mt-2 pl-5 ${features.rallyFortFallbackTeam ? '' : 'opacity-50 pointer-events-none'}`}>
                      <span className="text-xs text-slate-500 whitespace-nowrap">第</span>
                      <select value={features.rallyFortFallbackTeamNum}
                        disabled={features.autoWorldChat || !features.rallyFortFallbackTeam}
                        onChange={(e) => setFeatures({ ...features, rallyFortFallbackTeamNum: Number(e.target.value) })}
                        className="px-2 py-1 bg-white border border-slate-200 rounded text-xs w-14">
                        {[1,2,3,4,5].filter(t => t !== features.rallyFortTeam).map(t => (<option key={t} value={t}>{t}</option>))}
                      </select>
                      <span className="text-xs text-slate-700 whitespace-nowrap">队伍</span>
                      <span className="text-xs text-slate-500 whitespace-nowrap ml-2">部队推荐</span>
                      <select value={features.rallyFortFallbackTroopType}
                        disabled={features.autoWorldChat || !features.rallyFortFallbackTeam}
                        onChange={(e) => setFeatures({ ...features, rallyFortFallbackTroopType: e.target.value as any })}
                        className="px-2 py-1 bg-white border border-slate-200 rounded text-xs w-20">
                        <option value="any">不限制</option>
                        <option value="infantry">步兵</option>
                        <option value="cavalry">骑兵</option>
                        <option value="archer">弓兵</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

            </div>

            {/* 加入集结 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border relative ${
              (features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' :
              isFeatureLocked('joinRally') ? 'bg-amber-50/60 border-amber-300 border-dashed' :
              features.joinRallyEnabled ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'
            }`}>
              {isFeatureLocked('joinRally') && (
                <div className="absolute -top-1.5 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-amber-200 flex items-center gap-1"
                  title="升级到 Pro 解锁">
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.37 2.448a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.37-2.448a1 1 0 00-1.176 0l-3.37 2.448c-.784.57-1.838-.197-1.539-1.118l1.287-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z" /></svg>
                  PRO
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800">
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-base ${isFeatureLocked('joinRally') ? 'bg-amber-100' : 'bg-orange-100'}`}>🤝</span>
                  加入集结
                </span>
                {isFeatureLocked('joinRally') ? (
                  <span className="relative w-10 h-[22px] flex-shrink-0 cursor-not-allowed" title="升级到 Pro 解锁">
                    <span className="absolute inset-0 rounded-full bg-slate-200" />
                    <span className="absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full shadow-sm" />
                  </span>
                ) : (
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${
                  (features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                }`}>
                  <input type="checkbox" checked={features.joinRallyEnabled}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, joinRallyEnabled: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.joinRallyEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.joinRallyEnabled ? 'translate-x-[18px]' : ''}`} />
                </label>
                )}
              </div>
              <div className={`mt-3 space-y-2 ${features.joinRallyEnabled && !isFeatureLocked('joinRally') ? '' : 'opacity-50 pointer-events-none'}`}>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={features.joinRallyUseDefaultTeam}
                    onChange={(e) => setFeatures({ ...features, joinRallyUseDefaultTeam: e.target.checked })}
                    className="sr-only peer" />
                  <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUseDefaultTeam ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                    {features.joinRallyUseDefaultTeam && (
                      <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>
                  <span className="text-xs text-slate-600">使用系统编队</span>
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 w-12">派遣第</span>
                  <select
                    value={features.joinRallyTeam}
                    onChange={(e) => setFeatures({ ...features, joinRallyTeam: Number(e.target.value) })}
                    disabled={features.joinRallyUseDefaultTeam}
                    className={`px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 focus:outline-none focus:border-emerald-500 ${features.joinRallyUseDefaultTeam ? 'opacity-50 cursor-not-allowed' : ''}`}
                    style={{ width: '50px' }}>
                    {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <span className="text-xs text-slate-500 w-8">队伍</span>
                  <span className="text-xs text-slate-500 w-12 ml-2">队伍页</span>
                  {renderTeamPageSelect(
                    features.joinRallyTeamPage,
                    (v) => setFeatures({ ...features, joinRallyTeamPage: v }),
                    !features.joinRallyEnabled || features.joinRallyUseDefaultTeam
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 w-12">集结目标</span>
                  <div className="flex items-center gap-4">
                    <label
                      className={`flex items-center gap-1.5 ${!features.joinRallyEnabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
                      onClick={() => features.joinRallyEnabled && setFeatures({ ...features, joinRallyTargetFort: !features.joinRallyTargetFort })}
                    >
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetFort ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                        {features.joinRallyTargetFort && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                      </span>
                      <span className="text-xs text-slate-600">城寨</span>
                    </label>
                    <label
                      className={`flex items-center gap-1.5 ${!features.joinRallyEnabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
                      onClick={() => features.joinRallyEnabled && setFeatures({ ...features, joinRallyTargetLohar: !features.joinRallyTargetLohar })}
                    >
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyTargetLohar ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                        {features.joinRallyTargetLohar && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                      </span>
                      <span className="text-xs text-slate-600">洛哈</span>
                    </label>
                    <label className={`flex items-center gap-1.5 ml-2 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
                      title="体力不足时自动使用体力药水补充；未勾选则跳过本轮">
                      <input type="checkbox" checked={features.joinRallyUsePotion}
                        disabled={features.autoWorldChat}
                        onChange={(e) => setFeatures({ ...features, joinRallyUsePotion: e.target.checked })}
                        className="sr-only peer" />
                      <span className="text-xs text-slate-600 whitespace-nowrap">体力不足使用药水</span>
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${features.joinRallyUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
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
                  <span className="text-xs text-slate-500 w-12">最大距离</span>
                  <input
                    type="number"
                    value={features.joinRallyMaxDistance}
                    onChange={(e) => setFeatures({ ...features, joinRallyMaxDistance: Math.max(1, Number(e.target.value)) })}
                    min={1}
                    max={200}
                    className="w-16 px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-xs text-slate-400 ml-1">公里</span>
                </div>
              </div>
            </div>

            {/* 自动升级建筑 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' :features.upgradeBuildings ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-emerald-100 rounded-lg flex items-center justify-center text-base">🏗️</span>自动升级建筑</span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.upgradeBuildings} disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, upgradeBuildings: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.upgradeBuildings ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.upgradeBuildings ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-2">
                {features.selectedBuildings.map((val: string, i: number) => (
                  <select key={i} value={val} disabled={features.autoWorldChat} onChange={(e) => {
                    const next = [...features.selectedBuildings]; next[i] = e.target.value;
                    const nextCompleted = [...features.completedBuildings]; nextCompleted[i] = false;
                    setFeatures({ ...features, selectedBuildings: next, completedBuildings: nextCompleted });
                  }}
                  className={`px-2 py-1 bg-white rounded text-sm border w-20 ${features.completedBuildings[i] ? 'text-emerald-600 border-emerald-500' : 'border-slate-200'}`}>
                    <option value="">-</option>
                    {buildingOptions.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                ))}
                {features.completedBuildings.some(Boolean) && (
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      const { selected, completed } = clearCompleted(features.selectedBuildings, features.completedBuildings);
                      setLoopCompletedBuildings(completed);
                      setFeatures((prev: typeof DEFAULT_FEATURES) => ({ ...prev, selectedBuildings: selected, completedBuildings: completed }));
                    }}
                    className="px-2 py-1 text-xs bg-red-50 hover:bg-red-100 text-red-600 rounded-lg whitespace-nowrap"
                  >
                    清除已完成
                  </button>
                )}
              </div>
            </div>

            {/* 自动研究科技 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' :features.autoResearch ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center text-base">🔬</span>自动研究科技</span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.autoResearch} disabled={features.autoWorldChat}
                    onChange={(e) => {
                      if (e.target.checked && !buildingOptions.includes('学院')) {
                        alert('请在坐标配置页标记学院位置');
                        return;
                      }
                      setFeatures({ ...features, autoResearch: e.target.checked });
                    }}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoResearch ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoResearch ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-2">
                {features.selectedTechs.map((val: string, i: number) => (
                  <TechSelect key={i} value={val}
                    onChange={(v) => {
                      const next = [...features.selectedTechs]; next[i] = v;
                      const nextCompleted = [...features.completedTechs]; nextCompleted[i] = false;
                      setFeatures({ ...features, selectedTechs: next, completedTechs: nextCompleted });
                    }}
                    excludeValues={[]}
                    economicTechs={economicTechs}
                    militaryTechs={militaryTechs}
                    completed={features.completedTechs[i]}
                  />
                ))}
                {features.completedTechs.some(Boolean) && (
                  <button
                    onClick={() => {
                      const { selected, completed } = clearCompleted(features.selectedTechs, features.completedTechs);
                      setLoopCompletedTechs(completed);
                      setFeatures((prev: typeof DEFAULT_FEATURES) => ({ ...prev, selectedTechs: selected, completedTechs: completed }));
                    }}
                    className="px-2 py-1 text-xs bg-red-50 hover:bg-red-100 text-red-600 rounded-lg whitespace-nowrap"
                  >
                    清除已完成
                  </button>
                )}
              </div>
            </div>

            {/* 自动打野 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border relative ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' : isFeatureLocked('attackBarbarian') ? 'bg-amber-50/60 border-amber-300 border-dashed' : features.autoAttackBarbarian ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              {isFeatureLocked('attackBarbarian') && (
                <div className="absolute -top-1.5 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-amber-200 flex items-center gap-1"
                  title="升级到 Pro 解锁">
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.37 2.448a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.37-2.448a1 1 0 00-1.176 0l-3.37 2.448c-.784.57-1.838-.197-1.539-1.118l1.287-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z" /></svg>
                  PRO
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className={`w-8 h-8 rounded-lg flex items-center justify-center text-base ${isFeatureLocked('attackBarbarian') ? 'bg-amber-100' : 'bg-orange-100'}`}>⚔️</span>自动打野</span>
                {isFeatureLocked('attackBarbarian') ? (
                  <span className="relative w-10 h-[22px] flex-shrink-0 cursor-not-allowed" title="升级到 Pro 解锁">
                    <span className="absolute inset-0 rounded-full bg-slate-200" />
                    <span className="absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full shadow-sm" />
                  </span>
                ) : (
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={features.autoAttackBarbarian}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, autoAttackBarbarian: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoAttackBarbarian ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoAttackBarbarian ? 'translate-x-[18px]' : ''}`} />
                </label>
                )}
              </div>
              <div className={`flex flex-col mt-2 -mx-4 ${features.autoAttackBarbarian && !isFeatureLocked('attackBarbarian') ? '' : 'opacity-50 pointer-events-none'}`}>
                {/* 野蛮人等级 + 次数 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">野蛮人等级</span>
                  <input type="number" min={1} max={55}
                    value={features.attackBarbarianLevel}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, attackBarbarianLevel: Math.min(55, Math.max(1, Number(e.target.value) || 1)) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-20" />
                  <span className="text-xs text-slate-500 whitespace-nowrap ml-3">次数</span>
                  <input type="number" min={1}
                    value={features.attackBarbarianCount}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, attackBarbarianCount: Math.max(1, Number(e.target.value) || 1) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-20" />
                </div>

                {/* 派遣队伍 + 队伍页 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">派遣第</span>
                  <select value={features.attackBarbarianTeam}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, attackBarbarianTeam: Number(e.target.value) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-14">
                    {[1,2,3,4,5].map(t => (<option key={t} value={t}>{t}</option>))}
                  </select>
                  <span className="text-xs text-slate-700 whitespace-nowrap">队伍</span>
                  <span className="text-xs text-slate-500 whitespace-nowrap ml-3">队伍页</span>
                  {renderTeamPageSelect(features.attackBarbarianTeamPage, (v) => setFeatures({ ...features, attackBarbarianTeamPage: v }), features.autoWorldChat)}
                </div>

                {/* 打野等级范围 */}
                <div className="flex flex-col gap-1 px-4 py-2.5 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 whitespace-nowrap w-16">等级范围</span>
                    <select value={features.attackBarbarianLevelMode}
                      disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, attackBarbarianLevelMode: e.target.value as 'fixed' | 'plusMinus1' | 'plusMinus2' })}
                      className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs">
                      <option value="fixed">固定</option>
                      <option value="plusMinus1">±1</option>
                      <option value="plusMinus2">±2</option>
                    </select>
                  </div>
                  <span className="text-[11px] text-slate-400 pl-6">建议选择加减等级打野，防止一直打同一等级的野怪，跑太远</span>
                </div>

                {/* 循环间隔 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">循环间隔</span>
                  <input type="number" min={1} value={features.attackBarbarianIntervalMinutes}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, attackBarbarianIntervalMinutes: Math.max(1, Number(e.target.value) || 1) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-16" />
                  <span className="text-xs text-slate-700 whitespace-nowrap">分钟</span>
                  <span className="text-[11px] text-slate-400">跑完一批后等待多久再打</span>
                </div>

                {/* 循环次数 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <span className="text-xs text-slate-500 whitespace-nowrap w-16">循环次数</span>
                  <input type="number" min={0} value={features.attackBarbarianLoopCount}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, attackBarbarianLoopCount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs w-16" />
                  <span className="text-[11px] text-slate-400">最多打多少批，0 表示无限循环</span>
                </div>

                {/* 使用体力药水 */}
                <div className="flex items-center gap-2 px-4 py-2.5 border-t border-slate-100">
                  <label className={`relative inline-flex items-center ${features.autoWorldChat ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                    <input type="checkbox" checked={features.attackBarbarianUsePotion}
                      disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, attackBarbarianUsePotion: e.target.checked })}
                      className="sr-only peer" />
                    <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianUsePotion ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                      {features.attackBarbarianUsePotion && (
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                  </label>
                  <span className="text-xs text-slate-500 whitespace-nowrap">行动力不足时使用体力药水</span>
                </div>

                {/* 已开启野蛮人城寨 */}
                <div className="flex flex-col gap-1 px-4 py-2.5 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <label className={`relative inline-flex items-center ${features.autoWorldChat ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                      <input type="checkbox" checked={features.attackBarbarianFortressEnabled}
                        disabled={features.autoWorldChat}
                        onChange={(e) => setFeatures({ ...features, attackBarbarianFortressEnabled: e.target.checked })}
                        className="sr-only peer" />
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.attackBarbarianFortressEnabled ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                        {features.attackBarbarianFortressEnabled && (
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                    </label>
                    <span className="text-xs text-slate-500 whitespace-nowrap">已开启野蛮人城寨</span>
                  </div>
                  <span className="text-[11px] text-slate-400 pl-6">新区未开启野蛮人城寨之前，界面不一样，需要取消勾选</span>
                </div>
              </div>
            </div>

            {/* 自动训练兵种 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border ${(features.autoWorldChat) ? 'bg-slate-100 border-slate-200 opacity-70' :features.trainTroops ? 'border-emerald-500 bg-green-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-red-100 rounded-lg flex items-center justify-center text-base">⚔️</span>自动训练兵种</span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.trainTroops} disabled={features.autoWorldChat}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const missing = ['兵营', '马厩', '靶场', '攻城武器厂'].filter(b => !buildingOptions.includes(b));
                        if (missing.length > 0) {
                          alert(`请在坐标配置页标记${missing.join('、')}位置`);
                          return;
                        }
                      }
                      setFeatures({ ...features, trainTroops: e.target.checked });
                    }}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.trainTroops ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.trainTroops ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="flex flex-col gap-2 mt-2">
                {(['兵营', '马厩', '靶场', '攻城武器厂'] as const).map(building => {
                  const tier = (features.trainTasks as Record<string, number>)[building] ?? 0;
                  const promote = (features.trainPromote as Record<string, boolean>)[building] ?? false;
                  const promoteDisabled = features.autoWorldChat || tier <= 1;
                  return (
                  <div key={building} className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 w-20 whitespace-nowrap">{({ 兵营: '⚔️', 马厩: '🐴', 靶场: '🎯', 攻城武器厂: '⚙️' } as Record<string, string>)[building]} {building}</span>
                    <select value={tier} disabled={features.autoWorldChat} onChange={(e) => {
                      const next = { ...features.trainTasks as Record<string, number>, [building]: Number(e.target.value) };
                      setFeatures({ ...features, trainTasks: next });
                    }}
                    className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-16">
                      <option value={0}>-</option>
                      {TRAIN_TIERS.map(t => (<option key={t} value={t}>T{t}</option>))}
                    </select>
                    <label className={`relative inline-flex items-center gap-1 ml-4 ${promoteDisabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                      <input type="checkbox" checked={promote}
                        disabled={promoteDisabled}
                        onChange={(e) => {
                          const next = { ...features.trainPromote as Record<string, boolean>, [building]: e.target.checked };
                          setFeatures({ ...features, trainPromote: next });
                        }}
                        className="sr-only peer" />
                      <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${promote ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                        {promote && (
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                      <span className="text-xs text-slate-500 whitespace-nowrap">晋升</span>
                    </label>
                  </div>
                  );
                })}
              </div>
              <span className="text-[11px] text-slate-400 mt-2">勾选晋升，优先晋升低级兵种</span>
            </div>

            {/* 自动喊话 */}
            <div className={`flex flex-col gap-0 p-4 rounded-lg transition-colors border relative ${features.autoWorldChat ? 'border-purple-500 bg-purple-50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold text-sm text-slate-800"><span className="w-8 h-8 bg-purple-100 rounded-lg flex items-center justify-center text-base">📢</span>自动喊话</span>
                <label className={`relative w-10 h-[22px] flex-shrink-0 cursor-pointer`}>
                  <input type="checkbox" checked={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, autoWorldChat: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoWorldChat ? 'bg-purple-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoWorldChat ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              <div className="flex flex-col gap-2 mt-2">
                {features.autoWorldChat && <span className="text-xs px-1.5 py-0.5 bg-purple-500 text-white rounded-full font-medium w-fit">独立模式</span>}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-slate-400">消息内容（轮换发送，空消息自动跳过）</span>
                  {[0, 1, 2].map(i => (
                    <input
                      key={i}
                      type="text"
                      value={features.worldChatMessages?.[i] ?? ''}
                      onChange={(e) => {
                        const msgs = [...(features.worldChatMessages || ['', '', ''])];
                        msgs[i] = e.target.value;
                        setFeatures({ ...features, worldChatMessages: msgs });
                      }}
                      placeholder={`消息 ${i + 1}`}
                      disabled={features.autoWorldChat}
                      className="px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 focus:outline-none focus:border-purple-500 disabled:opacity-50"
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 whitespace-nowrap">间隔（秒）</span>
                  <input
                    type="number"
                    value={features.worldChatInterval}
                    onChange={(e) => setFeatures({ ...features, worldChatInterval: Number(e.target.value) })}
                    disabled={features.autoWorldChat}
                    min={15}
                    className="w-20 px-2 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700 focus:outline-none focus:border-purple-500 disabled:opacity-50"
                  />
                </div>
              </div>
              {features.autoWorldChat && (
                <p className="text-xs text-slate-400 mt-1">⚠ 喊话模式已开启，其他功能已暂停</p>
              )}
            </div>

            {/* 联盟功能 */}
            <div className="flex flex-col gap-0 p-4 rounded-lg transition-colors border border-slate-200 hover:border-slate-300">
              <div className="flex items-center gap-2 mb-3">
                <span className="w-8 h-8 bg-slate-100 rounded-lg flex items-center justify-center text-base">🏛️</span>
                <span className="font-semibold text-sm text-slate-800">联盟功能</span>
              </div>
              {/* 自动帮助盟友 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-purple-100 rounded flex items-center justify-center text-xs">🤝</span>
                  自动帮助盟友
                </span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.helpTeammates} disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, helpTeammates: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.helpTeammates ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.helpTeammates ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              {/* 领取联盟领土收益 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-indigo-100 rounded flex items-center justify-center text-xs">🚩</span>
                  领取联盟领土收益
                </span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.claimAllianceTerritoryEnabled} disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({ ...features, claimAllianceTerritoryEnabled: e.target.checked })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.claimAllianceTerritoryEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.claimAllianceTerritoryEnabled ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              {/* 联盟科技捐献 */}
              <div className="py-2 border-b border-slate-100 last:border-b-0">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="w-6 h-6 bg-sky-100 rounded flex items-center justify-center text-xs">🔬</span>
                    联盟科技捐献
                    <span className="text-xs text-slate-400">仅捐献推荐科技</span>
                  </span>
                  <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                    <input type="checkbox" checked={features.donateAllianceTechEnabled} disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, donateAllianceTechEnabled: e.target.checked })}
                      className="sr-only" />
                    <span className={`absolute inset-0 rounded-full transition-colors ${features.donateAllianceTechEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                    <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.donateAllianceTechEnabled ? 'translate-x-[18px]' : ''}`} />
                  </label>
                </div>
                {/* 次级选项：0点之后捐献 */}
                <div className={`flex items-center gap-2 mt-2 pl-8 ${(features.donateAllianceTechEnabled && !features.autoWorldChat) ? '' : 'opacity-50 pointer-events-none'}`}>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" checked={features.donateAfterMidnight}
                      disabled={!features.donateAllianceTechEnabled || features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, donateAfterMidnight: e.target.checked })}
                      className="sr-only peer" />
                    <span className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${features.donateAfterMidnight ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'}`}>
                      {features.donateAfterMidnight && (
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                  </label>
                  <span className="text-xs text-slate-500 whitespace-nowrap">0点之后捐献</span>
                </div>
              </div>
            </div>

            {/* 社交与辅助 */}
            <div className="flex flex-col gap-0 p-4 rounded-lg transition-colors border border-slate-200 hover:border-slate-300">
              <div className="flex items-center gap-2 mb-3">
                <span className="w-8 h-8 bg-slate-100 rounded-lg flex items-center justify-center text-base">📋</span>
                <span className="font-semibold text-sm text-slate-800">社交与辅助</span>
              </div>
              {/* 自动开盾（受攻击时触发） */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0"
                title="受到攻击自动开盾，如果正在执行任务，会等任务结束后开盾">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-red-100 rounded flex items-center justify-center text-xs">🛡️</span>
                  自动开盾
                </span>
                <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                  <input type="checkbox" checked={features.attackDetectEnabled}
                    onChange={(e) => setFeatures({
                      ...features,
                      attackDetectEnabled: e.target.checked,
                      autoShieldEnabled: e.target.checked,
                    })}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.attackDetectEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.attackDetectEnabled ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              {/* 自动收集资源 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-emerald-100 rounded flex items-center justify-center text-xs">📦</span>
                  自动收集资源
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={MIN_COLLECT_RESOURCES_INTERVAL_MINUTES}
                    step={1}
                    value={features.collectResourcesIntervalMinutes}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({
                      ...features,
                      collectResourcesIntervalMinutes: Math.max(MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, Number(e.target.value) || MIN_COLLECT_RESOURCES_INTERVAL_MINUTES),
                    })}
                    className="w-16 px-2 py-1 bg-white border border-slate-200 rounded text-xs"
                  />
                  <span className="text-xs text-slate-400">分钟</span>
                  <label className="relative w-10 h-[22px] cursor-pointer flex-shrink-0">
                    <input type="checkbox" checked={features.collectResources} disabled={features.autoWorldChat}
                      onChange={(e) => setFeatures({ ...features, collectResources: e.target.checked })}
                      className="sr-only" />
                    <span className={`absolute inset-0 rounded-full transition-colors ${features.collectResources ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                    <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.collectResources ? 'translate-x-[18px]' : ''}`} />
                  </label>
                </div>
              </div>
              {/* 断线重连 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-sky-100 rounded flex items-center justify-center text-xs">🔌</span>
                  断线
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={features.autoReconnectIntervalMinutes}
                    disabled={features.autoWorldChat}
                    onChange={(e) => setFeatures({
                      ...features,
                      autoReconnectIntervalMinutes: Math.max(0, Number(e.target.value) || 0),
                    })}
                    className="w-16 px-2 py-1 bg-white border border-slate-200 rounded text-xs"
                  />
                  分钟后重连
                  <span className="text-xs text-slate-400">（0表示不重连）</span>
                </span>
              </div>
              {/* 迷雾探索 */}
              <div className="flex items-center justify-between py-2">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-cyan-100 rounded flex items-center justify-center text-xs">🗺️</span>
                  迷雾探索
                </span>
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={features.autoExplore}
                    disabled={features.autoWorldChat}
                    onChange={(e) => {
                      if (e.target.checked && !buildingOptions.includes('斥候营地')) {
                        alert('请在坐标配置页标记斥候营地位置');
                        return;
                      }
                      setFeatures({ ...features, autoExplore: e.target.checked });
                    }}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoExplore ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoExplore ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              {/* 山洞探索 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-amber-100 rounded flex items-center justify-center text-xs">🏔️</span>
                  山洞探索
                </span>
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={features.autoCaveExplore}
                    disabled={features.autoWorldChat}
                    onChange={(e) => {
                      if (e.target.checked && !buildingOptions.includes('斥候营地')) {
                        alert('请在坐标配置页标记斥候营地位置');
                        return;
                      }
                      setFeatures({ ...features, autoCaveExplore: e.target.checked });
                    }}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.autoCaveExplore ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.autoCaveExplore ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
              {/* 生产装备材料 */}
              <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-b-0">
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-6 h-6 bg-orange-100 rounded flex items-center justify-center text-xs">⚒️</span>
                  生产装备材料
                  <select
                    value={features.produceMaterialType}
                    disabled={features.autoWorldChat || !features.produceMaterialEnabled}
                    onChange={(e) => setFeatures({ ...features, produceMaterialType: e.target.value as 'leather' | 'iron' | 'ebony' | 'bone' })}
                    className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-xs disabled:opacity-50"
                  >
                    <option value="leather">皮革</option>
                    <option value="iron">铁矿石</option>
                    <option value="ebony">乌木</option>
                    <option value="bone">兽骨</option>
                  </select>
                </span>
                <label className={`relative w-10 h-[22px] flex-shrink-0 ${(features.autoWorldChat) ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={features.produceMaterialEnabled}
                    disabled={features.autoWorldChat}
                    onChange={(e) => {
                      if (e.target.checked && !buildingOptions.includes('铁匠铺')) {
                        alert('请在坐标配置页标记铁匠铺位置');
                        return;
                      }
                      setFeatures({ ...features, produceMaterialEnabled: e.target.checked });
                    }}
                    className="sr-only" />
                  <span className={`absolute inset-0 rounded-full transition-colors ${features.produceMaterialEnabled ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                  <span className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] bg-white rounded-full transition-transform shadow-sm ${features.produceMaterialEnabled ? 'translate-x-[18px]' : ''}`} />
                </label>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-6 mt-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 bg-slate-100 rounded-lg flex items-center justify-center text-sm">📋</span>
              <h3 className="text-lg font-bold text-slate-800">运行日志</h3>
            </div>
            <Link to="/tasks" className="text-xs text-slate-400 hover:text-emerald-600">调试</Link>
          </div>
          <div ref={logContainerRef} className="bg-slate-900 rounded-xl p-4 h-80 overflow-y-auto font-mono text-sm">
            {logs.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full gap-3">
                <span className="text-2xl opacity-30">📝</span>
                <p className="text-slate-500 text-sm">等待开始运行...</p>
              </div>
            ) : (
              logs.map((log, i) => (
                <div key={i} className="py-0.5 text-slate-400">{log}</div>
              ))
            )}
          </div>
        </div>
      </div>
      {remoteCodeModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setRemoteCodeModal(false)}>
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">📱 手机远程访问</h3>
            {remoteInfoLoading ? (
              <p className="text-center py-8 text-slate-500">加载中...</p>
            ) : remoteInfoError ? (
              <p className="text-red-500 text-sm py-4">{remoteInfoError}</p>
            ) : remoteInfo ? (
              <>
                <p className="text-sm text-slate-600 mb-2">本机识别码</p>
                <div className="text-3xl font-mono text-center py-4 bg-emerald-50 rounded-lg tracking-widest text-emerald-700 mb-4 select-all">
                  {remoteInfo.shortId.replace(/(.{3})(.{3})(.{3})/, '$1-$2-$3')}
                </div>
                <p className="text-sm text-slate-600 mb-2">访问密码</p>
                <div className="flex items-center justify-between bg-slate-100 rounded-lg px-4 py-3 mb-4">
                  <span className="font-mono text-slate-700">
                    {remoteInfo.hasPassword ? '●●●●●●（已设置）' : '尚未设置'}
                  </span>
                  <button
                    onClick={() => { setPasswordInput(''); setPasswordError(''); setPasswordModal(true); }}
                    className="text-emerald-600 text-sm hover:underline"
                  >
                    {remoteInfo.hasPassword ? '修改' : '设置'}
                  </button>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  在手机浏览器打开 <span className="font-mono text-slate-700">http://106.15.11.158:3456/mobile/</span>，
                  输入识别码和访问密码即可登录。登录后 30 天内使用自动续期。
                </p>
              </>
            ) : null}
            <button
              onClick={() => setRemoteCodeModal(false)}
              className="w-full mt-6 py-2 bg-slate-200 hover:bg-slate-300 rounded-lg text-sm"
            >
              关闭
            </button>
          </div>
        </div>
      )}
      {passwordModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4"
          onClick={() => setPasswordModal(false)}>
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">
              {remoteInfo?.hasPassword ? '修改访问密码' : '设置访问密码'}
            </h3>
            <p className="text-sm text-slate-600 mb-3">请输入 6 位数字密码</p>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={6}
              value={passwordInput}
              onChange={e => setPasswordInput(e.target.value.replace(/\D/g, ''))}
              placeholder="●●●●●●"
              autoFocus
              className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-lg text-center text-2xl tracking-widest"
            />
            {passwordError && <p className="text-red-500 text-sm mt-2">{passwordError}</p>}
            <div className="flex gap-2 mt-6">
              <button
                onClick={() => setPasswordModal(false)}
                disabled={passwordSaving}
                className="flex-1 py-2 bg-slate-200 hover:bg-slate-300 rounded-lg text-sm"
              >
                取消
              </button>
              <button
                onClick={handleSavePassword}
                disabled={passwordSaving || passwordInput.length !== 6}
                className="flex-1 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:bg-slate-300 text-white rounded-lg text-sm"
              >
                {passwordSaving ? '保存中...' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
