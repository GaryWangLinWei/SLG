# 授权加固（一）：信任锚上云

日期：2026-11-29
状态：待审批

## 1. 意图与背景

1.3.7 发布后，出现有人在新用户群里私聊推荐"破解版/已开源版"的情况，卖法包括按号断用和连"后端"打包转售，并宣称可随时跟进更新。排查现有授权链路，结论是**授权完全由客户端自证**：

- `core/license/LicenseService.ts:11` 的授权服务地址是 `http://106.15.11.158:3456`，明文 HTTP，且可被 `AUTH_SERVER_URL` 环境变量覆盖；服务端响应没有任何签名。起一个假授权服务即可无限激活。
- `core/license/LicenseStorage.ts:13-27` 的 `license.json` 用 `scrypt(本机指纹, 硬编码盐)` 做 AES-GCM，密钥完全可在客户端推导；照着算法加密一份 `tier:"pro", expiresAt:2099` 即可伪造。
- `server/middleware/licenseGuard.ts` 只校验"已激活/未过期/未超离线宽限"，**完全不校验 tier**；`tier` 只在前端 `web/src/home/useHomeLoop.ts:278` 的 `isFeatureLocked` 里当 UI 锁用（PRO 是 5 个功能 id：`gemGather/autoSwitchAccount/joinRally/shareGem/attackBarbarian`，对应下面要锁的多个人口 action）。基础版可以直接跑全部 PRO 功能。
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

- 客户端（Electron 42；内置 Node 版本以发行版为准，Ed25519 在 Node ≥12 即可用）与本地 Koa 后端打包在同一个 exe；授权服务 `server-auth/` 独立部署在 `106.15.11.158`，**线上运行方式是 pm2 + ts-node 源码**（`start.sh` 里 `set -a; source /root/.slg-auth.env; set +a` 注入环境变量，`pm2 restart slg-auth` 生效）。仓库里的 `docker-compose.yml` 不是线上运行方式，不能按它设计密钥注入。
- 官网 `slgbot.com` 与授权服务同机，nginx/1.18.0 已提供 HTTPS（证书有效）。子域名/证书/备案都不需要新增。
- 现有 `license.json`（AES-GCM）保存着服务端签发的 JWT（`HeartbeatService.generateToken`，有效期 1 年），是迁移的唯一凭据。
- 老客户端（≤1.3.7）默认走 `http://106.15.11.158:3456`（支持 `AUTH_SERVER_URL` 覆盖），服务端必须继续提供该入口。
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

**不设 `snow` 字段**：客户端可信时间全部来自 `clockTrust` 存储的 `serverNowAt`；票据里的签发时刻救不了"回填 `serverNowAt`"的攻击（见 §5.11），保留只会让人误以为它提供了额外强度。

客户端校验顺序：格式前缀 → 公钥按 `kid` 命中 → 验签 → `fp` 等于本地指纹 hash → `exp > trustedNow`（trustedNow 复用 `clockTrust` 的服务端时间锚与单调时钟防回拨）。任一失败即视为无票据。

### 5.2 密钥管理

- 服务端环境变量（**注入方式按现有 pm2 流程**：写入 VPS `/root/.slg-auth.env`，`chmod 600`，由 `start.sh` 的 `set -a; source …; set +a` 载入，`pm2 restart slg-auth` 生效；不要把私钥写进 `start.sh`、仓库或聊天记录）：
  - `LICENSE_TICKET_PRIVATE_KEY`：Ed25519 私钥 PEM（base64 单行）；
  - `LICENSE_TICKET_KID`：当前签名密钥 id，默认 `k1`；
  - `LICENSE_TICKET_TTL_HOURS`：默认 168（7 天）。
- 客户端 `core/license/ticketKeys.ts` 内置公钥表 `[{ kid: 'k1', publicKeyPem }]`，支持多把（轮换用）。
- 轮换流程：客户端先发一版"同时认旧+新公钥"的版本 → 服务端切换 `KID` 与私钥 → 老客户端随版本自然淘汰后再删旧公钥。
- **启动时的私钥处理**：未配置 → 打印醒目警告并保持 `isEnabled()=false`（老客户端的激活/心跳不受影响）；**配置了但解析失败 → 直接启动失败（fail-fast）**，避免"看起来在跑、票据签发全是空"的静默故障。
- **签发率告警**：服务端统计"最近 1 小时激活+心跳成功次数"和"票据签发次数"；后者为 0 而前者 > 0 持续 10 分钟即打错误日志/告警。这条是 §5.7 硬截止日的前置保障。
- 私钥丢失 = 无法签发新票据（正版用户票据最多 7 天后陆续失效）；因此私钥需离线备份（与 `/root/.slg-auth.env` 分开保存），备份流程由运维规范落文档。
- 私钥泄露 = 攻击者可自签票据；一旦确认泄露，立即轮换并缩短 TTL。

### 5.3 服务端接口（`server-auth/`）

新增 `services/TicketService.ts`：加载私钥、`signTicket({ codeId, fingerprint, tier, ttlMs, kid })`、`verifyTicket()`（仅测试用）、`isEnabled()`（未配置私钥时返回 false）。

`routes/auth.ts` 改动（全部向后兼容，老客户端忽略新增字段）：

- `POST /api/auth/activate`：响应增加 `ticket`、`ticketExpiresAt`（签发失败时省略字段并记错误日志，激活本身仍成功）。**票据必须在邀请码事务完成之后、重新 `SELECT expires_at` 再签**——邀请奖励是事务内 `UPDATE ... SET expires_at = expires_at + bonus`（`ActivationCodeService.processInviteCode`），用请求开头的 `result.expiresAt` 会短算 3 天。
- 响应里的 `ticketExpiresAt` **只用于展示与日志**，客户端判断一律以票据载荷里的 `exp` 为准（两者由同一来源生成，但不要拿响应字段做放行/过期判断）。
- `POST /api/auth/heartbeat`：响应增加 `ticket`、`ticketExpiresAt`。**心跳是唯一的换票路径**（启动、迁移、临近过期刷新都走它），不新增 `/api/auth/ticket` 端点：心跳本来就每小时一次、`init()` 也会先发一次，足够覆盖 7 天 TTL；少一个端点就少一套失败语义、退避和测试面。心跳照常写 `heartbeat_logs`（活跃度统计口径不变）。
- `preview` / `unbind` / admin 路由不变。
- 校验条件不变：码存在、`status='used'`、未过期、设备绑定匹配（`HeartbeatService.verifyAndHeartbeat` 的现有逻辑直接复用）。
- **票据签发失败的语义（定稿，解决 §5.3/§5.4 的语义冲突）**：激活码本身有效时，激活/心跳仍返回 `success: true`（老字段不变），但**必须同时带 `ticketUnavailable: true`**（私钥未配置或签发抛错时）。含义分两段：
  - **过渡期内**（旧格式允许期）：老逻辑照样可用，`ticketUnavailable` 只用于观测；
  - **截止日后**：客户端把"激活成功但无票据"当**激活失败**处理，提示"授权服务暂不可用，请稍后重试或联系客服"，**不得**先报激活成功再立刻显示未激活（否则就是激活页无限循环）。
  - 服务端**不维护自己的截止日常量**：截止日只在客户端（`LEGACY_LICENSE_ALLOWED_UNTIL`），避免两处日期漂移。

配置（`server-auth/config.ts`）：新增上述三个环境变量的读取与默认值；未配置私钥时打印醒目警告（解析失败按 §5.2 fail-fast）。

### 5.4 客户端校验与迁移（`core/license/`）

- **存储（改：票据不放进 `license.json`）**：票据单独存 `~/.slg-automation/ticket.json`（明文）。理由：
  - `LicenseStorage.ts:50-57` 解密失败会把文件写成空串，磁盘半写一次就把票据一起清掉，截止日后等于强制重新激活；
  - 票据是签名自证的，明文不降低安全性（`fp` 绑定本机，拷到别的机器验不过）；
  - `getStatusSync()` 可以直接用同步 `crypto.verify` 验签，**不需要 §5.4 旧稿的"缓存快照"**，也避开 `server/index.ts:97` 的 `licenseService.init()` 是 fire-and-forget（未 await）留下的空窗，以及本地 server 进程与 Electron 主进程两份缓存不一致的问题。
- 新增 `ticket.ts`：`readTicket()` / `writeTicket()` / `verifyTicket(ticket, ownFingerprintHash)` → `{ ok, tier, exp, reason }`。**写入必须是 tmp + `renameSync` 原子替换**：换票写入与 `getStatus()` 验签可能在同一进程内交错，半写窗口会把刚写好的票据当"坏文件"删掉。
- **激活判定以 `license.json` 为准（新增，关键）**：`getStatus()` 第一步要求 `license.json` 存在、可解密、指纹匹配；不满足 → 直接 `activated: false`，**忽略 `ticket.json`**。票据只是 tier 与离线状态的附加证明，JWT 才是激活凭据。否则取消激活/解绑后残留票据会让 `/api/license/status` 继续报已激活（现状 `deactivate()` 只清 `license.json`，`server/routes/license.ts` 的解绑成功路径也走它）。
  - **指纹不匹配分支保留但不作为演练项**：现有 `fingerprintMismatch: true` + `storedFingerprint`（`LicenseService.ts:43-53`）要保留，ActivationPage 靠它提示"设备指纹不匹配，请联系客服"。注意它**几乎不可达**——指纹变了会导致 `license.json` 用新指纹派生的密钥解密失败，文件被清空并返回 null（`LicenseStorage.ts:50-57`），根本走不到这个分支；它只用于"数据可解密但记录指纹不同"的极端情况。不要为它加新逻辑，也别指望真机演练出来。
- **票据生命周期（新增）**：
  - `clearLicense()` / `deactivate()` / 解绑成功路径：同时删除 `ticket.json`；
  - `activate()`：**只在激活响应成功后、写 `license.json` 之前**删除旧票据，再按响应写入；响应没带 ticket 时**不保留旧票据**，否则换码/降级后旧 pro 票据还会放行最多 7 天。激活请求本身失败（网络/400/401）时**不动票据**——否则续费时网络抖一下就会造成一次不必要的掉线。崩溃窗口落在"有 license、无 ticket"，由启动心跳自愈。
  - 票据文件丢失（清目录/杀软/迁移工具）：`init()` 只要 `license.json` 里有 token 就**无条件**尝试一次心跳，拿到新票据即恢复；运行中由每小时心跳自愈。现有 `init()` 只在 `activated || clockRollback || isOffline` 时心跳——截止日后无票据会返回 `activated:false`，按旧条件永远不会心跳，正版用户会被锁在激活页（`LicenseService.ts:327-334`）。
- `LicenseService.getStatus()` 按**三态**处理（本方案的关键裁决，避免"一次网络抖动锁死正版用户"）：

| 本地状态 | 判定 | tier 来源 | 是否触发网络 |
| --- | --- | --- | --- |
| 票据存在且验签通过、`exp > trustedNow` | `activated: true`，`isOffline: false` | 票据载荷 | 否 |
| 票据存在、验签通过、`exp ≤ trustedNow` | `activated: true`，**`isOffline: true`（离线超限）** | 票据载荷（过期后仍知道 tier，UI 不上锁） | 否（等下一次心跳/启动心跳） |
| 无票据，或票据验签失败（坏签名/fp 不符/格式错/文件被截断） | 删掉坏票据文件，按"无票据"处理：处于旧格式允许期 → 走现有指纹+有效期逻辑（不清空 `license.json`）；超过允许期 → `activated: false` 且 **`authServiceUnavailable: true`**（本地推断，前端提示"授权服务暂不可用，请稍后重试/联系客服"，不是"请先激活"） | 旧格式允许期内取本地 `tier`（fail-open，过渡期代价）；超过允许期不适用 | 否（由启动心跳/每小时心跳换票） |

- 把"票据验签失败"与"无票据"同处理，是为了容忍磁盘损坏/半写文件；过渡期内的安全性等同于现状，截止日后伪造/篡改一律失效。
- **两个"不可用"名字要分清，不要混用**：
  - `ticketUnavailable` 是**服务端响应事实**（激活/心跳响应里带），只在处理该次请求时使用；
  - `LicenseStatus.authServiceUnavailable` 是**客户端本地推断**（截止日后、`license.json` 有效但无票据），只用于状态轮询的文案。
  两者来源不同，不要用同一个字段名承载，否则激活页与主界面会显示不同文案或在两种状态间闪烁。
- **换票只在 `activate()` / `heartbeat()` 响应里发生**：`getStatus()` **不做换票、不新增网络请求**（`licenseGuard` 每请求都调它），因此不需要去抖闸和退避逻辑——这是取消独立票端点换来的简化。**但现有的时钟回拨自愈心跳要保留**（`LicenseService.ts:60-67` 的 `clockRollback` 分支，靠 `recoveryInProgress` 去抖），不要因为这句话把它删掉。
- `activate()` / `heartbeat()`：响应带票据就保存；`heartbeat` 网络失败**不得清票据**。
- **401 处理规则（覆盖现有风险，按错误类型区分）**：现有 `heartbeat()` 在 401 时一律调 `clearLicense()`（`LicenseService.ts:249-252`），改造后按下表处理（**无票据视同"已过期"**，否则旧格式用户收到 `许可证已过期` 后永远不会被清除）：

| 服务端 401 文案 | 处理 | 理由 |
| --- | --- | --- |
| `无效的许可证`（码被删/吊销）、`设备不匹配`（被换绑） | **立即清除**（license + ticket），不等票据过期 | 吊销/换绑是确定性事实，必须即时生效 |
| `许可证已过期` | 无票据 → 清除；票据 `exp` 已过 → 清除；票据仍在有效期内 → 保留到票据到期（容忍服务端时钟偏差） | 票据 `exp` 已被钳到激活码到期时间，正常情况下与到期同时失效 |
| `Token已过期`（JWT 一年期到） | 不清理、不换票，返回 `activated:true` + `needsReactivation:true` | 服务端不凭指纹补发 token（指纹不是秘密） |
| 网络错误 / 5xx / 超时 / 签发故障 | 一律保留本地状态 | 不能因服务端抖动把正版用户踢下线 |

  - 订阅到期时先显示最多 1 小时的"离线超限"再纠正为"已过期"：票据 `exp` 到期瞬间本地只能判 `isOffline`，要等下一次心跳拿到 401 才纠正。这是已知文案时序，不为它加额外网络请求。
- **`LicenseStatus` 新增两个字段**（`core/license/types.ts`，实现前定死，避免前端靠 error 字符串匹配）：`needsReactivation?: boolean`（JWT 过期/必须重新激活）与 **`authServiceUnavailable?: boolean`**（截止日后授权服务不可用、需重试；本地推断，不是服务端 `ticketUnavailable`）。这两个字段只影响提示文案与是否展示激活页，**不参与放行判断**（放行仍由 `activated` 决定）。
- **HTTPS→http 回退的判定必须写死**：只有"网络错误 / 连接超时 / HTTP 404 / HTTP 5xx / 响应不是 JSON"才回退到 `http://106.15.11.158:3456`；HTTP 400/401 属于服务端明确拒绝，**不回退**。否则回滚时删掉 nginx location，官网返回 404/HTML，`response.json()` 解析失败但 `fetch` 成功，客户端会以为"服务端拒绝"而不回退。
- 地址解析（**授权、题库/豆包中转、远程控制三份基址要拆开，不要共用一个常量**）：
  - `LICENSE_BASE_URL`（`core/license/`、`quizMaster`、`DoubaoRelayClient`）：默认 `https://slgbot.com/authsvc`，优先 HTTPS，按上一条规则回退（仅本版）；
  - `REMOTE_BASE_URL`（`electron/main.ts` 的 WS 地址、`server/routes/remote.ts` 的密码接口、`web/src/api/remote.ts` 的远程 API）：**保持现状 `http://106.15.11.158:3456`**（`web/src/api/remote.ts:6` 已有 `VITE_AUTH_URL` 覆盖），本版不动。远程 WS 若走 HTTPS 需要 nginx 补 `Upgrade/Connection` 并放宽 `proxy_read_timeout`，属于独立改动；明文通道的安全影响已记入 §5.11。
  - 另有一处硬编码未覆盖：`web/src/App.tsx:175` 的邀请码接口直接写死 `http://106.15.11.158:3456`，**没有环境变量覆盖**，本版不改，但记入 §5.11 的"已知未覆盖"。
  - 环境变量覆盖保留（有签名后，指向假服务器不再能签发有效票据）。

### 5.5 本地后端 tier 强制（`server/`）

新增共享映射 `core/license/actionTiers.ts`：`ACTION_TIER: Record<string, 'free' | 'pro'>`。

PRO（覆盖前端 5 个 PRO 功能对应的**入口动作**；不是与 feature id 一一对应——一个功能可能对应多个 action）：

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
>
> **防漏锁的快照测试**：新增断言"`plugins/rok/index.ts` 的 action id 全集 == `ACTION_TIER` 的键集"，将来新增 action 必须先归类，否则测试失败。否则新 PRO 动作会静默漏锁。

拦截点（**收口在 `TaskService.createTask`**，它同时被 HTTP 路由和远程 WS 调用）：

- 远程入口 `server/services/RemoteContextService.ts:66-77` 已经做了激活/过期/离线的三态校验，**缺的只有 tier**；它在 `:97` 直接调 `taskService.createTask`，不经过 `server/routes/tasks.ts`。因此 tier 校验放在 `TaskService.createTask` 内（该方法目前是同步的，用 §5.4 的同步验签结果判断）。
- `POST /api/tasks` 创建时把 `LICENSE_TIER_REQUIRED` 映射为 `403 { success:false, error:'LICENSE_TIER_REQUIRED', actionId, requiredTier:'pro' }`；`POST /api/tasks/:id/run` 再判一次（防"先创建、后降级"）。
- 远程 WS 入口捕获同一错误，按远程协议回一条可读错误（"该功能需要 Pro 授权"），不创建任务。
- 前端 403 传导（**不要改 ~30 个调用点**）：`useHomeLoop.ts:1085` 已经有统一的 `createTask = guardedCreateTask(...)` 包装，29 处调用都走它（另有 4 处直接 `api.tasks.create`，实测全是 FREE 动作：`quiz-master` / `launch-game` / `clear-shared-gem-pool` / `kill-game`，不受影响）。在这个包装里捕获 `ApiError`，把 `LICENSE_TIER_REQUIRED` 转成 `{ success: false, error }` 返回，现有 `if (createResult.success)` 分支就会自然跳过并记日志，不会打断整轮循环。
  - **返回类型要改成判别联合**：`web/src/api/client.ts:150-154` 的 `tasks.create` 声明为 `{ success: boolean; task: Task }`（`task` 必填），直接返回 `{success:false,error}` 编不过。包装的返回类型应改为 `{ success: true; task: Task } | { success: false; error?: string }`；现有调用点都在 `if (createResult.success)` 里访问 `.task`，改成联合后类型收窄成立、无需改动。不要用 `as any` 糊过去。
- `GET`、`stop-by-account`、`/api/logs`、`/api/license` 不拦。
- 前端：`isPro` 继续读 `/api/license/status` 的 `status.tier`，该字段改由票据载荷提供；UI 锁行为不变，只是不再可信。

### 5.6 HTTPS 反代（nginx）

在 `slgbot.com` 现有 443 server 块内新增：

```nginx
# 只映射授权与题库/豆包中转，不要把 admin/updates 也挂到域名下
location /authsvc/api/ {
    proxy_pass http://127.0.0.1:3456/api/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
    # 答题中继带截图 base64（服务端 jsonLimit 已放到 8mb），1m 会 413
    client_max_body_size 8m;
}
location = /authsvc/health {
    proxy_pass http://127.0.0.1:3456/health;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
}
```

- 客户端调用 `https://slgbot.com/authsvc/api/auth/*`，nginx 去掉 `/authsvc/` 前缀转发到 3456。
- **请求体上限必须对齐全链路**：`core/llm/DoubaoRelayClient.ts:39-45` 把截图转 JPEG(q80) 后 base64 上送（源码注释"PNG 2-3MB，转 JPEG 缩到几百 KB"），base64 再 +33%，服务端 `server-auth/index.ts:47` 的 `jsonLimit` 是 `8mb`。nginx 用 `1m` 会对正常答题请求随机 413，因此对齐 8m。
- 该 location 只服务授权与题库/豆包中转这类短请求；**远程控制 WS 本版不迁移**（见 §5.4 的 `REMOTE_BASE_URL`），所以不需要 `Upgrade`/长超时配置。
- 授权服务继续以 pm2 监听 `0.0.0.0:3456`（线上方式，见 §3），供老客户端直连与远程 WS 使用；仓库里的 compose 映射仅备用。
- **反代后要恢复真实 IP**：本地 `server/index.ts` 没有设 `app.proxy`，经 nginx 后 `ctx.ip` 会变成 `127.0.0.1`，§5.8 按 IP 记审计会失真。注意——`app.proxy` 影响的是**本地 Koa**（远程下发时记的 IP 来自旧链路，不受 nginx 影响）；授权服务的审计 IP 修复点在 `server-auth/index.ts`（开 `app.proxy = true` 或直接读 `X-Real-IP`），实现者在两侧各确认一次。
- 可选：加 `limit_req` 限制 `/authsvc/api/auth/activate` 的暴力尝试；具体参数留给实现者按现有 nginx 配置风格定。

### 5.7 灰度、旧格式下线与回滚

上线顺序（每步验证后再进行下一步）：

1. **服务端**：部署票据签发（不强制）。验证：老客户端（1.3.7）激活/心跳正常；新接口 `/authsvc` 前先在本机 curl 通。
2. **nginx**：加 `location`，`curl https://slgbot.com/authsvc/health` 验证（`server-auth` 的探活路由挂在 `/health`，不是 `/api/health`）。
3. **客户端 1.3.8**：先小范围（群内 20～50 人）验证迁移；观察 §5.8 的三个数：`ticketState='ok'` 占比、`missing` 占比、`invalid/expired` 占比。
4. **全量**：确认无投诉后放开自动更新。

旧格式（无票据）允许期：客户端内置 `LEGACY_LICENSE_ALLOWED_UNTIL`，取值为**发版日 + 3 个月**（示例：若 2026-12 发版，则 2027-03-01；文档旧稿写成 2026-03-01 是笔误）。到期后：无票据或验签失败 → 视为未激活，引导重新激活（正版用户此时早已静默换票；受影响的是伪造授权）。

回滚手段（**允许期过后不再提供"服务端关掉签发"这种回滚**——那会让所有客户端在 7 天内陆续失效）：

- 客户端：票据验签失败但未到旧格式截止日 → 回退旧逻辑（不清许可证）。
- 服务端：继续签发；若签发逻辑出问题，优先修服务端，不关开关。
- nginx：删掉 `location` 即回到 http 直连（客户端本版有 http 回退）。
- 私钥丢失：现有票据最多还能撑 7 天，必须在 7 天内发出携带新公钥的客户端版本（因此私钥必须离线备份，这是运维硬要求）。

### 5.8 观测

- **心跳请求必须带版本与票据状态**：现在 `POST /api/auth/heartbeat` 的请求体只有 `{ fingerprint }`（`LicenseService.heartbeat`），服务端无法区分"老客户端"和"新客户端但没拿到票据"。请求体增加 `clientVersion`（如 `1.3.8`）与 `ticketState`（`ok` / `missing` / `invalid` / `expired`；老客户端不带 → 记为 `unknown`）。灰度指标全部由这两个字段算，不需要客户端上报日志。**`ticketState` 是客户端自报、可被伪造，只用于灰度统计与排查，不得作为放行/封禁/风控依据。**
- 服务端：每次签发/拒绝记一行结构化日志（`codeId`、`kid`、`reason`、`ip`、`clientVersion`）；按天统计"无票据的 heartbeat 次数"。
- 客户端：票据校验失败时记录原因（`bad_sig` / `expired` / `fp_mismatch` / `no_ticket`），随任务日志输出；**失败原因不上报外网**，因此灰度要用的"失败率"必须由心跳字段算出来（见上一条 `ticketState`）：
  - 迁移率 = `clientVersion ≥ 1.3.8` 且 `ticketState='ok'` 的心跳 / 同版本全部心跳；
  - 异常率 = `ticketState ∈ {invalid, expired}` 的心跳占比（排除 `missing`）。
- 迁移成功率 = 票据心跳 /（票据心跳 + 无票据心跳）。
- 灰度门的硬条件（写进发布检查单）：**旧格式截止日前，`clientVersion ≥ 1.3.8` 的 `ticketState='ok'` 占比 > 99%，且连续 3 天无 `invalid` 异常上升**；不满足就推迟截止日。

### 5.9 测试

服务端（`server-auth/`，jest）：

- 签/验往返；篡改 payload 任一段 → 验签失败；`exp` 过期 → 失败；未知 `kid` → 失败。
- 密钥轮换：旧 kid 票据在保留期内仍通过。
- 路由：activate/heartbeat 响应带 ticket；未配置私钥时不带 ticket 且带 `ticketUnavailable: true`，激活仍 `success: true`；私钥配置了但解析失败 → 启动抛错。
- 邀请奖励：带 `inviteCode` 激活时，票据 `exp` 使用的是事务后延长过的到期时间（与响应 `expiresAt` 一致，不多不少 3 天）。
- 签发率告警：只有流量无签发持续 10 分钟 → 产生告警日志。

客户端（`core/license/`，jest）：

- `verifyTicket`：正常、篡改、过期、fp 不匹配、未知 kid。
- 票据独立文件：`ticket.json` 缺失/损坏 → 旧格式回退；写入后 `getStatusSync()` 能同步验签。
- **激活以 `license.json` 为准**：只有 `ticket.json`、没有 `license.json` → `activated:false`；`license.json` 可解密但指纹不符 → 保留 `fingerprintMismatch: true` + `storedFingerprint`（不并进通用未激活）。
- **生命周期**：`deactivate()`/解绑成功 → `ticket.json` 被删除且 status 立即变为未激活；`activate()` 在响应成功后、写 license 前删旧票据（响应无 ticket 时也不残留旧 pro 票据）；激活请求失败（网络/400/401）→ 票据**未被删除**。
- **票据丢失自愈**：有 `license.json`、无 `ticket.json` → `init()` 发心跳并恢复票据（含截止日后场景）。
- **截止日后激活无票据**：服务端返回 `success + ticketUnavailable` → 客户端提示"授权服务暂不可用"，**不得**先返回激活成功再变未激活（防激活页循环）。
- **原子写**：写入过程中读取不会读到半写文件；坏文件会被删除并按无票据处理，不会误删刚写入的新票据。
- 迁移：旧格式 + 心跳响应带 ticket → 保存；服务端不可达 → 继续用旧授权（宽限内）；换票失败不清任何文件。
- 401 分支按 §5.4 的表：`无效的许可证`/`设备不匹配` → 即使票据仍有效也**立即清除**；`许可证已过期` + 无票据（视同过期）→ 清除；`许可证已过期` + 票据仍有效 → 保留到票据到期；`Token已过期` → 保留并返回 `needsReactivation: true`；网络/5xx/超时 → 全保留。
- 订阅到期：心跳返回 `许可证已过期` 后，本地状态立即标为 `isExpired`（不等下一次轮询）。
- `ticketExpiresAt` 响应字段不参与判定：伪造一个错误值不影响 `getStatus()` 结果（以载荷 `exp` 为准）。
- `getStatus()` 不做换票请求，但**时钟回拨自愈心跳仍然触发**（`clockRollback` 分支回归测试）。
- HTTPS→http 回退：网络错误/超时/404/5xx/非 JSON 回退；400/401 不回退。
- `tier` 来自票据而非本地 JSON。

本地后端（`server/`，jest）：

- `POST /api/tasks` 基础版创建 `gem-gather` → 403；`pro` → 创建成功；`free` action 基础版可创建。
- `clear-shared-gem-pool` 等内部动作在基础版下不被拦。
- 远程 `startTask` 创建 PRO 动作 → 返回可读错误，不落任务。
- **快照测试**：用 `import` 注册后的插件实例，断言 `plugin.actions.map(a => a.id)` 的全集 == `ACTION_TIER` 键集（不要用正则扫源码，避免扫漏/重复计数；当前注册数为 39）。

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
- **删掉 `ticket.json` 后重启** → 自动重新换票、恢复激活（不弹激活页）。
- **解绑/取消激活** → 主界面立即回激活页（不会被残留票据留住），且 `ticket.json` 已被删除。
- **截止日后授权服务不可用**（临时移除私钥模拟）→ 输入激活码不会出现"激活成功→立刻未激活"的循环，而是提示"授权服务暂不可用"；恢复私钥后重试成功。
- 答题功能经 `https://slgbot.com/authsvc` 跑一次带图请求（验证 8m 上限与 JPEG base64 不被 413）。

### 5.10 兼容矩阵

| 客户端版本 | 授权入口 | 服务端行为 |
| --- | --- | --- |
| ≤1.2.7 | 写死 OSS 更新 + http 授权（不支持 env 覆盖） | 不受影响（需保留 http 入口） |
| 1.3.0～1.3.7 | 默认 http 授权（可用 `AUTH_SERVER_URL` 覆盖），无票据字段 | 不受影响（响应新增字段被忽略） |
| ≥1.3.8 | https 优先、按 §5.4 规则回退 http | 返回票据；客户端验签 |

### 5.11 风险与未覆盖

- **不能阻止有源码者**：对方可删掉验签逻辑。本方案的收益是"堵住便宜路径 + 为路线二/三提供信任基础"，不承诺零破解。
- **"票据过期"这一层的真实强度有限**：客户端可信时间来自本地存储的 `serverNowAt`（`clockTrust.computeTrustedNow`），而 `license.json` 的密钥可由本机指纹推导、用户可改写。便宜的绕法不是伪造票据，而是把 `serverNowAt` 回填到过去，让过期票据永远"未过期"（`clockTrust` 只检可信时间**领先**墙钟，不检落后）。因此本方案真正成立的是"**tier 无法伪造、设备绑定无法绕过**"，不是"离线伪造会让票据失效"；要拿到强离线限制，只能要求每次启动联网换票（本版不做）。验收时不要高估这一层。
- 私钥管理是本方案的单点风险（丢失=全体票据陆续失效，泄露=可自签）。需离线备份与轮换预案；丢失后只有 7 天窗口发新版本。
- **吊销/换绑的生效延迟**：在线客户端在心跳（≤1 小时）内即失效；离线客户端在票据有效期内（≤7 天）仍可运行，这是保留 7 天离线容忍的代价。退款/封禁运营需要知道这个上限。
- **远程控制通道本版仍是明文 http**（WS + 密码接口走 IP 直连，`web/src/api/remote.ts` 与 `electron/main.ts:536`）：远程会话明文可被同网络嗅探。它不在本方案的授权范围内，但作为已知风险记录；后续可单独迁移到 HTTPS/WSS。
- **`web/src/App.tsx:175` 的邀请码接口硬编码 `http://106.15.11.158:3456`**，无环境变量覆盖，本版不迁移，属于已知未覆盖。
- **JWT 一年期到期的边界**：`verifyAndHeartbeat` 对过期 JWT 返回 401 `Token已过期`。按 §5.4 的 401 规则这既不清理也不换票，用户会停在"登录凭据已过期，请重新激活"的引导上。发生概率低（激活码通常短于 1 年），但属于已知的用户可见行为。
- **兼容矩阵里"≤1.2.7 不支持 env 覆盖"这条无法从当前仓库验证**（仓库只有 v1.0.0 的 tag），保留判断但不作为设计依据；服务端保留 http 入口本就是最低成本方案，不依赖这条结论。
- **票据与许可证的生命周期一致性**是本轮新增票据文件引入的风险面：任何清理许可证的路径都必须同时清理票据（§5.4 已列全 `clearLicense`/`deactivate`/解绑/重新激活四条），实现时按清单逐条核对，漏一条就是"解绑后仍显示已激活"或"换码后旧 pro 票据继续放行"。
- 官网 nginx 的任何改动都可能影响官网本身，需在低峰期变更并保留旧配置备份。
- 反代后 IP：见 §5.6，两侧都要确认 `app.proxy`/`X-Real-IP`，否则审计 IP 失真。
- 本方案不含代码签名与完整性校验：用户仍可拿到未签名的改包（路线二解决）。

## 6. 工作量

| 部分 | 估时（单人） |
| --- | --- |
| 服务端票据 + 接口 + 单测 | 2～3 天 |
| 客户端验签 + 迁移 + 单测 | 3～4 天 |
| 本地后端 tier 强制 + 单测 | 1 天 |
| nginx + 部署 + 演练 | 0.5～1 天 |
| 签发率告警 + 观测字段 | 0.5 天 |
| 灰度观察 | 3～7 天（并行） |

合计约 1.5～2 周开发 + 1 周灰度。

## 7. 留给实现者的决定

- payload 字段命名、错误码字符串的具体拼写。
- 票据 TTL 的最终取值（7 天为默认，可按客服数据调整）。
- `LEGACY_LICENSE_ALLOWED_UNTIL` 的确切日期（按"发版日 + 3 个月"在发版前定稿，且必须满足 §5.8 的灰度门）。
- nginx `limit_req` 参数、服务端签发日志的落地形式（文件日志 or 新表）。
- 私钥备份的具体运维流程（由运维规范决定，备份与 `/root/.slg-auth.env` 分开存放）。
- 授权服务侧审计 IP 的修复方式（`app.proxy = true` 或读 `X-Real-IP`，二选一）。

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

### 第二轮审阅（Claude Code，2026-11-29）

14 条意见逐条对代码复核，**全部属实或部分属实，无一条被驳回**；已全部并入正文：

| # | 问题 | 结论与处理 |
| --- | --- | --- |
| 1 | 部署方式写错：线上是 pm2 + ts-node，`start.sh` 从 `/root/.slg-auth.env` 注入环境变量，不是 docker-compose | 属实（`docs/VPS-运维指南.md` 的密钥管理与发布流程均为 pm2）。§3/§5.2 已改为按 `/root/.slg-auth.env` + `start.sh` 注入，并写明私钥不得写入 `start.sh`/仓库 |
| 2 | nginx `client_max_body_size 1m` 会把答题中继（JPEG base64，服务端 `jsonLimit` 8mb）413 掉；location 应收窄 | 属实（`server-auth/index.ts:46-47`、`DoubaoRelayClient.ts:39-45`）。§5.6 改为 8m，并把 location 收窄到 `/authsvc/api/` + `/authsvc/health` |
| 3 | 私钥未配置/解析失败 + 3 个月硬截止 = 全员锁死；`isEnabled()=false` 只打警告不够 | 属实。§5.2 增加"解析失败 fail-fast"与"签发率告警"；§5.8 把签发率 > 99% 写成灰度门硬条件 |
| 4 | 回滚口径矛盾：删 location 后返回 404/HTML，`fetch` 成功但 JSON 解析失败，按"仅网络错误回退"就不会回退 | 属实。§5.4 明确回退条件为"网络错误/超时/404/5xx/非 JSON"，400/401 不回退 |
| 5 | 票据应单独存明文 `ticket.json`，不要塞进 `license.json` | 采纳（`LicenseStorage.ts:50-57` 解密失败会写空文件；票据自证，明文不降低安全性）。§5.4 已改，并因此去掉"同步缓存快照"设计，改为同步 `crypto.verify` |
| 6 | §5.11 应写明"过期票据"的真实强度：回填 `serverNowAt` 可让过期票据永不过期 | 属实（`clockTrust.computeTrustedNow = serverNowAt + elapsed`，反向检测只拦"领先墙钟"）。§5.11 已补，并明确本方案的真实收益是 tier/设备绑定不可伪造 |
| 7 | `getStatus()` 换票需去抖，否则 `licenseGuard` 每请求一次心跳 | 属实，当时已加 in-flight 闸 + 退避；**第三轮取消独立票端点后该机制不再需要**（见下表 #3） |
| 8 | "无票据心跳占比"没有数据来源，心跳体只有 fingerprint | 属实。§5.8 增加心跳字段（第三轮细化为 `clientVersion`/`ticketState`） |
| 9 | 403 传导不要改 ~30 个调用点，用 `useHomeLoop.ts:1085` 的统一 `createTask` 包装 | 采纳（实测 29 处走包装、4 处直调）。§5.5 改为在包装里转成 `{success:false,error}` |
| 10 | "未列入表 = free" 需要快照测试防漏锁 | 采纳。§5.5/§5.9 增加"action 全集 == ACTION_TIER 键集"断言 |
| 11 | 基址清单不全：`web/src/api/remote.ts`、`web/src/App.tsx:175` | 属实（`App.tsx:175` 无 env 覆盖）。§5.4/§5.11 已补 |
| 12 | nginx 反代后 `ctx.ip` 变 127.0.0.1 | 属实（本地 `server/index.ts` 未设 `app.proxy`）。§5.6 已补，且区分了本地 Koa 与授权服务两侧 |
| 13 | `/api/auth/ticket` 复用 `verifyAndHeartbeat` 会刷高活跃统计 | 采纳，当时定为"只验签、不写 `heartbeat_logs`"；**第三轮直接取消该端点**（见下表 #3） |
| 14 | 首次激活票据 `exp` 可能漏算邀请奖励 | 属实（`processInviteCode` 在事务内 UPDATE 被邀请人到期时间）。§5.3 要求事务后重读再签 |
| — | 事实性小错：`isHomeLoop.ts:277-279` 路径、PRO 5 个 feature 与 7 个 action 不是一一对应、远程入口已做三态校验、"老客户端写死 http"、Electron/Node 版本 | 均已修正到正文（Node 版本改为以发行版为准，不写死 22） |

### 第三轮审阅（Claude Code，2026-11-29）

8 条意见全部对代码核实成立，其中 3 条改变了设计：

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | `ticket.json` 生命周期未定义：`deactivate()`/解绑只清 `license.json`（`LicenseService.ts:269-272`、`server/routes/license.ts`），残留票据会让状态继续报已激活；换码后旧 pro 票据最多再放行 7 天 | 属实。§5.4 新增"激活以 `license.json` 为准（无 license 则忽略票据）"，并按 `clearLicense`/`deactivate`/解绑/重新激活四条路径规定删票 |
| 2 | 截止日后无票据 → `getStatus()` 返回 `activated:false` → `init()` 不心跳（`LicenseService.ts:327-334`）→ 永远换不到票据，正版用户被锁在激活页 | 属实。§5.4 改为"只要 `license.json` 有 token 就无条件启动心跳"，并在 §5.9 增加"删 ticket.json → 重启自动恢复"演练 |
| 3 | `/api/auth/ticket` 与 heartbeat 重复，多一套失败语义和测试面 | 采纳。**取消该端点**，换票统一走 heartbeat；因此 `getStatus()` 不再发网络请求，上一轮的"换票去抖/退避"随之删除 |
| 4 | 包装层返回 `{success:false,error}` 与 `client.ts:150-154` 的 `{success:boolean; task:Task}` 类型冲突 | 属实。§5.5 改为判别联合 `{success:true;task} \| {success:false;error?}`，现有调用点无需改动 |
| 5 | `ticket.json` 写入需原子化，否则半写窗口会被当成坏票据删掉 | 采纳。§5.4 要求 tmp + `renameSync` |
| 6 | 快照测试应基于注册后的 `plugin.actions`，不要正则扫源码 | 采纳。§5.5/§5.9 改为 `plugin.actions.map(a => a.id)`（当前 39 个） |
| 7 | §5.7 的"票据校验失败率"服务端看不见（客户端不上报） | 属实。§5.8 改为心跳携带 `ticketState`（ok/missing/invalid/expired），灰度指标全部由它算 |
| 8 | JWT 过期但激活码有效的边界会停在"离线超限"且无法自愈 | 属实。§5.4 定为"提示重新激活、不凭指纹补发 token"；§5.11 记录为用户可见行为 |

### 第四轮审阅（Claude Code，2026-11-30）

5 条精度缺口 + 2 条小项，全部属实；第 1 条是真实的语义冲突，已改设计：

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | §5.3"签发失败激活仍成功"与 §5.4"截止日后无票据=未激活"组合成"激活成功→立刻未激活"的无限循环 | 属实。§5.3 增加 `ticketUnavailable: true` 显式标记；§5.4 定为截止日后把"激活成功但无票据"当激活失败、提示"授权服务暂不可用"；服务端不维护自己的截止日常量（避免与客户端漂移） |
| 2 | `activate()` 写成"先删旧票据"会在请求失败时误删 | 属实。§5.4 精确为"仅在响应成功后、写 license 前删；请求失败不动票据" |
| 3 | "getStatus() 不发任何网络请求"与现有 `clockRollback` 自愈心跳冲突 | 属实（`LicenseService.ts:60-67`）。§5.4 改为"不做换票；时钟回拨自愈心跳保留"，并加回归测试 |
| 4 | 指纹不匹配的专门提示不能并进通用未激活 | 属实（`LicenseService.ts:43-53` 的 `fingerprintMismatch`）。§5.4/§5.9 明确保留该分支 |
| 5 | `snow` 字段无消费者，且救不了锚点回填 | 采纳。§5.1 删除该字段并写明原因 |
| 小-1 | `ticketState` 是客户端自报、可伪造 | 采纳。§5.8 注明"只用于灰度统计，不作为放行/封禁依据" |
| 小-2 | `Token已过期` 的提示缺承载字段 | 采纳。`LicenseStatus` 增加 `needsReactivation` / `authServiceUnavailable`（第五轮改名为后者，见下）两个字段，明确不参与放行判断 |





### 第五轮审阅（Claude Code，2026-11-30）

2 条语义问题 + 3 条小项，全部属实，已并入：

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | `ticketUnavailable` 有两个来源（服务端事实 / 截止日后本地推断），同一字段两种语义会让激活页与主界面文案不一致甚至闪烁 | 拆名：服务端响应字段保留 `ticketUnavailable`（只在处理该次请求时用）；`LicenseStatus` 改用 `authServiceUnavailable`（本地推断，只用于状态轮询文案）。§5.4 明确两者不混用 |
| 2 | 401 规则写成"服务端无效且本地票据也已过期"，旧格式用户没有票据，会被理解成 `ticket && expired` → 永远不清除 | 明确"无票据视同已过期"；并按错误类型分表：`无效的许可证`/`设备不匹配` **立即清除**（吊销/换绑要即时生效），`许可证已过期` 保留票据门槛，`Token已过期` 返回 `needsReactivation` |
| 小-1 | 订阅到期先显示最多 1 小时"离线超限"再纠正为已过期 | 已知文案时序，记录在 §5.4；心跳 401 时立即标 `isExpired`，不额外加网络请求 |
| 小-2 | `fingerprintMismatch` 分支几乎不可达（指纹变了解密就失败） | 保留分支，不加逻辑、不作为真机演练项；§5.4 写明 |
| 小-3 | 响应里的 `ticketExpiresAt` 可能被误当权威 | §5.3/§5.9 明确客户端以票据载荷 `exp` 为准，响应字段仅用于展示/日志 |
