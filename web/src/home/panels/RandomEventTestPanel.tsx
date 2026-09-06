import { useState } from 'react';
import { Play } from 'lucide-react';
import type { PanelProps } from '../types';
import { useAccount } from '../../contexts/AccountContext';
import { api } from '../../api/client';

/**
 * 随机事件测试面板：把 8 个随机看板操作逐个跑一遍，人工在真机上观察能否走通。
 *
 * 这里不走开关语义——点击一个按钮就通过 /api/tasks 创建并运行对应的
 * random-event-* action（后端一次性执行完整流程），状态实时反馈在按钮旁。
 * 正式接线进采集前，用它在模拟器上把每个事件的对齐到真实画面。
 */

const PLUGIN_ID = 'com.rok.automation';

const EVENTS: { key: string; label: string }[] = [
  { key: 'view_items', label: '查看道具' },
  { key: 'view_commander', label: '查看统帅' },
  { key: 'view_mail', label: '查看邮件' },
  { key: 'view_governor', label: '查看执政官资料' },
  { key: 'view_ranking', label: '查看排行榜' },
  { key: 'view_kill_points', label: '查看击杀积分' },
  { key: 'view_quests', label: '查看任务' },
  { key: 'view_events', label: '查看活动' },
];

type State = 'idle' | 'running' | 'success' | 'error';
type Result = { state: State; msg?: string };

const STATUS_LABEL: Record<State, string> = {
  idle: '',
  running: '运行中…',
  success: '✓ 走通',
  error: '✗ 失败',
};

const STATUS_COLOR: Record<State, string> = {
  idle: 'var(--text-muted)',
  running: 'var(--accent)',
  success: '#16a34a', // 用固定绿，与状态色区分
  error: 'var(--danger)',
};

export function RandomEventTestPanel({ disabled }: PanelProps) {
  const { currentAccountId } = useAccount();
  const [results, setResults] = useState<Record<string, Result>>({});

  const run = async (key: string) => {
    if (!currentAccountId) {
      setResults(prev => ({ ...prev, [key]: { state: 'error', msg: '未选择账号' } }));
      return;
    }
    setResults(prev => ({ ...prev, [key]: { state: 'running' } }));
    try {
      const created = await api.tasks.create(currentAccountId, PLUGIN_ID, `random-event-${key}`);
      const taskId = created?.task?.id;
      if (!taskId) throw new Error('创建任务失败');
      const ran = await api.tasks.run(taskId);
      const task = ran?.task;
      if (task?.status === 'completed') {
        setResults(prev => ({ ...prev, [key]: { state: 'success' } }));
      } else {
        setResults(prev => ({ ...prev, [key]: { state: 'error', msg: task?.error || task?.status || '未完成' } }));
      }
    } catch (e) {
      setResults(prev => ({ ...prev, [key]: { state: 'error', msg: (e as Error).message } }));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
        逐个触发随机事件，跑完看真机画面是否走通、界面是否回到城外地图。当前账号：
        {currentAccountId ? <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{currentAccountId}</span> : '未选择'}
      </p>
      <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2">
        {EVENTS.map(({ key, label }) => {
          const res = results[key];
          return (
            <button
              key={key}
              type="button"
              disabled={disabled || res?.state === 'running'}
              onClick={() => run(key)}
              className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              <span className="flex items-center gap-2 font-medium">
                <Play className="h-3 w-3" style={{ color: 'var(--accent)' }} />
                {label}
              </span>
              <span className="shrink-0 font-medium" style={{ color: STATUS_COLOR[res?.state ?? 'idle'] }}>
                {STATUS_LABEL[res?.state ?? 'idle']}
              </span>
            </button>
          );
        })}
      </div>
      {/* 错误详情：只有任一事件失败才显示一小段，避免常态占位 */}
      <div className="flex flex-col gap-1">
        {EVENTS.map(({ key, label }) => {
          const res = results[key];
          if (res?.state !== 'error') return null;
          return (
            <p key={key} className="text-xs" style={{ color: 'var(--danger)' }}>
              {label}：{res.msg}
            </p>
          );
        })}
      </div>
    </div>
  );
}