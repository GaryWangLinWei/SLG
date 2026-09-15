import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useHomeLoop, MAX_SWITCH_SLOTS, setLoopCompletedBuildings, setLoopCompletedTechs, appendLogLines } from '../home/useHomeLoop';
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

  /** 国士无双答题按钮是否正在执行（防止连点、期间禁用按钮） */
  const [quizRunning, setQuizRunning] = useState(false);

  /**
   * 手动触发一次国士无双答题（quiz-master action）。
   * 不进 hasAnyFeature、不进挂机子循环：独立一次性任务。
   * 读 key 用 loop.features——click handler 每次渲染重建，拿到的都是当帧状态；
   * featuresRef 是 useHomeLoop 内部的 ref，未对外暴露。
   */
  const handleQuizMaster = async () => {
    if (!loop.currentAccountId || quizRunning) return;
    setQuizRunning(true);
    try {
      const res = await api.tasks.create(loop.currentAccountId, 'com.rok.automation', 'quiz-master', {
        rokConfig: { quizConfig: { doubaoApiKey: loop.features.quizDoubaoApiKey, doubaoModel: loop.features.quizDoubaoModel } },
      });
      const taskId = res.task.id;
      await api.tasks.run(taskId);
      const result = await api.tasks.get(taskId);
      // 结果写进首页日志面板（后端 task.logs 已带时间戳），不再弹 alert
      const logs = result.task.logs ?? [];
      if (result.task.status === 'error') {
        appendLogLines([...logs, `[${new Date().toLocaleTimeString()}] ❌ 答题任务失败`]);
      } else {
        appendLogLines(logs.length > 0 ? logs : [`[${new Date().toLocaleTimeString()}] 答题完成（无日志返回）`]);
      }
    } catch (e: any) {
      appendLogLines([`[${new Date().toLocaleTimeString()}] ❌ 答题失败：${e?.message ?? e}`]);
    } finally {
      setQuizRunning(false);
    }
  };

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
          className="btn-primary inline-block rounded-[var(--radius-sm)] px-6 py-3 text-sm font-bold"
        >
          新建配置
        </Link>
      </div>
    );
  }

  return (
    // 页面容器不设背景：body 上有氛围渐变（顶部绿光+右下金光），透明让渐变透出
    <div className="min-h-screen">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-[var(--gap-section)] p-6">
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

        {/* 国士无双答题：独立一次性操作，不属于功能卡片体系 */}
        <div
          className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border px-4 py-3"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', boxShadow: 'var(--card-shadow)' }}
        >
          <label className="flex min-w-[200px] flex-1 items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
            模型 ID（留空用默认）
            <input
              type="text"
              value={loop.features.quizDoubaoModel}
              onChange={e => loop.setFeatures({ ...loop.features, quizDoubaoModel: e.target.value })}
              placeholder="ep-… / doubao-…"
              className="min-w-0 flex-1 rounded-[var(--radius-sm)] border px-2 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            />
          </label>
          <label className="flex min-w-[240px] flex-1 items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
            豆包 API Key（国士无双答题）
            <input
              type="password"
              value={loop.features.quizDoubaoApiKey}
              onChange={e => loop.setFeatures({ ...loop.features, quizDoubaoApiKey: e.target.value })}
              placeholder="火山方舟 API Key"
              className="min-w-0 flex-1 rounded-[var(--radius-sm)] border px-2 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            />
          </label>
          <button
            type="button"
            onClick={() => void handleQuizMaster()}
            disabled={quizRunning}
            className="btn-primary rounded-[var(--radius-sm)] px-6 py-2 text-sm font-bold disabled:cursor-not-allowed"
          >
            {quizRunning ? '答题中…' : '国士无双答题'}
          </button>
        </div>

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
        <div className="fixed inset-0 flex items-center justify-center z-50 p-4"
          style={{ background: 'var(--overlay)' }}
          onClick={() => loop.setRemoteCodeModal(false)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: 'var(--bg-surface)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4" style={{ color: 'var(--text-primary)' }}>📱 手机远程访问</h3>
            {loop.remoteInfoLoading ? (
              <p className="text-center py-8 text-sm" style={{ color: 'var(--text-secondary)' }}>加载中...</p>
            ) : loop.remoteInfoError ? (
              <p className="text-sm py-4" style={{ color: 'var(--danger)' }}>{loop.remoteInfoError}</p>
            ) : loop.remoteInfo ? (
              <>
                <p className="text-sm mb-2" style={{ color: 'var(--text-secondary)' }}>本机识别码</p>
                <div className="text-3xl font-mono text-center py-4 rounded-lg tracking-widest mb-4 select-all"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {loop.remoteInfo.shortId.replace(/(.{3})(.{3})(.{3})/, '$1-$2-$3')}
                </div>
                <p className="text-sm mb-2" style={{ color: 'var(--text-secondary)' }}>访问密码</p>
                <div className="flex items-center justify-between rounded-lg px-4 py-3 mb-4" style={{ background: 'var(--bg-subtle)' }}>
                  <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                    {loop.remoteInfo.hasPassword ? '●●●●●●（已设置）' : '尚未设置'}
                  </span>
                  <button
                    onClick={() => { loop.setPasswordInput(''); loop.setPasswordError(''); loop.setPasswordModal(true); }}
                    className="text-sm hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {loop.remoteInfo.hasPassword ? '修改' : '设置'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  在手机浏览器打开 <span className="font-mono px-1 py-0.5 rounded" style={{ background: 'var(--bg-subtle)', color: 'var(--text-primary)' }}>http://106.15.11.158:3456/mobile/</span>，
                  输入识别码和访问密码即可登录。登录后 30 天内使用自动续期。
                </p>
              </>
            ) : null}
            <button
              onClick={() => loop.setRemoteCodeModal(false)}
              className="w-full mt-6 py-2 rounded-lg text-sm hover:opacity-80"
              style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              关闭
            </button>
          </div>
        </div>
      )}
      {loop.passwordModal && (
        <div className="fixed inset-0 flex items-center justify-center z-[60] p-4"
          style={{ background: 'var(--overlay)' }}
          onClick={() => loop.setPasswordModal(false)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: 'var(--bg-surface)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4" style={{ color: 'var(--text-primary)' }}>
              {loop.remoteInfo?.hasPassword ? '修改访问密码' : '设置访问密码'}
            </h3>
            <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>请输入 6 位数字密码</p>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={6}
              value={loop.passwordInput}
              onChange={e => loop.setPasswordInput(e.target.value.replace(/\D/g, ''))}
              placeholder="●●●●●●"
              autoFocus
              className="w-full px-4 py-3 border rounded-lg text-center text-2xl tracking-widest focus:outline-none focus:border-[var(--accent)]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            />
            {loop.passwordError && <p className="text-sm mt-2" style={{ color: 'var(--danger)' }}>{loop.passwordError}</p>}
            <div className="flex gap-2 mt-6">
              <button
                onClick={() => loop.setPasswordModal(false)}
                disabled={loop.passwordSaving}
                className="flex-1 py-2 rounded-lg text-sm hover:opacity-80"
                style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                onClick={loop.handleSavePassword}
                disabled={loop.passwordSaving || loop.passwordInput.length !== 6}
                className="btn-primary flex-1 py-2 rounded-lg text-sm font-semibold hover:opacity-100"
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
