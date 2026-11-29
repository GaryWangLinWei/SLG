# 授权加固（一）：信任锚上云 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让授权票据由服务端 Ed25519 签名、客户端只验签，并把 PRO 功能按 tier 在本地后端强制，堵住假授权服务器、伪造 `license.json`、基础版白嫖 PRO；存量正版用户零操作迁移。

**Architecture:** `server-auth` 用私钥签发短票据（默认 7 天，`exp` 钳到激活码到期），随激活/心跳响应下发；客户端把票据单独存 `ticket.json`（原子写），`getStatus()` 先认 `license.json` 再验票据，换票只走心跳；`TaskService.createTask` 按 action 的 tier 统一拦截（HTTP 路由与远程入口都经过它）。

**Tech Stack:** TypeScript、Node `node:crypto`（Ed25519）、Koa、jest（ts-jest）、Electron 42、nginx、pm2。

**Spec:** `docs/superpowers/specs/2026-11-29-license-hardening-design.md`

## Global Constraints

- 票据格式固定为 `v1.<base64url(payloadJson)>.<base64url(sig)>`，签名对象是 base64url(payloadJson) 字符串本体（不含前缀与签名段）。
- payload 字段固定：`v`（=1）、`kid`、`codeId`、`fp`（`sha256(指纹)` 前 16 位 hex）、`tier`（`basic`|`pro`）、`iat`、`exp`。**不设 `snow`**。
- `exp = min(iat + TTL, 激活码 expires_at)`；`TTL` 默认 168 小时（环境变量可调）。
- Ed25519 只用 `node:crypto`（`crypto.sign(null, data, privateKey)` / `crypto.verify`），不新增依赖。
- 客户端基址：`LICENSE_BASE_URL` 默认 `https://slgbot.com/authsvc`；只有"网络错误/连接超时/404/5xx/响应非 JSON"才回退 `http://106.15.11.158:3456`，400/401 不回退。`REMOTE_BASE_URL` 保持 `http://106.15.11.158:3456` 不变。
- PRO action 集合固定 7 个：`gem-gather`、`gem-gather-focus`、`share-gem`、`gather-shared-gem`、`join-rally`、`attack-barbarian`、`switch-account`；其余一律 `free`。`ACTION_TIER` 键集必须等于注册后的 action 全集（当前 39 个）。
- 部署方式按线上现状：pm2 + ts-node 源码，环境变量在 `/root/.slg-auth.env`，由 `start.sh` 的 `set -a; source …` 注入；私钥不得写入 `start.sh`、仓库或聊天记录。
- nginx 只映射 `/authsvc/api/` 与 `/authsvc/health`，`client_max_body_size 8m`。
- 本方案不做证书固定、代码签名、asar 完整性、资产加密。
- 旧格式截止日 `LEGACY_LICENSE_ALLOWED_UNTIL` = 发版日 + 3 个月，发版前定稿；截止日后无票据 = 未激活（`LicenseStatus.authServiceUnavailable` 时提示服务不可用）。
- `ticketUnavailable` 只存在于服务端响应（事实）；`LicenseStatus.authServiceUnavailable` 是本地推断，两者不混用。
- 401 语义：**无票据视同已过期**；`无效的许可证`/`设备不匹配` 立即清除；`许可证已过期` 保留票据到期门槛；`Token已过期` 返回 `needsReactivation`。
- 客户端判断一律用票据载荷里的 `exp`，响应里的 `ticketExpiresAt` 仅用于展示/日志。

## Review Focus

- **服务端不可用/超时**（激活、心跳、换票）：正版用户不得被锁在激活页或主界面外；网络类失败一律保留本地状态。→ Task 4/5 测试。
- **票据文件缺失/损坏/半写**：必须自动恢复（启动心跳重签），不得弹激活页。→ Task 3/4 测试。
- **解绑/取消激活/换码后的残留票据**：状态必须立即失效，不得让旧 pro 票据多放行。→ Task 4 测试。
- **系统时钟回拨/冻结**：不得崩溃、不得延长离线容忍；时钟回拨自愈心跳必须保留。→ Task 3/4 测试。
- **tier 边界**：基础版 PRO（含手机远程下发）必须被拒且不打断循环；`clear-shared-gem-pool` 等内部管线动作不得误伤。→ Task 6 测试。

---

### Task 1: 服务端票据签名（TicketService）

**Files:**
- Create: `server-auth/services/TicketService.ts`
- Modify: `server-auth/config.ts`
- Modify: `server-auth/index.ts`（启动时调用 `initSigningKey()`，解析失败即进程退出）
- Test: `server-auth/services/TicketService.test.ts`

**Interfaces:**
- Consumes: `CONFIG`（新增 `LICENSE_TICKET_PRIVATE_KEY`、`LICENSE_TICKET_KID`、`LICENSE_TICKET_TTL_HOURS`）
- Produces:
  - `initSigningKey(privateKeyOverride?: string): void` —— `privateKeyOverride` 仅测试注入用；否则读 env。未配置时只警告并保持禁用；**已配置但解析失败抛错**
  - `isEnabled(): boolean`
  - `signTicket(input: { codeId: number; fingerprint: string; tier: 'basic' | 'pro'; expiresAt: number }, now?: number): { ticket: string; exp: number } | null`
  - `verifyTicketWithKey(ticket: string, publicKeyPem: string): { kid: string; codeId: number; fp: string; tier: 'basic' | 'pro'; iat: number; exp: number } | null`（仅测试/排查用；与客户端 `verifyTicket` 同名会混淆，故加后缀）

- [ ] **Step 1: 写失败测试** `server-auth/services/TicketService.test.ts`

用 `crypto.generateKeyPairSync('ed25519')` 生成测试密钥并注入 `process.env.LICENSE_TICKET_PRIVATE_KEY`（base64 单行 PEM），覆盖：

```ts
test('签/验往返且 fp 为指纹 hash 前 16 位', () => {
  const r = signTicket({ codeId: 7, fingerprint: 'dev-fp', tier: 'pro', expiresAt: Date.now() + 86400_000 }, 1_700_000_000_000)!;
  const p = verifyTicketWithKey(r.ticket, publicPem);
  expect(p!.codeId).toBe(7);
  expect(p!.tier).toBe('pro');
  expect(p!.fp).toBe(sha256Hex('dev-fp').slice(0, 16));
});
test('篡改 payload 任一段 → 验签失败', ...);          // 改 payload 中一个字符
test('exp 被钳到激活码到期时间', ...);                 // expiresAt 比 now+TTL 更早时取 expiresAt
test('未配置私钥 → isEnabled=false, signTicket 返回 null', ...);
test('配置了但解析失败 → initSigningKey 抛错', ...);
```

- [ ] **Step 2: 运行确认失败**：`npx jest server-auth/services/TicketService.test.ts --runInBand`，期望 "Cannot find module"。

- [ ] **Step 3: 实现** `server-auth/services/TicketService.ts` + `config.ts` 三个环境变量
  - 私钥读取顺序：`LICENSE_TICKET_PRIVATE_KEY`（base64 或 PEM 均可）→ 解析失败抛 `Error('LICENSE_TICKET_PRIVATE_KEY 解析失败: …')`。
  - `kid` 默认 `'k1'`；`TTL` 默认 `168`。
  - 签名：`payloadB64 = base64url(JSON.stringify(payload))`；`sig = crypto.sign(null, Buffer.from(payloadB64), privateKey).toString('base64url')`。

- [ ] **Step 4: 运行确认通过**：`npx jest server-auth/services/TicketService.test.ts --runInBand`。

- [ ] **Step 5: 启动接线并提交**
在 `server-auth/index.ts` 的启动段（与 `CONFIG` 使用处同层）调用 `initSigningKey()`；解析失败让进程以非零码退出（fail-fast）。

```bash
git add server-auth/services/TicketService.ts server-auth/services/TicketService.test.ts server-auth/config.ts server-auth/index.ts
git commit -m "feat(auth): Ed25519 票据签名服务与密钥配置"
```

---

### Task 2: activate / heartbeat 下发票据与 ticketUnavailable

**Files:**
- Modify: `server-auth/routes/auth.ts`
- Modify: `server-auth/services/HeartbeatService.ts`（`HeartbeatResult` 增加 `codeId`、`expiresAt`、`tier`；写入 `client_version`/`ticket_state`）
- Modify: `server-auth/services/AuthDatabase.ts`（沿用现有幂等 `ALTER TABLE` 模式给 `heartbeat_logs` 加两列可空 `client_version TEXT`、`ticket_state TEXT`）
- Test: `server-auth/routes/auth.ticket.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `signTicket` / `isEnabled`
- Produces:
  - activate 响应新增 `ticket?: string`、`ticketExpiresAt?: number`、`ticketUnavailable?: true`
  - heartbeat 响应新增同三个字段
  - `HeartbeatResult` 增加 `codeId?: number`、`expiresAt?: number`

- [ ] **Step 1: 写失败测试**（新建 `server-auth/routes/auth.ticket.test.ts`）

仓库没有引入 supertest，现有 route 测试都是测抽出的纯函数。因此本任务把"生成票据字段"抽成可导出的纯函数再测，路由只负责把结果展开进响应，不新增测试依赖：

```ts
// server-auth/routes/auth.ts 导出（供路由与测试共用）
export function buildTicketFields(
  fingerprint: string,
  code: { id: number; expires_at: number; tier?: string | null },
  now?: number,
): { ticket?: string; ticketExpiresAt?: number; ticketUnavailable?: true }
```

覆盖：
```ts
test('activate 成功且签发启用 → 返回 ticket 与 ticketExpiresAt', ...);
test('带 inviteCode 激活 → 票据 exp 等于事务后延长过的 expires_at（多 3 天）', ...);
test('签发未启用 → success 仍为 true，带 ticketUnavailable: true，无 ticket', ...);
test('heartbeat 成功 → 返回 ticket；未启用 → ticketUnavailable', ...);
test('heartbeat 请求带 clientVersion/ticketState → heartbeat_logs 对应列落值（老客户端为 NULL/unknown），响应不变', ...);
```

- [ ] **Step 2: 运行确认失败**：`npx jest server-auth/routes/auth.ticket.test.ts --runInBand`。

- [ ] **Step 3: 实现**
  - 新增并导出 `buildTicketFields(...)`：`isEnabled() === false` 或 `signTicket` 返回 null → `{ ticketUnavailable: true }`；否则返回 `{ ticket, ticketExpiresAt }`。
  - activate：在 `processInviteCode` 之后**重新** `SELECT expires_at FROM activation_codes WHERE code = ?`，把该行喂给 `buildTicketFields` 并展开进响应；其余字段不变。
  - heartbeat：`verifyAndHeartbeat` 结果里返回 `codeId`/`expiresAt`/`tier`，路由据此签发；失败同样标 `ticketUnavailable`，`success` 保持 `true`。
  - 日志/统计：`heartbeat_logs` 增加两列（幂等 ALTER，老库自动补），`verifyAndHeartbeat` 接收可选的 `clientVersion`/`ticketState` 并落库（缺省 `unknown`）；同时打一行 console 摘要。**不参与放行判断**。

- [ ] **Step 4: 运行通过**：`npx jest server-auth/routes/auth.ticket.test.ts server-auth/services/ActivationCodeService.test.ts --runInBand`。

- [ ] **Step 5: 提交**
```bash
git add server-auth/routes/auth.ts server-auth/services/HeartbeatService.ts server-auth/routes/auth.ticket.test.ts
git commit -m "feat(auth): 激活/心跳下发签名票据并按需标记 ticketUnavailable"
```

---

### Task 3: 客户端票据模块（验签 + 原子存储）

**Files:**
- Create: `core/license/ticketKeys.ts`
- Create: `core/license/ticket.ts`
- Test: `core/license/ticket.test.ts`

**Interfaces:**
- Produces：
  - `TICKET_KEYS: Array<{ kid: string; publicKeyPem: string }>`（当前只含 `k1`；Task 3 阶段先放占位 PEM，**由 Task 7 用 VPS 生成的公钥替换后提交**，替换前不得发版）
  - 测试用 `jest.mock('./ticketKeys', () => ({ TICKET_KEYS: [{ kid: 'k1', publicKeyPem: generatedPublicPem }] }))` 注入测试密钥，不往生产签名里加测试专用参数
  - `fingerprintHash(fingerprint: string): string`（`sha256` 前 16 位 hex）
  - `verifyTicket(ticket: string, fpHash: string, now: number): { ok: true; payload: TicketPayload } | { ok: false; reason: 'bad_format' | 'unknown_kid' | 'bad_sig' | 'fp_mismatch' | 'expired' }`
  - `readTicket(): { ticket: string; exp: number; kid: string } | null`
  - `writeTicket(ticket: string, exp: number, kid: string): void`（写 `<path>.tmp` 后 `renameSync`）
  - `clearTicket(): void`
  - `TICKET_PATH = join(homedir(), '.slg-automation', 'ticket.json')`

- [ ] **Step 1: 写失败测试** `core/license/ticket.test.ts`（用 `crypto.generateKeyPairSync('ed25519')` 造密钥，用 `os.tmpdir()` 覆写票据目录，避免污染真实 `~/.slg-automation`）

```ts
test('合法票据验签通过，返回 tier/exp', ...);
test('payload 被改一个字符 → bad_sig', ...);
test('未知 kid → unknown_kid；格式错 → bad_format', ...);
test('fp 不匹配 → fp_mismatch', ...);
test('now > exp → expired', ...);
test('writeTicket 后 readTicket 能读回；写入是原子替换（写入中途存在的旧文件不出现半写）', ...);
test('clearTicket 后 readTicket 返回 null', ...);
```

- [ ] **Step 2: 运行确认失败**：`npx jest core/license/ticket.test.ts --runInBand`。

- [ ] **Step 3: 实现** 两个文件；`verifyTicket` 顺序：前缀/分段 → `kid` 命中 → `crypto.verify(null, Buffer.from(payloadB64), pem, sig)` → `fp` → `exp > now`。

- [ ] **Step 4: 运行通过**：`npx jest core/license/ticket.test.ts --runInBand`。

- [ ] **Step 5: 提交**
```bash
git add core/license/ticket.ts core/license/ticketKeys.ts core/license/ticket.test.ts
git commit -m "feat(license): 客户端票据验签与原子存储"
```

---

### Task 4: LicenseService 三态判定与票据生命周期（离线部分）

**Files:**
- Modify: `core/license/LicenseService.ts`
- Modify: `core/license/LicenseStorage.ts`（`clearLicense` 同时调 `clearTicket`）
- Modify: `core/license/types.ts`（`LicenseStatus` 增加 `needsReactivation?: boolean`、`authServiceUnavailable?: boolean`）
- Test: `core/license/LicenseService.ticket.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `readTicket` / `verifyTicket` / `clearTicket` / `fingerprintHash`
- Produces:
  - `getStatus()` 语义按 spec §5.4 三态表；`LicenseStatus.tier` 来自票据载荷
  - `getStatusSync(): { activated: boolean; isExpired: boolean; isOffline: boolean; tier: 'basic' | 'pro' }` —— 同步读 `license.json` + 同步 `crypto.verify` 验票；**这是 Task 6 的 tier 数据源**，Task 6 不再另做缓存
  - `LEGACY_LICENSE_ALLOWED_UNTIL` 常量（ms，占位值 `Date.UTC(2027, 2, 1)`，发版前定稿）
  - `clearLicense()` / `deactivate()` / 解绑成功路径删除票据

- [ ] **Step 1: 写失败测试** `core/license/LicenseService.ticket.test.ts`（夹具直写 license.json/ticket.json；用临时 HOME）

覆盖（全部离线，不 mock fetch）：
```ts
test('只有 ticket.json、没有 license.json → activated:false（票据不能单独放行）', ...);
test('license 存在但记录指纹与当前不符 → 保留 fingerprintMismatch:true + storedFingerprint（防御性分支，仅构造场景）', ...);
test('有效票据 → activated:true，tier 取票据（即使本地 JSON 写的基本版）', ...);
test('票据过期 → activated:true + isOffline:true（不是未激活）', ...);
test('无票据且在允许期内 → 走旧逻辑，tier 取本地', ...);
test('无票据且超过截止日 → activated:false + authServiceUnavailable:true', ...);
test('deactivate() 后 ticket.json 被删除且 status 立即未激活', ...);
test('坏票据文件 → 被删除并按无票据处理，不误删 license.json', ...);
test('getStatusSync()：有效票据返回票据 tier（本地 JSON 写 basic 也返回 pro）；无票据且在允许期内返回本地 tier', ...);
test('时钟回拨场景：evaluateLicense 返回 clockRollback 时状态按回拨处理', ...);
```

- [ ] **Step 2: 运行确认失败**：`npx jest core/license/LicenseService.ticket.test.ts --runInBand`。

- [ ] **Step 3: 实现**
  - `getStatus()` 第一步：`loadLicense()` 为 null → `{ activated:false, isExpired:true }`（忽略票据）；`verifyFingerprint` 失败 → 保留现有 `fingerprintMismatch` 分支；之后才读票据。
  - 票据有效：`activated:true, tier: payload.tier`；票据过期：`activated:true, isOffline:true, tier: payload.tier`；无/坏票据：允许期内走现有 `evaluateLicense`，超过 `LEGACY_LICENSE_ALLOWED_UNTIL` → `activated:false, isExpired:true, authServiceUnavailable:true`。
  - `LicenseStorage.clearLicense()` 内追加 `clearTicket()`（幂等）。

- [ ] **Step 4: 运行通过**：`npx jest core/license/LicenseService.ticket.test.ts core/license/LicenseService.activate.test.ts core/license/LicenseService.heartbeat.test.ts core/license/LicenseService.clockRecovery.test.ts core/license/LicenseService.recovery.test.ts --runInBand`。

- [ ] **Step 5: 提交**
```bash
git add core/license/LicenseService.ts core/license/LicenseStorage.ts core/license/types.ts core/license/LicenseService.ticket.test.ts
git commit -m "feat(license): 票据三态判定与许可证生命周期同步清理"
```

---

### Task 5: 网络路径——换票、401 处理、启动自愈、基址回退

**Files:**
- Create: `core/version.ts`（复用 `server/index.ts` 的 package.json 定位逻辑，导出 `APP_VERSION`）
- Modify: `core/license/LicenseService.ts`
- Test: `core/license/LicenseService.network.test.ts`

**Interfaces:**
- Consumes: Task 3/4
- Produces:
  - `activate()`：响应成功后、写 license 前删旧票据；响应带 ticket 才写；`ticketUnavailable` 时按截止日规则返回失败
  - `heartbeat()`：请求体带 `{ fingerprint, clientVersion, ticketState }`；成功保存票据；401 按 spec 分支
  - `init()`：`license.json` 有 token 就无条件心跳一次
  - 基址解析与回退规则
  - `core/version.ts` 导出 `APP_VERSION: string`（开发态读 `../package.json`，打包后读 asar 根；两处路径都试，失败返回 `'0.0.0'`）

- [ ] **Step 1: 写失败测试** `core/license/LicenseService.network.test.ts`（mock 全局 `fetch`，记录调用 URL 与 body）

```ts
test('activate 成功带 ticket → 写 license 与 ticket；旧票据在写 license 前被替换', ...);
test('activate 请求失败（网络/400/401）→ 旧票据与 license 均未被删除', ...);
test('activate 返回 ticketUnavailable 且在截止日后 → 视为激活失败（不写 license）', ...);
test('heartbeat 请求体包含 clientVersion 与 ticketState', ...);
test('heartbeat 401「许可证已过期」且无票据 → 清除（无票据视同过期）', ...);
test('heartbeat 401「许可证已过期」且票据仍有效 → 保留到票据到期，并立即标 isExpired', ...);
test('heartbeat 401「无效的许可证」/「设备不匹配」→ 即使票据有效也立即清除（license + ticket）', ...);
test('heartbeat 401「Token已过期」→ 不清除，返回 needsReactivation', ...);
test('响应里的 ticketExpiresAt 被伪造也不影响判定（以载荷 exp 为准）', ...);
test('heartbeat 网络错误/5xx → 本地 license 与 ticket 都保留', ...);
test('init(): license.json 有 token、无票据 → 发一次心跳（截止日后仍发）', ...);
test('https 返回 404/非 JSON → 回退 http 并成功；返回 401 → 不回退', ...);
```

- [ ] **Step 2: 运行确认失败**：`npx jest core/license/LicenseService.network.test.ts --runInBand`。

- [ ] **Step 3: 实现**
  - `LICENSE_BASE_URL` 常量（默认 `https://slgbot.com/authsvc`，`process.env.AUTH_SERVER_URL` 仍可覆盖）；请求失败按 `shouldFallback(errOrResponse)` 判断。
  - 心跳体用 `APP_VERSION` 填 `clientVersion`；`ticketState` 由本地票据状态映射（ok/missing/invalid/expired）。
  - `init()` 条件改为"`loadLicenseSync()?.token` 存在"；现有 `clockRollback` 自愈心跳保留不动。
  - 401 按 spec §5.4 的表分类处理；`Token已过期` → `needsReactivation`；`许可证已过期` 时立即把状态标为 `isExpired`。

- [ ] **Step 4: 运行通过**：`npx jest core/license --runInBand`。

- [ ] **Step 5: 提交**
```bash
git add core/license/LicenseService.ts core/license/LicenseService.network.test.ts
git commit -m "feat(license): 心跳换票、401 分支、启动自愈与 HTTPS 回退规则"
```

---

### Task 6: 本地后端 tier 强制（含远程与前端包装层）

**Files:**
- Create: `core/license/actionTiers.ts`
- Modify: `server/services/TaskService.ts`
- Modify: `server/routes/tasks.ts`
- Modify: `server/services/RemoteContextService.ts`
- Modify: `web/src/home/useHomeLoop.ts:1085`
- Modify: `web/src/utils/loopGeneration.ts`（返回类型判别联合）
- Test: `core/license/actionTiers.test.ts`、`server/services/TaskService.tier.test.ts`、`web/src/utils/loopGeneration.test.ts`（如已有则扩展）

**Interfaces:**
- Produces:
  - `ACTION_TIER: Record<string, 'free' | 'pro'>`、`requiredTierFor(actionId: string): 'free' | 'pro'`
  - `class LicenseTierRequiredError extends Error { actionId: string }`
  - `TaskService.createTask` 在 PRO + 非 pro 时抛该错误
  - 路由映射 `403 { success:false, error:'LICENSE_TIER_REQUIRED', actionId, requiredTier:'pro' }`
  - 前端 `createTask` 包装返回 `{ success: true; task: Task } | { success: false; error?: string }`

- [ ] **Step 1: 写失败测试**
  - `core/license/actionTiers.test.ts`：快照测试，`import { RiseOfKingdomsPlugin } from '../../plugins/rok'`，断言 `plugin.actions.map(a => a.id).sort()` 等于 `Object.keys(ACTION_TIER).sort()`；并断言 7 个 PRO id 为 pro、`clear-shared-gem-pool`/`read-gem-count`/`quiz-master` 为 free。
  - `server/services/TaskService.tier.test.ts`：mock `licenseService.getStatusSync()` 返回 basic，`createTask(..., 'gem-gather')` 抛 `LicenseTierRequiredError`；`'clear-shared-gem-pool'` 正常创建；pro 时 `gem-gather` 正常。
  - `web/src/utils/loopGeneration.test.ts`：`guardedCreateTask` 遇到 `ApiError`（`status===403 && data?.error==='LICENSE_TIER_REQUIRED'`）返回 `{success:false, error}`，不抛（`ApiError` 在 `web/src/api/client.ts:3-13`，只有 `status`/`data`，没有 `code`）。

- [ ] **Step 2: 运行确认失败**：`npx jest core/license/actionTiers.test.ts server/services/TaskService.tier.test.ts --runInBand`。

- [ ] **Step 3: 实现**
  - `actionTiers.ts` 按 spec §5.5 列全 39 个 id 分类（PRO 7 个，其余 free），`requiredTierFor` 未命中返回 `'free'`。
  - `TaskService.createTask` 开头调用 `requiredTierFor(actionId)`，非 pro 时抛错。注意这是同步方法；tier 取自 `licenseService` 的同步快照（Task 4/5 已让 `getStatusSync` 能同步验签）。
  - 路由 try/catch 映射 403；远程 `startTask` catch 后返回 `{ success:false, error:'该功能需要 Pro 授权' }`。
  - 前端包装层：`loopGeneration.ts` 的 `guardedCreateTask` 泛型改为判别联合，catch `ApiError` 且 `status===403 && data?.error==='LICENSE_TIER_REQUIRED'` 时返回 `{success:false,error}`；`useHomeLoop.ts:1085` 的 `createTask` 类型同步。

- [ ] **Step 4: 运行通过**：`npx jest core/license/actionTiers.test.ts server/services/TaskService.tier.test.ts web/src/utils --runInBand`；并跑 `npx tsc --noEmit`。

- [ ] **Step 5: 提交**
```bash
git add core/license/actionTiers.ts core/license/actionTiers.test.ts server/services/TaskService.ts server/routes/tasks.ts server/services/RemoteContextService.ts web/src/utils/loopGeneration.ts web/src/home/useHomeLoop.ts
git commit -m "feat(tier): 按 action tier 在 TaskService 统一拦截 PRO 功能"
```

---

### Task 7: 部署（nginx + pm2 密钥注入 + 告警）

**Files:**
- Modify: `docs/VPS-运维指南.md`（新增"票据签名密钥管理"一节）
- 线上：`/etc/nginx/…` 的 `slgbot.com` 443 server 块；`/root/.slg-auth.env`

**Interfaces:**
- Consumes: Task 1/2 的服务端实现
- Produces: 可用的 `https://slgbot.com/authsvc/api/auth/*`

- [ ] **Step 1: 生成密钥并注入**（在 VPS 上）
```bash
openssl genpkey -algorithm ed25519 -out /root/.slg-ticket.pem
base64 -w0 /root/.slg-ticket.pem > /tmp/key.b64
printf 'LICENSE_TICKET_PRIVATE_KEY=%s\nLICENSE_TICKET_KID=k1\nLICENSE_TICKET_TTL_HOURS=168\n' "$(cat /tmp/key.b64)" >> /root/.slg-auth.env
rm -f /tmp/key.b64
chmod 600 /root/.slg-auth.env /root/.slg-ticket.pem
openssl pkey -in /root/.slg-ticket.pem -pubout   # 打印公钥 PEM，Step 1b 用
```
私钥文件另存离线备份（与 `.env` 分开）。

- [ ] **Step 1b: 公钥写回客户端并提交**（否则客户端验签必然失败）

把上一步打印的公钥 PEM 原样写入 `core/license/ticketKeys.ts` 的 `k1.publicKeyPem`（替换 Task 3 的占位值），**必须提交**——Task 8 的构建才会带上正确公钥。
```bash
grep -n "PLACEHOLDER" core/license/ticketKeys.ts   # 期望：无输出
git add core/license/ticketKeys.ts
git commit -m "chore(license): 写入票据签名公钥 k1"
```

- [ ] **Step 2: 部署服务端并重启**
```bash
scp server-auth/routes/auth.ts server-auth/services/TicketService.ts server-auth/services/HeartbeatService.ts server-auth/config.ts root@106.15.11.158:/root/server-auth/…
ssh root@106.15.11.158 "pm2 restart slg-auth && pm2 logs slg-auth --lines 50 | grep -i ticket"
```
期望：启动日志无 "解析失败"；`isEnabled=true`。

- [ ] **Step 3: nginx 变更（先备份）**
```bash
ssh root@106.15.11.158 "cp /etc/nginx/sites-enabled/slgbot.com /root/slgbot.com.bak.$(date +%s)"
```
加入 spec §5.6 的 `location /authsvc/api/`（`proxy_pass http://127.0.0.1:3456/api/`、`client_max_body_size 8m`）与 `location = /authsvc/health`，然后：
```bash
ssh root@106.15.11.158 "nginx -t && systemctl reload nginx"
curl -sS https://slgbot.com/authsvc/health
```
期望：`{"status":"ok"}`。

- [ ] **Step 4: 验证票据链路（用测试码，不消耗业务码）**
```bash
curl -sS -X POST https://slgbot.com/authsvc/api/auth/activate -H 'Content-Type: application/json' \
  -d '{"code":"<测试码>","fingerprint":"<测试指纹>"}' | tee /tmp/act.json
```
期望：响应含 `ticket`、`ticketExpiresAt`；把 `ticket` 的第一段 base64url 解成 JSON，确认 `kid=k1`、`exp` 不晚于激活码到期。

- [ ] **Step 5: 验证老客户端不受影响**
用 1.3.7 安装包对同一测试码走激活 + 心跳（或直接 `curl http://106.15.11.158:3456/api/auth/heartbeat` 带旧 token），期望仍 200。

- [ ] **Step 6: 更新运维文档并提交**
把密钥生成/注入/轮换/备份、nginx 片段、回滚（删 location、恢复备份）写入 `docs/VPS-运维指南.md`。
```bash
git add docs/VPS-运维指南.md
git commit -m "docs(ops): 票据签名密钥管理与 /authsvc 反代"
```

---

### Task 8: 灰度与验收

**Files:**
- Modify: `docs/superpowers/specs/2026-11-29-license-hardening-design.md`（如灰度中口径有变，回写）
- 产出：群里灰度名单、发布检查单

- [ ] **Step 1: 构建并小范围发布**（按现有发版流程升版本号）
```bash
npm run electron:build:win
node scripts/publish-release.mjs --dry-run
node scripts/publish-release.mjs
```
只先发给群内 20～50 人（不放开自动更新）。

- [ ] **Step 2: 观察三个数**（服务端心跳日志）
- `clientVersion ≥ 1.3.8` 且 `ticketState='ok'` 占比 > 99%
- `missing` 占比（应随迁移下降）
- `invalid`/`expired` 占比（不应持续上升）

- [ ] **Step 3: 真机演练清单**（逐条勾）
- [ ] 全新激活 → 有票据 → 重启仍激活
- [ ] 1.3.7 升级 → 静默换票，无激活页
- [ ] 删 `ticket.json` → 重启自动恢复
- [ ] 解绑/取消激活 → 立即回激活页且票据被删
- [ ] 截止日后授权服务不可用（临时移除私钥）→ 提示"暂不可用"，无激活循环；恢复后重试成功
- [ ] 断网 6 天可用 / 8 天提示离线超限
- [ ] 回拨系统时间 → 不延长
- [ ] 基础版 UI 上锁；绕过 UI 调 API 返回 403 且循环不断
- [ ] 手机远程下发 PRO → 可读错误、不落任务
- [ ] 答题带图请求经 `/authsvc` 不 413

- [ ] **Step 4: 全量放开**
三项指标达标 + 演练全绿后，放开自动更新；同步把 `LEGACY_LICENSE_ALLOWED_UNTIL` 的最终日期写死在代码并记录到发布检查单。

- [ ] **Step 5: 提交**
```bash
git add docs/ package.json package-lock.json
git commit -m "chore(release): 授权加固一灰度与发布检查单"
```
