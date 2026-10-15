import { PluginContext } from '../../../core/plugin';

export const ROK_PACKAGE_CN = 'com.lilithgames.rok.offical.cn';
export const ROK_PACKAGE_INTL = 'com.lilithgame.roc.gp';

/** 按辅助开关「国际服」返回当前应使用的游戏包名 */
export function getRokPackage(ctx: PluginContext): string {
  try {
    const config = ctx.getConfig('rokConfig', {}) as { homeFeatures?: { internationalServer?: boolean } };
    return config.homeFeatures?.internationalServer ? ROK_PACKAGE_INTL : ROK_PACKAGE_CN;
  } catch {
    return ROK_PACKAGE_CN;
  }
}
