import { createResilientStep } from './resilientStep';

function fakeCtx() {
  const logs: string[] = [];
  const sleeps: number[] = [];
  return {
    logs,
    sleeps,
    ctx: {
      log: (m: string) => logs.push(m),
      sleep: async (s: number) => { sleeps.push(s); },
    } as any,
  };
}

describe('createResilientStep', () => {
  it('成功时返回 true，不记日志也不等待', async () => {
    const { ctx, logs, sleeps } = fakeCtx();
    const step = createResilientStep(ctx);

    const ok = await step('滑动', async () => {});

    expect(ok).toBe(true);
    expect(logs).toHaveLength(0);
    expect(sleeps).toHaveLength(0);
  });

  it('单次失败返回 false 而不抛错，并留出恢复时间', async () => {
    const { ctx, logs, sleeps } = fakeCtx();
    const step = createResilientStep(ctx);

    const ok = await step('滑动', async () => { throw new Error("device '127.0.0.1:7555' not found"); });

    expect(ok).toBe(false);
    expect(logs.join()).toContain('device');
    expect(logs.join()).toContain('1/3');
    expect(sleeps.length).toBeGreaterThan(0);   // 给 adb 重连留时间
  });

  it('连续失败达到上限才抛错（设备真的没了）', async () => {
    const { ctx } = fakeCtx();
    const step = createResilientStep(ctx, 3);
    const boom = async () => { throw new Error('device not found'); };

    expect(await step('滑动', boom)).toBe(false);
    expect(await step('滑动', boom)).toBe(false);
    await expect(step('滑动', boom)).rejects.toThrow('device not found');
  });

  it('中间成功一次就重置连续计数，不会因为累计失败而误退出', async () => {
    const { ctx } = fakeCtx();
    const step = createResilientStep(ctx, 3);
    const boom = async () => { throw new Error('boom'); };

    await step('a', boom);
    await step('b', boom);
    await step('c', async () => {});      // 成功，计数清零
    expect(await step('d', boom)).toBe(false);   // 又从 1 开始数
    expect(await step('e', boom)).toBe(false);
  });

  it('日志带上步骤名，便于分辨是哪一步在失败', async () => {
    const { ctx, logs } = fakeCtx();
    const step = createResilientStep(ctx);

    await step('螺旋滑动', async () => { throw new Error('x'); });

    expect(logs.join()).toContain('螺旋滑动');
  });
});
