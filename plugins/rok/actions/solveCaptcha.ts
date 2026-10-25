import { PluginAction } from '../../../core/plugin';
import { solveCaptchaIfPresent } from '../utils/captchaSolver';

/** 手动触发滑块拼图验证求解（调试/兜底用；launchGame 轮询中会自动调用） */
export const solveCaptcha: PluginAction = {
  id: 'solve-captcha',
  name: '滑块验证求解',
  description: '检测当前屏幕的滑块拼图验证并自动求解，最多尝试 5 次',
  run: async (ctx) => {
    const handled = await solveCaptchaIfPresent(ctx, 5);
    ctx.log(`滑块验证求解: ${handled ? '已检测并处理（详见上方日志）' : '当前屏幕没有验证弹窗'}`);
  },
};
