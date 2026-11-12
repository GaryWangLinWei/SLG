export const CONFIG = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 3000,
  // 只绑定回环：内网手机模式已退役，局域网设备没有任何理由访问本机 API
  // （licenseGuard 只拦未激活，已激活的 /api/device/* 等对 LAN 全开是实际暴露面）
  HOST: process.env.HOST || '127.0.0.1',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  STATIC_DIR: process.env.STATIC_DIR || './web/build'
};
