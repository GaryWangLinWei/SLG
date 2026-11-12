import Koa from 'koa';
import { listenWhenReady } from './listen';

function makeApp(): Koa {
  const app = new Koa();
  app.use(async (ctx) => { ctx.body = { ok: true }; });
  return app;
}

describe('listenWhenReady', () => {
  test('port 0 → resolve 出非 0 的实际端口', async () => {
    const app = makeApp();
    const l = await listenWhenReady(app, '127.0.0.1', 0);
    expect(l.port).toBeGreaterThan(0);
    l.close();
  });

  test('两次 port 0 监听得到不同端口', async () => {
    const l1 = await listenWhenReady(makeApp(), '127.0.0.1', 0);
    const l2 = await listenWhenReady(makeApp(), '127.0.0.1', 0);
    expect(l1.port).not.toBe(l2.port);
    l1.close();
    l2.close();
  });

  test('端口被占用时 reject（EADDRINUSE）', async () => {
    const l1 = await listenWhenReady(makeApp(), '127.0.0.1', 0);
    try {
      await expect(listenWhenReady(makeApp(), '127.0.0.1', l1.port))
        .rejects.toThrow(/EADDRINUSE/);
    } finally {
      l1.close();
    }
  });
});
