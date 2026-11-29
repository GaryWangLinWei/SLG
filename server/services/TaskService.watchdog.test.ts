jest.mock('fs/promises', () => ({
  appendFile: jest.fn().mockResolvedValue(undefined),
  mkdir: jest.fn().mockResolvedValue(undefined),
  readdir: jest.fn().mockRejectedValue(new Error('no dir')),
  readFile: jest.fn(),
  stat: jest.fn(),
  unlink: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./stopTasksByAccount', () => ({
  stopTasksByAccount: jest.fn(() => []),
}));
jest.mock('./PluginService', () => ({
  pluginService: { getPluginManager: jest.fn() },
}));
jest.mock('./ConfigService', () => ({
  configService: { loadConfig: jest.fn().mockResolvedValue({}) },
}));
jest.mock('./DeviceService', () => ({
  deviceService: { getDevice: jest.fn(() => null) },
}));
jest.mock('../../core/license', () => ({
  licenseService: {
    getStatusSync: jest.fn().mockReturnValue({ activated: false }),
  },
}));

import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { taskService } from './TaskService';
import { pluginService } from './PluginService';
import { __setTicketPathForTesting } from '../../core/license/ticket';

// 隔离 ticket.json：TaskService 通过 getStatusSync 读取许可证状态，避免测试
// 因 mock 指纹不匹配而触及（并删除）开发者真实的 ~/.slg-automation/ticket.json。
let ticketDir: string;
beforeAll(() => {
  ticketDir = fs.mkdtempSync(join(tmpdir(), 'slg-task-watchdog-ticket-'));
  __setTicketPathForTesting(join(ticketDir, 'ticket.json'));
});
afterAll(() => {
  try { fs.rmSync(ticketDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

type RunActionArgs = [string, string, Record<string, any>, () => void, (msg: string) => void];

/**
 * 看门狗针对的事故形态：runAction 的 await 永不返回（如 adb exec-out 截图挂起），
 * runTask 的 finally 不会执行。看门狗必须主动标记 error 并释放账号锁，
 * 否则该账号后续任务会在 accountBusy 自旋里永远排队。
 */
describe('TaskService 看门狗', () => {
  beforeEach(() => {
    (pluginService.getPluginManager as jest.Mock).mockReset();
    (taskService as any).accountBusy.clear();
    (taskService as any).watchdogFired.clear();
    (taskService as any).watchdogTimers.forEach((t: any) => clearInterval(t));
    (taskService as any).watchdogTimers.clear();
    (taskService as any).lastLogAt.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('日志超过 3 分钟无更新时，自动判定 error 并释放账号锁', async () => {
    // 永不 resolve 的 runAction，模拟底层挂起
    (pluginService.getPluginManager as jest.Mock).mockReturnValue({
      runAction: jest.fn(() => new Promise<void>(() => { /* hang */ })),
    });

    jest.useFakeTimers();
    const task = taskService.createTask('acc_wd_test', 'rok', 'shareGem', {});
    const runPromise = taskService.runTask(task.id).catch(() => 'hung-forever');
    await jest.advanceTimersByTimeAsync(3 * 60 * 1000 + 1000);

    const after = taskService.getTask(task.id)!;
    expect(after.status).toBe('error');
    expect(after.error).toContain('疑似底层卡死');
    expect(after.stopRequested).toBe(true);
    // 账号锁已释放：后续任务不会被 accountBusy 自旋卡死
    expect((taskService as any).accountBusy.get('acc_wd_test')).toBe(false);
    // 日志里有面向用户的说明
    expect(after.logs.some(l => l.includes('疑似底层卡死'))).toBe(true);

    // runAction 挂起导致 runPromise 永不结算，不 await 它
    void runPromise;
  });

  it('日志持续更新时不误杀，任务正常完成', async () => {
    // 每 30s 打一条日志，4 分钟后正常结束
    (pluginService.getPluginManager as jest.Mock).mockReturnValue({
      runAction: jest.fn((...args: RunActionArgs) => {
        const logCallback = args[4];
        return new Promise<void>(resolve => {
          let ticks = 0;
          const timer = setInterval(() => {
            logCallback(`tick ${++ticks}`);
            if (ticks >= 8) {
              clearInterval(timer);
              resolve();
            }
          }, 30_000);
        });
      }),
    });

    jest.useFakeTimers();
    const task = taskService.createTask('acc_wd_test2', 'rok', 'shareGem', {});
    const runPromise = taskService.runTask(task.id);
    await jest.advanceTimersByTimeAsync(4 * 60 * 1000 + 5000);

    const after = await runPromise;
    expect(after.status).toBe('completed');
    expect(after.error).toBeUndefined();
  });
});
