import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import sharp from 'sharp';
import { Device, SwipeHumanOptions } from '../device';
import { Vision } from '../vision';
import { YoloDetector, Detection } from '../vision/YoloDetector';

/**
 * 固定 UI 区域（1600×900 坐标）：野蛮人不会出现在这些区域，
 * 用于过滤 YOLO 在 UI 元素（红色角标/聊天链接/工具栏图标）上的偶发误检。
 */
const BARBARIAN_UI_EXCLUDE_REGIONS: Array<[number, number, number, number]> = [
  [0, 0, 1600, 55],      // 顶栏（服务器/坐标/资源）
  [1320, 0, 1600, 180],  // 右上小地图
  [1465, 180, 1600, 740],// 右侧指挥官栏
  [0, 755, 1600, 900],   // 底部聊天栏
  [1230, 680, 1600, 900],// 右下功能按钮
  [0, 700, 260, 900],    // 左下主城按钮
];

function isInUiRegion(x: number, y: number): boolean {
  // 检测框中心落在 UI 区域内则丢弃；截图非 1600×900 时按宽高比归一后仍可用
  for (const [x1, y1, x2, y2] of BARBARIAN_UI_EXCLUDE_REGIONS) {
    if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return true;
  }
  return false;
}

export class PluginContext {
  private logOutput: (msg: string) => void;
  private cache: Map<string, { x: number; y: number }> = new Map();
  constructor(
    private device: Device,
    private vision: Vision,
    private config: Record<string, any> = {},
    private checkStop?: () => void,
    logCallback?: (msg: string) => void,
    private yoloDetector?: YoloDetector,
    private stateDetector?: YoloDetector,
    private heroDetector?: YoloDetector,
    private bigGemDetector?: YoloDetector,
    private barbarianDetector?: YoloDetector
  ) {
    this.logOutput = logCallback ?? ((msg: string) => console.log(msg));
  }

  private checkCancellation(): void {
    if (this.checkStop) {
      this.checkStop();
    }
  }

  async tap(x: number, y: number): Promise<void> {
    this.checkCancellation();
    this.logOutput(`[TAP] (${x}, ${y})`);
    await this.device.tap(x, y);
    // 10% 概率追加微停顿，模拟操作犹豫
    if (Math.random() < 0.10) {
      await this.device.sleep(0.2 + Math.random() * 0.3); // 0.2-0.5s
    }
  }

  async tapRect(x1: number, y1: number, x2: number, y2: number): Promise<void> {
    this.checkCancellation();
    this.logOutput(`[TAP-RECT] (${x1}, ${y1})-(${x2}, ${y2})`);
    if (this.device.tapRect) {
      await this.device.tapRect(x1, y1, x2, y2);
    } else {
      await this.device.tap(Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2));
    }
    if (Math.random() < 0.10) {
      await this.device.sleep(0.2 + Math.random() * 0.3);
    }
  }

  async sleep(seconds: number, maxSeconds?: number): Promise<void> {
    this.checkCancellation();
    await this.device.sleep(seconds, maxSeconds);
    // 5% 概率追加微停顿，模拟注意力分散
    if (Math.random() < 0.05) {
      await this.device.sleep(0.3 + Math.random() * 0.5); // 0.3-0.8s
    }
    this.checkCancellation();
  }

  /**
   * Check if template image exists on screen
   */
  async findImage(templatePath: string, threshold: number = 0.85, scales?: number[]): Promise<boolean> {
    const result = await this.findImageWithLocation(templatePath, threshold, scales);
    return result.found;
  }

  /**
   * Find template image and return its location and confidence.
   * When `scales` is provided, tries each scale and returns the best match.
   */
  async findImageWithLocation(
    templatePath: string,
    threshold: number = 0.85,
    scales?: number[],
    normalize?: boolean,
    channel?: string,
    searchRegion?: { x: number; y: number; width: number; height: number }
  ): Promise<{ found: boolean; x: number; y: number; confidence: number }> {
    this.checkCancellation();
    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `screenshot-${Date.now()}.png`);

    // 如果指定了搜索区域，裁剪后再匹配
    const searchImagePath = searchRegion
      ? path.join(os.tmpdir(), `crop-${Date.now()}.png`)
      : null;

    try {
      if (searchRegion) {
        const { x: rx, y: ry, width: rw, height: rh } = searchRegion;
        await sharp(screenshotBuffer)
          .extract({ left: rx, top: ry, width: rw, height: rh })
          .png()
          .toFile(searchImagePath!);
      } else {
        await fs.writeFile(tempPath, screenshotBuffer);
      }

      const matchPath = searchImagePath || tempPath;
      const result = await this.vision.findImage(matchPath, templatePath, threshold, scales, normalize, channel);
      if (result.found) {
        const tapLoc = this.vision.getTapLocation(result);
        return {
          found: true,
          x: tapLoc.x + (searchRegion?.x || 0),
          y: tapLoc.y + (searchRegion?.y || 0),
          confidence: result.confidence
        };
      }
      return { found: false, x: 0, y: 0, confidence: result.confidence };
    } finally {
      await fs.unlink(tempPath).catch(() => {});
      if (searchImagePath) await fs.unlink(searchImagePath).catch(() => {});
    }
  }

  /**
   * Match a template against an existing image file instead of a fresh screenshot.
   * Use this when several templates must be matched against the exact same frame,
   * or when the matched frame needs to be kept for later inspection.
   */
  async findImageWithLocationIn(
    imagePath: string,
    templatePath: string,
    threshold: number = 0.85,
    scales?: number[],
    normalize?: boolean,
    channel?: string
  ): Promise<{ found: boolean; x: number; y: number; confidence: number }> {
    this.checkCancellation();
    const result = await this.vision.findImage(imagePath, templatePath, threshold, scales, normalize, channel);
    if (result.found) {
      const tapLoc = this.vision.getTapLocation(result);
      return { found: true, x: tapLoc.x, y: tapLoc.y, confidence: result.confidence };
    }
    return { found: false, x: 0, y: 0, confidence: result.confidence };
  }

  /**
   * Find all occurrences of a template image on screen.
   * If searchRegion is provided, only searches within that area
   * and adjusts returned coordinates to absolute screen positions.
   */
  async findAllImages(
    templatePath: string,
    threshold: number = 0.85,
    searchRegion?: { x: number; y: number; width: number; height: number },
    scales?: number[],
    normalize?: boolean,
    channel?: string
  ): Promise<Array<{ x: number; y: number; confidence: number }>> {
    this.checkCancellation();
    const screenshotBuffer = await this.device.screenshot();
    let tempPath = path.join(os.tmpdir(), `screenshot-${Date.now()}.png`);

    try {
      if (searchRegion) {
        await sharp(screenshotBuffer)
          .extract({ left: searchRegion.x, top: searchRegion.y, width: searchRegion.width, height: searchRegion.height })
          .toFile(tempPath);
      } else {
        await fs.writeFile(tempPath, screenshotBuffer);
      }

      const results = await this.vision.findAllImages(tempPath, templatePath, threshold, scales, normalize, channel);

      const offsetX = searchRegion?.x ?? 0;
      const offsetY = searchRegion?.y ?? 0;

      return results.map(r => {
        const tapLoc = this.vision.getTapLocation(r);
        return {
          x: tapLoc.x + offsetX,
          y: tapLoc.y + offsetY,
          confidence: r.confidence
        };
      });
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * Find all occurrences across multiple templates, merge & dedupe.
   * Takes one screenshot, runs all templates in parallel.
   */
  async findAllImagesMultiTemplate(
    templatePaths: string[],
    threshold: number = 0.85,
    scales?: number[],
    normalize?: boolean,
    channel?: string,
    dedupeDistance?: number
  ): Promise<Array<{ x: number; y: number; confidence: number }>> {
    this.checkCancellation();
    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `screenshot-${Date.now()}.png`);

    try {
      await fs.writeFile(tempPath, screenshotBuffer);
      const results = await this.vision.findAllImagesMultiTemplate(
        tempPath, templatePaths, threshold, scales, normalize, channel, dedupeDistance
      );
      return results.map(r => {
        const tapLoc = this.vision.getTapLocation(r);
        return { x: tapLoc.x, y: tapLoc.y, confidence: r.confidence };
      });
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * Find image and tap on its center. Returns true if found and tapped.
   */
  async tapImage(templatePath: string, threshold: number = 0.85, scales?: number[]): Promise<boolean> {
    const result = await this.findImageWithLocation(templatePath, threshold, scales);
    if (result.found) {
      this.logOutput(`[TAP-IMAGE] Found "${path.basename(templatePath)}" at (${result.x}, ${result.y}), confidence: ${result.confidence.toFixed(3)}`);
      await this.tap(result.x, result.y);
      return true;
    }
    this.logOutput(`[TAP-IMAGE] Not found "${path.basename(templatePath)}", best confidence: ${result.confidence.toFixed(3)}`);
    return false;
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, duration: number = 500, useBezier: boolean = false, singleShot: boolean = false): Promise<void> {
    await this.device.swipe(x1, y1, x2, y2, duration, useBezier, singleShot);
  }

  /**
   * 拟人连续滑动：整条曲线轨迹在一次不间断的手势里走完，不像 swipe 那样拆成多段
   * 独立手势（多段会让短段被当成点击、每段尾都触发一次惯性）。
   *
   * opts.mode='fling' 抬手时保持高速，触发惯性甩动；'precision' 抬手前减速静止，精确落位。
   * opts 还可调曲率（curveScale）、位移长度抖动（distJitter，默认 ±2%）和方向抖动
   * （angleJitterDeg，默认 ±3°）。需要精确落位的场景把后两个传 0。
   */
  async swipeHuman(
    x1: number, y1: number, x2: number, y2: number,
    duration: number = 500,
    opts: SwipeHumanOptions = {}
  ): Promise<void> {
    this.checkCancellation();
    if (this.device.swipeHuman) {
      await this.device.swipeHuman(x1, y1, x2, y2, duration, opts);
    } else {
      // 设备实现不支持时退回普通滑动，保证 action 不会因此中断
      await this.device.swipe(x1, y1, x2, y2, duration);
    }
  }

  /**
   * 拖动到目标位置并保持按住（不松手）。
   * 用于需要在按住状态下截图检测的场景。
   */
  async swipeAndHold(x1: number, y1: number, x2: number, y2: number, holdMs: number = 2000): Promise<void> {
    this.checkCancellation();
    if (this.device.swipeAndHold) {
      await this.device.swipeAndHold(x1, y1, x2, y2, holdMs);
    }
  }

  /**
   * 释放 swipeAndHold 的按住状态。
   */
  async releaseHold(): Promise<void> {
    if (this.device.releaseHold) {
      await this.device.releaseHold();
    }
  }

  /**
   * 无惯性直线拖动：抬手前静止一段，抑制 fling（惯性滚动），使列表位移严格等于拖拽距离。
   * 需要按像素精确滚动的场景（如按位置索引翻页）用这个，不要用 swipe。
   * moveMs 控制手指移动这段的时长（0 = 尽可能快）。
   * slopPx 是破 touch slop 的引导位移，滚动列表要传（否则实际滚动少一个首步步长）。
   * 设备不支持时回退到普通 swipe。
   */
  async dragNoFling(
    x1: number, y1: number,
    x2: number, y2: number,
    holdMs: number = 1000,
    moveMs: number = 0,
    steps: number = 8,
    slopPx: number = 0
  ): Promise<void> {
    this.checkCancellation();
    if (this.device.dragNoFling) {
      await this.device.dragNoFling(x1, y1, x2, y2, holdMs, moveMs, steps, slopPx);
    } else {
      await this.device.swipe(x1, y1, x2, y2, moveMs > 0 ? moveMs : 800, false, true);
    }
  }

  async pinch(x1: number, y1: number, x2: number, y2: number, toX1: number, toY1: number, toX2: number, toY2: number, duration: number = 500): Promise<void> {
    this.checkCancellation();
    await this.device.pinch(x1, y1, x2, y2, toX1, toY1, toX2, toY2, duration);
  }

  async inputText(text: string): Promise<void> {
    await this.device.inputText(text);
  }

  /**
   * 执行任意 ADB shell 命令。返回 stdout/stderr 字符串。
   * 用于 am force-stop / monkey 等场景。
   * 仅 AdbDevice 支持；非 ADB 设备会抛错。
   */
  async execShell(cmd: string): Promise<{ stdout: string; stderr: string }> {
    this.checkCancellation();
    if (!this.device.execShell) {
      throw new Error('Device 不支持 execShell（仅 AdbDevice 支持）');
    }
    return await this.device.execShell(cmd);
  }

  async waitForImage(templatePath: string, timeout: number = 30, threshold: number = 0.8): Promise<boolean> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout * 1000) {
      if (await this.findImage(templatePath, threshold)) {
        return true;
      }
      await this.sleep(0.5);
    }
    return false;
  }

  async waitWhileImage(templatePath: string, timeout: number = 30, threshold: number = 0.8): Promise<boolean> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout * 1000) {
      if (!(await this.findImage(templatePath, threshold))) {
        return true;
      }
      await this.sleep(0.5);
    }
    return false;
  }

  getConfig<T = any>(key: string, defaultValue?: T): T {
    return this.config[key] ?? defaultValue;
  }

  log(message: string): void {
    this.logOutput(`[PluginContext] ${message}`);
  }

  /**
   * Capture a specific region of the screen and save to temp file
   */
  /**
   * Get the current screen dimensions from a screenshot.
   * Result is cached per call, not across calls (dimensions don't change).
   */
  async getScreenSize(): Promise<{ width: number; height: number }> {
    const buf = await this.device.screenshot();
    const meta = await sharp(buf).metadata();
    return { width: meta.width!, height: meta.height! };
  }

  /** 获取当前屏幕原始截图（Buffer），供调试/标注使用 */
  async getScreenshot(): Promise<Buffer> {
    this.checkCancellation();
    return this.device.screenshot();
  }

  /**
   * 截取屏幕区域，写成 PNG 后返回文件路径。
   *
   * **调用方必须自己删除返回的文件**——本方法不会清理。OCR（OcrService 的所有
   * 方法）、compareImages、zhuzhaRing 的检测函数都只读取、不删除输入文件，所以
   * "交给 OCR 就完事"会让文件永久留在系统临时目录里，而且没有任何报错。
   *
   * 优先用 {@link withRegion}，它把清理放在 finally 里，忘不掉。
   */
  async captureRegion(
    x: number,
    y: number,
    width: number,
    height: number
  ): Promise<string> {
    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `region-${Date.now()}-${Math.random()}.png`);

    const image = sharp(screenshotBuffer);
    const meta = await image.metadata();
    // 越界时 sharp 只会抛 "extract_area: bad extract area"，看不出是谁不匹配。
    // 游戏坐标按 1600×900 设计，模拟器分辨率不对就会整片区域落到画面外。
    if (
      meta.width !== undefined && meta.height !== undefined &&
      (x < 0 || y < 0 || x + width > meta.width || y + height > meta.height)
    ) {
      throw new Error(
        `截取区域越界：截图尺寸 ${meta.width}×${meta.height}，` +
        `请求区域 (${x},${y}) ${width}×${height}。` +
        `请确认模拟器分辨率为 1600×900`
      );
    }

    // Crop the screenshot to the specified region
    await image
      .extract({ left: x, top: y, width, height })
      .toFile(tempPath);

    return tempPath;
  }

  /**
   * 截取区域交给回调使用，回调结束后自动删除临时文件。
   *
   * 相比裸用 {@link captureRegion}，清理在 finally 里，所以回调抛错、提前
   * return、或任务被取消都不会残留。新代码一律用这个：临时文件泄漏的通病
   * 是"某条分支忘了删"，而这种漏没有任何报错，只是临时目录慢慢变大。
   *
   * ```ts
   * const text = await ctx.withRegion(x, y, w, h, p => ocrService.readDigits(p));
   * ```
   */
  async withRegion<T>(
    x: number,
    y: number,
    width: number,
    height: number,
    fn: (regionPath: string) => Promise<T>
  ): Promise<T> {
    const regionPath = await this.captureRegion(x, y, width, height);
    try {
      return await fn(regionPath);
    } finally {
      await fs.unlink(regionPath).catch(() => {});
    }
  }

  /**
   * Compare two images by pixel difference. Returns a value 0..1 (0 = identical).
   */
  async compareImages(path1: string, path2: string): Promise<number> {
    return this.vision.compareImages(path1, path2);
  }

  /**
   * Check button state change (used for verifying clicks succeeded)
   */
  async checkButtonStateChange(
    buttonX: number,
    buttonY: number,
    buttonWidth: number = 150,
    buttonHeight: number = 50,
    changeThreshold: number = 0.1
  ): Promise<{ changed: boolean; diffPercentage: number }> {
    // Calculate region (center on button coordinates)
    const regionX = buttonX - Math.floor(buttonWidth / 2);
    const regionY = buttonY - Math.floor(buttonHeight / 2);

    // Capture before click
    const beforePath = await this.captureRegion(regionX, regionY, buttonWidth, buttonHeight);
    let afterPath: string | undefined;

    try {
      // Click the button
      await this.tap(buttonX, buttonY);
      await this.sleep(0.5);

      // Capture after click
      afterPath = await this.captureRegion(regionX, regionY, buttonWidth, buttonHeight);

      // Compare
      const diffPercentage = await this.vision.compareImages(beforePath, afterPath);

      return {
        changed: diffPercentage >= changeThreshold,
        diffPercentage
      };
    } finally {
      // tap/sleep 会 checkCancellation，取消或异常时不清理就永久残留
      await Promise.all([
        fs.unlink(beforePath).catch(() => {}),
        afterPath ? fs.unlink(afterPath).catch(() => {}) : Promise.resolve()
      ]);
    }
  }

  async checkButtonStateChangeRect(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    changeThreshold: number = 0.1
  ): Promise<{ changed: boolean; diffPercentage: number }> {
    const regionX = Math.min(x1, x2);
    const regionY = Math.min(y1, y2);
    const buttonWidth = Math.abs(x2 - x1);
    const buttonHeight = Math.abs(y2 - y1);

    const beforePath = await this.captureRegion(regionX, regionY, buttonWidth, buttonHeight);
    let afterPath: string | undefined;

    try {
      await this.tapRect(x1, y1, x2, y2);
      await this.sleep(0.5);
      afterPath = await this.captureRegion(regionX, regionY, buttonWidth, buttonHeight);
      const diffPercentage = await this.vision.compareImages(beforePath, afterPath);

      return {
        changed: diffPercentage >= changeThreshold,
        diffPercentage
      };
    } finally {
      await Promise.all([
        fs.unlink(beforePath).catch(() => {}),
        afterPath ? fs.unlink(afterPath).catch(() => {}) : Promise.resolve()
      ]);
    }
  }

  /**
   * Compare a screen region against multiple reference templates
   * Returns the key with the smallest pixel difference (most similar)
   * Used for state detection (e.g., is button in state A or state B)
   */
  async detectState<T extends string>(
    regionX: number,
    regionY: number,
    width: number,
    height: number,
    templates: Record<T, string>,
    maxDiffThreshold: number = 0.3
  ): Promise<{ state: T | 'unknown'; diffs: Record<string, number> }> {
    const currentPath = await this.captureRegion(regionX, regionY, width, height);

    try {
      const diffs: Record<string, number> = {};
      let bestState: T | null = null;
      let bestDiff = Infinity;

      for (const [state, templatePath] of Object.entries(templates) as [T, string][]) {
        const diff = await this.vision.compareImages(currentPath, templatePath);
        diffs[state] = diff;
        if (diff < bestDiff) {
          bestDiff = diff;
          bestState = state;
        }
      }

      // If best match is still too different, return unknown
      if (bestDiff > maxDiffThreshold) {
        return { state: 'unknown', diffs };
      }

      return { state: bestState!, diffs };
    } finally {
      await fs.unlink(currentPath).catch(() => {});
    }
  }

  /**
   * 获取缓存的图像识别坐标（同一次循环中避免重复识别）
   */
  getCachedLocation(key: string): { x: number; y: number } | undefined {
    return this.cache.get(key);
  }

  /**
   * 缓存图像识别坐标
   */
  setCachedLocation(key: string, x: number, y: number): void {
    this.cache.set(key, { x, y });
  }

  /**
   * 截图并用 YOLO 检测目标，自动清理临时文件。
   * 返回按置信度降序排列的检测框。
   */
  async detectImage(imagePath: string, threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.yoloDetector) return [];
    return this.yoloDetector.detect(imagePath, threshold, 0.45, classIndices);
  }

  async detectWithScreenshot(threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.yoloDetector) return [];

    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `yolo-${Date.now()}.png`);
    await fs.writeFile(tempPath, screenshotBuffer);

    try {
      return await this.yoloDetector.detect(tempPath, threshold, 0.45, classIndices);
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * 截图并用状态模型（state.onnx）检测队伍状态，自动清理临时文件。
   * 类别：0=返回 1=采集 2=行军 3=驻扎。
   */
  async detectStateWithScreenshot(threshold: number = 0.5, classIndices: number[] = [0, 1, 2, 3]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.stateDetector) return [];

    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `state-${Date.now()}.png`);
    await fs.writeFile(tempPath, screenshotBuffer);

    try {
      return await this.stateDetector.detect(tempPath, threshold, 0.45, classIndices);
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * 用状态模型（state.onnx）检测指定图片，不做截图与清理。
   * 供调用方自行截图、检测、在同一张图上标注调试框。
   */
  async detectStateImage(imagePath: string, threshold: number = 0.5, classIndices: number[] = [0, 1, 2, 3]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.stateDetector) return [];
    return this.stateDetector.detect(imagePath, threshold, 0.45, classIndices);
  }

  /**
   * 截图并用野蛮人模型（barbarian.onnx）检测地图上的野蛮人斧头标记，自动清理临时文件。
   * 模型输入 1280×1280。会过滤固定 UI 区域（顶栏/小地图/右侧栏/聊天栏/底部按钮）的误检。
   * 游戏坐标按 1600×900 设计。
   */
  async detectBarbariansWithScreenshot(threshold: number = 0.5, screenshot?: Buffer): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.barbarianDetector) {
      this.logOutput('[vision] ⚠️ barbarianDetector 未加载（模型初始化失败？），返回空候选');
      return [];
    }

    // 支持外部传入截图（如 vision 候选收集，避免重复截图）
    const screenshotBuffer = screenshot ?? (await this.device.screenshot());
    const tempPath = path.join(os.tmpdir(), `barbarian-${Date.now()}.png`);
    await fs.writeFile(tempPath, screenshotBuffer);

    try {
      const dets = await this.barbarianDetector.detect(tempPath, threshold, 0.45, [0]);
      return dets.filter(d => !isInUiRegion(d.x, d.y));
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * 截图并用英雄头像模型（hero.onnx）检测，自动清理临时文件。
   */
  async detectHeroWithScreenshot(threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.heroDetector) return [];

    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `hero-${Date.now()}.png`);
    await fs.writeFile(tempPath, screenshotBuffer);

    try {
      return await this.heroDetector.detect(tempPath, threshold, 0.45, classIndices);
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * 用英雄头像模型（hero.onnx）检测指定图片，不做截图与清理。
   */
  async detectHeroImage(imagePath: string, threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.heroDetector) return [];
    return this.heroDetector.detect(imagePath, threshold, 0.45, classIndices);
  }

  /**
   * 用放大宝石模型（bigGem.onnx）检测指定图片，不做截图与清理。
   */
  async detectBigGemImage(imagePath: string, threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.bigGemDetector) return [];
    return this.bigGemDetector.detect(imagePath, threshold, 0.45, classIndices);
  }

  /**
   * 截图并用放大宝石模型（bigGem.onnx）检测，自动清理临时文件。
   */
  async detectBigGemWithScreenshot(threshold: number = 0.5, classIndices: number[] = [0]): Promise<Detection[]> {
    this.checkCancellation();
    if (!this.bigGemDetector) return [];

    const screenshotBuffer = await this.device.screenshot();
    const tempPath = path.join(os.tmpdir(), `bigGem-${Date.now()}.png`);
    await fs.writeFile(tempPath, screenshotBuffer);

    try {
      return await this.bigGemDetector.detect(tempPath, threshold, 0.45, classIndices);
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }
}
