import { contextBridge, ipcRenderer } from 'electron';

type RunningSession = { running: boolean; accountId: string | null };

// 同步取后端地址（主进程在启动后端后已就绪）。渲染层 apiBase.ts 等模块在顶层同步求值，
// 不能用异步 invoke；sendSync 仅在 preload 初始化时阻塞一次。
const apiBase = ipcRenderer.sendSync('slg-api-base') as string;

contextBridge.exposeInMainWorld('electronAPI', {
  apiBase,
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getAdbPath: () => ipcRenderer.invoke('get-adb-path'),
  getRunningIntent: () => ipcRenderer.invoke('get-running-intent'),
  setRunningIntent: (value: boolean) => ipcRenderer.invoke('set-running-intent', value),
  getRunningSession: () => ipcRenderer.invoke('get-running-session'),
  setRunningSession: (value: RunningSession) => ipcRenderer.invoke('set-running-session', value),
  minimizeWindow: () => ipcRenderer.send('minimize-window'),
  closeApp: () => ipcRenderer.send('close-app'),
  onUpdateStatus: (callback: (data: { status: string; progress?: number; version?: string; releaseNotes?: string }) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('update-status', handler);
    return () => { ipcRenderer.removeListener('update-status', handler); };
  },
  installUpdate: () => ipcRenderer.invoke('install-update'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  saveTextFile: (defaultName: string, content: string) => ipcRenderer.invoke('save-text-file', defaultName, content),
  enterQuizMode: () => ipcRenderer.invoke('quiz-mode:enter'),
  exitQuizMode: () => ipcRenderer.invoke('quiz-mode:exit'),
});

declare global {
  interface Window {
    electronAPI: {
      apiBase: string;
      getAppVersion: () => Promise<string>;
      getAdbPath: () => Promise<string>;
      getRunningIntent: () => Promise<boolean>;
      setRunningIntent: (value: boolean) => Promise<boolean>;
      getRunningSession: () => Promise<RunningSession>;
      setRunningSession: (value: RunningSession) => Promise<RunningSession>;
      minimizeWindow: () => void;
      closeApp: () => void;
      onUpdateStatus: (callback: (data: { status: string; progress?: number; version?: string; releaseNotes?: string }) => void) => () => void;
      installUpdate: () => Promise<void>;
      checkUpdate: () => Promise<void>;
      openExternal: (url: string) => Promise<void>;
      saveTextFile: (defaultName: string, content: string) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>;
      enterQuizMode: () => Promise<void>;
      exitQuizMode: () => Promise<void>;
    };
  }
}
