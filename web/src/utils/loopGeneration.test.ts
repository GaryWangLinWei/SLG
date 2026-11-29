import { createLoopCancellationPredicate, guardedCreateTask, isCurrentLoopGeneration } from './loopGeneration';

/**
 * 复刻 web/src/api/client.ts 里 ApiError 的可观测形状（该类未导出）：
 * `Error` + `status: number` + `data?: any`。
 */
function apiError(message: string, status: number, data?: any): Error {
  return Object.assign(new Error(message), { status, data });
}

describe('isCurrentLoopGeneration', () => {
  test('allows cleanup only for the current loop generation', () => {
    expect(isCurrentLoopGeneration(4, 4)).toBe(true);
  });

  test('rejects cleanup from an older loop generation', () => {
    expect(isCurrentLoopGeneration(4, 5)).toBe(false);
  });
});

describe('createLoopCancellationPredicate', () => {
  test('keeps an old generation cancelled after stop and a new start resets the global flag', () => {
    let stopped = false;
    let currentGeneration = 1;
    const oldRunStopped = createLoopCancellationPredicate(
      1,
      () => currentGeneration,
      () => stopped,
    );

    stopped = true;
    currentGeneration = 2;
    stopped = false;

    expect(oldRunStopped()).toBe(true);
  });
});

describe('guardedCreateTask', () => {
  test('stops a task returned after its generation was cancelled and never runs it', async () => {
    let resolveCreate!: (value: { success: true; task: { id: string } }) => void;
    const create = jest.fn(() => new Promise<{ success: true; task: { id: string } }>(resolve => {
      resolveCreate = resolve;
    }));
    const stop = jest.fn().mockResolvedValue(undefined);
    const run = jest.fn();
    let cancelled = false;

    const pending = guardedCreateTask(create, stop, () => cancelled)
      .then(result => { if (result.success) run(result.task.id); });
    cancelled = true;
    resolveCreate({ success: true, task: { id: 'late-task' } });

    await expect(pending).rejects.toThrow('loop generation cancelled');
    expect(stop).toHaveBeenCalledWith('late-task');
    expect(run).not.toHaveBeenCalled();
  });

  test('does not create a task when already cancelled', async () => {
    const create = jest.fn();
    const stop = jest.fn();

    await expect(guardedCreateTask(create, stop, () => true)).rejects.toThrow('loop generation cancelled');
    expect(create).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });

  test('turns a 403 LICENSE_TIER_REQUIRED into a failed result instead of throwing', async () => {
    const tierError = apiError('LICENSE_TIER_REQUIRED', 403, {
      success: false,
      error: 'LICENSE_TIER_REQUIRED',
      actionId: 'gem-gather',
      requiredTier: 'pro',
    });
    const create = jest.fn().mockRejectedValue(tierError);
    const stop = jest.fn();
    const isStopped = jest.fn(() => false);

    const result = await guardedCreateTask(create, stop, isStopped);

    expect(result.success).toBe(false);
    expect(result.success ? undefined : result.error).toBe('该功能需要 Pro 授权');
    expect(stop).not.toHaveBeenCalled();
  });

  test('rethrows non-tier ApiErrors', async () => {
    const error = apiError('boom', 500, { success: false });
    const create = jest.fn().mockRejectedValue(error);
    const stop = jest.fn();

    await expect(guardedCreateTask(create, stop, () => false)).rejects.toBe(error);
    expect(stop).not.toHaveBeenCalled();
  });

  test('rethrows a 403 that is not LICENSE_TIER_REQUIRED', async () => {
    const error = apiError('other', 403, { success: false, error: 'OTHER' });
    const create = jest.fn().mockRejectedValue(error);
    const stop = jest.fn();

    await expect(guardedCreateTask(create, stop, () => false)).rejects.toBe(error);
  });

  test('rethrows plain errors (loop cancellation must not be swallowed)', async () => {
    const create = jest.fn().mockRejectedValue(new Error('network down'));
    const stop = jest.fn();

    await expect(guardedCreateTask(create, stop, () => false)).rejects.toThrow('network down');
  });
});
