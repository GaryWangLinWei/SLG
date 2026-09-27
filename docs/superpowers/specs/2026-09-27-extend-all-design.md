# 全员延期管理接口（extend-all）设计

日期：2026-09-27
状态：已确认（含评审修订）

## 背景

需要对全体用户做一次性补偿：每人激活码有效期统一 +7 天。剩余 3 天的变 10 天；已过期的从现在起重新获得 7 天有效期。过期过久的僵尸设备不参与。

## 方案

在 `server-auth` 新增管理接口 `POST /api/admin/extend-all`，与 `routes/admin.ts` 现有管理接口同风格（admin key 鉴权，key 从 `/root/.slg-auth.env` 读取）。

请求 body：

```json
{ "days": 7, "idleDays": 30, "dryRun": true }
```

- `days`：延长天数，1–365
- `idleDays`：僵尸判定阈值天数，1–3650
- `dryRun`：true 时只 SELECT 返回受影响明细，不写库。正式执行前先 dryRun 核对，作为执行前核对环节（不做硬性防重跑拦截）

参数校验：`days`/`idleDays` 超出范围或缺失、`dryRun` 非布尔时返回 400。

## 筛选范围

遍历 `status = 'used'` 且有 `device_bindings` 记录的激活码。每个码取活跃时间：

```
activeAt = COALESCE(b.last_heartbeat_at, ac.expires_at)
```

（`last_heartbeat_at` 可空——绑定后从未成功心跳的设备回退到到期时间。）

- `now - activeAt <= idleDays * 86400000`（恰好等于阈值算活跃，`<=`）→ 参与延期
- 超过阈值 → 僵尸设备，跳过

排除范围：

- `status = 'revoked'` 的码：即使仍有 device_bindings（revokeCode 不删绑定行），也绝不延期，防止封禁码被"复活"
- 未绑定设备的未用码：不动
- 解绑冷却中的用户：`device_bindings` 行已删、无绑定记录，本次不补（口径：当前绑定的设备才算在用用户）
- 试用码（type=trial）绑定设备：一并延期（已确认）

## 延期计算

```
new_expires_at = max(now, expires_at) + days * 86400000
```

- 未过期：在剩余时长上叠加（3 天 → 10 天）
- 已过期：从当前时间起算（→ 7 天）

一码一机（唯一索引保证），无多设备分摊问题。不改码的 `status`、`duration_days`。

## 执行与安全

- 单个事务内批量 UPDATE `activation_codes.expires_at`
- dryRun 与正式执行返回相同结构：`{ total, extended, skipped, details: [{ code, oldExpiresAt, newExpiresAt }] }`，dryRun 时 `newExpiresAt` 为将要写入的值
- 服务端日志记录每次调用的参数（含 dryRun 标记）与结果摘要
- 鉴权与现有 admin 路由一致

## 部署

scp 修改后的 `services/ActivationCodeService.ts`（或新增服务文件）与 `routes/admin.ts` 到 VPS → `pm2 restart slg-auth`。

## 测试

`server-auth/services/ActivationCodeService.test.ts` 补用例：

1. 未过期码：剩余 3 天 → 10 天
2. 已过期码（≤30 天）：→ now + 7 天
3. 过期超 30 天的僵尸码：跳过
4. 未绑定设备的未用码：不动
5. 试用码绑定设备：正常延期
6. revoked 码带绑定记录：跳过，不写入新到期时间
7. `last_heartbeat_at` 为 NULL 的绑定：按 `expires_at` 判活跃
8. 活跃时间恰好等于 idleDays 阈值：算活跃，参与延期
