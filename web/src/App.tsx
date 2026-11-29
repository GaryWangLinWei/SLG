import React, { useState, useEffect, useRef } from 'react';
import { HashRouter as Router, Routes, Route, Link, useLocation, Navigate } from 'react-router-dom';
import { HomePage } from './pages/Home';

import { TasksPage } from './pages/Tasks';
import { ConfigPage } from './pages/Config';
import ActivationPage from './pages/Activation';
import RemoteAccessPage from './pages/RemoteAccess';
import MobilePage from './pages/Mobile';
import { QuizModePage } from './pages/QuizModePage';
import { API_BASE } from './utils/apiBase';
import { AccountProvider } from './contexts/AccountContext';
import { LicenseProvider, useLicense } from './contexts/LicenseContext';
import { editionCapabilities } from './edition';
import { UnbindMenu } from './components/UnbindMenu';
import { ToastHost } from './components/Toast';
import { openExternalUrl } from './utils/openExternalUrl';

function RemainingTime({ expiresAt, trustedNow }: { expiresAt: number; trustedNow?: number }) {
  // 以服务端可信时间为基准，用浏览器单调时钟 performance.now() 推进倒计时，
  // 不直接信任本地 Date.now()（用户改系统时间会导致剩余时间显示错误）。
  const [tick, setTick] = useState(0);
  const baseRef = useRef<{ trustedNow: number; perfNow: number } | null>(null);

  useEffect(() => {
    // 每次 trustedNow 更新（状态刷新）时重置基准
    baseRef.current = {
      trustedNow: trustedNow ?? Date.now(),
      perfNow: performance.now(),
    };
    setTick(t => t + 1);
    const timer = setInterval(() => setTick(t => t + 1), 60_000);
    return () => clearInterval(timer);
  }, [trustedNow]);

  const base = baseRef.current;
  const now = base ? base.trustedNow + (performance.now() - base.perfNow) : (trustedNow ?? Date.now());
  void tick; // 仅用于触发每分钟重渲染
  const ms = Math.max(0, expiresAt - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);

  if (ms <= 0) return <span className="text-sm" style={{ color: 'var(--danger)' }}>已到期</span>;

  // 顶栏空间有限：>1 天只显示天数（悬停 title 看精确值），最后一天才降级到小时/分钟
  const full = `${d}天${h}小时${m}分钟`;
  let compact: string;
  if (d > 0) compact = `剩余 ${d} 天`;
  else if (h > 0) compact = `剩余 ${h} 小时`;
  else compact = `剩余 ${m} 分钟`;

  return (
    <span className="text-sm" style={{ color: 'var(--text-secondary)' }} title={`到期倒计时：${full}`}>
      {compact}
    </span>
  );
}

function RenewButton() {
  const { activate, preview, status: licenseStatus } = useLicense();
  const [mode, setMode] = useState<'idle' | 'input' | 'loading' | 'msg'>('idle');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [msgOk, setMsgOk] = useState(true);

  const handleRenew = async () => {
    const trimmed = code.trim();
    if (!trimmed) return;
    setMode('loading');
    const previewResult = await preview(trimmed);
    if (!previewResult.success) {
      setMsg('激活码无效：' + previewResult.error);
      setMsgOk(false);
      setMode('msg');
      return;
    }
    // 跨 tier 确认
    const newTier = (previewResult as any).tier || 'basic';
    const currentTier = licenseStatus?.tier || 'basic';
    if (newTier !== currentTier) {
      const ok = window.confirm(
        `${newTier === 'pro' ? '⬆ 升级' : '⬇ 降级'}确认\n\n` +
        `当前：${currentTier === 'pro' ? 'Pro 版' : '基础版'}\n` +
        `新激活码：${newTier === 'pro' ? 'Pro 版' : '基础版'} · ${previewResult.durationDays || 30}天\n\n` +
        `⚠ 跨版本激活将重置到期时间（不累加）`
      );
      if (!ok) { setMode('idle'); setCode(''); return; }
    }
    const result = await activate(trimmed);
    if (result.success) {
      setMsg('续费成功！有效期已延长');
      setMsgOk(true);
    } else {
      setMsg('激活失败：' + result.error);
      setMsgOk(false);
    }
    setMode('msg');
  };

  if (mode === 'input' || mode === 'loading') {
    return (
      <form onSubmit={e => { e.preventDefault(); handleRenew(); }}
        className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <input
          autoFocus
          value={code}
          onChange={e => setCode(e.target.value)}
          placeholder="输入激活码"
          disabled={mode === 'loading'}
          className="px-2 py-0.5 text-sm border rounded w-32 focus:outline-none focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)]"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        />
        <button type="submit" disabled={mode === 'loading'}
          className="nav-link text-sm px-1 py-0.5 rounded disabled:opacity-50"
          style={{ color: 'var(--accent)' }}>
          {mode === 'loading' ? '...' : '确认'}
        </button>
        <button type="button" onClick={() => { setMode('idle'); setCode(''); }}
          className="nav-link text-sm px-1 py-0.5 rounded"
          style={{ color: 'var(--text-secondary)' }}>
          取消
        </button>
        {editionCapabilities.showPurchaseEntry && (
          <button type="button" onClick={() => openExternalUrl('https://wzyp.cn/shop/LVBXLAH4')}
            className="text-xs ml-2 hover:underline"
            style={{ color: 'var(--text-muted)' }}>
            购买
          </button>
        )}
      </form>
    );
  }

  if (mode === 'msg') {
    return (
      <span className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <span className={`text-sm ${msgOk ? '' : ''}`} style={{ color: msgOk ? 'var(--accent)' : 'var(--danger)' }}>{msg}</span>
        <button onClick={() => { setMode('idle'); setCode(''); }}
          className="nav-link text-sm px-1 py-0.5 rounded"
          style={{ color: 'var(--text-secondary)' }}>
          关闭
        </button>
      </span>
    );
  }

  return (
    <button
      onClick={() => setMode('input')}
      className="nav-link text-sm px-2 py-1 rounded"
      style={{ color: 'var(--accent)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      续费
    </button>
  );
}

function NavBar() {
  const { status, syncStatus } = useLicense();
  const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
  const location = useLocation();
  const [appVersion, setAppVersion] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [myInviteCode, setMyInviteCode] = useState('');
  const [copyText, setCopyText] = useState('复制');

  const loadInviteCode = async () => {
    if (status?.deviceFingerprint) {
      try {
        const res = await fetch(`http://106.15.11.158:3456/api/auth/my-invite-code?fingerprint=${status.deviceFingerprint}`);
        const data = await res.json();
        if (data.success && data.code) setMyInviteCode(data.code);
      } catch {}
    }
  };

  useEffect(() => {
    fetch(`${API_BASE}/health`)
      .then(r => r.json())
      .then(d => { if (d.version) setAppVersion(d.version); })
      .catch(() => {});
  }, []);

  const linkClass = (path: string) =>
    `nav-link px-3 py-1.5 rounded text-sm ${
      location.pathname === path ? 'font-medium' : ''
    }`;
  const linkStyle = (path: string): React.CSSProperties =>
    location.pathname === path
      ? { background: 'var(--accent-soft)', color: 'var(--accent)', WebkitAppRegion: 'no-drag' } as React.CSSProperties
      : { color: 'var(--text-secondary)', WebkitAppRegion: 'no-drag' } as React.CSSProperties;

  return (
    <>
      <nav className="px-6 py-0 h-14 border-b shrink-0 flex items-center" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <div className="flex gap-4 items-center w-full">
          <Link to="/" className="flex items-center gap-2.5 font-bold text-base" style={{ color: 'var(--text-primary)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <span className="w-8 h-8 rounded-[10px] flex items-center justify-center overflow-hidden"><img src="./icon.png" alt="ROK助手" className="w-full h-full object-cover rounded-[10px]" /></span>
            ROK助手
          </Link>
          {/* 导航组：组内紧排（gap-1.5），与 Logo 间保持 gap-4 区隔 */}
          <div className="flex gap-1.5 items-center">
            <Link to="/" className={linkClass('/')} style={linkStyle('/')}>首页</Link>
            <Link to="/config" className={linkClass('/config')} style={linkStyle('/config')}>坐标配置</Link>
            <Link to="/tasks" className={linkClass('/tasks')} style={linkStyle('/tasks')}>任务日志</Link>
          </div>

        <div className="flex-1" />

        {/* License status：徽章（含邀请/解绑弹窗）+ 剩余天数 + 同步 + 续费 */}
        {status?.activated && status.expiresAt && (
          <>
            <UnbindMenu
              expiresAt={status.expiresAt}
              trustedNow={status.trustedNow}
              onOpenInvite={() => { loadInviteCode(); setShowInvite(true); }}
            />
            <RemainingTime expiresAt={status.expiresAt} trustedNow={status.trustedNow} />
        <button
          onClick={() => syncStatus()}
          className="w-6 h-6 flex items-center justify-center rounded transition-colors hover:opacity-70"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title="同步授权状态"
          aria-label="同步授权状态"
        >
              <svg className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
            {editionCapabilities.showRenewEntry && <RenewButton />}
          </>
        )}

        {/* 帮助：外链文档站，图标入口（低频工具操作，不占导航位） */}
        <button
          onClick={() => openExternalUrl('https://slgbot.com')}
          className="w-6 h-6 flex items-center justify-center rounded transition-colors hover:opacity-70"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title="帮助文档（slgbot.com）"
          aria-label="帮助文档"
        >
          <svg className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </button>

        {/* Electron controls */}
        {isElectron && (
          <>
            <button
              onClick={() => window.electronAPI!.minimizeWindow()}
              className="text-sm w-8 h-8 rounded-lg border flex items-center justify-center leading-none transition-colors hover:opacity-80"
              style={{ color: 'var(--text-secondary)', borderColor: 'var(--border-default)', background: 'var(--bg-surface)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              title="最小化"
            >
              &#x2212;
            </button>
            <button
              onClick={() => window.electronAPI!.closeApp()}
              className="text-sm w-8 h-8 rounded-lg border flex items-center justify-center leading-none transition-colors hover:opacity-80"
              style={{ color: 'var(--danger)', borderColor: 'var(--border-default)', background: 'var(--bg-surface)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              title="退出"
            >
              &#x00d7;
            </button>
          </>
        )}
        {appVersion && (
          <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>v{appVersion}</span>
        )}
      </div>
    </nav>
      {showInvite && (
        <div className="fixed inset-0 flex items-center justify-center z-50" style={{ background: 'var(--overlay)' }} onClick={() => setShowInvite(false)}>
          <div className="rounded-2xl shadow-2xl p-8 max-w-sm w-full mx-4" style={{ background: 'var(--bg-surface)' }} onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-bold mb-2" style={{ color: 'var(--text-primary)' }}>邀请好友</h2>
            <p className="text-sm mb-1" style={{ color: 'var(--text-secondary)' }}>你和好友各获得 3 天免费使用</p>
            <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>每个邀请码最多可使用 5 次</p>
            <div className="flex items-center gap-2 mb-4">
              <input readOnly value={myInviteCode || '加载中...'} className="flex-1 px-4 py-3 border rounded-xl font-mono text-sm"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }} />
              <button
                onClick={() => { navigator.clipboard.writeText(myInviteCode); setCopyText('已复制'); setTimeout(() => setCopyText('复制'), 2000); }}
                className="btn-primary px-4 py-3 rounded-xl text-sm font-semibold whitespace-nowrap"
              >
                {copyText}
              </button>
            </div>
            <button
              onClick={() => setShowInvite(false)}
              className="w-full py-2 rounded-xl text-sm transition-colors hover:opacity-80"
              style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </>
  );
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
      <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--text-primary)' }}>
        <div className="p-8 rounded-lg max-w-lg" style={{ background: 'var(--log-bg)' }}>
            <h1 className="text-xl font-bold mb-4">React 渲染错误</h1>
            <pre className="text-sm whitespace-pre-wrap">{this.state.error?.message}</pre>
            <pre className="text-xs mt-2 whitespace-pre-wrap" style={{ color: 'var(--log-text)' }}>{this.state.error?.stack}</pre>
          </div>
        </div>
      );
    }
    return this.props.children as React.ReactElement;
  }
}

function LicenseGate({ children }: { children: React.ReactNode }) {
  const { status, loading } = useLicense();

  // 注意：只有首次加载且无状态时才显示加载中
  // 如果是激活操作中的 loading，让 ActivationPage 自己处理，避免卸载组件导致状态丢失
  if (loading && !status) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-t-transparent rounded-full animate-spin mx-auto mb-4" style={{ borderColor: 'var(--accent)', borderTopColor: 'transparent' }} />
          <p style={{ color: 'var(--text-secondary)' }}>加载中...</p>
        </div>
      </div>
    );
  }

  // needsReactivation（JWT 过期）虽 activated 仍为 true，也要引导回激活页重新激活。
  if (!status?.activated || status.isExpired || status.isOffline || status.needsReactivation) {
    return <ActivationPage />;
  }

  return <>{children}</>;
}

function UpdateNotesModal() {
  const [info, setInfo] = useState<{ version: string; releaseNotes: string } | null>(null);

  useEffect(() => {
    const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
    if (!isElectron) return;

    (async () => {
      try {
        const currentVersion = await window.electronAPI!.getAppVersion();
        const lastSeen = localStorage.getItem('lastSeenVersion');
        const pendingRaw = localStorage.getItem('pendingUpdateNotes');
        if (!pendingRaw) return;
        const pending = JSON.parse(pendingRaw) as { version: string; releaseNotes: string };
        // 只有当前 app 版本就是 pending 记录的版本，且用户尚未看过这个版本的更新日志时才弹
        if (pending.version === currentVersion && lastSeen !== currentVersion && pending.releaseNotes) {
          setInfo(pending);
        }
      } catch {}
    })();
  }, []);

  if (!info) return null;

  const lines = info.releaseNotes.split('\n').map(l => l.trim()).filter(Boolean);

  const handleClose = () => {
    localStorage.setItem('lastSeenVersion', info.version);
    localStorage.removeItem('pendingUpdateNotes');
    setInfo(null);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center backdrop-blur-sm" style={{ background: 'var(--overlay)' }}>
      <div className="rounded-2xl shadow-2xl w-[90%] max-w-md p-6" style={{ background: 'var(--bg-surface)' }}>
        <div className="flex items-center gap-2 mb-4">
          <span className="text-2xl">🎉</span>
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>已更新到 v{info.version}</h2>
        </div>
        <div className="text-sm leading-relaxed mb-5 max-h-[50vh] overflow-y-auto" style={{ color: 'var(--text-primary)' }}>
          <p className="text-xs mb-2" style={{ color: 'var(--text-secondary)' }}>本次更新内容：</p>
          <ul className="space-y-2">
            {lines.map((line, i) => (
              <li key={i} style={{ color: 'var(--text-primary)' }}>
                {line.startsWith('•') || line.startsWith('-') ? line : `• ${line}`}
              </li>
            ))}
          </ul>
        </div>
        <button
          onClick={handleClose}
          className="btn-primary w-full py-2.5 rounded-lg font-semibold hover:opacity-100"
        >
          知道了
        </button>
      </div>
    </div>
  );
}

function UpdateUI() {
  const [updateStatus, setUpdateStatus] = useState<{
    status: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded';
    progress?: number;
    version?: string;
  }>({ status: 'idle' });

  useEffect(() => {
    const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
    if (!isElectron) return;
    const unsubscribe = window.electronAPI!.onUpdateStatus((data) => {
      setUpdateStatus({
        status: data.status as any,
        progress: data.progress,
        version: data.version,
      });
      // 下载完成后把 releaseNotes 暂存到 localStorage，重启后弹窗读取
      if (data.status === 'downloaded' && data.version) {
        try {
          localStorage.setItem('pendingUpdateNotes', JSON.stringify({
            version: data.version,
            releaseNotes: data.releaseNotes || '',
          }));
        } catch {}
      }
    });
    return () => { unsubscribe(); };
  }, []);

  return (
    <>
      {updateStatus.status === 'downloading' && (
        <div className="fixed top-0 left-0 right-0 z-50 border-b px-4 py-2.5" style={{ background: 'var(--log-bg)', borderColor: 'var(--border-strong)' }}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-medium" style={{ color: 'var(--log-text)' }}>
              {updateStatus.version ? `v${updateStatus.version}` : '更新'} 下载中...
            </span>
            <span className="text-xs font-bold tabular-nums" style={{ color: 'var(--accent)' }}>
              {updateStatus.progress || 0}%
            </span>
          </div>
          <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--border-strong)' }}>
            <div
              className="h-full rounded-full transition-all duration-300 ease-out"
              style={{ width: `${updateStatus.progress || 0}%`, background: 'var(--accent)' }}
            />
          </div>
        </div>
      )}
      {updateStatus.status === 'downloaded' && (
        <div className="fixed top-0 left-0 right-0 z-50 border-b px-6 py-2 flex items-center justify-between" style={{ background: 'var(--accent-soft)', borderColor: 'var(--border-default)' }}>
          <span className="text-sm" style={{ color: 'var(--text-primary)' }}>
            v{updateStatus.version} 已就绪，重启后生效
          </span>
          <button
            onClick={() => window.electronAPI?.installUpdate()}
            className="btn-primary px-4 py-1 rounded-full text-sm font-semibold hover:opacity-100"
          >
            重启安装
          </button>
        </div>
      )}
    </>
  );
}

function AppContent() {
  // 生产环境的手机浏览器访问根路径时直接跳到远程访问登录页，
  // 避免误进 LicenseGate 的激活码页面。
  // 判定条件：非 Electron 且非 localhost（内网手机模式已退役，手机一律走云端远程模式；
  // localhost 保留给开发调试用的浏览器访问）
  const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalDev = host === 'localhost' || host === '127.0.0.1';
  const shouldRedirectToRemote = !isElectron && !isLocalDev;
  return (
    <Routes>
      <Route path="/remote-access" element={<RemoteAccessPage />} />
      <Route path="/mobile" element={<MobilePage />} />
      {/* 答题模式迷你窗:套 AccountProvider 拿 currentAccountId,但不渲染 NavBar */}
      <Route
        path="/quiz-mode"
        element={
          <LicenseGate>
            <AccountProvider>
              <QuizModePage />
            </AccountProvider>
          </LicenseGate>
        }
      />
      {shouldRedirectToRemote && <Route path="/" element={<Navigate to="/remote-access" replace />} />}
      <Route
        path="*"
        element={
          <LicenseGate>
            <AccountProvider>
              {/* 根容器不设背景：body 上有氛围渐变（顶部绿光+右下金光），纯色会把它盖住 */}
              <div className="h-screen flex flex-col" style={{ color: 'var(--text-primary)' }}>
                <NavBar />
                <div className="flex-1 overflow-y-auto">
                  <Routes>
                    <Route path="/" element={<HomePage />} />

                    <Route path="/config" element={<ConfigPage />} />
                    <Route path="/tasks" element={<TasksPage />} />
                  </Routes>
                </div>
              </div>
            </AccountProvider>
          </LicenseGate>
        }
      />
    </Routes>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <LicenseProvider>
          <UpdateUI />
          <UpdateNotesModal />
          <ToastHost />
          <AppContent />
        </LicenseProvider>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
