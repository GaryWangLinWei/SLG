import { PluginContext } from '../../../core/plugin';

/** 连续失败多少次才放弃整个任务 */
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;
/** 失败后等多久再继续，给 adb 重连和模拟器恢复留时间 */
const RECOVERY_WAIT_SECONDS = 3;

/**
 * 给长循环里的单步操作加容错。
 *
 * 螺旋搜索这类任务会连续几十步、每步都要滑动和截图，而 adb 在长时间运行中难免
 * 偶发失败（最常见是 `device 'xxx' not found`——同一台机器上多个 adb 版本互相
 * kill server，我们的连接被掀掉）。这类瞬时故障下，AdbDevice 内部已经会重连重试；
 * 但重试也失败时错误会一路抛出，导致**整个 action 终止**——对无人值守的任务来说
 * 代价太大：一次几秒的抖动毁掉几十分钟的搜索。
 *
 * 这里的策略是：单步失败就跳过这一步、等一会继续下一步；只有**连续**失败到上限
 * 才认为设备真的没了并抛错。连续计数在任何一次成功后清零，所以长时间任务里零散
 * 的偶发失败不会累积成误退出。
 *
 * @returns 执行函数，成功返回 true；失败返回 false（调用方通常应跳过本轮后续步骤）
 */
export function createResilientStep(
  ctx: PluginContext,
  maxConsecutiveFailures: number = DEFAULT_MAX_CONSECUTIVE_FAILURES
): (label: string, fn: () => Promise<void>) => Promise<boolean> {
  let consecutiveFailures = 0;

  return async (label, fn) => {
    try {
      await fn();
      consecutiveFailures = 0;
      return true;
    } catch (e) {
      consecutiveFailures++;
      const msg = e instanceof Error ? e.message : String(e);
      ctx.log(`  ⚠️ ${label}失败 (${consecutiveFailures}/${maxConsecutiveFailures}): ${msg}`);
      if (consecutiveFailures >= maxConsecutiveFailures) throw e;
      await ctx.sleep(RECOVERY_WAIT_SECONDS);
      return false;
    }
  };
}
