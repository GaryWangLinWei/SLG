import { useState, useEffect } from 'react';
import { Download } from 'lucide-react';
import { api, Task } from '../api/client';
import { useAccount } from '../contexts/AccountContext';

/** 高频任务黑名单（精简模式在任务列表里隐藏这些 action 的条目） */
const NOISY_ACTION_IDS = new Set([
  'check-game-running',
  'help-teammates',
  'reset-cave-explore',
  'clear-shared-gem-pool',
]);

export function TasksPage() {
  const { accounts } = useAccount();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionNames, setActionNames] = useState<Map<string, string>>(new Map());
  const [compact, setCompact] = useState(true);

  const loadTasks = async () => {
    try {
      const result = await api.tasks.list();
      if (result.success) setTasks(result.tasks);
    } catch { /* retry on next interval */ }
    setLoading(false);
  };

  useEffect(() => {
    loadTasks();
    const interval = setInterval(loadTasks, 3000);
    return () => clearInterval(interval);
  }, []);

  // 中文任务名映射：actionId → name，拉一次插件列表即可
  useEffect(() => {
    api.plugins.list().then(result => {
      if (!result.success) return;
      const map = new Map<string, string>();
      result.plugins.forEach(p => p.actions.forEach(a => map.set(a.id, a.name)));
      setActionNames(map);
    }).catch(() => { /* 拉不到就回退显示 actionId */ });
  }, []);

  const getActionName = (actionId: string) => actionNames.get(actionId) ?? actionId;

  const getAccountName = (accountId: string) => {
    const a = accounts.find(ac => ac.id === accountId);
    return a ? a.name : accountId.slice(-8);
  };

  const getStatusColor = (status: Task['status']) => {
    switch (status) {
      case 'completed': return 'bg-green-500';
      case 'running': return 'bg-emerald-500 animate-pulse';
      case 'error': return 'bg-red-500';
      case 'stopped': return 'bg-amber-500';
      default: return 'bg-slate-400';
    }
  };

  const getStatusText = (status: Task['status']) => {
    switch (status) {
      case 'completed': return '已完成';
      case 'running': return '运行中';
      case 'error': return '错误';
      case 'stopped': return '已停止';
      default: return '等待中';
    }
  };

  const handleStopTask = async (taskId: string) => {
    try {
      await api.tasks.stop(taskId);
      loadTasks();
    } catch { /* ignore */ }
  };

  const formatDateTime = (t?: string) => (t ? new Date(t).toLocaleString('zh-CN') : '-');

  // 导出给用户发给开发者排障：任务元信息 + 参数 + 完整日志
  const buildTaskLogText = (task: Task, appVersion: string) => {
    const lines = [
      'ROK助手 任务日志导出',
      `导出时间: ${new Date().toLocaleString('zh-CN')}`,
      ...(appVersion ? [`应用版本: ${appVersion}`] : []),
      '',
      `任务: ${getActionName(task.actionId)} (${task.actionId})`,
      `任务ID: ${task.id}`,
      `账号: ${getAccountName(task.accountId)} (${task.accountId})`,
      `插件: ${task.pluginId}`,
      `状态: ${getStatusText(task.status)}`,
      `开始时间: ${formatDateTime(task.startTime)}`,
      `结束时间: ${formatDateTime(task.endTime)}`,
    ];
    if (task.error) {
      lines.push('', '--- 错误信息 ---', task.error);
    }
    if (task.config && Object.keys(task.config).length > 0) {
      lines.push('', '--- 任务参数 ---', JSON.stringify(task.config, null, 2));
    }
    lines.push('', '--- 执行日志 ---');
    lines.push(...(task.logs.length > 0 ? task.logs : ['暂无日志']));
    return lines.join('\r\n');
  };

  const handleExportTask = async (task: Task) => {
    let appVersion = '';
    if (window.electronAPI?.getAppVersion) {
      try { appVersion = await window.electronAPI.getAppVersion(); } catch { /* ignore */ }
    }
    const content = '\uFEFF' + buildTaskLogText(task, appVersion); // BOM: 兼容旧记事本
    const d = task.startTime ? new Date(task.startTime) : new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const displayName = getActionName(task.actionId).replace(/[\\/:*?"<>|]/g, '_').trim();
    const fileName = `ROK任务日志_${displayName}_${stamp}.txt`;

    if (window.electronAPI?.saveTextFile) {
      try {
        const result = await window.electronAPI.saveTextFile(fileName, content);
        if (!result.success && !result.canceled) console.error('[导出任务日志] 保存失败', result.error);
      } catch (e) {
        console.error('[导出任务日志] 导出失败', e);
      }
      return;
    }

    // 浏览器环境兜底：Blob 下载
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return <div className="text-xl">加载中...</div>;
  }

  return (
    <div className="h-[calc(100vh-4rem)] px-[80px] pt-4 pb-10 flex flex-col">
      <h1 className="text-2xl font-bold mb-4 flex-shrink-0">任务中心</h1>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 min-h-0">
        <div className="lg:col-span-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-3 flex-shrink-0">
            <h2 className="text-lg font-semibold">任务列表</h2>
            <div className="flex items-center gap-1 text-sm">
              <button onClick={() => setCompact(true)}
                className={`px-3 py-0.5 rounded transition-colors ${compact ? 'bg-emerald-500 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
                精简
              </button>
              <button onClick={() => setCompact(false)}
                className={`px-3 py-0.5 rounded transition-colors ${!compact ? 'bg-emerald-500 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
                全部
              </button>
            </div>
          </div>
          <div className="space-y-2 overflow-y-auto flex-1 pr-1">
            {(() => {
              const visibleTasks = compact ? tasks.filter(t => !NOISY_ACTION_IDS.has(t.actionId)) : tasks;
              return visibleTasks.length === 0 ? (
                <p className="text-slate-400">暂无任务</p>
              ) : (
                visibleTasks.map(task => (
                <div key={task.id} onClick={() => setSelectedTask(task)}
                  className={`p-3 rounded-lg cursor-pointer transition-colors border ${selectedTask?.id === task.id ? 'bg-emerald-50 border-emerald-300' : 'bg-white border-slate-100 hover:bg-slate-50 shadow-sm'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${getStatusColor(task.status)}`}></span>
                        <span className="font-medium truncate">{getActionName(task.actionId)}</span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {task.startTime ? new Date(task.startTime).toLocaleString('zh-CN') : '-'}
                      </p>
                    </div>
                    <button
                      onClick={(e) => { e.stopPropagation(); void handleExportTask(task); }}
                      title="导出该任务的日志为 txt"
                      aria-label="导出该任务的日志为 txt"
                      className="flex-shrink-0 p-1.5 rounded border border-slate-200 text-slate-500 hover:text-emerald-600 hover:border-emerald-300 hover:bg-emerald-50 transition-colors">
                      <Download size={15} />
                    </button>
                  </div>
                </div>
              ))
              );
            })()}
          </div>
        </div>

        <div className="lg:col-span-2 min-h-0">
          {selectedTask ? (
            <div className="bg-white rounded-xl shadow-sm p-6 border border-slate-100 h-full flex flex-col">
              <div className="flex justify-between items-center mb-4 flex-shrink-0">
                <div>
                  <h2 className="text-xl font-bold">{getActionName(selectedTask.actionId)}</h2>
                  <p className="text-sm text-slate-500 mt-1">
                    账号: {getAccountName(selectedTask.accountId)}
                    <span className="mx-2">|</span>
                    插件: {selectedTask.pluginId}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`px-3 py-1 rounded text-sm text-white ${getStatusColor(selectedTask.status)}`}>
                    {getStatusText(selectedTask.status)}
                  </span>
                  {selectedTask.status === 'running' && (
                    <button onClick={() => handleStopTask(selectedTask.id)}
                      className="px-4 py-1 bg-red-500 hover:bg-red-600 rounded text-sm font-medium text-white">
                      停止任务
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 mb-4 text-sm flex-shrink-0">
                <div>
                  <p className="text-slate-500">任务ID</p>
                  <p className="font-mono text-xs">{selectedTask.id}</p>
                </div>
                <div>
                  <p className="text-slate-500">账号ID</p>
                  <p className="font-mono text-xs">{selectedTask.accountId}</p>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col">
                <h3 className="font-semibold mb-2 flex-shrink-0">执行日志</h3>
                <div className="bg-slate-50 rounded-lg p-4 overflow-y-auto font-mono text-sm border border-slate-100 flex-1">
                  {selectedTask.logs.length === 0 ? (
                    <p className="text-slate-400">暂无日志</p>
                  ) : (
                    selectedTask.logs.map((log, i) => (
                      <p key={i} className="py-1">{log}</p>
                    ))
                  )}
                </div>
              </div>

              {selectedTask.error && (
                <div className="mt-4 p-3 bg-red-50 border border-red-300 rounded-lg text-red-700 flex-shrink-0">
                  <p className="font-semibold">错误信息</p>
                  <p className="font-mono text-sm mt-1">{selectedTask.error}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-xl shadow-sm p-6 text-center text-slate-400 border border-slate-100 h-full flex items-center justify-center">
              选择一个任务查看详情
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
