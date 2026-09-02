/**
 * 统一外链打开：Electron 里交给外壳用系统浏览器打开（避免在应用内导航丢状态），
 * 纯 Web 环境里新开标签页。所有跳官网/帮助/升级的入口都走这里。
 */
export function openExternalUrl(url: string): void {
  const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;
  if (isElectron && window.electronAPI?.openExternal) {
    void window.electronAPI.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
