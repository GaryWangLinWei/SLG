jest.mock('fs/promises', () => ({
  appendFile: jest.fn().mockResolvedValue(undefined),
  mkdir: jest.fn().mockResolvedValue(undefined),
  readdir: jest.fn().mockResolvedValue([]),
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
    getStatusSync: jest.fn(),
  },
}));

import { taskService } from './TaskService';
import { licenseService } from '../../core/license';
import { LicenseTierRequiredError } from '../../core/license/actionTiers';

const getStatusSync = licenseService.getStatusSync as jest.Mock;

function setTier(tier: 'basic' | 'pro'): void {
  getStatusSync.mockReturnValue({ activated: true, isExpired: false, isOffline: false, tier });
}

describe('TaskService.createTask 的 tier 强制', () => {
  let baseline: number;

  beforeEach(() => {
    getStatusSync.mockReset();
    (taskService as any).tasks.clear();
    baseline = taskService.listTasks().length;
  });

  it('basic 许可证下创建 PRO action 抛 LicenseTierRequiredError 且不登记任务', () => {
    setTier('basic');
    let thrown: unknown;
    try {
      taskService.createTask('acc_tier_basic', 'com.rok.automation', 'gem-gather');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(LicenseTierRequiredError);
    expect((thrown as LicenseTierRequiredError).actionId).toBe('gem-gather');
    expect(taskService.listTasks().length).toBe(baseline);
  });

  it('basic 许可证下 FREE action 正常创建', () => {
    setTier('basic');
    const task = taskService.createTask('acc_tier_basic', 'com.rok.automation', 'clear-shared-gem-pool');
    expect(task.actionId).toBe('clear-shared-gem-pool');
    expect(task.status).toBe('pending');
    expect(taskService.getTask(task.id)).toBe(task);
  });

  it('pro 许可证下 PRO action 正常创建', () => {
    setTier('pro');
    const task = taskService.createTask('acc_tier_pro', 'com.rok.automation', 'gem-gather');
    expect(task.actionId).toBe('gem-gather');
    expect(taskService.getTask(task.id)).toBe(task);
  });

  it('7 个 PRO action 在 basic 下全部被拦截', () => {
    setTier('basic');
    const proIds = ['gem-gather', 'gem-gather-focus', 'share-gem', 'gather-shared-gem', 'join-rally', 'attack-barbarian', 'switch-account'];
    for (const actionId of proIds) {
      expect(() => taskService.createTask('acc_tier_basic', 'com.rok.automation', actionId))
        .toThrow(LicenseTierRequiredError);
    }
  });
});
