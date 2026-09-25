import { PluginAction } from '../../../core/plugin';
import { Detection } from '../../../core/vision/YoloDetector';

/**
 * 用 barbarian.onnx（YOLO 1280 输入）检测当前屏幕上的野蛮人斧头标记。
 * 输出结果通过日志 [BARBARIAN] 行传出：
 *   [BARBARIAN] count=N
 *   [BARBARIAN] i,conf,x,y   （中心像素坐标，置信度降序）
 * 调用方（前端或其他 action）grep 日志解析；UI 区域误检已在 PluginContext 内过滤。
 */
export const detectBarbarian: PluginAction = {
  id: 'detect-barbarian',
  name: '识别野蛮人',
  description: '截图并识别地图上的野蛮人斧头标记，日志输出 [BARBARIAN] 坐标列表',
  run: async (ctx, params) => {
    const threshold = typeof params?.threshold === 'number' ? params.threshold : 0.5;
    const dets: Detection[] = await ctx.detectBarbariansWithScreenshot(threshold);
    dets.sort((a, b) => b.confidence - a.confidence);

    ctx.log(`[BARBARIAN] count=${dets.length}`);
    dets.forEach((d: Detection, i: number) => {
      ctx.log(`[BARBARIAN] ${i},${d.confidence.toFixed(3)},${Math.round(d.x)},${Math.round(d.y)}`);
    });
  },
};
