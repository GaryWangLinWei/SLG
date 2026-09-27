# 全员延期管理接口（extend-all）设计

日期：2026-09-27
状态：已确认

## 背景

需要对全体用户做一次性补偿：每人激活码有效期统一 +7 天。剩余 3 天的变 10 天；已过期的从现在起重新获得 7 天有效期。过期过久的僵尸设备不参与。

## 方案

在 `server-auth` 新增管理接口 `POST /api/admin/extend-all`，与 `routes/admin.ts` 现有管理接口同风格（admin key 鉴权，key 从 `/root/.slg-auth.env` 读取）。

请求 body：

```json
{ "days": 7, "idleDays": 30 }
```

- `days`：延长天数（本次传 7）
- `idleDays`：僵尸判定阈值天数（本次传 30）

## 筛选范围

遍历所有已绑定的激活码（有 `device_bindings` 记录的），取每个码的
`max(expires_at, last_heartbeat_at)`：

- 距今 ≤ `idleDays` 天 → 视为活跃用户，参与延期
- 距今 > `idleDays` 天 → 僵尸设备，跳过

未绑定任何设备的未用码不动。试用码（type=trial）绑定的设备同样享受。

## 延期计算

```
new_expires_at = max(now, expires_at) + days * 86400000
```

- 未过期：在剩余时长上叠加（3 天 → 10 天）
- 已过期：从当前时间起算（→ 7 天）

一码一机，无多设备分摊问题。不改码的 `status`、`duration_days`。

## 执行与安全

- 单个事务内批量 UPDATE `activation_codes.expires_at`
- 响应返回 `{ total, extended, skipped }` 及受影响码明细（code、旧/新到期时间）
- 幂等策略：不做硬性防重跑拦截，仅服务端日志记录本次操作参数与结果；重复调用会再次 +7 天，由操作者自行控制（一次性 curl 操作，风险可接受）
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
