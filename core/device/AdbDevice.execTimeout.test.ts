import { EventEmitter } from 'events';
import { AdbDevice } from './AdbDevice';

/**
 * 线上故障：adb 通道假死时 adb server 会无限等待模拟器回话，注入类命令
 * （tap/swipe）只能靠 30s 兜底超时退出，每次故障浪费 33s。现在注入类命令
 * 单独用 10s 快超时——这类命令正常 2s 内完成，超时基本等于通道假死，
 * 早失败早重连。
 */
describe('AdbDevice 注入类快命令的短超时', () => {
  let device: AdbDevice;
  let execMock: jest.Mock;

  beforeEach(() => {
    device = new AdbDevice('test-device-id');
    (device as any).connected = true;
    execMock = jest.fn().mockResolvedValue({ stdout: '', stderr: '' });
    (device as any).execAsync = execMock;
  });

  it('tap 走 10s 快超时', async () => {
    await device.tap(100, 200);
    expect(execMock).toHaveBeenCalledWith(expect.any(String), { timeout: 10_000 });
  });

  it('tapRect 走 10s 快超时', async () => {
    await device.tapRect(10, 20, 30, 40);
    expect(execMock).toHaveBeenCalledWith(expect.any(String), { timeout: 10_000 });
  });

  it('swipe 走 10s 快超时', async () => {
    await device.swipe(0, 0, 100, 100, 300);
    expect(execMock).toHaveBeenCalledWith(expect.any(String), { timeout: 10_000 });
  });

  it('releaseHold 在 adb 进程永不退出时超时强杀，不无限等待', async () => {
    const hold: any = new EventEmitter();
    hold.exitCode = null;
    hold.kill = jest.fn();
    (device as any).holdProcess = hold;

    jest.useFakeTimers();
    const promise = device.releaseHold();
    await jest.advanceTimersByTimeAsync(10_000);
    await promise;

    expect(hold.kill).toHaveBeenCalled();
    expect((device as any).holdProcess).toBeNull();
    jest.useRealTimers();
  });

  it('releaseHold 在进程正常退出时立即返回并清理定时器', async () => {
    const hold: any = new EventEmitter();
    hold.exitCode = null;
    hold.kill = jest.fn();
    (device as any).holdProcess = hold;

    jest.useFakeTimers();
    const promise = device.releaseHold();
    // close 监听器在 releaseHold 同步段内已注册，可以同步触发
    // （fake timers 会拦下 process.nextTick，所以不能用 nextTick 发）
    hold.emit('close');
    await promise;
    expect((device as any).holdProcess).toBeNull();

    // 定时器已清理：再推进不会触发强杀
    await jest.advanceTimersByTimeAsync(10_000);
    expect(hold.kill).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});
