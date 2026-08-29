/**
 * 调试截图开关。
 *
 * 为什么需要单独一个模块：项目里"环境"同时指三件互不重合的事——代码是否打包、
 * 当前进程有没有 Electron、这台机器是不是开发者的。而调试截图该不该写盘取决于
 * 最后一个，`app.isPackaged` 只能回答第一个，中间隔着的第二个在本项目恰好是变量：
 *
 * - 开发：Electron 进程 + 独立 Koa 进程（`npm run server`），两个进程
 * - 生产：`electron/main.ts` 用 `await import('../server/index')` 把 Koa 装进
 *   Electron 主进程，一个进程
 *
 * 同一份 action 代码要在两种形态下跑，所以"能不能拿到 app"测量的是进程拓扑而非
 * 环境——开发的 Koa 进程和一个假想的生产独立后端，从代码内部看完全一样。因此这里
 * 不再推断环境，改为显式开关 + 保守默认：拿不到可靠依据时**不写盘**，生产默认安全，
 * 且不依赖"后端必须与 Electron 同进程"这种隐式前提。
 *
 * 需要现场证据时（包括生产环境排障），设 `SLG_DEBUG_CAPTURE=1` 即可临时开启。
 */

/**
 * 取 Electron 的 app 对象，拿不到返回 null。
 *
 * 注意不能只靠 try/catch：纯 node 下 `require('electron')` **不抛错**，而是返回
 * 可执行文件路径（一个字符串），于是 `const { app } = require('electron')` 让 app
 * 变成 undefined，真正抛错的是下一行读 `.isPackaged` 的 TypeError。原先三处
 * `isDevEnv()` 预期捕获的是 MODULE_NOT_FOUND，实际捕获的是空指针，意图和实现对不上。
 * 所以这里显式检查模块形状。
 */
function tryGetElectronApp(): { isPackaged: boolean } | null {
  try {
    const mod = require('electron');
    if (
      mod && typeof mod === 'object' &&
      mod.app && typeof mod.app.isPackaged === 'boolean'
    ) {
      return mod.app;
    }
  } catch {
    // 没装 electron，或在纯 node 进程里加载失败
  }
  return null;
}

/**
 * 是否允许把调试截图写到磁盘。
 *
 * 优先级：`SLG_DEBUG_CAPTURE` 显式开关 > Electron `isPackaged` > 保守关闭。
 */
export function isDebugCaptureEnabled(): boolean {
  const flag = process.env.SLG_DEBUG_CAPTURE;
  if (flag === '1') return true;
  if (flag === '0') return false;

  // Electron 主进程内：isPackaged 是可靠的构建期事实
  const app = tryGetElectronApp();
  if (app) return !app.isPackaged;

  // 纯 node 进程 / fork 的子进程 / 独立部署：无法判断，不写盘
  return false;
}
