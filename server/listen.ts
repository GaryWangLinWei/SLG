import type Koa from 'koa';
import { AddressInfo } from 'net';

export interface Listening {
  /** 实际监听端口（传入 0 时由 OS 分配空闲端口） */
  port: number;
  /** 关闭监听（测试清理 / 优雅停机用） */
  close: () => void;
}

/**
 * 监听并在成功后 resolve 实际端口与关闭句柄。
 * 失败（EADDRINUSE / EACCES 等）时 reject，由调用方决定如何呈现。
 * 独立成纯函数以便单测：server/index.ts 有 licenseService.init、YOLO 初始化等
 * 模块级副作用，无法直接对它做"连续两次启动"的测试。
 */
export function listenWhenReady(app: Koa, host: string, port: number): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () => server.close(),
      });
    });
    server.on('error', reject);
  });
}
