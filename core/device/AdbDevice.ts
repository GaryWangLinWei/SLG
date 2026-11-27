import { Device, SwipeHumanOptions } from './Device';
import { Point } from '../types';
import {
  planSwipeProfile,
  joinMotioneventCmd,
  effectivePointCount,
  SWIPE_MAX_CMD_CHARS,
} from './swipeProfile';
import { exec, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';

// ADB路径配置
let ADB_PATH_OVERRIDE: string | null = null;

export function setAdbPath(path: string) {
  ADB_PATH_OVERRIDE = path;
}

export function getAdbPath(): string {
  return ADB_PATH_OVERRIDE || process.env.ADB_PATH || 'D:/SLG/tools/platform-tools/platform-tools/adb.exe';
}

export const ADB_PATH = getAdbPath();

/**
 * 任何 adb 命令的兜底超时。
 *
 * 裸 promisify(exec) 没有 timeout：设备卡住时 promise 永不 resolve，任务会显示
 * "正在进行"却永久挂死——没有报错、没有日志、也不会被取消轮询捕获。线上就出过
 * 这种故障（日志停在滑动前一步）。这个值取得比任何正常命令都宽松，只用来兜住
 * 挂死；需要更早失败的调用（如拟人滑动）自己传更短的值。
 */
const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
/** exec-out screencap 子进程的硬超时：进程被杀后走重连重试，防止无限挂起 */
const SCREENSHOT_SPAWN_TIMEOUT_MS = 30_000;
/**
 * 注入类快命令（tap/swipe 等 input 操作）的执行超时。这类命令正常 2 秒内必完成；
 * adb 通道假死时 adb server 会无限等待模拟器回话，尽早超时触发重连重试，
 * 把每次故障的卡顿代价从 30s 压到 10s 左右。
 */
const FAST_EXEC_TIMEOUT_MS = 10_000;

/** screencap 之类的输出可能很大，别让 maxBuffer 成为新的失败点 */
const EXEC_MAX_BUFFER = 64 * 1024 * 1024;

export interface RandomizationConfig {
  enabled: boolean;
  tapOffset: number;
  sleepJitter: number;  // 0~1, sleep-only-add percentage
}

const DEFAULT_RAND_CONFIG: RandomizationConfig = {
  enabled: true,
  tapOffset: 7,
  sleepJitter: 0.3,
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(buf: Buffer): boolean {
  return buf.length > PNG_SIGNATURE.length && buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

/**
 * 还原被 CRLF 翻译污染的二进制流：部分模拟器的 adb 通道会把 stdout 里的
 * 每个 0x0A 换成 0x0D 0x0A，PNG 头随即失效。仅在原始 buffer 已判定非法时调用，
 * 还原后仍需重新校验签名，避免误伤本就含 0x0D0A 的正常图像数据。
 */
function unmangleCrlf(buf: Buffer): Buffer {
  const out = Buffer.allocUnsafe(buf.length);
  let n = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) continue; // 丢掉 CR，保留紧随的 LF
    out[n++] = buf[i];
  }
  return out.subarray(0, n);
}

/** PNG 签名在流中的偏移，找不到返回 -1 */
function findPngSignature(buf: Buffer): number {
  return buf.indexOf(PNG_SIGNATURE);
}

/**
 * 签名的 0x0D 被通道吞掉后的样子（CRLF→LF 方向的污染）。
 * 这个方向不可逆：PNG 数据里本来就有大量单独的 0x0A，无法知道哪些原本带 CR。
 */
const PNG_SIGNATURE_CR_EATEN = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x1a, 0x0a]);

/**
 * 给损坏的截图数据生成诊断文本。
 *
 * 线上遇到过"1386556 字节但非法"——字节数正常说明不是截断，但只凭字节数无法判断
 * 是哪种污染。普通用户不可能去抓二进制，所以判断依据必须写进错误消息里，
 * 用户把日志发过来就能定位。
 */
function describeCorruptBuffer(buf: Buffer): string {
  const head = buf.subarray(0, 32);
  const hex = [...head].map(b => b.toString(16).padStart(2, '0')).join(' ');
  // 非可打印字符统一显示成 '.'，一眼能看出是不是 WARNING/error 之类的文本
  const printable = [...head].map(b => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');

  const lines = [`  前 32 字节: ${hex}`, `  可打印预览: "${printable}"`];

  const at = findPngSignature(buf);
  if (at > 0) {
    lines.push(`  PNG 签名位于偏移 ${at}（前面混入了噪声，本应被自动跳过）`);
  } else if (buf.indexOf(PNG_SIGNATURE_CR_EATEN) !== -1) {
    lines.push(
      '  检测到签名中的 CR 被吞（CRLF→LF 污染），该方向不可逆：' +
      'PNG 数据里本就有单独的 0x0A，无法还原。需要换截图通道（如 screencap 写文件后 adb pull）'
    );
  } else {
    lines.push('  未找到 PNG 签名（整段数据都不是截图，可能是 screencap 报错文本或空输出）');
  }
  return lines.join('\n');
}

export class AdbDevice implements Device {
  private connected: boolean = false;
  private deviceId: string;
  /** 最近一次 connect() 是否执行了 adb kill-server/start-server 重置 */
  private connectResetAdb: boolean = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 3; // 最多重连 3 次
  private reconnectDelayMs = 3000; // 重连间隔 3 秒
  /** screencap 退出码为 0 但输出不是合法 PNG 时的额外重试次数 */
  private maxCorruptRetries = 2;
  private corruptRetryDelayMs = 300;
  private randConfig: RandomizationConfig = { ...DEFAULT_RAND_CONFIG };
  private touchCalibration: { maxX: number; maxY: number } | null = null;
  /**
   * 诊断事件钩子：重连、超时强杀等底层故障事件。默认只进 console（用户看不到），
   * 上层（TaskService）在任务执行期间把它接到任务日志上，让"adb 卡了 30 秒后
   * 自动重连恢复"这类故障在界面上可见，而不是表现为莫名其妙的慢。
   */
  onDiagnosticLog: ((msg: string) => void) | null = null;

  private diag(msg: string): void {
    console.log(msg);
    try {
      this.onDiagnosticLog?.(msg);
    } catch { /* 钩子异常不能影响设备层 */ }
  }

  private jitter(n: number): number {
    if (!this.randConfig.enabled) return n;
    return n * (1 + Math.random() * this.randConfig.sleepJitter);
  }

  private jitterCoord(v: number): number {
    if (!this.randConfig.enabled) return v;
    const offset = this.randConfig.tapOffset;
    const sign = Math.random() < 0.5 ? -1 : 1;
    const magnitude = offset * Math.random() * Math.random();
    return Math.round(v + sign * magnitude);
  }

  private biasedPointInRect(x1: number, y1: number, x2: number, y2: number): { x: number; y: number } {
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    const centerX = (left + right) / 2;
    const centerY = (top + bottom) / 2;
    const halfW = (right - left) / 2;
    const halfH = (bottom - top) / 2;
    const biasedOffset = (range: number) => {
      const sign = Math.random() < 0.5 ? -1 : 1;
      return sign * range * Math.random() * Math.random();
    };
    const x = Math.max(left, Math.min(right, Math.round(centerX + biasedOffset(halfW))));
    const y = Math.max(top, Math.min(bottom, Math.round(centerY + biasedOffset(halfH))));
    return { x, y };
  }

  setRandomizationEnabled(enabled: boolean): void {
    this.randConfig.enabled = enabled;
  }

  setRandomizationConfig(config: Partial<RandomizationConfig>): void {
    Object.assign(this.randConfig, config);
  }

  /**
   * exec 包装：统一带上超时和 maxBuffer。
   * 子类/测试可以整体替换这个字段。
   */
  protected execAsync = (
    cmd: string,
    options: { timeout?: number; maxBuffer?: number } = {}
  ): Promise<{ stdout: string; stderr: string }> =>
    promisify(exec)(cmd, {
      timeout: DEFAULT_EXEC_TIMEOUT_MS,
      maxBuffer: EXEC_MAX_BUFFER,
      ...options,
    }) as unknown as Promise<{ stdout: string; stderr: string }>;

  constructor(deviceId: string) {
    if (!deviceId) throw new Error('AdbDevice 必须传入 deviceId');
    this.deviceId = deviceId;
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  /** 最近一次 connect() 是否触发了 adb server 重置（用于给用户更准确的提示） */
  didResetAdbOnLastConnect(): boolean {
    return this.connectResetAdb;
  }

  async connect(): Promise<boolean> {
    this.connectResetAdb = false;
    try {
      if (await this.tryConnectOnce()) {
        this.connected = true;
        this.reconnectAttempts = 0;
        return true;
      }

      // 首次连接失败：ADB server 可能处于坏状态（版本冲突、残留僵死进程等）。
      // 用户反馈"重启电脑后能连上"即根因在此——重启会重置 adb server。
      // 这里自动 kill-server / start-server 后重试一次，避免用户重启电脑。
      this.diag(`[ADB] 首次连接 ${this.deviceId} 未找到设备，重置 adb server 后重试...`);
      this.connectResetAdb = true;
      try {
        await this.execAsync(`"${getAdbPath()}" kill-server`);
      } catch (e) {
        console.log(`[ADB] kill-server 异常（可忽略）: ${(e as Error).message}`);
      }
      try {
        await this.execAsync(`"${getAdbPath()}" start-server`);
      } catch (e) {
        console.error(`[ADB] start-server 失败:`, e);
      }

      if (await this.tryConnectOnce()) {
        this.connected = true;
        this.reconnectAttempts = 0;
        this.diag(`[ADB] 重置 adb server 后连接 ${this.deviceId} 成功`);
        return true;
      }

      console.error(`ADB连接失败 (${this.deviceId}): 重置 adb server 后仍未找到设备`);
      return false;
    } catch (e) {
      console.error(`ADB连接异常 (${this.deviceId}):`, e);
      return false;
    }
  }

  /**
   * 执行一次 connect + devices 查询，返回设备是否在线。
   * 仅 host:port 形式（网络设备）需要 adb connect；USB 设备如 emulator-5554 无需。
   */
  private async tryConnectOnce(): Promise<boolean> {
    if (this.deviceId.includes(':')) {
      try {
        const { stdout } = await this.execAsync(`"${getAdbPath()}" connect ${this.deviceId}`);
        if (stdout && stdout.trim()) console.log(`[ADB] connect ${this.deviceId}: ${stdout.trim()}`);
      } catch (e) {
        console.log(`[ADB] connect ${this.deviceId} 异常: ${(e as Error).message}`);
      }
    }

    const { stdout } = await this.execAsync(`"${getAdbPath()}" devices`);
    const devices = stdout.split('\n')
      .filter(line => line.includes('\tdevice'))
      .map(line => line.split('\t')[0].trim());

    return devices.includes(this.deviceId);
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async getDeviceInfo(): Promise<{ width: number; height: number }> {
    return { width: 1080, height: 1920 };
  }

  /**
   * 执行任意 ADB shell 命令，返回 stdout（不经 input/screencap 包装）。
   * 用于 am force-stop / monkey 等系统命令。
   */
  /**
   * 执行任意 ADB shell 命令，返回 stdout（不经 input/screencap 包装）。
   * 用于 am force-stop / monkey 等系统命令。
   *
   * @param timeoutMs 覆盖默认兜底超时。命令规模已知时应传（例如拟人滑动按
   *                  点数和时长估算），这样卡住能更早失败并让上层重试。
   */
  async execShell(cmd: string, timeoutMs?: number): Promise<{ stdout: string; stderr: string }> {
    if (!this.connected) throw new Error('Device not connected');
    const fullCmd = `"${getAdbPath()}" -s ${this.deviceId} shell ${cmd}`;
    const options = { timeout: timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS };

    try {
      const result = await this.execAsync(fullCmd, options);
      this.reconnectAttempts = 0;
      return { stdout: result.stdout, stderr: result.stderr };
    } catch (e) {
      if (this.reconnectAttempts >= this.maxReconnectAttempts) {
        this.connected = false;
        throw new Error(`ADB execShell 失败（已重连 ${this.maxReconnectAttempts} 次）: ${e}`);
      }
      this.reconnectAttempts++;
      this.diag(`[ADB] execShell 失败，尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
      await new Promise(r => setTimeout(r, this.reconnectDelayMs));
      await this.connect();
      if (!this.connected) {
        throw new Error('ADB execShell 失败：设备断连，重连失败');
      }
      const result = await this.execAsync(fullCmd, options);
      this.reconnectAttempts = 0;
      return { stdout: result.stdout, stderr: result.stderr };
    }
  }

  /**
   * Execute an ADB shell command with auto-reconnect on failure.
   * If the command fails, attempt to reconnect once and retry.
   */
  private async execAdb(command: string, description: string, timeoutMs?: number): Promise<void> {
    if (!this.connected) throw new Error('Device not connected');

    const execOptions = timeoutMs ? { timeout: timeoutMs } : {};

    try {
      await this.execAsync(command, execOptions);
      this.reconnectAttempts = 0;
    } catch (e) {
      if (this.reconnectAttempts >= this.maxReconnectAttempts) {
        this.connected = false;
        throw new Error(`ADB ${description} 失败（已重连 ${this.maxReconnectAttempts} 次）: ${e}`);
      }

      this.reconnectAttempts++;
      this.diag(`[ADB] ${description} 失败，尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);

      // 延迟后重连，给模拟器启动时间
      await new Promise(r => setTimeout(r, this.reconnectDelayMs));
      await this.connect();

      if (!this.connected) {
        throw new Error(`ADB ${description} 失败：设备断连，重连失败`);
      }

      // 重试命令
      await this.execAsync(command, execOptions);
      this.reconnectAttempts = 0;
    }
  }

  async screenshot(savePath?: string): Promise<Buffer> {
    if (!this.connected) throw new Error('Device not connected');

    if (savePath) {
      const remotePath = '/sdcard/screen.png';
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell screencap -p ${remotePath}`, '截图'
      );
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} pull ${remotePath} "${savePath}"`, '拉取截图'
      );
      return fs.promises.readFile(savePath);
    }

    // exec-out bypasses shell, outputs raw binary PNG via spawn
    return new Promise<Buffer>((resolve, reject) => {
      let corruptAttempts = 0;
      const doSpawn = () => {
        const child = spawn(getAdbPath(), ['-s', this.deviceId, 'exec-out', 'screencap', '-p'], {
          stdio: ['ignore', 'pipe', 'pipe']
        });
        const chunks: Buffer[] = [];
        let settled = false;
        // exec-out 进程不走 execAsync 的 30s 超时。模拟器渲染线程被饿停、adb 通道
        // 假死时 screencap 会永远不退出，这里不加兜底就会让整个任务无限挂起
        // （线上事故：任务"运行中"4 小时无任何日志）。超时后强杀进程，
        // 走与其他失败相同的重连重试。
        const killTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          clearTimeout(killTimer);
          child.kill();
          void failOrRetry(new Error(`screencap 超时 ${SCREENSHOT_SPAWN_TIMEOUT_MS / 1000}s（adb/模拟器无响应），已强制结束进程并重连`));
        }, SCREENSHOT_SPAWN_TIMEOUT_MS);
        const settle = () => {
          if (settled) return false;
          settled = true;
          clearTimeout(killTimer);
          return true;
        };
        /** 与 close(code!==0) 相同的失败处理：重连次数用尽则 reject，否则重连后重试 */
        const failOrRetry = async (err: Error) => {
          if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            this.connected = false;
            reject(new Error(`截图失败（已重连 ${this.maxReconnectAttempts} 次）: ${err.message}`));
            return;
          }
          this.reconnectAttempts++;
          this.diag(`[ADB] 截图失败（${err.message}），尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
          // 延迟后重连，给模拟器启动时间
          await new Promise(r => setTimeout(r, this.reconnectDelayMs));
          await this.connect();
          if (!this.connected) {
            reject(new Error('截图失败：设备断连，重连失败'));
            return;
          }
          doSpawn();
        };
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.on('close', async (code) => {
          if (!settle()) return;
          if (code === 0) {
            const raw = Buffer.concat(chunks);
            // screencap 可能退出码为 0 却输出空/截断/被 CRLF 污染的数据，
            // 直接交给 sharp 会抛 "Input buffer contains unsupported image format"。
            let buf = isPng(raw) ? raw : unmangleCrlf(raw);
            if (!isPng(buf)) {
              // 有些模拟器会在二进制前混入 linker 警告等文本，签名不在开头。
              // 能定位到签名就直接从那里截断，比重新截图快且成功率更高。
              const at = findPngSignature(raw);
              if (at > 0) {
                const noise = raw.subarray(0, Math.min(at, 64)).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
                console.log(`[ADB] 截图前混入 ${at} 字节噪声，已跳过（内容: "${noise}"）`);
                buf = raw.subarray(at);
              }
            }
            if (isPng(buf)) {
              this.reconnectAttempts = 0;
              resolve(buf);
              return;
            }
            if (corruptAttempts >= this.maxCorruptRetries) {
              // 截图内容坏不代表设备断连，保持 connected 让上层可以继续重试
              reject(new Error(
                `截图内容非法（已重试 ${this.maxCorruptRetries} 次，最后一次 ${raw.length} 字节）：` +
                `可能是模拟器 screencap 异常\n${describeCorruptBuffer(raw)}`
              ));
              return;
            }
            corruptAttempts++;
            this.diag(`[ADB] 截图内容非法（${raw.length} 字节），重新截图 (${corruptAttempts}/${this.maxCorruptRetries})...`);
            await new Promise(r => setTimeout(r, this.corruptRetryDelayMs));
            doSpawn();
            return;
          }
          void failOrRetry(new Error(`exit code ${code}`));
        });
        child.on('error', (e) => {
          if (!settle()) return;
          void failOrRetry(e instanceof Error ? e : new Error(String(e)));
        });
      };
      doSpawn();
    });
  }

  async tap(x: number, y: number): Promise<void> {
    const tx = this.jitterCoord(x);
    const ty = this.jitterCoord(y);
    if (this.randConfig.enabled) {
      const pressDuration = 50 + Math.floor(Math.random() * 101); // 50-150ms
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${tx} ${ty} ${tx} ${ty} ${pressDuration}`,
        `按压 (${x},${y})→(${tx},${ty}) dur=${pressDuration}`,
        FAST_EXEC_TIMEOUT_MS
      );
    } else {
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input tap ${tx} ${ty}`,
        `点击 (${x},${y})→(${tx},${ty})`,
        FAST_EXEC_TIMEOUT_MS
      );
    }
  }

  async tapRect(x1: number, y1: number, x2: number, y2: number): Promise<void> {
    const { x, y } = this.randConfig.enabled
      ? this.biasedPointInRect(x1, y1, x2, y2)
      : { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
    if (this.randConfig.enabled) {
      const pressDuration = 50 + Math.floor(Math.random() * 101); // 50-150ms
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${x} ${y} ${x} ${y} ${pressDuration}`,
        `范围按压 (${x1},${y1})-(${x2},${y2})→(${x},${y}) dur=${pressDuration}`,
        FAST_EXEC_TIMEOUT_MS
      );
    } else {
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input tap ${x} ${y}`,
        `范围点击 (${x1},${y1})-(${x2},${y2})→(${x},${y})`,
        FAST_EXEC_TIMEOUT_MS
      );
    }
  }

  async tapPoint(point: Point): Promise<void> {
    await this.tap(point.x, point.y);
  }

  /**
   * 二次贝塞尔曲线生成自然滑动轨迹
   * 随机控制点模拟人类滑动的自然曲线偏移
   */
  private bezierCurve(x1: number, y1: number, x2: number, y2: number, steps: number): Array<{ x: number; y: number }> {
    // 随机控制点：偏离直线 15-35px，模拟自然手部抖动
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const offsetX = (Math.random() * 2 - 1) * (15 + Math.random() * 20);
    const offsetY = (Math.random() * 2 - 1) * (15 + Math.random() * 20);
    const cx = midX + offsetX;
    const cy = midY + offsetY;

    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      // easeOutQuad 缓动函数：先快后慢，模拟人类滑动减速停止的自然特征
      const easeT = 1 - (1 - t) * (1 - t);
      // 二次贝塞尔公式
      const x = Math.round((1 - easeT) * (1 - easeT) * x1 + 2 * (1 - easeT) * easeT * cx + easeT * easeT * x2);
      const y = Math.round((1 - easeT) * (1 - easeT) * y1 + 2 * (1 - easeT) * easeT * cy + easeT * easeT * y2);
      points.push({ x, y });
    }
    return points;
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, duration: number = 500, useBezier: boolean = false, singleShot: boolean = false): Promise<void> {
    const sx1 = this.jitterCoord(x1);
    const sy1 = this.jitterCoord(y1);
    const sx2 = this.jitterCoord(x2);
    const sy2 = this.jitterCoord(y2);
    const jitteredDuration = Math.round(this.randConfig.enabled
      ? duration * (0.8 + Math.random() * 0.4)
      : duration);

    // singleShot：一条原始 input swipe，不分段（用于短 fling 触发惯性）
    if (singleShot) {
      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${sx1} ${sy1} ${sx2} ${sy2} ${jitteredDuration}`,
        `单次滑动 (${x1},${y1})→(${x2},${y2}) dur=${jitteredDuration}`,
        FAST_EXEC_TIMEOUT_MS
      );
      return;
    }

    if (!this.randConfig.enabled || !useBezier) {
      // 普通直线滑动（默认）：3-5 段 + Y 轴微小偏移
      if (!this.randConfig.enabled) {
        await this.execAdb(
          `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${sx1} ${sy1} ${sx2} ${sy2} ${jitteredDuration}`,
          `滑动 (${x1},${y1})→(${x2},${y2}) dur=${jitteredDuration}`,
          FAST_EXEC_TIMEOUT_MS
        );
        return;
      }

      const segments = 3 + Math.floor(Math.random() * 3); // 3-5
      const segDuration = Math.round(jitteredDuration / segments);
      let cx = sx1, cy = sy1;

      for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        const nx = Math.round(sx1 + (sx2 - sx1) * t);
        const ny = Math.round(sy1 + (sy2 - sy1) * t + (Math.random() * 2 - 1) * 7);
        await this.execAdb(
          `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${cx} ${cy} ${nx} ${ny} ${segDuration}`,
          `滑动段${i}/${segments} (${cx},${cy})→(${nx},${ny}) dur=${segDuration}`,
          FAST_EXEC_TIMEOUT_MS
        );
        cx = nx;
        cy = ny;
      }
      return;
    }

    // 贝塞尔曲线滑动（仅 useBezier=true 时启用）：5-8 段，先快后慢，自然曲线
    const segments = 5 + Math.floor(Math.random() * 4); // 5-8 段
    const points = this.bezierCurve(sx1, sy1, sx2, sy2, segments);

    // 每段时长不均匀：前段快，后段慢（模拟减速）
    const baseDuration = jitteredDuration / segments;
    let cx = sx1, cy = sy1;

    for (let i = 1; i < points.length; i++) {
      const { x: nx, y: ny } = points[i];
      // 进度越往后，段时长越长（减速效果）
      const progress = i / segments;
      const segDuration = Math.round(baseDuration * (0.6 + progress * 0.8));

      await this.execAdb(
        `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${cx} ${cy} ${nx} ${ny} ${segDuration}`,
        `贝塞尔滑动段${i}/${segments} (${cx},${cy})→(${nx},${ny}) dur=${segDuration}`,
        FAST_EXEC_TIMEOUT_MS
      );
      cx = nx;
      cy = ny;
    }
  }

  /**
   * 拟人连续滑动：一次不间断的手势走完曲线轨迹。
   *
   * 与 `swipe()` 的区别：`swipe()` 在随机化开启时会拆成多条独立的 `input swipe`，
   * 每条都是完整的"按下→抬起"，所以游戏收到的是几次断开的触摸——短段可能被当成
   * 点击，每个段尾还各自触发一次惯性。这里改为把整串
   * `input motionevent DOWN/MOVE/UP` 拼进**一次** shell 调用（同 `dragNoFling` 的
   * 模式），序列中不出现 UP，因此全程是一个手势，时序由设备端 sleep 控制。
   *
   * 轨迹为三次贝塞尔曲线（垂直方向随机偏移，弓形或 S 形）+ 人类速度剖面
   * （起步加速、中段匀速），点距的疏密体现速度变化。
   *
   * 只抖动起点，终点按位移推算：两端各自独立抖动会破坏位移精度，也会把路径拧成
   * 无法控制的形状（同 `dragNoFling` 的取舍）。位移本身另外抖两个维度——沿滑动方向
   * 抖长度、再整体旋转一个小角度——所以距离和倾角每次都不同。时长仍带 ±20% 抖动。
   *
   * 关于默认开启的角度抖动：调用方给的往往是精确水平/竖直的位移，而真人甩地图不可能
   * 让两端坐标完全对齐——纯正交的位移向量本身就是可统计的特征。需要精确落位的场景把
   * `distJitter` 和 `angleJitterDeg` 都传 0。
   *
   * 失败时补发一个 UP 再抛错，避免手指卡在按下状态；不会自动退回 `swipe()` 的分段实现。
   */
  async swipeHuman(
    x1: number, y1: number,
    x2: number, y2: number,
    duration: number = 500,
    opts: SwipeHumanOptions = {}
  ): Promise<void> {
    const {
      mode = 'fling',
      curveScale = 1,
      distJitter = 0.02,
      angleJitterDeg = 3,
    } = opts;

    // 位移抖两个维度：长度（沿滑动方向）和倾角（整体旋转）。
    // 用极坐标做，比分别加偏移更直观，也保证旋转不改变长度。
    // 三角形分布（两个 random 相加）比 jitterCoord 的 random*random 散得开，
    // 后者会把抖动严重压向 0，实际几乎没效果。
    const rand = () => Math.random() + Math.random() - 1; // [-1, 1]，中心集中
    const rawDx = x2 - x1;
    const rawDy = y2 - y1;
    const rawLen = Math.hypot(rawDx, rawDy) || 1;
    const on = this.randConfig.enabled;

    const len = rawLen + (on && distJitter > 0 ? rand() * rawLen * distJitter : 0);
    const angle = Math.atan2(rawDy, rawDx)
      + (on && angleJitterDeg > 0 ? rand() * angleJitterDeg * Math.PI / 180 : 0);

    const dx = Math.round(Math.cos(angle) * len);
    const dy = Math.round(Math.sin(angle) * len);

    // 只抖起点，终点按抖动后的位移推算，保证路径形状可控
    const sx1 = Math.round(this.jitterCoord(x1));
    const sy1 = Math.round(this.jitterCoord(y1));
    const sx2 = sx1 + dx;
    const sy2 = sy1 + dy;

    const dist = Math.hypot(dx, dy);
    // 时长随距离拉长：实测人手全屏宽滑动约 300+0.25ms/px（400-700ms），
    // 固定 500ms 会让长滑动显得过快。传入的 duration 是下限，保证精确场景不被缩短。
    const baseDuration = Math.round(Math.max(duration, 300 + dist * 0.25));
    const jitteredDuration = Math.round(this.randConfig.enabled
      ? baseDuration * (0.8 + Math.random() * 0.4)
      : baseDuration);

    // 曲率同时受距离约束：短距离不该出现比位移还大的弧度。
    // 实测人手滑地图偏离直线普遍在弦长的 1-3% 以内（近乎直线），收紧上限。
    const curvenessPx = Math.max(2, Math.min(dist * 0.03, 15)) * curveScale;

    const events = planSwipeProfile({
      from: { x: sx1, y: sy1 },
      to: { x: sx2, y: sy2 },
      mode,
      durationMs: jitteredDuration,
      pointCount: effectivePointCount(dist, jitteredDuration),
      curvenessPx,
      // curveScale=0 表示要严格直线，垂直微噪声也一并关掉
      noisePx: curveScale > 0 ? undefined : 0,
    });

    const cmd = joinMotioneventCmd(events);
    if (cmd.length > SWIPE_MAX_CMD_CHARS) {
      throw new Error(`拟人滑动命令过长 (${cmd.length} chars)，请缩短距离或时长`);
    }

    // 按命令规模估超时：每个 input 进程在慢设备上可能要几十毫秒，再留一倍余量。
    // 比默认的 30s 兜底短得多，卡住时能更快失败并回退。
    const moveCount = events.length;
    const timeoutMs = Math.min(20_000, 3000 + jitteredDuration * 2 + moveCount * 150);

    try {
      await this.execShell(cmd, timeoutMs);
    } catch (e) {
      // 手势可能停在按下状态，补一个 UP 免得后续操作全部错位
      try {
        await this.execShell(`input motionevent UP ${sx2} ${sy2}`, 5000);
      } catch { /* 兜底清理，失败也只能继续 */ }
      // 退回普通滑动而不是抛错：调用方多是长时间无人值守的循环（如螺旋搜索），
      // 一次瞬时断连不该让整个任务崩掉。swipe() 内部有重连和分段兜底，更耐用。
      this.diag(`[ADB] 拟人滑动失败，回退普通滑动: ${(e as Error).message}`);
      await this.swipe(x1, y1, x2, y2, duration);
    }
  }

  /** 将屏幕坐标（1600×900 游戏坐标系）转换为触摸设备原始坐标 */
  private screenToTouch(screenX: number, screenY: number): { x: number; y: number } {
    const cal = this.touchCalibration;
    if (!cal) return { x: screenX, y: screenY };

    // 比较触摸轴比例与屏幕比例判断是否 XY 交换
    const touchRatio = cal.maxX / cal.maxY;       // 900/1600 = 0.5625
    const screenRatio = 1600 / 900;                // ≈ 1.778
    const swapped = Math.abs(touchRatio - 900 / 1600) < Math.abs(touchRatio - 1600 / 900);

    if (swapped) {
      // 触摸 X 对应屏幕 Y，触摸 Y 对应屏幕 X
      return {
        x: Math.round(screenY * cal.maxX / 900),
        y: Math.round(screenX * cal.maxY / 1600),
      };
    } else {
      return {
        x: Math.round(screenX * cal.maxX / 1600),
        y: Math.round(screenY * cal.maxY / 900),
      };
    }
  }

  async pinch(x1: number, y1: number, x2: number, y2: number, toX1: number, toY1: number, toX2: number, toY2: number, duration: number = 500): Promise<void> {
    if (!this.connected) throw new Error('Device not connected');

    // Use sendevent with Protocol B (ABS_MT_SLOT) — the only reliable multi-touch method on older Android
    const touchDev = await this.getTouchDevice();
    if (!touchDev) throw new Error('Cannot find touch input device for pinch gesture');

    // Convert screen coordinates to touch device raw coordinates
    const s1 = this.screenToTouch(x1, y1);
    const e1 = this.screenToTouch(toX1, toY1);
    const s2 = this.screenToTouch(x2, y2);
    const e2 = this.screenToTouch(toX2, toY2);

    // Event codes:
    //   3  = EV_ABS,    47 = ABS_MT_SLOT,  53 = ABS_MT_POSITION_X
    //   54 = ABS_MT_POSITION_Y,  57 = ABS_MT_TRACKING_ID,  58 = ABS_MT_PRESSURE
    //   0  = EV_SYN,     2 = SYN_MT_REPORT,  0 = SYN_REPORT

    const steps = 10;
    const stepDuration = Math.floor(duration / steps);

    try {
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx1 = Math.round(s1.x + (e1.x - s1.x) * t);
        const cy1 = Math.round(s1.y + (e1.y - s1.y) * t);
        const cx2 = Math.round(s2.x + (e2.x - s2.x) * t);
        const cy2 = Math.round(s2.y + (e2.y - s2.y) * t);

        if (i === 0) {
          // First frame: two fingers down on slot 0 and slot 1
          await this.execAsync(
            `"${getAdbPath()}" -s ${this.deviceId} shell sendevent ${touchDev} 3 47 0; sendevent ${touchDev} 3 57 0; sendevent ${touchDev} 3 53 ${cx1}; sendevent ${touchDev} 3 54 ${cy1}; sendevent ${touchDev} 3 58 50; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 3 47 1; sendevent ${touchDev} 3 57 1; sendevent ${touchDev} 3 53 ${cx2}; sendevent ${touchDev} 3 54 ${cy2}; sendevent ${touchDev} 3 58 50; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 0 0 0`
          );
        } else if (i === steps) {
          // Last frame: lift BOTH fingers (slot 0 and slot 1)
          await this.execAsync(
            `"${getAdbPath()}" -s ${this.deviceId} shell sendevent ${touchDev} 3 47 0; sendevent ${touchDev} 3 57 -1; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 3 47 1; sendevent ${touchDev} 3 57 -1; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 0 0 0`
          );
        } else {
          // Move both fingers (select slot, update coords, no tracking ID change needed)
          await this.execAsync(
            `"${getAdbPath()}" -s ${this.deviceId} shell sendevent ${touchDev} 3 47 0; sendevent ${touchDev} 3 53 ${cx1}; sendevent ${touchDev} 3 54 ${cy1}; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 3 47 1; sendevent ${touchDev} 3 53 ${cx2}; sendevent ${touchDev} 3 54 ${cy2}; sendevent ${touchDev} 0 2 0; sendevent ${touchDev} 0 0 0`
          );
        }

        if (i < steps) await new Promise(r => setTimeout(r, stepDuration));
      }
    } finally {
      // Cleanup: lift ALL 10 possible slots (0-9) + reset Android framework touch state.
      // This is awaited synchronously so the kernel state is clean before we return.
      try {
        const liftParts: string[] = [];
        for (let slot = 0; slot < 10; slot++) {
          liftParts.push(`sendevent ${touchDev} 3 47 ${slot}`);
          liftParts.push(`sendevent ${touchDev} 3 57 -1`);
          liftParts.push(`sendevent ${touchDev} 0 2 0`);
        }
        liftParts.push(`sendevent ${touchDev} 0 0 0`);
        await this.execAsync(
          `"${getAdbPath()}" -s ${this.deviceId} shell ${liftParts.join('; ')}`
        );
      } catch { /* best-effort cleanup, ignore errors */ }
    }
  }

  /** Find the touchscreen input device, cached. Throws descriptive error on failure. */
  private async getTouchDevice(): Promise<string> {
    if ((this as any).__touchDevice !== undefined) return (this as any).__touchDevice;

    // Method 1: read /proc/bus/input/devices (works on most Android)
    try {
      const { stdout } = await this.execAsync(
        `"${getAdbPath()}" -s ${this.deviceId} shell cat /proc/bus/input/devices`
      );
      console.log(`[AdbDevice] /proc/bus/input/devices:\n${stdout}`);
      const blocks = stdout.split(/\n\n|\n\s*\n/);
      for (const block of blocks) {
        if (/touch|ts|mt|multi|synaptics|ft5x|gt9x/i.test(block)) {
          const m = block.match(/Handlers=.*?(event\d+)/);
          if (m) {
            const dev = `/dev/input/${m[1]}`;
            console.log(`[AdbDevice] Found touch device: ${dev} (via /proc match)`);
            (this as any).__touchDevice = dev;
            await this.calibrateTouchAxes(dev);
            return dev;
          }
        }
      }
    } catch (e: any) { console.log(`[AdbDevice] /proc fallback failed: ${e.message}`); }

    // Method 2: enumerate /dev/input/event* with getevent -i
    try {
      const { stdout } = await this.execAsync(
        `"${getAdbPath()}" -s ${this.deviceId} shell "for dev in /dev/input/event0 /dev/input/event1 /dev/input/event2 /dev/input/event3 /dev/input/event4 /dev/input/event5 /dev/input/event6 /dev/input/event7 /dev/input/event8 /dev/input/event9; do test -e \\$dev && getevent -i \\$dev 2>/dev/null | grep -iqE 'touch|mt|ABS_MT' && echo \\$dev; done"`
      );
      console.log(`[AdbDevice] getevent -i search result: "${stdout.trim()}"`);
      const lines = stdout.trim().split('\n');
      if (lines[0]?.trim()) {
        const dev = lines[0].trim();
        console.log(`[AdbDevice] Found touch device: ${dev} (via getevent -i)`);
        (this as any).__touchDevice = dev;
        await this.calibrateTouchAxes(dev);
        return dev;
      }
    } catch (e: any) { console.log(`[AdbDevice] getevent search failed: ${e.message}`); }

    // Method 3: brute force — probe common paths with a harmless sendevent
    for (const dev of ['/dev/input/event4', '/dev/input/event2', '/dev/input/event1', '/dev/input/event3', '/dev/input/event5', '/dev/input/event0']) {
      try {
        await this.execAsync(
          `"${getAdbPath()}" -s ${this.deviceId} shell sendevent ${dev} 3 57 -1; sendevent ${dev} 0 0 0`
        );
        console.log(`[AdbDevice] sendevent probe OK on ${dev}, using as touch device`);
        (this as any).__touchDevice = dev;
        await this.calibrateTouchAxes(dev);
        return dev;
      } catch { /* continue */ }
    }

    throw new Error('Cannot find touch input device. Run: adb shell cat /proc/bus/input/devices | grep -i touch');
  }

  /** Query touch device axis ranges and cache calibration data */
  private async calibrateTouchAxes(dev: string): Promise<void> {
    try {
      const { stdout } = await this.execAsync(
        `"${getAdbPath()}" -s ${this.deviceId} shell getevent -p ${dev} 2>&1`
      );
      // getevent -p 输出十六进制事件码: 0035=ABS_MT_POSITION_X, 0036=ABS_MT_POSITION_Y
      const xMatch = stdout.match(/0035\s*:.*?max\s+(\d+)/);
      const yMatch = stdout.match(/0036\s*:.*?max\s+(\d+)/);
      if (xMatch && yMatch) {
        this.touchCalibration = {
          maxX: parseInt(xMatch[1], 10),
          maxY: parseInt(yMatch[1], 10),
        };
        const swapped = Math.abs(this.touchCalibration.maxX / this.touchCalibration.maxY - 900 / 1600)
                      < Math.abs(this.touchCalibration.maxX / this.touchCalibration.maxY - 1600 / 900);
        console.log(`[AdbDevice] Touch calibration: maxX=${this.touchCalibration.maxX}, maxY=${this.touchCalibration.maxY}, swapped=${swapped}`);
      }
    } catch (e: any) {
      console.log(`[AdbDevice] Touch calibration failed: ${e.message}`);
    }
  }

  async inputText(text: string): Promise<void> {
    await this.execAdb(
      `"${getAdbPath()}" -s ${this.deviceId} shell input text "${text}"`, '输入文本'
    );
  }

  async sleep(seconds: number, maxSeconds?: number): Promise<void> {
    let base: number;
    if (maxSeconds !== undefined && maxSeconds > seconds) {
      base = seconds + Math.random() * (maxSeconds - seconds);
    } else {
      base = seconds;
    }
    const actual = this.jitter(base);
    return new Promise(resolve => setTimeout(resolve, actual * 1000));
  }

  private holdProcess: ChildProcess | null = null;

  /**
   * 无惯性直线拖动：按下 → 沿直线分步移动到终点 → 保持静止 holdMs → 抬起。
   *
   * 与 swipe 的区别在于抬手前有一段静止：Android 的 VelocityTracker 取的是抬手瞬间的
   * 速度，静止一段后速度归零，就不会触发 fling（惯性滚动）。因此列表位移严格等于
   * 拖拽距离，可按像素精确翻页，且不受模拟器性能影响。
   *
   * 路径为严格直线、位移严格等于传入的 (x2-x1, y2-y1)：只对起点做随机抖动，
   * 终点按位移推算，避免两端独立抖动破坏距离精度。
   *
   * @param holdMs 抬手前静止时长
   * @param moveMs 手指移动这段的总时长（在 MOVE 之间插入等间隔停顿摊开）。
   *               0 = 尽可能快（约 85ms 走完）。移动越慢末速度越低，越不容易触发 fling。
   * @param steps  移动分几步
   * @param slopPx 破 touch slop 的引导位移，不计入测量位移。
   *               Android 可滚动控件在第一次超过 touch slop 的 MOVE 上只是进入拖拽态，
   *               把这一整段位移吃掉不计入滚动；不补这一段，列表实际滚动就会比拖拽距离
   *               少一个首步步长。引导段独立于 dx/dy 之外，所以补偿量与总距离、步数无关。
   *               0 = 不补（非滚动场景，如拖动棋子）。
   *
   * 用 `input motionevent`（Android 9+ / API 28+）实现；整串命令拼在一次 shell 调用里，
   * 时序由设备端的 sleep 控制，避免多次 adb 往返带来的抖动。
   */
  async dragNoFling(
    x1: number, y1: number,
    x2: number, y2: number,
    holdMs: number = 1000,
    moveMs: number = 0,
    steps: number = 8,
    slopPx: number = 0
  ): Promise<void> {
    // 只抖动起点，终点按精确位移推算：
    // 若起终点各自独立抖动，位移就会变成 504±抖动，破坏按像素翻页的精度；
    // 且 x 两端抖不同值会让路径变成斜线。这样既保留位置随机化，又保证
    // 路径为直线、位移严格等于 (x2-x1, y2-y1)。
    const dx = Math.round(x2 - x1);
    const dy = Math.round(y2 - y1);
    const sx1 = Math.round(this.jitterCoord(x1));
    const sy1 = Math.round(this.jitterCoord(y1));

    // 引导段：沿拖拽方向先走 slopPx 破掉 touch slop，这一段的位移会被控件吞掉。
    // 之后的 n 步才是被计入滚动的测量位移，所以从引导段终点起算。
    const len = Math.hypot(dx, dy) || 1;
    const ox = Math.round((dx / len) * slopPx);
    const oy = Math.round((dy / len) * slopPx);
    const bx = sx1 + ox;
    const by = sy1 + oy;
    const sx2 = bx + dx;
    const sy2 = by + dy;

    const n = Math.max(1, steps);
    // 把 moveMs 摊成 n 段等间隔停顿，插在每步 MOVE 前，让移动匀速走满指定时长。
    // 命令本身还有约 85ms 开销，所以实际略长于 moveMs。
    const gapSec = moveMs > 0 ? (moveMs / 1000 / n) : 0;
    const gap = gapSec > 0 ? `sleep ${gapSec.toFixed(3)}; ` : '';
    const parts: string[] = [`input motionevent DOWN ${sx1} ${sy1}`];
    if (ox !== 0 || oy !== 0) {
      parts.push(`input motionevent MOVE ${bx} ${by}`);
    }
    for (let i = 1; i <= n; i++) {
      const mx = bx + Math.round((dx * i) / n);
      const my = by + Math.round((dy * i) / n);
      parts.push(`${gap}input motionevent MOVE ${mx} ${my}`);
    }
    // 抬手前静止：让 VelocityTracker 采到 0 速度，抑制 fling
    parts.push(`sleep ${(holdMs / 1000).toFixed(2)}`);
    parts.push(`input motionevent UP ${sx2} ${sy2}`);

    await this.execShell(parts.join('; '));
  }

  /**
   * 拖动到目标位置并保持按住（不松手）。
   * 使用单次 input swipe，手指从起点移动到终点，终点自然释放被游戏视为滑动结束而非点击。
   * spawn 非阻塞，调用后等待 ~0.15s 即可开始截图/检测。
   */
  async swipeAndHold(
    x1: number, y1: number,
    x2: number, y2: number,
    holdMs: number = 500
  ): Promise<void> {
    const sx1 = this.jitterCoord(x1);
    const sy1 = this.jitterCoord(y1);
    const sx2 = this.jitterCoord(x2);
    const sy2 = this.jitterCoord(y2);
    // 单次连续滑动：手指在移动中，结束时游戏视为 swipe-end 而非 tap
    const cmd = `"${getAdbPath()}" -s ${this.deviceId} shell input swipe ${sx1} ${sy1} ${sx2} ${sy2} ${holdMs}`;
    this.holdProcess = spawn(cmd, [], { shell: true, stdio: 'ignore' });
    this.holdProcess.on('error', () => {});

    // 等待手指到达屏幕中段区域（holdMs * 0.3）
    await new Promise(resolve => setTimeout(resolve, Math.round(holdMs * 0.3)));
  }

  /**
   * 释放 swipeAndHold 的按住状态。
   * 等待 ADB swipe 进程结束，确保触摸已完全释放后再返回，
   * 避免后续 tap/swipe 与尚未结束的 hold 手势冲突。
   */
  async releaseHold(): Promise<void> {
    if (this.holdProcess) {
      // 等待 ADB 进程退出（swipe 在设备端自然结束、手指释放）。
      // spawn 进程同样没有 exec 超时兜底，adb 通道假死时 close 永远不来，
      // 这里加超时强杀，避免任务在"松手"这一步无限挂起。
      if (this.holdProcess.exitCode === null) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            this.diag(`[ADB] 释放按住手势超时 ${FAST_EXEC_TIMEOUT_MS / 1000}s，强制结束 adb 进程`);
            this.holdProcess?.kill();
            resolve();
          }, FAST_EXEC_TIMEOUT_MS);
          this.holdProcess!.once('close', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      this.holdProcess = null;
    }
  }
}
