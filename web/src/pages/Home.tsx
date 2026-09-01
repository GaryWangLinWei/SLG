import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useHomeLoop, MAX_SWITCH_SLOTS, setLoopCompletedBuildings, setLoopCompletedTechs } from '../home/useHomeLoop';
import { FEATURES, type FeatureDef } from '../home/featureRegistry';
import type { PanelOptions } from '../home/types';
import { formatGemStatus } from '../home/gemStatus';
import { RunControlBar } from '../home/components/RunControlBar';
import { AccountScheduleBar } from '../home/components/AccountScheduleBar';
import { FeatureGrid } from '../home/components/FeatureGrid';
import { LogPanel } from '../home/components/LogPanel';
import { ParamModal } from '../home/components/ParamModal';

export function HomePage() {
  // 必须无条件调用，且在 !currentAccountId 早返回之前——详见 useHomeLoop 定义处注释
  const loop = useHomeLoop();

  /** 当前打开的参数弹窗对应的功能 id；null 表示没有弹窗 */
  const [openPanelId, setOpenPanelId] = useState<string | null>(null);
  const openDef: FeatureDef | null = FEATURES.find(d => d.id === openPanelId) ?? null;

  const options: PanelOptions = {
    buildingOptions: loop.buildingOptions,
    economicTechs: loop.economicTechs,
    militaryTechs: loop.militaryTechs,
  };

  /**
   * 「清除已完成」后把结果写回调度层的模块级进度记录。
   * 面板不直接 import 这两个 setter——那会让加载面板的测试连带求值整个调度模块。
   */
  const syncLoopCompleted = (kind: 'buildings' | 'techs', completed: boolean[]) => {
    if (kind === 'buildings') setLoopCompletedBuildings(completed);
    else setLoopCompletedTechs(completed);
  };

  if (!loop.currentAccountId) {
    return (
      <div className="mx-auto max-w-4xl p-6 py-20 text-center">
        <p className="mb-4 text-xl" style={{ color: 'var(--text-muted)' }}>请先创建配置</p>
        <p className="mb-6 text-sm" style={{ color: 'var(--text-disabled)' }}>需要配置建筑坐标后才能开始运行</p>
        <Link
          to="/config"
          className="inline-block rounded-[var(--radius-sm)] px-6 py-3 text-sm font-medium"
          style={{ background: 'var(--action)', color: 'var(--action-text)' }}
        >
          新建配置
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-page)' }}>
      <div className="mx-auto max-w-[1400px] p-5">
        <RunControlBar
          view={loop.runningControlView}
          deviceConnected={loop.deviceConnected}
          deviceLoading={loop.deviceLoading}
          activeConfigName={loop.activeConfigName}
          configNames={loop.configNames}
          onConfigSwitch={loop.handleConfigSwitch}
          gemStatus={formatGemStatus({
            enabled: loop.features.gemGatherEnabled,
            initialCount: loop.gemInitialCount,
            collectedCount: loop.gemCollectedCount,
            restCountdown: loop.gemRestCountdown,
          })}
          features={loop.features}
          setFeatures={loop.setFeatures}
          onConnect={loop.handleConnectDevice}
          onRetry={loop.loadRunningIntent}
          onStart={() => void loop.handleStartAll()}
          onStop={loop.handleStop}
          onOpenRemoteControl={loop.handleOpenRemoteControl}
        />

        <AccountScheduleBar
          features={loop.features}
          setFeatures={loop.setFeatures}
          locked={loop.isFeatureLocked('autoSwitchAccount')}
          expanded={loop.accountScheduleExpanded}
          setExpanded={loop.setAccountScheduleExpanded}
          maxSwitchSlots={MAX_SWITCH_SLOTS}
          activeConfigName={loop.activeConfigName}
          configNames={loop.configNames}
          profileAccountNames={loop.profileAccountNames}
          profileStarredIndexes={loop.profileStarredIndexes}
          handleConfigSwitch={loop.handleConfigSwitch}
          toSwitchMeta={loop.toSwitchMeta}
          normalizeIntervals={loop.normalizeIntervals}
        />

        <FeatureGrid
          features={loop.features}
          setFeatures={loop.setFeatures}
          options={options}
          isLocked={loop.isFeatureLocked}
          onOpenPanel={def => setOpenPanelId(def.id)}
        />

        <LogPanel logs={loop.logs} containerRef={loop.logContainerRef} />
      </div>

      <ParamModal
        def={openDef}
        features={loop.features}
        setFeatures={loop.setFeatures}
        isLocked={loop.isFeatureLocked}
        options={options}
        syncLoopCompleted={syncLoopCompleted}
        onClose={() => setOpenPanelId(null)}
      />

      {/*
        以下两个弹窗与功能配置无关（手机远程访问的识别码与访问密码），
        因此不进 ParamModal 体系，从旧 Home.tsx 原样搬过来。
      */}
      {loop.remoteCodeModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => loop.setRemoteCodeModal(false)}>
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">📱 手机远程访问</h3>
            {loop.remoteInfoLoading ? (
              <p className="text-center py-8 text-slate-500">加载中...</p>
            ) : loop.remoteInfoError ? (
              <p className="text-red-500 text-sm py-4">{loop.remoteInfoError}</p>
            ) : loop.remoteInfo ? (
              <>
                <p className="text-sm text-slate-600 mb-2">本机识别码</p>
                <div className="text-3xl font-mono text-center py-4 bg-emerald-50 rounded-lg tracking-widest text-emerald-700 mb-4 select-all">
                  {loop.remoteInfo.shortId.replace(/(.{3})(.{3})(.{3})/, '$1-$2-$3')}
                </div>
                <p className="text-sm text-slate-600 mb-2">访问密码</p>
                <div className="flex items-center justify-between bg-slate-100 rounded-lg px-4 py-3 mb-4">
                  <span className="font-mono text-slate-700">
                    {loop.remoteInfo.hasPassword ? '●●●●●●（已设置）' : '尚未设置'}
                  </span>
                  <button
                    onClick={() => { loop.setPasswordInput(''); loop.setPasswordError(''); loop.setPasswordModal(true); }}
                    className="text-emerald-600 text-sm hover:underline"
                  >
                    {loop.remoteInfo.hasPassword ? '修改' : '设置'}
                  </button>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  在手机浏览器打开 <span className="font-mono text-slate-700">http://106.15.11.158:3456/mobile/</span>，
                  输入识别码和访问密码即可登录。登录后 30 天内使用自动续期。
                </p>
              </>
            ) : null}
            <button
              onClick={() => loop.setRemoteCodeModal(false)}
              className="w-full mt-6 py-2 bg-slate-200 hover:bg-slate-300 rounded-lg text-sm"
            >
              关闭
            </button>
          </div>
        </div>
      )}
      {loop.passwordModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4"
          onClick={() => loop.setPasswordModal(false)}>
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">
              {loop.remoteInfo?.hasPassword ? '修改访问密码' : '设置访问密码'}
            </h3>
            <p className="text-sm text-slate-600 mb-3">请输入 6 位数字密码</p>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={6}
              value={loop.passwordInput}
              onChange={e => loop.setPasswordInput(e.target.value.replace(/\D/g, ''))}
              placeholder="●●●●●●"
              autoFocus
              className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-lg text-center text-2xl tracking-widest"
            />
            {loop.passwordError && <p className="text-red-500 text-sm mt-2">{loop.passwordError}</p>}
            <div className="flex gap-2 mt-6">
              <button
                onClick={() => loop.setPasswordModal(false)}
                disabled={loop.passwordSaving}
                className="flex-1 py-2 bg-slate-200 hover:bg-slate-300 rounded-lg text-sm"
              >
                取消
              </button>
              <button
                onClick={loop.handleSavePassword}
                disabled={loop.passwordSaving || loop.passwordInput.length !== 6}
                className="flex-1 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:bg-slate-300 text-white rounded-lg text-sm"
              >
                {loop.passwordSaving ? '保存中...' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
