# 动态后端端口方案（评审稿 v2）

日期：2026-11-12
状态：评审已通过（v2 合入评审意见），可进入实施
触发问题：新用户激活时弹窗报 `HTTP 403: Forbidden`

---

## 1. 问题背景

用户（客户机器，Electron 版 ROK助手）在激活页输入激活码点「激活」，弹窗显示裸错误 `HTTP 403: Forbidden`。软件其余界面正常。

### 根因

客户机器上 **TCP 3000 端口被第三方程序占用**，事件链：

1. Electron 主进程 `await import('../server/index')` 启动内嵌 Koa 后端，`app.listen(3000)`（`server/index.ts:101`）。
2. `server/index.ts` 的 listen **没有挂 error 处理器**——EADDRINUSE 触发的 'error' 事件成为未捕获异常，后端没起来，但主进程/窗口不受影响，UI 照常加载。
3. 渲染进程所有 API 请求写死 `http://localhost:3000`（渲染层 5 处 + 主进程 1 处），落到占用 3000 的第三方程序上，它对不认识的 POST 回了不带 JSON body 的 403。
4. `web/src/api/client.ts:33` 的兜底逻辑 `data?.error || data?.message || \`HTTP ${status}: ${statusText}\`` 把它显示成 `HTTP 403: Forbidden`。

### 证据链（已排除我们自己的代码）

- `server/routes/license.ts:12` activate 路由：失败时**永远** `400 + JSON`；`server/middleware/licenseGuard.ts` 的 403 全部带 `error`/`message` 字段（若命中会显示 `LICENSE_NOT_ACTIVATED` 等文案而非裸 HTTP 错误）。
- git 历史核对：`e3e2e0d`（首个版本）起 activate 路由行为一致，从未有裸 403 路径。
- 线上授权服务器实测（2026-11-12）：`106.15.11.158:3456` 健康（v1.0.4），假激活码返回规范 `404 {"success":false,"error":"激活码不存在"}`。
- 错误串只在 `web/src/api/client.ts:33` 一处产生；出现它意味着响应体没有 `error`/`message` 字段——我们的任何路由都做不到。

---

## 2. 方案

### 决策：生产环境用 `listen(0)` 让 OS 分配空闲端口；preload 顶层 `ipcRenderer.sendSync` 同步获取 apiBase

否决的备选：

| 备选 | 否决原因 |
|---|---|
| 固定 fallback 列表（3000→3001→3002…） | 只是把冲突往后推；候选列表尾端撞车时行为和现在一样坏；存在"选定端口到 listen 之间被抢占"的竞态 |
| 端口占用时弹窗报错让用户处理 | 把环境问题暴露给用户；占 3000 的常驻程序往往不是用户能说关就关的 |
| `webPreferences.additionalArguments` 注入 | 评审否决：除主窗口外还有**答题小窗**（`main.ts:311` 的 quizWindow，独立 webPreferences、同一份 preload、加载 `#/quiz-mode` → `QuizModePage` → `runQuizTaskOnce` → `api/client.ts`），逐窗口补参数易漏；sendSync 让同一份 preload 对所有窗口自动生效 |

`listen(0)` 是原子的：OS 直接返回当前空闲端口，无需"先探测再 listen"，天然无竞态。

### 已核实的前提

- `electron/main.ts:440-441` 启动顺序为 `await startServer(); createWindow();` ——端口在窗口创建前已确定 ✅
- `app.requestSingleInstanceLock()`（main.ts:423）单实例锁已存在 ✅
- `CONFIG.PORT` 全仓库只有 `server/index.ts` 自身使用；package.json scripts、测试均未写死 3000 ✅
- 答题小窗与主窗口共用 preload（`main.ts:311-322`）✅
- dev 后端跑在独立进程（`main.ts:171` 为 `if (!isDev) await import`），`main.ts:504` 的 start-client fetch 在 `if (isDev)` 分支内、走 dev 的 3000 ✅
- **内网手机模式是真实功能**（`Mobile.tsx:12` 注释"内网模式必须显式指向本地后端"；`App.tsx` 的 `192.168./10.` 放行判定），动态端口会使其静默失效 → 见 §3-⑤ 的取舍决定

---

## 3. 实施步骤

### ① `server/listen.ts`（新文件）+ `server/index.ts` — 端口 0、错误处理、显式开关

把 listen 逻辑抽成可单测的纯函数（`server/index.ts` 有 licenseService.init、YOLO、wireRemoteControl 等模块级副作用，单测无法直接 import 它两次）：

```ts
// server/listen.ts
export function listenWhenReady(app: Koa, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve((s.address() as AddressInfo).port));
    s.on('error', reject);
  });
}
```

```ts
// server/index.ts
// 端口开关：显式用独立环境变量，不复用 PORT（用户环境可能设了 PORT，语义不同）。
// dev（npm run server / electron:dev）不设 SLG_API_PORT → 落回 CONFIG.PORT=3000，vite proxy / 渲染进程写死的 3000 不受影响。
const listenPort = process.env.SLG_API_PORT !== undefined
  ? Number(process.env.SLG_API_PORT)   // 打包版主进程 import 前设 '0'
  : CONFIG.PORT;
export const serverListenPromise: Promise<number> = listenWhenReady(app, CONFIG.HOST, listenPort);
// dev 下无人 await 这个 promise：挂 catch 防止 unhandled rejection（main 进程会再 await 同一个 promise）
serverListenPromise.catch(err => console.error('[server] listen 失败:', err));
serverListenPromise.then(p => console.log(`服务运行在: http://${CONFIG.HOST}:${p}`));
```

移除现有 `app.listen(...)` 块（`server/index.ts:101-110`）。

### ② `electron/main.ts`

- `startServer()` 改为返回 `Promise<string>`（apiBase）：
  - **生产分支**：`process.env.SLG_API_PORT = '0'` 后再 `await import('../server/index')`，`await mod.serverListenPromise` 得到端口，拼 `http://127.0.0.1:<port>`；失败时 `dialog.showErrorBox`（文案含"端口被占用/无法监听"）。
  - **dev 分支**（`isDev`）：直接返回 `http://localhost:3000`，**不 import server**（避免和独立进程的后端抢端口）。
- 把 apiBase 存到模块级变量；`app.ready` 前注册一次：
  ```ts
  ipcMain.on('slg-api-base', (e) => { e.returnValue = apiBase; });
  ```
- `main.ts:504` 的 start-client fetch 是 dev-only 分支，改用 dev apiBase（`http://localhost:3000`）常量即可，与 startServer 的生产端口无关（v1 曾混淆，此处修正）。
- 主进程日志打印实际 apiBase（客服排障用）。

### ③ `electron/preload.ts` + `web/src/types/electron.d.ts`（两处类型声明都要加）

```ts
// preload.ts 顶层——同步阻塞一次（仅 preload 初始化时），所有窗口（主窗/答题小窗）自动生效
const apiBase = ipcRenderer.sendSync('slg-api-base') as string;
contextBridge.exposeInMainWorld('electronAPI', { apiBase, ...现有方法 });
```

类型：`apiBase: string`。注意 `electron/preload.ts` 末尾的 `declare global` 和 `web/src/types/electron.d.ts`（`electronAPI?:` 可选）**两处**都要同步加。

### ④ 渲染进程：新建 `web/src/utils/apiBase.ts` 单一来源

```ts
// 模块顶层同步求值；preload 必须是同步注入（sendSync）——这就是不走 invoke 的原因，
// 改成异步会导致所有 import 此值的模块在拿到底前求值为空。
const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
export const API_ORIGIN =
  isElectron ? (window.electronAPI?.apiBase ?? 'http://127.0.0.1:3000') : '';
export const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api` : '/api';
```

> ⚠️ 兜底值 `127.0.0.1:3000` 仅针对"旧 preload / 异常场景"，**不是降级保障**——在 3000 被占的机器上它会把请求重新发到陌生进程。真正友好的失败路径是 `client.ts:26` 的网络失败分支（"本地服务未启动"），那需要端口上确实没有服务才触发。不要依赖兜底。

替换 5 处（全部引 `apiBase.ts`，消灭各自写死）：

| 文件 | 现状 |
|---|---|
| `web/src/api/client.ts:2` | `const API_BASE = isElectron ? 'http://localhost:3000/api' : '/api'` |
| `web/src/api/remote.ts:8` | `LOCAL_BASE = isElectron ? 'http://localhost:3000' : ''` |
| `web/src/home/useHomeLoop.ts:27` | `LOCAL_API_BASE` |
| `web/src/pages/Mobile.tsx:9` | `LOCAL_API_BASE` |
| `web/src/App.tsx:182` | 内联 fetch `http://localhost:3000/api/health` |

客户端地址统一用 `127.0.0.1`，不用 `localhost`（避免 ::1 解析差异）；上表兜底值一并统一。

### ⑤ HOST / 内网手机模式 — 拍板（不再是开放问题）

两者是同一个决定。动态端口落地后，内网手机模式（手机浏览器访问 `http://<PC内网IP>:3000/`）**无论如何都会失效**——代码没有任何地方把实际端口告知用户或手机。

**决定：内网模式退役，HOST 收紧为 `127.0.0.1`**（默认选项，待最终确认）：

- 依据：远程模式（`Home.tsx` 展示的 VPS `3456/mobile/`）是现行推荐路径；且安全上 licenseGuard 只拦未激活，已激活用户的 `/api/device/*`、`/api/tasks/*` 对局域网全开，`0.0.0.0` + CORS `*` 是实际暴露面。
- 动作：`server/config.ts` HOST 默认改 `127.0.0.1`；**删掉内网模式残留**——`App.tsx` 的 `192.168./10.` 放行判定（否则局域网手机打开面板会进入一个连不上的界面）、`Mobile.tsx` 的内网分支。
- 若产品要求保留内网模式：HOST 不能动，且必须新增 UI 展示 `http://<内网IP>:<实际端口>/`，动态端口成本显著上升——实施前向用户确认。

---

## 4. 验证计划

1. **单测（新增 `server/listen.test.ts`）**：对 `listenWhenReady` 直测——port 0 resolve 出非 0 值；close 后再 listen 一次端口不同；listen 失败 reject。jest.config.js 的 roots 已含 `server`（CLAUDE.md 中"只匹配 core/plugins"的描述已过时，勿据此放置测试）。
2. **复现脚本**：`python -m http.server 3000` 对 POST 回 501，模拟不了现场；写一个 3 行 node 服务对**所有请求回 403 无 body**，占住 3000。
3. **动态端口验证必须用打包版安装包**（dev 下动态端口不生效，复现不了）：`npm run electron:build:win`（`scripts/build-editions.mjs` 自动按 edition 注入 `VITE_APP_EDITION` 构建两版 web 并打包，无需手动进 web 目录构建）。
   - 3000 被占：新版应起在随机端口，激活/心跳/面板全部可用；旧版复现裸 403（对照）。
   - 答题模式小窗在 3000 被占的机器上也能正常作答（§3-③ sendSync 覆盖验证点）。
4. **回归**：不占 3000 时一切照旧；dev 流程（`npm run dev` / `electron:dev`）不受影响（SLG_API_PORT 未设 → 3000）；主版 + 代理商版安装包各验证一遍。

---

## 5. 风险清单

- 渲染进程漏改一处写死端口 → 静默回归（多数用户无感，仅端口冲突用户爆）。缓解：5 处全部收敛到 `apiBase.ts` 单一来源 + 全局 grep `localhost:3000` 归零（仅保留 vite dev proxy、dev 分支常量、apiBase.ts 兜底值）。
- sendSync 在 preload 初始化时同步阻塞——一次性、毫秒级，且仅发生在窗口创建阶段，可接受。
- 第三方程序占用 OS 分配到的随机端口——`listen(0)` 语义下 OS 只返回空闲端口，不会撞。
- 存量旧客户端不受影响（授权服务器不变，本次纯客户端改动）；主版 + 代理商版共用代码，双版发布走既有流程。
- 根目录 `config.ts:8` 有死代码 `SERVER_PORT: 3000`（全仓库无人 import），本次不动，避免扩散。
