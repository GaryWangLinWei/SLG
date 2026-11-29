# 授权加固（一）：信任锚上云

日期：2026-11-29
状态：待审批

## 1. 意图与背景

1.3.7 发布后，出现有人在新用户群里私聊推荐"破解版/已开源版"的情况，卖法包括按号断用和连"后端"打包转售，并宣称可随时跟进更新。排查现有授权链路，结论是**授权完全由客户端自证**：

- `core/license/LicenseService.ts:11` 的授权服务地址是 `http://106.15.11.158:3456`，明文 HTTP，且可被 `AUTH_SERVER_URL` 环境变量覆盖；服务端响应没有任何签名。起一个假授权服务即可无限激活。
- `core/license/LicenseStorage.ts:13-27` 的 `license.json` 用 `scrypt(本机指纹, 硬编码盐)` 做 AES-GCM，密钥完全可在客户端推导；照着算法加密一份 `tier:"pro", expiresAt:2099` 即可伪造。
- `server/middleware/licenseGuard.ts` 只校验"已激活/未过期/未超离线宽限"，**完全不校验 tier**；`tier` 只在前端 `isHomeLoop.ts:277-279` 的 `isFeatureLocked` 里当 UI 锁用。基础版可以直接跑全部 PRO 功能。
- `tsc` 产物未混淆、注释保留，`templates/models/traineddata` 通过 extraResources 明文随包分发，所以"解包改包"也几乎零成本。

没有拿到破解样本，按最坏情况（对方可能已解包读源码、甚至能重建构建）设计。本方案**不承诺阻止**有源码的人，目标是：

- 堵死最便宜的四条路：改地址指向假服务器、伪造 `license.json`、基础版白嫖 PRO、伪造授权在旧格式截止日后失效；
- 为后续两条路线（客户端硬化、能力上云）建立"服务端才是信任锚"的基础。

> 关于"破解版停在旧版本"：本方案的旧格式截止日只对 ≥1.3.8 生效，改过的旧构建永远不会执行它。**本轮不承诺解决这个问题**，服务端最低版本门槛属于后续版本，且对自建后端的破解版同样无效。

## 2. 目标 / 非目标 / 反目标

### 目标

- **G1** 授权票据由服务端 Ed25519 私钥签名，客户端只持公钥；伪造文件无法通过校验。
- **G2** 授权接口走 HTTPS（复用官网 `slgbot.com` 路径反代），保留 http 兼容一个版本。
- **G3** 本地后端按 `tier` 强制 PRO 功能，前端锁仅作 UX。
- **G4** 存量正版用户零操作迁移：用现有 JWT 静默换取签名票据，不重新激活、不丢授权。
- **G5** 可观测：票据签发量、校验失败原因、仍在使用旧格式的客户端占比。

### 非目标（本方案不做）

- 混淆 / V8 字节码 / 代码签名 / asar 完整性校验（路线二）。
- 模板、ONNX 模型等资产按授权加密下发、资产水印（路线三）。
- 证书固定（pinning）、反调试。
- 反制手段（封禁、律师函）——运营侧另行推进。

### 反目标（即使技术达标也算失败）

- 因改造导致正版用户无法激活、被锁、或客服量暴涨。
- 服务端故障时把在线正版用户踢下线。
- 破坏 1.2.7～1.3.7 老版本与服务端的兼容。

## 3. 约束

- 客户端（Electron 42 / Node 22）与本地 Koa 后端打包在同一个 exe；授权服务 `server-auth/` 独立部署（docker-compose，端口 3456，宿主机 `106.15.11.158`）。
- 官网 `slgbot.com` 与授权服务同机，nginx/1.18.0 已提供 HTTPS（证书有效）。子域名/证书/备案都不需要新增。
- 现有 `license.json`（AES-GCM）保存着服务端签发的 JWT（`HeartbeatService.generateToken`，有效期 1 年），是迁移的唯一凭据。
- 老客户端（≤1.3.7）写死 `http://106.15.11.158:3456`，服务端必须继续提供该入口。
- 现有离线宽限 12 小时（`LicenseService.GRACE_PERIOD`）；客户端已有防时钟回拨的 `core/license/clockTrust.ts`。
- 离线策略（本方案定为）：**持有效票据的用户，离线容忍 = 票据有效期（≤7 天）；无票据的旧格式用户维持现状 12 小时**。票据到期后报"离线超限"，不报"未激活"。
- `server-auth` 依赖 `jsonwebtoken`，该库不支持 EdDSA；为避免引入新依赖，票据签名直接用 `node:crypto` 的 Ed25519 原语。
- 游戏本身需要联网，客户机不会长期离线，"定期联网校验"的业务代价很低。

## 4. 方案比较与选定

### 4.1 传输层

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| 官网路径反代 `https://slgbot.com/authsvc/` | **选定** | 同机、已有证书、零新增域名/备案；配置量最小 |
| 独立子域名 `auth.slgbot.com` | 未选 | 功能等价，多一条 DNS + 证书条目，收益只是隔离 |
| 不做 HTTPS，仅靠响应签名 | 未选（降级备选） | 签名能防伪造，但激活码/JWT 在明文链路上可被嗅探、可被劫持 |

证书固定（pinning）本版不做：官网证书续期/配置失误会把所有正版用户锁在门外，代价大于收益。

### 4.2 票据格式

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| 自定义 compact：`v1.<payload_b64url>.<sig_b64url>`，Ed25519 | **选定** | 零新依赖、客户端与服务端都能用 `node:crypto` 直接实现 |
| JWT EdDSA | 未选 | `jsonwebtoken` 不支持 EdDSA，需要引入 `jose` |
| RSA-2048 | 未选 | 公钥大、签发慢，对等安全强度下无优势 |

### 4.3 强制层级

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| 本地后端按 action 强制 tier（票据里的 tier） | **选定** | 一个拦截点覆盖 UI、远程、脚本直调三种入口 |
| 只在服务端强制 | 不可行 | 动作在本地执行，云端看不到任务参数 |
| 只加强前端锁 | 不够 | 前端是明文 JS，改一行即绕过 |

## 5. 详细设计

### 5.1 票据格式与载荷

```
ticket = "v1." + base64url(payloadJson) + "." + base64url(ed25519_sig)
签名对象 = UTF-8 编码的 base64url(payloadJson) 字符串（不含前缀与签名段）
```

payload 字段：

| 字段 | 含义 |
| --- | --- |
| `v` | 载荷版本，当前 1 |
| `kid` | 签名密钥 id，用于轮换 |
| `codeId` | 激活码行 id（仅排查用，客户端不据此放行） |
| `fp` | `sha256(本地指纹)` 的前 16 位 hex，绑定设备 |
| `tier` | `basic` / `pro`，客户端以它为准 |
| `iat` / `exp` | 签发时间 / 过期时间（ms）；`exp = min(iat + TTL, 激活码 expires_at)`，TTL 默认 7 天。**不得越过订阅到期时间**，否则会多出最多 7 天免费尾巴 |
| `snow` | 服务端签发时刻（ms），用于客户端可信时间锚 |

客户端校验顺序：格式前缀 → 公钥按 `kid` 命中 → 验签 → `fp` 等于本地指纹 hash → `exp > trustedNow`（trustedNow 复用 `clockTrust` 的服务端时间锚与单调时钟防回拨）。任一失败即视为无票据。

### 5.2 密钥管理

- 服务端环境变量：
  - `LICENSE_TICKET_PRIVATE_KEY`：Ed25519 私钥 PEM（base64 单行，注入 docker-compose/.env，**不入库**）；
  - `LICENSE_TICKET_KID`：当前签名密钥 id，默认 `k1`；
  - `LICENSE_TICKET_TTL_HOURS`：默认 168（7 天）。
- 客户端 `core/license/ticketKeys.ts` 内置公钥表 `[{ kid: 'k1', publicKeyPem }]`，支持多把（轮换用）。
- 轮换流程：客户端先发一版"同时认旧+新公钥"的版本 → 服务端切换 `KID` 与私钥 → 老客户端随版本自然淘汰后再删旧公钥。
- 私钥丢失 = 无法签发新票据（正版用户票据最多 7 天后陆续失效）；因此私钥需离线备份，备份方式由实现者按运维规范落文档。
- 私钥泄露 = 攻击者可自签票据；一旦确认泄露，立即轮换并缩短 TTL。

### 5.3 服务端接口（`server-auth/`）

新增 `services/TicketService.ts`：加载私钥、`signTicket({ codeId, fingerprint, tier, ttlMs, kid })`、`verifyTicket()`（仅测试用）、`isEnabled()`（未配置私钥时返回 false）。

`routes/auth.ts` 改动（全部向后兼容，老客户端忽略新增字段）：

- `POST /api/auth/activate`：响应增加 `ticket`、`ticketExpiresAt`（签发失败时省略字段并记错误日志，激活本身仍成功）。
- `POST /api/auth/heartbeat`：同上。
- 新增 `POST /api/auth/ticket`：鉴权与 heartbeat 完全一致（`Bearer JWT` + `fingerprint`），只回 `{ success, ticket, ticketExpiresAt, serverNow, tier }`；供客户端在启动时静默换票、以及票据临近过期时刷新。
- `preview` / `unbind` / admin 路由不变。
- 校验条件不变：码存在、`status='used'`、未过期、设备绑定匹配（`HeartbeatService.verifyAndHeartbeat` 的现有逻辑直接复用）。
- **票据签发失败的语义**：只要激活码本身有效，激活/心跳仍返回成功（老字段不变），只是不带 `ticket`。客户端据此继续用旧授权，不会因为签发故障被踢下线。

配置（`server-auth/config.ts`）：新增上述三个环境变量的读取与默认值；未配置私钥时打印醒目警告。

### 5.4 客户端校验与迁移（`core/license/`）

- `types.ts`：`StoredLicenseData` 增加 `ticket?: string`、`ticketExpiresAt?: number`、`ticketKid?: string`。
- 新增 `ticket.ts`：`verifyTicket(ticket, ownFingerprintHash)` → `{ ok, tier, exp, reason }`。
- `LicenseService.getStatus()` 按**三态**处理（这是本方案的关键裁决，避免"一次网络抖动锁死正版用户"）：

| 本地状态 | 判定 | tier 来源 | 是否触发换票 |
| --- | --- | --- | --- |
| 票据存在且验签通过、`exp > trustedNow` | `activated: true`，`isOffline: false` | 票据载荷 | 距过期 < 24h 时刷新 |
| 票据存在、验签通过、`exp ≤ trustedNow` | `activated: true`，**`isOffline: true`（离线超限）** | 票据载荷（过期后仍知道 tier，UI 不上锁） | 是 |
| 无票据，或票据验签失败（坏签名/fp 不符/格式错/文件被截断） | 处于旧格式允许期 → 走现有指纹+有效期逻辑（**不改进程内已有的 activated 判定、不清空许可证**）；超过允许期 → `activated: false` | 旧格式允许期内取本地 `tier`（fail-open，过渡期代价）；超过允许期不适用 | 是（后台静默换票） |

- 把"票据验签失败"与"无票据"同处理，是为了容忍磁盘损坏/半写文件；过渡期内的安全性等同于现状，截止日后伪造/篡改一律失效。
- `activate()` / `heartbeat()`：响应带票据就保存；`heartbeat` 网络失败**不得清票据**。
- **401 处理规则（覆盖现有风险）**：现有 `heartbeat()` 在 401 时调 `clearLicense()`（`LicenseService.ts:249-252`），改造后只在"服务端明确返回许可证无效（`无效的许可证`/`许可证已过期`/`设备不匹配`）**且**本地票据也已过期"时清除；网络错误、5xx、超时、票据签发故障一律保留本地状态。新端点 `/api/auth/ticket` 的失败绝不触发清除。
- 同步路径（停止回调等）：`getStatusSync()` 读内存中"最后一次异步验签结果"的缓存快照（`{ tier, exp }`），按可信时间判断 `exp`；缓存为空则按旧格式逻辑处理。缓存由每次异步 `getStatus()` / 心跳刷新。
- 地址解析（**授权、题库/豆包中转、远程控制三份基址要拆开，不要共用一个常量**）：
  - `LICENSE_BASE_URL`（`core/license/`、`quizMaster`、`DoubaoRelayClient`）：默认 `https://slgbot.com/authsvc`，优先 HTTPS，网络层失败回退 `http://106.15.11.158:3456`（仅本版）；
  - `REMOTE_BASE_URL`（`electron/main.ts` 的 WS 地址、`server/routes/remote.ts` 的密码接口）：**保持现状 `http://106.15.11.158:3456`**，本版不动。远程 WS 若走 HTTPS 需要 nginx 补 `Upgrade/Connection` 并且放宽 `proxy_read_timeout`，属于独立改动，且明文通道的安全影响已记入 §5.11。
  - 环境变量覆盖保留（有签名后，指向假服务器不再能签发有效票据）。

### 5.5 本地后端 tier 强制（`server/`）

新增共享映射 `core/license/actionTiers.ts`：`ACTION_TIER: Record<string, 'free' | 'pro'>`。

PRO（与前端 `PRO_FEATURES` 一一对应）：

```
gem-gather, gem-gather-focus, share-gem, gather-shared-gem,
join-rally, attack-barbarian, switch-account
```

FREE（**必须保持 free**，否则会打断基础版的空跑循环）：

```
clear-shared-gem-pool, collect-shared-gem-coords, read-gem-count,
read-queue-overview, collect-resources, upgrade-buildings, gather-resources,
research-tech, research-tech-queue, train-troops, help-teammates,
claim-alliance-territory, claim-tavern-chest, buy-station-goods,
donate-alliance-tech, aid-alliance-resources, explore, cave-explore,
produce-equip-material, reset-cave-explore, send-world-chat, rally-fort,
rally-fort-spiral, collect-wounded, silk-road-check, check-attack,
auto-shield, recall-all-troops, quiz-master, launch-game, kill-game,
check-game-running, detect-barbarian, solve-captcha, ensure-bottom-bar, …
```

> 说明：`clear-shared-gem-pool` 在每次"开始运行"时无条件创建（`useHomeLoop.startAllImpl`），`read-gem-count`/`read-queue-overview` 被多个循环共用，因此按"入口动作锁能力、内部管线放行"的原则处理。未列入表的 action 一律视为 `free`，避免误伤。

拦截点（**收口在 `TaskService.createTask`**，它同时被 HTTP 路由和远程 WS 调用）：

- 远程入口 `server/services/RemoteContextService.ts:97` 直接调 `taskService.createTask`，**不经过** `server/routes/tasks.ts`；只按文档在路由层加校验会漏掉手机远程下发的 PRO 动作。因此校验放在 `TaskService.createTask` 内（它目前是同步方法，用 `licenseService` 的同步缓存快照判断 tier，见 §5.4）。
- `POST /api/tasks` 创建时把 `LICENSE_TIER_REQUIRED` 映射为 `403 { success:false, error:'LICENSE_TIER_REQUIRED', actionId, requiredTier:'pro' }`；`POST /api/tasks/:id/run` 再判一次（防"先创建、后降级"）。
- 远程 WS 入口捕获同一错误，按远程协议回一条可读错误（"该功能需要 Pro 授权"），不创建任务。
- 前端：`server/routes/tasks.ts` 的 403 会让 `web/src/api/client.ts` 抛 `ApiError`，而 `guardedCreateTask` 不吞错。需要在首页调度里捕获 `LICENSE_TIER_REQUIRED`：记一条日志、跳过该动作，**不要让它打断整轮循环**；UI 仍由 `isFeatureLocked` 提前上锁。
- `GET`、`stop-by-account`、`/api/logs`、`/api/license` 不拦。
- 前端：`isPro` 继续读 `/api/license/status` 的 `status.tier`，该字段改由票据载荷提供；UI 锁行为不变，只是不再可信。

### 5.6 HTTPS 反代（nginx）

在 `slgbot.com` 现有 443 server 块内新增：

```nginx
location /authsvc/ {
    proxy_pass http://127.0.0.1:3456/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
    client_max_body_size 1m;
}
```

- 客户端调用 `https://slgbot.com/authsvc/api/auth/*`，nginx 去掉 `/authsvc/` 前缀转发到 3456。
- 该 location 只服务授权与题库/豆包中转这类短请求；**远程控制 WS 本版不迁移**（见 §5.4 的 `REMOTE_BASE_URL`），所以不需要 `Upgrade`/长超时配置。
- `3456:3456` 的 docker 端口映射保持不变，供老客户端直连与远程 WS 使用。
- 可选：加 `limit_req` 限制 `/authsvc/api/auth/activate` 的暴力尝试；具体参数留给实现者按现有 nginx 配置风格定。

### 5.7 灰度、旧格式下线与回滚

上线顺序（每步验证后再进行下一步）：

1. **服务端**：部署票据签发（不强制）。验证：老客户端（1.3.7）激活/心跳正常；新接口 `/authsvc` 前先在本机 curl 通。
2. **nginx**：加 `location`，`curl https://slgbot.com/authsvc/health` 验证（`server-auth` 的探活路由挂在 `/health`，不是 `/api/health`）。
3. **客户端 1.3.8**：先小范围（群内 20～50 人）验证迁移；观察"票据校验失败率""无票据心跳占比"。
4. **全量**：确认无投诉后放开自动更新。

旧格式（无票据）允许期：客户端内置 `LEGACY_LICENSE_ALLOWED_UNTIL`，取值为**发版日 + 3 个月**（示例：若 2026-12 发版，则 2027-03-01；文档旧稿写成 2026-03-01 是笔误）。到期后：无票据或验签失败 → 视为未激活，引导重新激活（正版用户此时早已静默换票；受影响的是伪造授权）。

回滚手段（**允许期过后不再提供"服务端关掉签发"这种回滚**——那会让所有客户端在 7 天内陆续失效）：

- 客户端：票据验签失败但未到旧格式截止日 → 回退旧逻辑（不清许可证）。
- 服务端：继续签发；若签发逻辑出问题，优先修服务端，不关开关。
- nginx：删掉 `location` 即回到 http 直连（客户端本版有 http 回退）。
- 私钥丢失：现有票据最多还能撑 7 天，必须在 7 天内发出携带新公钥的客户端版本（因此私钥必须离线备份，这是运维硬要求）。

### 5.8 观测

- 服务端：每次签发/拒绝记一行结构化日志（`codeId`、`kid`、`reason`、`ip`）；按天统计"无票据的 heartbeat 次数"用于判断老客户端占比。
- 客户端：票据校验失败时记录原因（`bad_sig` / `expired` / `fp_mismatch` / `no_ticket`），随任务日志输出；不上报外网。
- 迁移成功率 = 票据心跳 /（票据心跳 + 无票据心跳）。

### 5.9 测试

服务端（`server-auth/`，jest）：

- 签/验往返；篡改 payload 任一段 → 验签失败；`exp` 过期 → 失败；未知 `kid` → 失败。
- 密钥轮换：旧 kid 票据在保留期内仍通过。
- 路由：activate/heartbeat 响应带 ticket；未配置私钥时不带但激活成功。

客户端（`core/license/`，jest）：

- `verifyTicket`：正常、篡改、过期、fp 不匹配、未知 kid。
- 迁移：旧格式 + 服务端返回 ticket → 保存；服务端不可达 → 继续用旧授权（宽限内）；换票失败不清文件。
- `tier` 来自票据而非本地 JSON。
- 时钟回拨场景复用现有 `clockTrust` 测试夹具。

本地后端（`server/`，jest）：

- `POST /api/tasks` 基础版创建 `gem-gather` → 403；`pro` → 创建成功；`free` action 基础版可创建。
- `clear-shared-gem-pool` 等内部动作在基础版下不被拦。

真机演练清单：

- 全新设备激活 → 拿到票据 → 重启后仍激活。
- 从 1.3.7 升级 → 首次启动自动换票，用户无感。
- 断网 6 天仍可用（持票用户离线容忍 = 票据有效期）；断网 8 天 → 提示"离线超限"（不是"未激活"），联网后自动恢复。
- 订阅到期：票据 `exp` 被钳到到期时间，不会多出免费尾巴。
- 手动改系统时间回拨 → 不能延长票据。
- 把 `AUTH_SERVER_URL` 指向自建假服务 → 票据验签失败（截止日后直接未激活）。
- 心跳接口返 401/5xx/超时 → 本地许可证与票据都保留，用户不掉线。
- 手机远程下发 PRO 动作（基础版）→ 收到的是一条可读的"需要 Pro 授权"错误，不创建任务。
- 基础版首页勾选 PRO 功能 → 前端上锁；即使绕过 UI，创建任务返回 403 且首页循环不断。

### 5.10 兼容矩阵

| 客户端版本 | 授权入口 | 服务端行为 |
| --- | --- | --- |
| ≤1.2.7 | 写死 OSS 更新 + http 授权 | 不受影响（需保留 http 入口） |
| 1.3.0～1.3.7 | http 授权，无票据字段 | 不受影响（响应新增字段被忽略） |
| ≥1.3.8 | https 优先、失败回退 http | 返回票据；客户端验签 |

### 5.11 风险与未覆盖

- **不能阻止有源码者**：对方可删掉验签逻辑。本方案的收益是"堵住便宜路径 + 为路线二/三提供信任基础"，不承诺零破解。
- 私钥管理是本方案的单点风险（丢失=全体票据陆续失效，泄露=可自签）。需离线备份与轮换预案；丢失后只有 7 天窗口发新版本。
- **远程控制通道本版仍是明文 http**（WS + 密码接口走 IP 直连）：远程会话明文可被同网络嗅探。它不在本方案的授权范围内，但作为已知风险记录；后续可单独迁移到 HTTPS/WSS。
- 官网 nginx 的任何改动都可能影响官网本身，需在低峰期变更并保留旧配置备份。
- 本方案不含代码签名与完整性校验：用户仍可拿到未签名的改包（路线二解决）。

## 6. 工作量

| 部分 | 估时（单人） |
| --- | --- |
| 服务端票据 + 接口 + 单测 | 2～3 天 |
| 客户端验签 + 迁移 + 单测 | 3～4 天 |
| 本地后端 tier 强制 + 单测 | 1 天 |
| nginx + 部署 + 演练 | 0.5～1 天 |
| 灰度观察 | 3～7 天（并行） |

合计约 1.5～2 周开发 + 1 周灰度。

## 7. 留给实现者的决定

- payload 字段命名、错误码字符串的具体拼写。
- 票据 TTL 的最终取值（7 天为默认，可按客服数据调整）。
- `LEGACY_LICENSE_ALLOWED_UNTIL` 的确切日期（按"发版日 + 3 个月"在发版前定稿）。
- nginx `limit_req` 参数、服务端签发日志的落地形式（文件日志 or 新表）。
- 私钥备份的具体运维流程（由运维规范决定）。
- 客户端 HTTPS→http 回退的判定细节（哪些网络错误算"可回退"，哪些算"服务端明确拒绝"不得回退）。
- `getStatusSync()` 缓存快照的更新时机与失效策略（跟随每次异步 `getStatus`/心跳即可，具体粒度由实现者定）。

## 8. 审阅记录（builder check）

设计稿经过一次独立审阅，提出的 6 个问题及裁决：

| 问题 | 裁决 |
| --- | --- |
| 持票用户离线超限用 12h 还是票据 TTL（两处描述矛盾） | 定为票据有效期（≤7 天），旧格式用户维持 12h；§3/§5.4/§5.9 已统一 |
| 无票据/验签失败时 tier 取哪份（fail-open 还是 fail-closed） | 旧格式允许期内 fail-open（取本地 tier，等同现状）；票据篡改/损坏按"无票据"处理；截止日后一律失效 |
| "服务端关掉票据签发"作为回滚，在截止日后会让全量用户 7 天内失效 | 该回滚手段作废；截止日后只能靠继续签发 + 修复；私钥丢失按 7 天窗口处理 |
| 心跳 401 会 `clearLicense()`，可能全量掉线；订阅到期会多出免费尾巴 | 只在"服务端明确判定无效 + 本地票据已过期"时清除；票据 `exp` 钳到激活码到期时间 |
| 远程 WS 直接调 `TaskService.createTask`，路由层拦截会漏；授权基址有三份副本，nginx 方案不支持 WS | tier 校验收口到 `TaskService.createTask`；拆 `LICENSE_BASE_URL` / `REMOTE_BASE_URL`，远程本版不迁 HTTPS |
| "堵死破解版停在旧版本"与"不破坏老版本兼容"冲突 | 本轮明确不做版本门槛，目标改为"伪造授权在截止日后失效" |
| 旧格式截止日示例日期早于文档日期 | 笔误，改为"发版日 + 3 个月" |

