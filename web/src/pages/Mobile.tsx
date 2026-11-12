import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRemoteSocket } from '../hooks/useRemoteSocket';
import ControlPanel from './ControlPanel';

const SESSION_KEY = 'remote-session-token';
type Tab = 'logs' | 'control' | 'status';

export default function MobilePage() {
  // 内网手机模式已退役（动态端口后无法告知手机实际地址，见
  // docs/superpowers/plans/2026-11-12-dynamic-backend-port.md）：本页只有云端远程模式。
  const navigate = useNavigate();
  const sessionToken = localStorage.getItem(SESSION_KEY);

  const remote = useRemoteSocket(sessionToken);

  // UI 状态
  const [tab, setTab] = useState<Tab>('logs');
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 无会话 token 一律回远程访问登录页
  useEffect(() => {
    if (!sessionToken) navigate('/remote-access');
  }, [sessionToken, navigate]);

  const logs = remote.state.logs.filter(l => !/\[TAP(-RECT|-IMAGE)?\]/.test(l.message));
  const connected = remote.state.connected;
  const deviceOnline = remote.state.deviceOnline;

  // 自动滚动
  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, autoScroll]);

  function handleLogout() {
    localStorage.removeItem(SESSION_KEY);
    navigate('/remote-access');
  }

  return (
    <div className="min-h-screen bg-slate-900 text-white pb-20">
      {/* 顶部状态栏 */}
      <div className="sticky top-0 z-10 bg-slate-800 border-b border-slate-700 px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg">📱</span>
            <h1 className="text-lg font-bold">SLG 助手</h1>
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
            <span className="text-xs text-emerald-400 ml-2">
              {deviceOnline ? '🟢 电脑在线' : '🔴 电脑离线'}
            </span>
          </div>
          <button onClick={handleLogout} className="px-3 py-1 bg-slate-700 hover:bg-slate-600 rounded text-xs">
            退出
          </button>
        </div>
      </div>

      {/* Tab 切换 */}
      <div className="sticky top-[56px] z-10 bg-slate-800/95 border-b border-slate-700 flex">
        {(['logs', 'control', 'status'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 py-3 text-sm font-medium transition-colors ${
              tab === t ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-slate-400'
            }`}
          >
            {t === 'logs' ? '日志' : t === 'control' ? '控制' : '状态'}
          </button>
        ))}
      </div>

      {/* Tab 内容 */}
      {tab === 'logs' && (
        <>
          <div className="sticky top-[104px] z-10 bg-slate-800/90 backdrop-blur px-4 py-2 flex items-center justify-end border-b border-slate-700">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)}
                className="w-4 h-4 accent-emerald-500" />
              <span className="text-slate-300">自动滚动</span>
            </label>
          </div>

          <div ref={scrollRef} className="h-[calc(100vh-160px)] overflow-y-auto">
            <div className="px-3 py-2 space-y-0.5 font-mono text-xs">
              {logs.map(log => (
                <div key={log.id}
                  className={`py-1.5 px-2 rounded ${
                    log.message.includes('✅') ? 'bg-green-900/30 text-green-300' :
                    log.message.includes('⚠️') ? 'bg-yellow-900/30 text-yellow-300' :
                    log.message.includes('⛔') ? 'bg-red-900/30 text-red-300' :
                    log.message.includes('💎') ? 'bg-purple-900/30 text-purple-300' :
                    log.message.includes('🏰') ? 'bg-orange-900/30 text-orange-300' :
                    'text-slate-400'
                  }`}>
                  <span className="text-slate-500 mr-2">[{log.time}]</span>
                  {log.message.replace(/\[\d{2}:\d{2}:\d{2}\]\s*/, '')}
                </div>
              ))}
              {logs.length === 0 && (
                <div className="text-center py-10 text-slate-500">暂无日志</div>
              )}
            </div>
          </div>
        </>
      )}

      {tab === 'control' && (
        <ControlPanel
          deviceOnline={remote.state.deviceOnline}
          loopRunning={remote.state.runningTasks.includes('home-loop:running')}
          starting={remote.state.starting}
          onSendCommand={remote.sendCommand}
        />
      )}

      {tab === 'status' && (
        <div className="p-4 space-y-3">
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-4">
            <div className="text-sm text-slate-400">设备状态</div>
            <div className="text-lg font-medium mt-1">
              {deviceOnline ? '🟢 在线' : '🔴 离线'}
            </div>
          </div>
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-4">
            <div className="text-sm text-slate-400">运行中任务</div>
            {remote.state.runningTasks.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {remote.state.runningTasks.map(t => (
                  <li key={t} className="text-sm">🟢 {t}</li>
                ))}
              </ul>
            ) : (
              <div className="text-sm text-slate-500 mt-2">无</div>
            )}
          </div>
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-4">
            <div className="text-sm text-slate-400">连接信息</div>
            <div className="text-xs text-slate-500 mt-2 space-y-1">
              <div>模式：外网（云端）</div>
              <div>WebSocket：{connected ? '已连接' : '已断开'}</div>
              <div>日志总数：{logs.length}</div>
            </div>
          </div>
        </div>
      )}

      {/* 底部状态栏 */}
      <div className="fixed bottom-0 left-0 right-0 bg-slate-800 border-t border-slate-700 px-4 py-2 text-center">
        <span className="text-xs text-slate-400">
          共 {logs.length} 条日志 · {connected ? '🟢 已连接' : '🔴 断开'}
        </span>
      </div>
    </div>
  );
}
