import { PluginContext } from './PluginContext';
import { Device } from '../device';
import { Vision } from '../vision';
import sharp from 'sharp';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

describe('PluginContext', () => {
  let mockDevice: jest.Mocked<Device>;
  let mockVision: jest.Mocked<Vision>;
  let context: PluginContext;

  beforeEach(() => {
    mockDevice = {
      tap: jest.fn(),
      swipe: jest.fn(),
      inputText: jest.fn(),
      sleep: jest.fn(),
      screenshot: jest.fn().mockResolvedValue(Buffer.from('fake'))
    } as any;

    mockVision = {
      findImage: jest.fn()
    } as any;

    context = new PluginContext(mockDevice, mockVision, { testKey: 'testValue' });
  });

  it('should call device tap', async () => {
    await context.tap(100, 200);
    expect(mockDevice.tap).toHaveBeenCalledWith(100, 200);
  });

  it('should call device swipe', async () => {
    await context.swipe(0, 0, 100, 100, 300);
    // 默认值也会转发下去：useBezier / singleShot
    expect(mockDevice.swipe).toHaveBeenCalledWith(0, 0, 100, 100, 300, false, false);
  });

  it('should forward swipe options', async () => {
    await context.swipe(0, 0, 100, 100, 300, true, true);
    expect(mockDevice.swipe).toHaveBeenCalledWith(0, 0, 100, 100, 300, true, true);
  });

  it('should call device inputText', async () => {
    await context.inputText('hello');
    expect(mockDevice.inputText).toHaveBeenCalledWith('hello');
  });

  it('should get config value', () => {
    expect(context.getConfig('testKey')).toBe('testValue');
    expect(context.getConfig('nonExistent', 'default')).toBe('default');
  });

  it('should log message with prefix', () => {
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
    context.log('test message');
    expect(consoleSpy).toHaveBeenCalledWith('[PluginContext] test message');
    consoleSpy.mockRestore();
  });
});

describe('PluginContext.captureRegion', () => {
  let mockDevice: jest.Mocked<Device>;
  let context: PluginContext;

  /** 造一张指定尺寸的真 PNG，让 sharp 走真实解码路径 */
  async function screenOf(width: number, height: number): Promise<Buffer> {
    return sharp({
      create: { width, height, channels: 3, background: { r: 20, g: 40, b: 60 } },
    }).png().toBuffer();
  }

  beforeEach(() => {
    mockDevice = { screenshot: jest.fn() } as any;
    context = new PluginContext(mockDevice, {} as any, {});
  });

  it('should crop a region that fits inside the screenshot', async () => {
    mockDevice.screenshot.mockResolvedValue(await screenOf(1600, 900));

    const regionPath = await context.captureRegion(1475, 12, 80, 37);

    try {
      const meta = await sharp(regionPath).metadata();
      expect(meta.width).toBe(80);
      expect(meta.height).toBe(37);
    } finally {
      await fs.unlink(regionPath).catch(() => {});
    }
  });

  it('should report actual and requested geometry when the region is out of bounds', async () => {
    // 1280×720 的模拟器上，宝石数量区域 (1475,12,80,37) 会越过右边界
    mockDevice.screenshot.mockResolvedValue(await screenOf(1280, 720));

    await expect(context.captureRegion(1475, 12, 80, 37)).rejects.toThrow(
      /截图尺寸 1280×720.*请求区域 \(1475,12\) 80×37/s
    );
  });
});

/**
 * captureRegion 把截图写到 os.tmpdir() 后交由调用方清理，
 * 而这两个方法各截两张图，中途 tap/sleep/compareImages 都可能抛
 * （tap 内部还会 checkCancellation），所以清理必须在 finally 里。
 *
 * 这里造真实临时文件让 captureRegion 返回，直接断言文件有没有被删掉——
 * 比断言 unlink 被调用更贴近真正关心的行为（fs/promises 的导出也不可 spyOn）。
 */
describe('PluginContext 的临时文件清理', () => {
  let mockDevice: any;
  let mockVision: any;
  let context: PluginContext;
  const created: string[] = [];

  async function tmpFile(tag: string): Promise<string> {
    const p = path.join(os.tmpdir(), `pctest-${tag}-${Date.now()}-${Math.random()}.png`);
    await fs.writeFile(p, 'x');
    created.push(p);
    return p;
  }

  async function exists(p: string): Promise<boolean> {
    try { await fs.access(p); return true; } catch { return false; }
  }

  beforeEach(() => {
    mockDevice = {
      screenshot: jest.fn().mockResolvedValue(Buffer.from('fake')),
      tap: jest.fn(),
      tapRect: jest.fn(),
      sleep: jest.fn(),
    };
    mockVision = { compareImages: jest.fn().mockResolvedValue(0.5) };
    context = new PluginContext(mockDevice, mockVision, {});
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // 断言失败时可能有残留，别把垃圾留在临时目录
    await Promise.all(created.map(p => fs.unlink(p).catch(() => {})));
    created.length = 0;
  });

  it('正常路径清理两张截图', async () => {
    const before = await tmpFile('before');
    const after = await tmpFile('after');
    jest.spyOn(context, 'captureRegion')
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(after);

    const r = await context.checkButtonStateChange(100, 200);

    expect(r.changed).toBe(true);
    expect(await exists(before)).toBe(false);
    expect(await exists(after)).toBe(false);
  });

  it('tap 抛错（含任务取消）时仍清理已截的那张', async () => {
    const before = await tmpFile('before');
    jest.spyOn(context, 'captureRegion').mockResolvedValue(before);
    mockDevice.tap.mockRejectedValue(new Error('任务已取消'));

    await expect(context.checkButtonStateChange(100, 200)).rejects.toThrow('任务已取消');
    expect(await exists(before)).toBe(false);
  });

  it('compareImages 抛错时两张都清理', async () => {
    const before = await tmpFile('before');
    const after = await tmpFile('after');
    jest.spyOn(context, 'captureRegion')
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(after);
    mockVision.compareImages.mockRejectedValue(new Error('比对失败'));

    await expect(context.checkButtonStateChange(100, 200)).rejects.toThrow('比对失败');
    expect(await exists(before)).toBe(false);
    expect(await exists(after)).toBe(false);
  });

  it('Rect 版本同样在异常时清理', async () => {
    const before = await tmpFile('before');
    jest.spyOn(context, 'captureRegion').mockResolvedValue(before);
    mockDevice.tapRect.mockRejectedValue(new Error('任务已取消'));

    await expect(context.checkButtonStateChangeRect(0, 0, 100, 50)).rejects.toThrow('任务已取消');
    expect(await exists(before)).toBe(false);
  });

  describe('withRegion', () => {
    it('返回回调的结果，回调执行期间文件可用，结束后删除', async () => {
      const tmp = await tmpFile('wr');
      jest.spyOn(context, 'captureRegion').mockResolvedValue(tmp);

      let seenInside = false;
      const r = await context.withRegion(0, 0, 10, 10, async (p) => {
        expect(p).toBe(tmp);
        seenInside = await exists(p);   // 回调里文件必须还在
        return 'ocr-result';
      });

      expect(r).toBe('ocr-result');
      expect(seenInside).toBe(true);
      expect(await exists(tmp)).toBe(false);
    });

    it('回调抛错时仍删除文件，并把错误透传出去', async () => {
      const tmp = await tmpFile('wr');
      jest.spyOn(context, 'captureRegion').mockResolvedValue(tmp);

      await expect(
        context.withRegion(0, 0, 10, 10, async () => { throw new Error('OCR 失败'); })
      ).rejects.toThrow('OCR 失败');

      expect(await exists(tmp)).toBe(false);
    });

    it('回调提前 return 也会删除（不依赖调用方记得清理）', async () => {
      const tmp = await tmpFile('wr');
      jest.spyOn(context, 'captureRegion').mockResolvedValue(tmp);

      const r = await context.withRegion(0, 0, 10, 10, async () => null);

      expect(r).toBeNull();
      expect(await exists(tmp)).toBe(false);
    });

    it('captureRegion 自身失败时把错误抛出，不吞掉', async () => {
      jest.spyOn(context, 'captureRegion').mockRejectedValue(new Error('截取区域越界'));

      await expect(
        context.withRegion(0, 0, 10, 10, async () => 'never')
      ).rejects.toThrow('截取区域越界');
    });
  });
});
