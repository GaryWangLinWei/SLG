import { Point, Rect } from '../types';
import { SwipeProfileMode } from './swipeProfile';

/** swipeHuman 的调节项，全部可省略（见 AdbDevice.swipeHuman 的注释） */
export interface SwipeHumanOptions {
  /** 'fling' 抬手时保持高速触发惯性（默认）；'precision' 抬手前减速静止，精确落位 */
  mode?: SwipeProfileMode;
  /** 曲率缩放，1 = 默认（距离的 5%，上限 50px）；0 = 直线 */
  curveScale?: number;
  /** 位移长度抖动比例，0.02 = ±2%（默认）；0 = 长度严格等于传入值 */
  distJitter?: number;
  /** 位移方向抖动角度，3 = ±3°（默认）；0 = 方向严格等于传入值 */
  angleJitterDeg?: number;
}

export interface Device {
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  getDeviceInfo(): Promise<{ width: number; height: number }>;

  screenshot(savePath?: string): Promise<Buffer>;
  tap(x: number, y: number): Promise<void>;
  tapRect?(x1: number, y1: number, x2: number, y2: number): Promise<void>;
  tapPoint(point: Point): Promise<void>;
  swipe(x1: number, y1: number, x2: number, y2: number, duration?: number, useBezier?: boolean, singleShot?: boolean): Promise<void>;
  /** 拟人连续滑动：单次不间断手势走完曲线轨迹（见 AdbDevice.swipeHuman） */
  swipeHuman?(x1: number, y1: number, x2: number, y2: number, duration?: number, opts?: SwipeHumanOptions): Promise<void>;
  swipeAndHold?(x1: number, y1: number, x2: number, y2: number, holdMs?: number): Promise<void>;
  releaseHold?(): Promise<void>;
  dragNoFling?(x1: number, y1: number, x2: number, y2: number, holdMs?: number, moveMs?: number, steps?: number, slopPx?: number): Promise<void>;
  pinch(x1: number, y1: number, x2: number, y2: number, toX1: number, toY1: number, toX2: number, toY2: number, duration?: number): Promise<void>;
  inputText(text: string): Promise<void>;
  execShell?(cmd: string): Promise<{ stdout: string; stderr: string }>;
  sleep(seconds: number, maxSeconds?: number): Promise<void>;
}
