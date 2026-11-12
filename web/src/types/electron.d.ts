interface RunningSession {
  running: boolean;
  accountId: string | null;
}

interface ElectronAPI {
  /** 后端源（http://127.0.0.1:<port>），preload 顶层 sendSync 同步注入 */
  apiBase: string;
  getAppVersion: () => Promise<string>;
  getAdbPath: () => Promise<string>;
  getRunningIntent: () => Promise<boolean>;
  setRunningIntent: (value: boolean) => Promise<boolean>;
  getRunningSession: () => Promise<RunningSession>;
  setRunningSession: (value: RunningSession) => Promise<RunningSession>;
  minimizeWindow: () => void;
  closeApp: () => void;
  onUpdateStatus: (callback: (data: { status: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded'; progress?: number; version?: string; releaseNotes?: string }) => void) => () => void;
  installUpdate: () => Promise<void>;
  checkUpdate: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  enterQuizMode: () => Promise<void>;
  exitQuizMode: () => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
