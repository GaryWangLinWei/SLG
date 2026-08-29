describe('isDebugCaptureEnabled', () => {
  const ORIGINAL = process.env.SLG_DEBUG_CAPTURE;

  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.SLG_DEBUG_CAPTURE;
    else process.env.SLG_DEBUG_CAPTURE = ORIGINAL;
    jest.resetModules();
  });

  /** 每次重新加载模块，让 doMock 的 electron 生效 */
  function load(): () => boolean {
    return require('./debugCapture').isDebugCaptureEnabled;
  }

  describe('显式开关优先级最高', () => {
    it('SLG_DEBUG_CAPTURE=1 强制开启（即使是打包环境）', () => {
      process.env.SLG_DEBUG_CAPTURE = '1';
      jest.doMock('electron', () => ({ app: { isPackaged: true } }));
      expect(load()()).toBe(true);
    });

    it('SLG_DEBUG_CAPTURE=0 强制关闭（即使是开发环境）', () => {
      process.env.SLG_DEBUG_CAPTURE = '0';
      jest.doMock('electron', () => ({ app: { isPackaged: false } }));
      expect(load()()).toBe(false);
    });
  });

  describe('Electron 进程内按 isPackaged 判断', () => {
    it('打包环境（生产）不写盘', () => {
      delete process.env.SLG_DEBUG_CAPTURE;
      jest.doMock('electron', () => ({ app: { isPackaged: true } }));
      expect(load()()).toBe(false);
    });

    it('未打包（Electron 开发）写盘', () => {
      delete process.env.SLG_DEBUG_CAPTURE;
      jest.doMock('electron', () => ({ app: { isPackaged: false } }));
      expect(load()()).toBe(true);
    });
  });

  describe('拿不到 Electron app 时保守关闭', () => {
    it('electron 模块不存在（纯 node 后端）不写盘', () => {
      delete process.env.SLG_DEBUG_CAPTURE;
      jest.doMock('electron', () => { throw new Error('Cannot find module'); });
      expect(load()()).toBe(false);
    });

    it('require 返回字符串路径时不写盘', () => {
      // 纯 node 下 require('electron') 不抛错，返回可执行文件路径。
      // 只靠 try/catch 会捕获到读 app.isPackaged 的 TypeError，意图完全走偏，
      // 所以必须检查模块形状——这条用例守护的就是那个坑。
      delete process.env.SLG_DEBUG_CAPTURE;
      jest.doMock('electron', () => 'C:/path/to/electron.exe');
      expect(load()()).toBe(false);
    });

    it('app 存在但 isPackaged 不是布尔值时不写盘', () => {
      delete process.env.SLG_DEBUG_CAPTURE;
      jest.doMock('electron', () => ({ app: {} }));
      expect(load()()).toBe(false);
    });
  });

  it('真实测试环境（jest 跑在纯 node 里）默认不写盘', () => {
    // 不 mock electron，走真实 require——测试进程不该产生调试截图
    delete process.env.SLG_DEBUG_CAPTURE;
    expect(load()()).toBe(false);
  });
});
