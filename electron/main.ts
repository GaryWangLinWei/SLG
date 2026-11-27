import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, dialog, shell } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { setAdbPath } from '../core/device/AdbDevice';
import { initResourcePaths } from '../core/resourcePath';
import { autoUpdater } from 'electron-updater';
import { remoteClient } from '../core/remote/RemoteClient';
import { licenseService } from '../core/license';
import { createRunningIntentStore } from './runningIntentStore';
import { isTrustedRunningIntentUrl } from './runningIntentIpcSecurity';
import { loadPackagedEdition } from './edition';

const runningIntentStore = createRunningIntentStore();

const isDev = !app.isPackaged;
const edition = isDev
  ? { id: 'main' as const, updateUrl: 'https://updates.slgbot.com/updates' }
  : loadPackagedEdition(path.join(__dirname, '..', 'app-edition.json'));

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverProcess: any = null;
let isQuiting = false;

const APP_NAME = 'ROK助手';

// Close preference: null = not set yet, 'tray' = minimize to tray, 'quit' = exit
let closeAction: 'tray' | 'quit' | null = null;
const closePrefPath = path.join(app.getPath('userData'), 'close-preference.json');

function loadClosePreference(): void {
  try {
    if (fs.existsSync(closePrefPath)) {
      const data = JSON.parse(fs.readFileSync(closePrefPath, 'utf8'));
      if (data.action === 'tray' || data.action === 'quit') {
        closeAction = data.action;
      }
    }
  } catch { /* ignore */ }
}

function saveClosePreference(action: 'tray' | 'quit'): void {
  try {
    fs.writeFileSync(closePrefPath, JSON.stringify({ action }), 'utf8');
    closeAction = action;
  } catch { /* ignore */ }
}

async function handleCloseWindow(): Promise<void> {
  if (isQuiting || closeAction === 'quit') {
    isQuiting = true;
    app.quit();
    return;
  }

  if (closeAction === 'tray') {
    mainWindow?.hide();
    return;
  }

  // First time close — ask
  const { response, checkboxChecked } = await dialog.showMessageBox(mainWindow!, {
    type: 'question',
    title: '关闭窗口',
    message: '关闭窗口时你希望怎么做？',
    detail: '选择"最小化到托盘"后，程序将在后台继续运行。\n你随时可以通过系统托盘图标恢复窗口。',
    buttons: ['最小化到托盘', '退出程序', '取消'],
    defaultId: 0,
    cancelId: 2,
    checkboxLabel: '记住我的选择，不再询问',
    checkboxChecked: false,
  });

  if (response === 0) {
    // 最小化到托盘
    if (checkboxChecked) saveClosePreference('tray');
    mainWindow?.hide();
  } else if (response === 1) {
    // 退出
    if (checkboxChecked) saveClosePreference('quit');
    isQuiting = true;
    app.quit();
  }
  // response === 2 → 取消，什么都不做
}

// Fix for __dirname in Electron with TypeScript
const getResourcePath = (resourceName: string) => {
  if (isDev) {
    return path.join(__dirname, '..', resourceName);
  }
  return path.join(process.resourcesPath, 'app', resourceName);
};

// Copy native DLLs to app directory so Windows can find them.
// Native .node files loaded via asar (even unpacked) may use \\?\ paths
// that break DLL dependency search. The app directory is always in the
// Windows DLL search path, so copying DLLs there guarantees they're found.
function ensureNativeDlls(): void {
  if (isDev) return;

  const unpackedDir = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules');
  const appDir = path.dirname(app.getPath('exe'));

  const srcDirs = [
    path.join(unpackedDir, 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64'),
    path.join(unpackedDir, '@img', 'sharp-win32-x64', 'lib'),
  ];

  for (const srcDir of srcDirs) {
    try {
      const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.dll'));
      for (const file of files) {
        const src = path.join(srcDir, file);
        const dst = path.join(appDir, file);
        if (!fs.existsSync(dst) || fs.statSync(src).mtimeMs > fs.statSync(dst).mtimeMs) {
          fs.copyFileSync(src, dst);
          console.log(`Copied ${file} to app directory`);
        }
      }
    } catch { /* dir does not exist, skip */ }
  }
}

// Verify that critical native binaries shipped in app.asar.unpacked are present.
// A broken install or an incomplete auto-update can leave these missing, which
// otherwise surfaces as an unreadable sharp/onnxruntime native-load stack trace.
function verifyNativeBinaries(): void {
  if (isDev) return;

  const unpackedDir = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules');
  const required = [
    path.join(unpackedDir, '@img', 'sharp-win32-x64', 'lib', 'sharp-win32-x64.node'),
    path.join(unpackedDir, '@img', 'sharp-win32-x64', 'lib', 'libvips-42.dll'),
    path.join(unpackedDir, 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64', 'onnxruntime_binding.node'),
    path.join(unpackedDir, 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64', 'onnxruntime.dll'),
  ];

  const missing = required.filter((f) => !fs.existsSync(f));
  if (missing.length > 0) {
    const rel = missing.map((f) => path.relative(process.resourcesPath, f)).join('\n');
    throw new Error(
      `安装文件已损坏或自动更新不完整，缺少必要的运行时组件：\n${rel}\n\n`
      + '请卸载当前版本后，下载最新完整安装包重新安装。',
    );
  }
}

// 渲染进程（含答题小窗）使用的后端地址，preload 通过 ipc 'slg-api-base' 同步获取。
// dev 走独立进程的 3000；打包版由内嵌后端 listen(0) 由 OS 分配，避开客户机 3000 被第三方程序占用。
let apiBase = 'http://127.0.0.1:3000';

// preload 顶层 sendSync 一次性取走；任何窗口（主窗/答题小窗）创建前必须已注册
ipcMain.on('slg-api-base', (event) => {
  event.returnValue = apiBase;
});

// Start Koa backend server
async function startServer(): Promise<string> {
  try {
    // Set ADB path before any backend code uses it
    const adbPath = isDev
      ? path.join(__dirname, '../tools/platform-tools/platform-tools/adb.exe')
      : path.join(process.resourcesPath, 'adb/adb.exe');
    setAdbPath(adbPath);
    console.log('ADB path set to:', adbPath);

    // In production, set resource paths for templates & traineddata outside asar
    if (!isDev) {
      initResourcePaths(path.join(process.resourcesPath));
    }

    // Ensure native DLLs are accessible before loading backend
    ensureNativeDlls();
    verifyNativeBinaries();

    // In production, start the backend server from compiled JS
    if (!isDev) {
      // listen(0) 让 OS 分配空闲端口（见 docs/superpowers/plans/2026-11-12-dynamic-backend-port.md）
      process.env.SLG_API_PORT = '0';
      const mod = await import('../server/index');
      const port = await mod.serverListenPromise;
      apiBase = `http://127.0.0.1:${port}`;
    }
    // In dev, backend runs separately via "npm run server"
    console.log(`[Electron] Backend ready, apiBase=${apiBase}`);
    return apiBase;
  } catch (e: any) {
    console.error('Failed to start backend:', e);
    dialog.showErrorBox('后端启动失败', String(e?.stack || e?.message || e));
    return apiBase;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    title: APP_NAME,
    icon: path.join(__dirname, '../icon.png'),
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    },
    backgroundColor: '#111827',
    show: false
  });
  mainWindow.setMenu(null);

  // 生产环境 F12 / Ctrl+Shift+I 切换 DevTools（排障用；默认菜单被去掉后需要手动挂快捷键）
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    const isF12 = input.type === 'keyDown' && input.key === 'F12';
    const isCtrlShiftI = input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i';
    if (isF12 || isCtrlShiftI) {
      if (mainWindow?.webContents.isDevToolsOpened()) mainWindow.webContents.closeDevTools();
      else mainWindow?.webContents.openDevTools({ mode: 'detach' });
    }
  });

  // Load app
  if (isDev) {
    // Development: load from Vite dev server
    mainWindow.loadURL('http://localhost:5173');
    // Open DevTools in dev mode
    mainWindow.webContents.openDevTools();
  } else {
    // Production: load built React app. DevTools 允许通过 F12 / Ctrl+Shift+I 手动打开（排障用）
    mainWindow.loadFile(path.join(__dirname, '../../web/dist/index.html'));
  }

  // 拦截 target="_blank" 链接，用系统默认浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Log page load failures
  mainWindow.webContents.on('did-fail-load', (_event, code, desc, url) => {
    console.error('Page load failed:', { code, desc, url });
  });

  // Show window when ready
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Handle window close — delegate to close dialog logic
  mainWindow.on('close', (event) => {
    if (!isQuiting && closeAction !== 'quit') {
      event.preventDefault();
      handleCloseWindow();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, '../assets/icon-tray.png');

  const trayIcon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(trayIcon);

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示窗口',
      click: () => {
        mainWindow?.show();
      }
    },
    {
      label: '最小化到托盘',
      click: () => {
        mainWindow?.hide();
      }
    },
    { type: 'separator' },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (menuItem) => {
        app.setLoginItemSettings({
          openAtLogin: menuItem.checked
        });
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuiting = true;
        app.quit();
      }
    }
  ]);

  tray.setToolTip(APP_NAME);
  tray.setContextMenu(contextMenu);

  tray.on('double-click', () => {
    mainWindow?.show();
  });
}

// IPC handlers
ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

// ── 答题模式:置顶迷你窗口,叠在游戏画面上 ──────────────────────────
let quizWindow: BrowserWindow | null = null;

function getQuizWindow(): BrowserWindow {
  if (quizWindow) return quizWindow;
  quizWindow = new BrowserWindow({
    width: 260,
    height: 200,
    title: '答题模式',
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    },
    backgroundColor: '#111827',
    show: false
  });
  quizWindow.setMenu(null);
  // 'screen-saver' 层级确保盖住全屏/无边框的游戏窗口
  quizWindow.setAlwaysOnTop(true, 'screen-saver');
  if (isDev) {
    quizWindow.loadURL('http://localhost:5173/#/quiz-mode');
  } else {
    quizWindow.loadFile(path.join(__dirname, '../../web/dist/index.html'), { hash: 'quiz-mode' });
  }
  quizWindow.once('ready-to-show', () => {
    quizWindow?.show();
  });
  // 兜底:任何途径关闭迷你窗(含退出按钮)都恢复主窗口,避免用户失去入口
  quizWindow.on('closed', () => {
    quizWindow = null;
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  return quizWindow;
}

ipcMain.handle('quiz-mode:enter', () => {
  mainWindow?.hide();
  getQuizWindow().focus();
});

ipcMain.handle('quiz-mode:exit', () => {
  quizWindow?.close();
});

function assertTrustedRunningIntentSender(event: Electron.IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url;
  const webDistPath = path.join(__dirname, '../../web/dist');
  if (
    !mainWindow
    || event.sender !== mainWindow.webContents
    || !senderUrl
    || !isTrustedRunningIntentUrl(senderUrl, isDev, webDistPath)
  ) {
    throw new Error('Unauthorized running intent IPC sender');
  }
}

ipcMain.handle('get-running-intent', (event) => {
  assertTrustedRunningIntentSender(event);
  return runningIntentStore.get();
});

ipcMain.handle('set-running-intent', (event, value: unknown) => {
  assertTrustedRunningIntentSender(event);
  return runningIntentStore.set(value);
});

ipcMain.handle('get-running-session', (event) => {
  assertTrustedRunningIntentSender(event);
  return runningIntentStore.getSession();
});

ipcMain.handle('set-running-session', (event, value: unknown) => {
  assertTrustedRunningIntentSender(event);
  return runningIntentStore.setSession(value);
});

ipcMain.handle('get-adb-path', () => {
  if (isDev) {
    return path.join(__dirname, '../tools/platform-tools/platform-tools/adb.exe');
  }
  return path.join(process.resourcesPath, 'adb/adb.exe');
});

ipcMain.on('minimize-window', () => {
  mainWindow?.minimize();
});

ipcMain.on('close-app', () => {
  handleCloseWindow();
});

ipcMain.handle('check-update', () => {
  console.log(`[Electron] manual update check edition=${edition.id}`);
  autoUpdater.checkForUpdatesAndNotify();
});

ipcMain.handle('install-update', () => {
  isQuiting = true;
  autoUpdater.quitAndInstall(true, true);
});

ipcMain.handle('open-external', (_event, url: string) => {
  shell.openExternal(url);
});

// 导出任务日志：弹系统“另存为”，由用户选择保存位置。defaultName 只取 basename，
// 避免渲染层借该接口写入任意文件名之外的路径。
ipcMain.handle('save-text-file', async (_event, defaultName: unknown, content: unknown) => {
  if (typeof defaultName !== 'string' || typeof content !== 'string') {
    return { success: false, error: 'invalid arguments' };
  }
  const options: Electron.SaveDialogOptions = {
    title: '导出任务日志',
    defaultPath: path.join(app.getPath('downloads'), path.basename(defaultName)),
    filters: [{ name: '文本文件', extensions: ['txt'] }],
  };
  const { canceled, filePath } = mainWindow
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return { success: false, canceled: true };
  try {
    await fs.promises.writeFile(filePath, content, 'utf8');
    return { success: true, filePath };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // App events — only registered for the primary instance
  app.on('ready', async () => {
    app.setName(APP_NAME);
    app.setAppUserModelId('com.rok.automation');
    loadClosePreference();
    await startServer();
    createWindow();
    createTray();

    // 自动更新：仅生产环境下生效
    console.log(`[Electron] edition=${edition.id} updateUrl=${edition.updateUrl}`);
    autoUpdater.setFeedURL({ provider: 'generic', url: edition.updateUrl });
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    // 事件转发到渲染进程
    autoUpdater.on('checking-for-update', () => {
      mainWindow?.webContents.send('update-status', { status: 'checking' });
    });

    autoUpdater.on('update-available', (info) => {
      mainWindow?.webContents.send('update-status', { status: 'available', version: info.version });
    });

    autoUpdater.on('update-not-available', () => {
      mainWindow?.webContents.send('update-status', { status: 'idle' });
    });

    autoUpdater.on('download-progress', (progress) => {
      mainWindow?.webContents.send('update-status', {
        status: 'downloading',
        progress: Math.round(progress.percent),
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      mainWindow?.webContents.send('update-status', {
        status: 'downloaded',
        version: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : '',
      });
    });

    autoUpdater.on('error', (err) => {
      console.error(`[Electron] updater error edition=${edition.id}: ${err.message}`);
      mainWindow?.webContents.send('update-status', { status: 'idle' });
    });

    // 启动时检查 + 每 2 小时定时检查（仅生产环境）
    if (!isDev) {
      console.log(`[Electron] startup update check edition=${edition.id}`);
      autoUpdater.checkForUpdatesAndNotify();
      setInterval(() => {
        console.log(`[Electron] scheduled update check edition=${edition.id}`);
        autoUpdater.checkForUpdatesAndNotify();
      }, 2 * 3600 * 1000);
    }

    // 启动远程控制客户端（异步，不阻塞窗口）
    setTimeout(async () => {
      try {
        const status = await licenseService.getStatus();
        if (status.activated && status.deviceFingerprint) {
          const AUTH_URL = process.env.AUTH_SERVER_URL || 'http://106.15.11.158:3456';
          const WS_URL = AUTH_URL.replace(/^http/, 'ws') + '/ws/remote';
          // dev 模式下 server 跑在独立进程，本进程的 remoteClient 无法访问 server 的 TaskService。
          // 改由 server 进程通过 HTTP 触发自己的 RemoteClient 启动。
          if (isDev) {
            try {
              await fetch(`${apiBase}/api/remote/start-client`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wsUrl: WS_URL, deviceId: status.deviceFingerprint }),
              });
              console.log('[Electron] asked server process to start RemoteClient');
            } catch (e) {
              console.error('[Electron] failed to ask server to start RemoteClient:', e);
            }
            return;
          }
          remoteClient.start({
            serverUrl: WS_URL,
            deviceId: status.deviceFingerprint,
            activationCode: status.deviceFingerprint, // 简化：用指纹作为认证 token
          });
          console.log('[Electron] RemoteClient started, WS:', WS_URL);
        }
      } catch (e) {
        console.error('[Electron] failed to start RemoteClient:', e);
      }
    }, 3000);
  });

  app.on('window-all-closed', () => {
    remoteClient.stop();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (mainWindow === null) {
      createWindow();
    }
  });
}
