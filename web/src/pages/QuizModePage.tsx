import { useState } from 'react';
import { runQuizTaskOnce } from '../home/quizTask';
import { useAccount } from '../contexts/AccountContext';

const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;

/**
 * 答题模式迷你窗口页面(#/quiz-mode,Electron 置顶小窗加载)。
 * 只有答题按钮 + 一行结果 + 退出,叠在游戏画面上用。
 */
export function QuizModePage() {
  const { currentAccountId } = useAccount();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  // 仅回答题库题目:题库未命中就不作答(不调 AI),选择记忆在 localStorage,小窗重开不丢
  const [bankOnly, setBankOnly] = useState(() => {
    try { return localStorage.getItem('quizBankOnly') === '1'; } catch { return false; }
  });

  const toggleBankOnly = (v: boolean) => {
    setBankOnly(v);
    try { localStorage.setItem('quizBankOnly', v ? '1' : '0'); } catch { /* 隐私模式等写失败不阻塞 */ }
  };

  const handleAnswer = async () => {
    if (!currentAccountId || running) return;
    setRunning(true);
    setResult(null);
    try {
      const r = await runQuizTaskOnce(currentAccountId, { bankOnly });
      setResult(`${r.ok ? '' : '❌ '}${r.summary}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="flex h-screen flex-col items-center justify-center gap-2 p-3 select-none"
      style={{ background: 'var(--bg-surface)', WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <button
        type="button"
        onClick={() => void handleAnswer()}
        disabled={running || !currentAccountId}
        className="btn-primary w-full rounded-[var(--radius-sm)] py-3 text-base font-bold disabled:cursor-not-allowed disabled:opacity-50"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {running ? '答题中…' : '国士无双答题'}
      </button>
      <label
        className="flex w-full cursor-pointer items-center justify-center gap-1.5 text-xs"
        style={{ color: 'var(--text-secondary)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <input
          type="checkbox"
          checked={bankOnly}
          onChange={(e) => toggleBankOnly(e.target.checked)}
          className="h-3.5 w-3.5 accent-amber-500"
        />
        仅回答题库题目
      </label>
      <p
        className="min-h-[1.25rem] w-full truncate text-center text-xs"
        style={{ color: 'var(--text-secondary)', WebkitAppRegion: 'drag' } as React.CSSProperties}
        title={result ?? undefined}
      >
        {result ?? (currentAccountId ? '' : '未选择账号配置')}
      </p>
      {isElectron && (
        <button
          type="button"
          onClick={() => void window.electronAPI!.exitQuizMode()}
          className="w-full rounded-[var(--radius-sm)] border py-1.5 text-xs"
          style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-default)', color: 'var(--text-secondary)', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          退出答题模式
        </button>
      )}
      {isElectron && (
        <p className="text-center text-[10px] leading-tight" style={{ color: 'var(--text-tertiary, var(--text-secondary))', WebkitAppRegion: 'drag' } as React.CSSProperties}>
          初试，终试题库尚未收集，请勿使用
        </p>
      )}
    </div>
  );
}
