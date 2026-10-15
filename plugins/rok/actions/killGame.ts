import { PluginAction } from '../../../core/plugin';
import { getRokPackage } from '../utils/rokPackage';

export const killGame: PluginAction = {
  id: 'kill-game',
  name: '强制关闭游戏',
  description: 'force-stop 万国觉醒进程，模拟下线',
  run: async (ctx) => {
    const pkg = getRokPackage(ctx);
    await ctx.execShell(`am force-stop ${pkg}`);
    ctx.log(`[KILL-GAME] 已 force-stop ${pkg}`);
  },
};
