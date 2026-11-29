import { stopTasksByAccount } from './stopTasksByAccount';
import { pluginService } from './PluginService';
import { configService } from './ConfigService';
import { deviceService } from './DeviceService';
import { licenseService } from '../../core/license';
import { requiredTierFor, LicenseTierRequiredError } from '../../core/license/actionTiers';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';

const LOG_DIR = path.join(os.homedir(), '.slg-automation', 'logs');

// Clean up log files older than 7 days
async function cleanupOldLogs(): Promise<void> {
  try {
    const files = await fs.readdir(LOG_DIR);
    const now = Date.now();
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    for (const file of files) {
      if (!file.endsWith('.log')) continue;
      const filePath = path.join(LOG_DIR, file);
      const stat = await fs.stat(filePath);
      if (now - stat.mtimeMs > sevenDays) {
        await fs.unlink(filePath);
      }
    }
  } catch { /* directory doesn't exist yet */ }
}

async function writeLog(accountId: string, message: string): Promise<void> {
  try {
    const date = new Date().toISOString().slice(0, 10);
    const logFile = path.join(LOG_DIR, accountId, `${date}.log`);
    const dir = path.dirname(logFile);
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(logFile, message + '\n', 'utf-8');
  } catch { /* best effort */ }
}

export { LOG_DIR };

export type TaskStatus = 'pending' | 'running' | 'completed' | 'error' | 'stopped';

export interface Task {
  id: string;
  accountId: string;
  pluginId: string;
  actionId: string;
  config: Record<string, any>;
  status: TaskStatus;
  startTime?: Date;
  endTime?: Date;
  logs: string[];
  error?: string;
  stopRequested?: boolean;
}

class TaskService {
  private tasks: Map<string, Task> = new Map();
  private abortControllers: Map<string, AbortController> = new Map();
  private accountBusy: Map<string, boolean> = new Map();
  /** 看门狗：执行日志超过该时长无更新即判定底层卡死（毫秒） */
  private static WATCHDOG_TIMEOUT_MS = 3 * 60 * 1000;
  private watchdogTimers: Map<string, ReturnType<typeof setInterval>> = new Map();
  private lastLogAt: Map<string, number> = new Map();
  private watchdogFired: Set<string> = new Set();

  /**
   * tier 强制（spec §5.5）：PRO action 只在票据 tier=pro 时放行。
   * 只读 `getStatusSync().tier`，不用其 expiry/offline 标记（那部分由
   * `server/middleware/licenseGuard.ts` 的 `getStatus()` 负责，R8）。
   *
   * HTTP `POST /api/tasks`、`POST /api/tasks/:id/run` 与远程 WS `startTask`
   * 都收口到这里（前两者由路由映射 403，远程入口捕获后转可读错误）。
   */
  assertTierAllowed(actionId: string): void {
    if (requiredTierFor(actionId) !== 'pro') return;
    if (licenseService.getStatusSync().tier !== 'pro') {
      throw new LicenseTierRequiredError(actionId);
    }
  }

  createTask(accountId: string, pluginId: string, actionId: string, config: Record<string, any> = {}): Task {
    this.assertTierAllowed(actionId);
    const id = `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const task: Task = {
      id,
      accountId,
      pluginId,
      actionId,
      config,
      status: 'pending',
      logs: [],
      stopRequested: false
    };
    this.tasks.set(id, task);
    return task;
  }

  getTask(id: string): Task | undefined {
    return this.tasks.get(id);
  }

  listTasks(): Task[] {
    return Array.from(this.tasks.values()).reverse();
  }

  stopTask(taskId: string): { success: boolean; message: string } {
    const task = this.tasks.get(taskId);
    if (!task) {
      return { success: false, message: '任务不存在' };
    }

    // 已完成/错误/已停止 的终态任务不可再停止
    if (task.status === 'completed' || task.status === 'error' || task.status === 'stopped') {
      return { success: false, message: '任务已结束，无需停止' };
    }

    // pending: 还没开始跑，直接标记为 stopped
    if (task.status === 'pending') {
      task.status = 'stopped';
      task.endTime = new Date();
      task.stopRequested = true;
      task.logs.push(`[${new Date().toLocaleTimeString()}] 任务已手动停止`);
      return { success: true, message: '任务已停止' };
    }

    // running: 设标志位 + abort
    task.stopRequested = true;
    const abort = this.abortControllers.get(taskId);
    if (abort) {
      abort.abort();
    }

    task.status = 'stopped';
    task.endTime = new Date();
    task.logs.push(`[${new Date().toLocaleTimeString()}] 任务已手动停止`);
    return { success: true, message: '任务已停止' };
  }

  stopTasksByAccount(accountId: string): string[] {
    return stopTasksByAccount(this.listTasks(), accountId, taskId => this.stopTask(taskId));
  }

  /**
   * 看门狗：running 期间每 30s 检查一次日志活跃度，超过阈值无新日志即判定底层
   * 卡死（如 adb exec-out 截图挂起——挂起的 Promise 永不返回，runAction 的
   * await 永远不结束，runTask 的 finally 不会执行）。因此这里必须手动：
   * 标记 error、abort、并释放账号锁，否则该账号后续任务会在 accountBusy
   * 自旋等待里永远排队。
   */
  private armWatchdog(taskId: string): void {
    this.lastLogAt.set(taskId, Date.now());
    this.watchdogFired.delete(taskId);
    const timer = setInterval(() => {
      const task = this.tasks.get(taskId);
      if (!task || task.status !== 'running') {
        clearInterval(timer);
        this.watchdogTimers.delete(taskId);
        return;
      }
      const last = this.lastLogAt.get(taskId) ?? Date.now();
      if (Date.now() - last < TaskService.WATCHDOG_TIMEOUT_MS) return;

      clearInterval(timer);
      this.watchdogTimers.delete(taskId);
      this.watchdogFired.add(taskId);

      const timeoutMin = Math.round(TaskService.WATCHDOG_TIMEOUT_MS / 60000);
      task.status = 'error';
      task.error = `执行日志超过 ${timeoutMin} 分钟无更新，疑似底层卡死（adb/模拟器无响应），已自动终止`;
      task.stopRequested = true;
      task.endTime = new Date();
      task.logs.push(`[${new Date().toLocaleTimeString()}] ${task.error}`);
      writeLog(task.accountId, task.error);

      const abort = this.abortControllers.get(taskId);
      if (abort) abort.abort();
      this.abortControllers.delete(taskId);
      this.accountBusy.set(task.accountId, false);
      console.error(`[Task ${taskId.slice(-6)}] 看门狗触发: ${task.error}`);
    }, 30_000);
    this.watchdogTimers.set(taskId, timer);
  }

  private clearWatchdog(taskId: string): void {
    const timer = this.watchdogTimers.get(taskId);
    if (timer) {
      clearInterval(timer);
      this.watchdogTimers.delete(taskId);
    }
    this.lastLogAt.delete(taskId);
  }

  async runTask(taskId: string): Promise<Task> {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    // Clean up old logs (best-effort)
    cleanupOldLogs();

    const abort = new AbortController();
    this.abortControllers.set(taskId, abort);

    // Per-account mutex: ensure only one task per account runs at a time
    while (this.accountBusy.get(task.accountId)) {
      await new Promise(r => setTimeout(r, 300));
    }
    this.accountBusy.set(task.accountId, true);

    // 拿到锁后检查是否在排队期间被停止了
    if (task.status === 'stopped' || task.stopRequested) {
      this.accountBusy.set(task.accountId, false);
      task.logs.push(`[${new Date().toLocaleTimeString()}] 任务已手动停止`);
      task.endTime = new Date();
      return task;
    }

    const checkStop = () => {
      if (task.stopRequested) {
        throw new Error('Task stopped by user');
      }

      // Check license on every action tick
      const licenseStatus = licenseService.getStatusSync();
      if (licenseStatus.activated && licenseStatus.isExpired) {
        task.stopRequested = true;
        task.logs.push(`[${new Date().toLocaleTimeString()}] 许可证已过期，自动停止`);
        throw new Error('License expired, task auto-stopped');
      }
      if (licenseStatus.activated && licenseStatus.isOffline) {
        task.stopRequested = true;
        task.logs.push(`[${new Date().toLocaleTimeString()}] 许可证离线验证超时，请联网后重试`);
        throw new Error('License offline grace expired, task auto-stopped');
      }
    };

    task.status = 'running';
    task.startTime = new Date();
    task.logs.push(`[${new Date().toLocaleTimeString()}] 任务开始执行`);
    this.armWatchdog(taskId);

    // Per-task logger: writes to task.logs AND persistent log file
    const logCallback = (msg: string) => {
      const entry = `[${new Date().toLocaleTimeString()}] ${msg}`;
      task.logs.push(entry);
      this.lastLogAt.set(taskId, Date.now());
      writeLog(task.accountId, msg);
      console.log(`[Task ${taskId.slice(-6)}] ${msg}`);
      // 同步推送到云端（若已连接）
      try {
        const { remoteClient } = require('../../core/remote/RemoteClient');
        if (remoteClient.isConnected()) remoteClient.pushLog(msg, 'info');
      } catch { /* RemoteClient 未初始化（纯后端开发模式），忽略 */ }
    };

    // 设备层诊断事件（重连、截图超时强杀等）接到任务日志：
    // adb 假死 → 超时 → 自动重连恢复的全过程在界面上可见，
    // 而不是表现为一段无解释的慢。任务结束摘掉钩子。
    const device = deviceService.getDevice(task.accountId);
    if (device) {
      device.onDiagnosticLog = (msg) => logCallback(msg);
    }

    try {
      // Load user config for this account
      const rokConfig = await configService.loadConfig(task.accountId);
      const actionConfig = {
        ...task.config,
        rokConfig: {
          ...rokConfig,
          ...task.config?.rokConfig
        }
      };

      await pluginService
        .getPluginManager(task.accountId)
        .runAction(task.pluginId, task.actionId, actionConfig, checkStop, logCallback);

      // 看门狗已判定卡死并标记 error 时，不再用正常流程的终态覆盖它
      if (!this.watchdogFired.has(taskId)) {
        if (task.stopRequested) {
          task.status = 'stopped';
          task.logs.push(`[${new Date().toLocaleTimeString()}] 任务已手动停止`);
        } else {
          task.status = 'completed';
          task.logs.push(`[${new Date().toLocaleTimeString()}] 任务执行完成`);
        }
      }
    } catch (error) {
      if (this.watchdogFired.has(taskId)) {
        // 保持看门狗的 error 终态
      } else if (String(error).includes('Task stopped by user')) {
        task.status = 'stopped';
        task.logs.push(`[${new Date().toLocaleTimeString()}] 任务已手动停止`);
      } else {
        task.status = 'error';
        task.error = String(error);
        task.logs.push(`[${new Date().toLocaleTimeString()}] 任务失败: ${error}`);
      }
    } finally {
      this.clearWatchdog(taskId);
      this.watchdogFired.delete(taskId);
      if (device) device.onDiagnosticLog = null;
      this.abortControllers.delete(taskId);
      this.accountBusy.set(task.accountId, false);
    }

    task.endTime = new Date();
    return task;
  }
}

export const taskService = new TaskService();
