// 后端地址的单一来源。渲染层各处必须在模块顶层同步拿到它——所以 preload 用
// sendSync 同步注入（electronAPI.apiBase），不能改成异步 invoke，
// 否则所有 import 此值的模块会在拿到底前求值为空。
const isElectron = typeof window !== 'undefined' && 'electronAPI' in window;

/**
 * Electron 下的后端源（http://127.0.0.1:<port>，打包版端口由 OS 分配，见
 * docs/superpowers/plans/2026-11-12-dynamic-backend-port.md）。
 * 浏览器部署下为空串，请求走同源相对路径。
 */
export const API_ORIGIN = isElectron
  ? (window.electronAPI?.apiBase ?? 'http://127.0.0.1:3000')
  : '';

/** Electron 下的后端 API 前缀；浏览器部署为 '/api'（dev 由 vite proxy 转发） */
export const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api` : '/api';
