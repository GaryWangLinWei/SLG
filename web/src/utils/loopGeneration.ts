export function isCurrentLoopGeneration(generation: number, currentGeneration: number): boolean {
  return generation === currentGeneration;
}

export function createLoopCancellationPredicate(
  generation: number,
  getCurrentGeneration: () => number,
  getStopped: () => boolean,
): () => boolean {
  return () => getStopped() || generation !== getCurrentGeneration();
}

/** PRO 功能被非 pro 许可证调用时对用户展示的文案（与远程 WS 入口一致）。 */
export const LICENSE_TIER_REQUIRED_MESSAGE = '该功能需要 Pro 授权';

/**
 * 判别联合返回值（spec §5.5）：`client.ts` 的 `tasks.create` 声明为
 * `{ success: boolean; task: Task }`（task 必填），直接返回 `{success:false,error}`
 * 编译不过，所以包装层把成功分支收窄成 `{success:true;task}`。
 * 现有调用点都在 `if (createResult.success)` 内访问 `.task`，无需改动。
 */
export type GuardedCreateTaskResult<T> =
  | { success: true; task: T }
  | { success: false; error?: string };

/**
 * `web/src/api/client.ts` 的 `ApiError` 未导出，这里按它的可观测形状识别：
 * `Error` + `status: number` + `data?: any`（没有 `code` 字段）。
 * 只把 PRO tier 的 403 转成失败结果；其余错误原样上抛，保持循环取消语义。
 */
function isLicenseTierRequiredError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const status = (e as { status?: unknown }).status;
  const data = (e as { data?: { error?: unknown } | null }).data;
  return status === 403 && data?.error === 'LICENSE_TIER_REQUIRED';
}

/**
 * 统一的建任务包装：循环已取消时抛出（调用方据此中断），建完后立即取消则停掉
 * 迟到的任务。PRO action 在非 pro 许可证下返回 `{success:false}` 而不是抛出，
 * 现有 `if (createResult.success)` 分支会自然跳过、不打断整轮循环。
 */
export async function guardedCreateTask<T extends { id: string }>(
  create: () => Promise<{ success: boolean; task?: T; error?: string }>,
  stop: (taskId: string) => Promise<unknown>,
  isStopped: () => boolean,
): Promise<GuardedCreateTaskResult<T>> {
  if (isStopped()) throw new Error('loop generation cancelled');

  let result: { success: boolean; task?: T; error?: string };
  try {
    result = await create();
  } catch (e) {
    if (isLicenseTierRequiredError(e)) {
      return { success: false, error: LICENSE_TIER_REQUIRED_MESSAGE };
    }
    throw e;
  }

  if (isStopped()) {
    if (result.success && result.task?.id) {
      await stop(result.task.id).catch(() => {});
    }
    throw new Error('loop generation cancelled');
  }

  if (!result.success || !result.task) {
    return { success: false, error: result.error };
  }
  return { success: true, task: result.task };
}
