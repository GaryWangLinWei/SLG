import { useState, useEffect, useRef } from 'react';
import { useLicense } from '../contexts/LicenseContext';

type View = 'menu' | 'confirm' | 'success';

const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('zh-CN');
}

export function UnbindMenu({ expiresAt, trustedNow, onOpenInvite }: { expiresAt: number; trustedNow?: number; onOpenInvite?: () => void }) {
  const { status, unbind, refreshStatus } = useLicense();
  const tier = status?.tier || 'basic';
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('menu');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [unboundCode, setUnboundCode] = useState<string | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // 点外部关闭 popover（成功态不允许点外部关闭，避免错过卡密）
  useEffect(() => {
    if (!open || view === 'success') return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, view]);

  const closeAll = () => {
    setOpen(false);
    setView('menu');
    setErr(null);
    setUnboundCode(undefined);
    setCopied(false);
  };

  const now = trustedNow ?? Date.now();
  const lastUnboundAt = status?.lastUnboundAt;
  const cooldownRemaining = lastUnboundAt ? Math.max(0, COOLDOWN_MS - (now - lastUnboundAt)) : 0;
  const cooldownDays = Math.ceil(cooldownRemaining / 86400000);

  const doUnbind = async () => {
    setBusy(true);
    setErr(null);
    try {
      const result = await unbind();
      // 成功后先停在成功态展示卡密，用户确认后再 refreshStatus 跳回激活页
      setUnboundCode(result.activationCode);
      setView('success');
    } catch (e: any) {
      const data = e?.data || {};
      if (data.code === 'COOLDOWN_ACTIVE' && typeof data.retryAfterMs === 'number') {
        setErr(`还需 ${Math.ceil(data.retryAfterMs / 86400000)} 天才能再次换机`);
      } else if (data.code === 'NETWORK_ERROR') {
        setErr('无法连接服务器，请检查网络');
      } else {
        setErr(data.error || data.message || e?.message || '解绑失败，请稍后重试');
      }
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!unboundCode) return;
    try {
      await navigator.clipboard.writeText(unboundCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard 不可用，用户可手动选择 */ }
  };

  // 用户确认已记下卡密：刷新状态跳回激活页
  const confirmAndLeave = async () => {
    closeAll();
    await refreshStatus();
  };

  /* Pro 版徽章：淡金 tint chip（tokens.css --gold 系列）。
   * 与基础版徽章（accent-soft + accent）同构 — 同一 pill 模式，仅色相区分等级。 */
  const badgeStyle: React.CSSProperties = tier === 'pro'
    ? { background: 'var(--gold)', color: 'var(--gold-text)', border: '1px solid var(--gold-border)' }
    : { background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid transparent' };
  const label = tier === 'pro' ? 'Pro 版' : '基础版';

  return (
    <div className="relative" ref={ref} style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <button
        onClick={() => setOpen(o => !o)}
        className="px-2.5 py-1 rounded-full text-xs font-semibold transition-opacity hover:opacity-90"
        style={badgeStyle}
        title="授权信息 / 换机"
      >
        {label}
      </button>

      {open && view === 'menu' && (
        <div className="absolute right-0 top-full mt-2 w-60 rounded-xl shadow-xl border p-4 z-50" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}>
          <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{label}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>到期时间：{formatDate(expiresAt)}</p>
          {lastUnboundAt ? (
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              上次换机：{formatDate(lastUnboundAt)}
              {cooldownRemaining > 0 && <span style={{ color: 'var(--warning)' }}>（还剩 {cooldownDays} 天可再次换机）</span>}
            </p>
          ) : (
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>每 30 天可解绑换机一次</p>
          )}
          {onOpenInvite && (
            <button
              onClick={() => { setOpen(false); onOpenInvite(); }}
              className="mt-1 w-full py-2 text-sm rounded-lg transition-colors hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              邀请好友 · 各得 3 天
            </button>
          )}
          <button
            onClick={() => { setErr(null); setView('confirm'); }}
            className="mt-1 w-full py-2 text-sm rounded-lg transition-colors hover:opacity-80"
            style={{ color: 'var(--danger)' }}
          >
            解绑并换机
          </button>
        </div>
      )}

      {view === 'confirm' && (
        <div className="fixed inset-0 flex items-center justify-center z-[60]" style={{ background: 'var(--overlay)' }} onClick={() => !busy && setView('menu')}>
          <div className="rounded-2xl shadow-2xl p-6 max-w-sm w-full mx-4" style={{ background: 'var(--bg-surface)' }} onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-3" style={{ color: 'var(--text-primary)' }}>确认解绑并换机</h2>
            <ul className="text-sm space-y-1.5 list-disc pl-5 mb-4" style={{ color: 'var(--text-secondary)' }}>
              <li>解绑后本设备立即失去授权，需在新设备重新输入激活码。</li>
              <li>30 天内只能解绑一次。</li>
            </ul>
            {err && <p className="text-sm mb-3" style={{ color: 'var(--danger)' }}>{err}</p>}
            <div className="flex gap-3">
              <button
                disabled={busy}
                onClick={() => setView('menu')}
                className="flex-1 py-2 rounded-xl text-sm disabled:opacity-50 hover:opacity-80"
                style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                disabled={busy}
                onClick={doUnbind}
                className="flex-1 py-2 rounded-xl text-sm font-medium disabled:opacity-50 hover:opacity-90"
                style={{ background: 'var(--danger)', color: '#fff' }}
              >
                {busy ? '解绑中...' : '确认解绑'}
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'success' && (
        <div className="fixed inset-0 flex items-center justify-center z-[60]" style={{ background: 'var(--overlay)' }}>
          <div className="rounded-2xl shadow-2xl p-6 max-w-sm w-full mx-4" style={{ background: 'var(--bg-surface)' }}>
            <h2 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>解绑成功</h2>
            <p className="text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>
              本设备已失去授权。请在<strong>新设备</strong>安装并输入以下激活码重新激活：
            </p>
            {unboundCode ? (
              <div className="border rounded-xl p-3 mb-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)' }}>
                <p className="text-xs mb-1" style={{ color: 'var(--text-muted)' }}>当前激活码</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-base font-mono font-semibold break-all select-all" style={{ color: 'var(--text-primary)' }}>
                    {unboundCode}
                  </code>
                  <button
                    onClick={copyCode}
                    className="btn-primary shrink-0 px-3 py-1.5 text-xs font-semibold rounded-lg hover:opacity-100"
                  >
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm border rounded-xl p-3 mb-2" style={{ color: 'var(--warning)', background: 'var(--warning-bg)', borderColor: 'var(--warning-border)' }}>
                未能获取激活码，请联系客服并提供订单信息以找回。
              </p>
            )}
            <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
              剩余天数会完整保留；30 天内不可再次解绑。
            </p>
            <button
              onClick={confirmAndLeave}
              className="btn-primary w-full py-2 rounded-xl text-sm font-semibold hover:opacity-100"
            >
              我已记下
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
