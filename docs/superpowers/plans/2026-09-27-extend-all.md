# extend-all 全员延期管理接口 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 server-auth 新增 `POST /api/admin/extend-all` 管理接口，给全体活跃用户激活码统一 +N 天（补偿场景）。

**Architecture:** 服务函数 `extendAllUsers(days, idleDays, dryRun)` 放在 `ActivationCodeService.ts`（与其他管理函数同处），路由加在 `routes/admin.ts` 现有 admin key 中间件之后。单事务批量 UPDATE，支持 dryRun 只查不写。

**Tech Stack:** Koa + koa-router、better-sqlite3、Jest + ts-jest。

**Spec:** `docs/superpowers/specs/2026-09-27-extend-all-design.md`

## Global Constraints

- 筛选条件：`ac.status = 'used'` 且存在 `device_bindings` 行；`activeAt = COALESCE(b.last_heartbeat_at, ac.expires_at)`；`now - activeAt <= idleDays * 86400000`（`<=`，恰好等于阈值算活跃）
- 排除 revoked 码（revokeCode 不删绑定行，必须显式排除）；未绑定设备的未用码不动；解绑冷却中用户（绑定行已删）不补；试用码设备一并延期
- 延期公式：`new_expires_at = max(now, expires_at) + days * 86400000`
- 不改 `status`、`duration_days`
- 参数校验：days 1–365、idleDays 1–3650（整数）、dryRun 布尔，非法返回 400
- 时间戳均为毫秒
- 测试模式：`process.env.DB_PATH` 指向临时目录（见现有 `ActivationCodeService.test.ts` 头部做法）

---

### Task 1: `extendAllUsers` 服务函数（含 dryRun）

**Files:**
- Modify: `server-auth/services/ActivationCodeService.ts`（文件末尾 `getStats` 之后追加）
- Test: `server-auth/services/ActivationCodeService.test.ts`

**Interfaces:**
- Produces: `extendAllUsers(days: number, idleDays: number, dryRun: boolean): { total: number; extended: number; skipped: number; details: Array<{ code: string; oldExpiresAt: number; newExpiresAt: number }> }` — 路由层（Task 2）直接调用。`total = extended + skipped`；dryRun 时返回相同结构但不写库，`newExpiresAt` 为将要写入的值。

- [ ] **Step 1: 写失败测试**

在 `server-auth/services/ActivationCodeService.test.ts` 顶部 import 区追加：

```ts
import { useCode, extendAllUsers } from './ActivationCodeService';
```

（把现有的 `import { useCode } from './ActivationCodeService';` 替换为上行。）

文件末尾追加测试。用例通过直接 SQL 造数据（该文件现有用例即用 `getDb()` 直查，风格一致）。`makeUsedCode` 辅助：插入一个 `used` 码并绑定设备：

```ts
import { generateCodes } from './ActivationCodeService';

function makeUsedCode(fingerprint: string, opts: { expiresAt: number; lastHeartbeatAt?: number | null }) {
  const db = getDb();
  const code = generateCodes(1, 30, 'basic')[0];
  db.prepare("UPDATE activation_codes SET status = 'used', used_at = ? WHERE id = ?").run(Date.now(), code.id);
  db.prepare(`
    INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at)
    VALUES (?, ?, ?, ?)
  `).run(code.id, fingerprint, Date.now(), opts.lastHeartbeatAt ?? null);
  return code;
}
```

注意：`generateCodes` 返回的对象含 `id` 与 `code` 字段（文件内其他服务已依赖此结构；若类型报错，用 `as any` 过渡并在 PR 里说明）。

测试用例：

```ts
describe('extendAllUsers', () => {
  const DAY = 86400000;

  test('未过期码在剩余时长上叠加', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-1', { expiresAt: now + 3 * DAY });
    const r = extendAllUsers(7, 30, true); // dryRun
    const d = r.details.find((x) => x.code === c.code)!;
    expect(d.oldExpiresAt).toBe(now + 3 * DAY);
    expect(d.newExpiresAt).toBe(now + 3 * DAY + 7 * DAY);
    // dryRun 不写库
    const row = getDb().prepare('SELECT expires_at FROM activation_codes WHERE id = ?').get(c.id) as any;
    expect(row.expires_at).toBe(now + 3 * DAY);
  });

  test('已过期码从 now 起算（≤ idleDays 才参与）', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-2', { expiresAt: now - 5 * DAY });
    const before = Date.now();
    const r = extendAllUsers(7, 30, true);
    const after = Date.now();
    const d = r.details.find((x) => x.code === c.code)!;
    expect(d.newExpiresAt).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(d.newExpiresAt).toBeLessThanOrEqual(after + 7 * DAY);
  });

  test('过期超 idleDays 的僵尸码跳过', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-3', { expiresAt: now - 31 * DAY });
    const r = extendAllUsers(7, 30, true);
    expect(r.details.find((x) => x.code === c.code)).toBeUndefined();
    expect(r.skipped).toBeGreaterThanOrEqual(1);
  });

  test('未绑定设备的未用码不动', () => {
    const before = extendAllUsers(7, 30, true).total;
    generateCodes(1, 30, 'basic'); // unused，无绑定
    const after = extendAllUsers(7, 30, true);
    expect(after.total).toBe(before);
  });

  test('试用码绑定设备正常延期', () => {
    const now = Date.now();
    useCode('TRIAL-3DAYS', 'ext-trial-dev');
    const db = getDb();
    db.prepare('UPDATE activation_codes SET expires_at = ? WHERE code = ?').run(now + 1 * DAY, 'TRIAL-3DAYS');
    const r = extendAllUsers(7, 30, true);
    const d = r.details.find((x) => x.code === 'TRIAL-3DAYS')!;
    expect(d.newExpiresAt).toBe(now + 1 * DAY + 7 * DAY);
  });

  test('revoked 码带绑定记录也跳过', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-4', { expiresAt: now + 3 * DAY });
    getDb().prepare("UPDATE activation_codes SET status = 'revoked' WHERE id = ?").run(c.id);
    const r = extendAllUsers(7, 30, true);
    expect(r.details.find((x) => x.code === c.code)).toBeUndefined();
  });

  test('last_heartbeat_at 为 NULL 时按 expires_at 判活跃', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-5', { expiresAt: now - 5 * DAY, lastHeartbeatAt: null });
    const r = extendAllUsers(7, 30, true);
    // expires_at 距今 5 天 ≤ 30 天 → 参与延期
    expect(r.details.find((x) => x.code === c.code)).toBeDefined();
  });

  test('活跃时间恰好等于 idleDays 阈值算活跃', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-6', { expiresAt: now - 30 * DAY });
    const r = extendAllUsers(7, 30, true);
    // expires_at = now - 30 天，now 取自调用时刻，差值 ≤ 30 天 + 毫秒漂移，属于 <= 边界内
    expect(r.details.find((x) => x.code === c.code)).toBeDefined();
  });

  test('dryRun=false 真正写库', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-7', { expiresAt: now + 3 * DAY });
    const r = extendAllUsers(7, 30, false);
    expect(r.extended).toBeGreaterThanOrEqual(1);
    const row = getDb().prepare('SELECT expires_at FROM activation_codes WHERE id = ?').get(c.id) as any;
    expect(row.expires_at).toBe(now + 3 * DAY + 7 * DAY);
  });
});
```

实现说明（写实现前先理解）：测试文件顶部已有 `process.env.DB_PATH` 指向临时库，`import { getDb }` 拿到的是同一个 better-sqlite3 实例；`device_bindings` 列为 `activation_code_id, device_fingerprint, bound_at, last_heartbeat_at`（`AuthDatabase.ts` L36-45）。注意本文件两个已有测试用例与新增 describe 共享同一个临时库，断言全部用 `find`/`toBeGreaterThanOrEqual` 这类不依赖全局计数的写法，互不干扰。

- [ ] **Step 2: 运行确认失败**

```bash
cd server-auth && npx jest services/ActivationCodeService.test.ts --runInBand
```

Expected: FAIL，`extendAllUsers is not a function`（import 存在但导出缺失）或 TS 编译错误。

- [ ] **Step 3: 最小实现**

在 `server-auth/services/ActivationCodeService.ts` 的 `getStats` 函数之后追加：

```ts
export interface ExtendAllResult {
  total: number;
  extended: number;
  skipped: number;
  details: Array<{ code: string; oldExpiresAt: number; newExpiresAt: number }>;
}

export function extendAllUsers(days: number, idleDays: number, dryRun: boolean): ExtendAllResult {
  const db = getDb();
  const now = Date.now();
  const idleMs = idleDays * 86400000;

  const rows = db.prepare(`
    SELECT ac.id, ac.code, ac.expires_at,
           COALESCE(b.last_heartbeat_at, ac.expires_at) AS active_at
    FROM activation_codes ac
    JOIN device_bindings b ON b.activation_code_id = ac.id
    WHERE ac.status = 'used'
  `).all() as Array<{ id: number; code: string; expires_at: number; active_at: number }>;

  const details: ExtendAllResult['details'] = [];
  const toExtend: Array<{ id: number; newExpiresAt: number }> = [];

  for (const row of rows) {
    if (now - row.active_at > idleMs) continue; // 僵尸设备，跳过
    const newExpiresAt = Math.max(now, row.expires_at) + days * 86400000;
    details.push({ code: row.code, oldExpiresAt: row.expires_at, newExpiresAt });
    toExtend.push({ id: row.id, newExpiresAt });
  }

  if (!dryRun && toExtend.length > 0) {
    const update = db.prepare('UPDATE activation_codes SET expires_at = ? WHERE id = ?');
    const runAll = db.transaction(() => {
      for (const item of toExtend) update.run(item.newExpiresAt, item.id);
    });
    runAll();
    console.log(`[admin] extend-all executed: days=${days} idleDays=${idleDays} extended=${toExtend.length}`);
  } else {
    console.log(`[admin] extend-all dryRun: days=${days} idleDays=${idleDays} matched=${toExtend.length}`);
  }

  return {
    total: rows.length,
    extended: dryRun ? 0 : toExtend.length,
    skipped: rows.length - toExtend.length,
    details
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

```bash
cd server-auth && npx jest services/ActivationCodeService.test.ts --runInBand
```

Expected: PASS（原有 2 个用例 + 新增 9 个）。

- [ ] **Step 5: Commit**

```bash
git add server-auth/services/ActivationCodeService.ts server-auth/services/ActivationCodeService.test.ts
git commit -m "feat(server-auth): extendAllUsers 服务函数（dryRun 支持）"
```

---

### Task 2: admin 路由 `POST /extend-all`

**Files:**
- Modify: `server-auth/routes/admin.ts`

**Interfaces:**
- Consumes: Task 1 的 `extendAllUsers(days, idleDays, dryRun)`，返回 `ExtendAllResult`
- Produces: HTTP `POST /api/admin/extend-all`，body `{ days: 7, idleDays: 30, dryRun: true }`，成功返回 `{ success: true, result: ExtendAllResult }`；参数非法 400；未带 `x-admin-key` 403（现有中间件）

- [ ] **Step 1: 加路由**

在 `server-auth/routes/admin.ts` 顶部 import 行（L3）把 `extendAllUsers` 加入来自 `../services/ActivationCodeService` 的 import 列表。

在 `/codes/generate` 路由之后追加（风格与现有路由一致）：

```ts
// 全员延期：给所有活跃用户的激活码统一 +N 天（补偿场景）
// 先 dryRun=true 核对明细，再 dryRun=false 正式执行
router.post('/extend-all', async (ctx) => {
  const { days, idleDays, dryRun } = ctx.request.body as { days?: number; idleDays?: number; dryRun?: boolean };

  if (!Number.isInteger(days) || days < 1 || days > 365) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'days 必须是 1-365 的整数' };
    return;
  }
  if (!Number.isInteger(idleDays) || idleDays < 1 || idleDays > 3650) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'idleDays 必须是 1-3650 的整数' };
    return;
  }
  if (typeof dryRun !== 'boolean') {
    ctx.status = 400;
    ctx.body = { success: false, error: 'dryRun 必须是布尔值' };
    return;
  }

  const result = extendAllUsers(days, idleDays, dryRun);
  ctx.body = { success: true, result };
});
```

- [ ] **Step 2: 类型检查**

```bash
cd server-auth && npx tsc --noEmit
```

Expected: 无错误。

- [ ] **Step 3: Commit**

```bash
git add server-auth/routes/admin.ts
git commit -m "feat(server-auth): 管理接口 POST /api/admin/extend-all"
```

---

### Task 3: 部署到 VPS

**Files:** 无本地改动；部署 Task 1-2 的产物。

**Interfaces:**
- Consumes: `server-auth/services/ActivationCodeService.ts`、`server-auth/routes/admin.ts`
- Produces: VPS 上运行的 extend-all 接口

- [ ] **Step 1: 上传源码前先比对远端版本**

VPS git 无 remote、跑 ts-node 不 build，覆盖前先确认远端文件未被别人改过（对远端文件算 md5，与 git HEAD 中版本比对；不一致时停下来问用户）。

- [ ] **Step 2: scp 两个文件到 VPS 对应路径**

```bash
scp server-auth/services/ActivationCodeService.ts server-auth/routes/admin.ts <vps>:<部署目录>/对应子路径/
```

- [ ] **Step 3: 重启并验证**

```bash
ssh <vps> "pm2 restart slg-auth"
```

验证：先 dryRun（admin key 每次从 VPS `/root/.slg-auth.env` 读取，不要凭记忆）：

```bash
curl -s -X POST https://<host>/api/admin/extend-all \
  -H "x-admin-key: $KEY" -H "Content-Type: application/json" \
  -d '{"days":7,"idleDays":30,"dryRun":true}'
```

Expected: `{"success":true,"result":{...}}`，`extended=0`（dryRun），details 数量与预期用户数一致。把明细给用户过目，确认后再以 `dryRun:false` 正式执行。

**注意**：这一步是 outward-facing 的生产库写操作，正式执行（dryRun=false）前必须把 dryRun 明细拿给用户确认。
