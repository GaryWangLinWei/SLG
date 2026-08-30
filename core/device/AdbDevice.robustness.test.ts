import { AdbDevice } from './AdbDevice';

/**
 * 线上两起故障都出在 swipeHuman：
 *  - 一个用户任务永久挂住（日志停在滑动前一步，无报错）——execAsync 是裸
 *    promisify(exec)，没有 timeout，而 swipeHuman 的命令串要在设备端串行跑
 *    几十个 input 进程，设备一卡 promise 就永不 resolve。
 *  - 一个用户直接报错中断（device not found）——swipeHuman 失败后把错误抛给
 *    调用方，而 swipe() 遇到同样情况会退回分段继续跑。长时间无人值守的螺旋
 *    循环不该因一次瞬时断连崩掉。
 */
describe('adb 命令超时兜底', () => {
  function stub() {
    const dev: any = new AdbDevice('x');
    const calls: Array<{ cmd: string; options: any }> = [];
    dev.execAsync = jest.fn(async (cmd: string, options: any) => {
      calls.push({ cmd, options });
      return { stdout: '', stderr: '' };
    });
    dev.connected = true;
    return { dev, calls };
  }

  it('execShell 默认带超时，任何命令都不能永久挂住', async () => {
    const { dev, calls } = stub();
    await dev.execShell('input motionevent UP 1 2');

    expect(calls).toHaveLength(1);
    expect(calls[0].options?.timeout).toBeGreaterThan(0);
  });

  it('execShell 可传入更短的超时', async () => {
    const { dev, calls } = stub();
    await dev.execShell('whatever', 1234);

    expect(calls[0].options.timeout).toBe(1234);
  });

  it('swipeHuman 按命令规模算超时，不用默认的长兜底', async () => {
    const { dev, calls } = stub();
    dev.jitterCoord = (v: number) => v;
    await dev.swipeHuman(850, 700, 850, 200, 500);

    const gesture = calls.find(c => c.cmd.includes('motionevent DOWN'));
    expect(gesture).toBeDefined();
    expect(gesture!.options.timeout).toBeGreaterThan(500);   // 至少覆盖 duration
    expect(gesture!.options.timeout).toBeLessThan(30000);    // 但短于全局兜底
  });
});

describe('swipeHuman 失败回退', () => {
  function stub(opts: { failGesture?: boolean } = {}) {
    const dev: any = new AdbDevice('x');
    const shellCmds: string[] = [];
    const adbCmds: string[] = [];
    dev.connected = true;
    dev.execShell = async (c: string) => {
      shellCmds.push(c);
      if (opts.failGesture && c.includes('DOWN')) {
        throw new Error("device '127.0.0.1:7555' not found");
      }
      return { stdout: '', stderr: '' };
    };
    dev.execAdb = async (c: string) => { adbCmds.push(c); };
    dev.jitterCoord = (v: number) => v;
    return { dev, shellCmds, adbCmds };
  }

  it('手势失败时退回普通滑动继续跑，不把错误抛给调用方', async () => {
    const { dev, shellCmds, adbCmds } = stub({ failGesture: true });

    // 不再 rejects——螺旋这类长循环不该因一次断连崩掉
    await expect(dev.swipeHuman(850, 700, 850, 200, 500)).resolves.toBeUndefined();

    // 补发过 UP，避免手指卡在按下状态
    expect(shellCmds.some(c => /^input motionevent UP /.test(c))).toBe(true);
    // 并且确实退回了分段 input swipe
    expect(adbCmds.length).toBeGreaterThanOrEqual(1);
    expect(adbCmds.every(c => c.includes('input swipe'))).toBe(true);
  });

  it('回退后的滑动仍走到目标位移', async () => {
    const { dev, adbCmds } = stub({ failGesture: true });
    await dev.swipeHuman(850, 700, 850, 200, 500);

    // 分段实现最后一段落在终点附近（末段带 ±7px 抖动）
    const last = adbCmds[adbCmds.length - 1];
    const m = last.match(/input swipe \d+ \d+ (\d+) (\d+) /);
    expect(m).not.toBeNull();
    expect(Number(m![2])).toBeGreaterThanOrEqual(190);
    expect(Number(m![2])).toBeLessThanOrEqual(210);
  });

  it('正常路径不触发回退', async () => {
    const { dev, adbCmds } = stub();
    await dev.swipeHuman(850, 700, 850, 200, 500);
    expect(adbCmds).toHaveLength(0);
  });
});
