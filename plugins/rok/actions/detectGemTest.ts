import { PluginContext } from '../../../core/plugin/PluginContext';

/** 固定阈值。测试功能只验证 gem.onnx 在全屏截图上的检出情况，不做任何点击。 */
const THRESHOLD = 0.5;

/**
 * 调试用：对当前屏幕整屏跑一次 gem.onnx 检测，把结果打进日志。
 *
 * 只读——不点击、不滑动、不改变游戏状态，可以在任何界面下安全触发。
 * 走 ctx.detectWithScreenshot（PluginService 装配的默认 yoloDetector 即 gem.onnx），
 * 全屏送检而不是截窄条：模型输入会被 resize 到 640×640，窄区域会被严重横向拉伸导致漏检。
 */
export async function detectGemTest(ctx: PluginContext): Promise<void> {
  const started = Date.now();
  const detections = await ctx.detectWithScreenshot(THRESHOLD, [0]);
  const costMs = Date.now() - started;

  if (detections.length === 0) {
    ctx.log(`🔍 gem.onnx 全屏检测：未检出目标（阈值 ${THRESHOLD}，耗时 ${costMs}ms）`);
    return;
  }

  ctx.log(`🔍 gem.onnx 全屏检测：${detections.length} 个目标（阈值 ${THRESHOLD}，耗时 ${costMs}ms）`);
  // 按置信度从高到低，先看最可信的几个
  [...detections]
    .sort((a, b) => b.confidence - a.confidence)
    .forEach((d, i) => {
      ctx.log(`  #${i + 1} (${Math.round(d.x)},${Math.round(d.y)}) ${(d.confidence * 100).toFixed(1)}%`);
    });
}
