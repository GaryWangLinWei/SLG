import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * 应用版本号（心跳上报的 clientVersion，灰度统计用，不参与放行判断）。
 *
 * 定位逻辑与 `server/index.ts` 保持一致：
 * - 开发态：`core/version.ts` → `../package.json`
 * - 打包后：`dist/core/version.js` → `../../package.json`（asar 根目录）
 *
 * 两处路径都试一遍，文件缺失/解析失败时返回 `'0.0.0'`，绝不抛错。
 */
export const APP_VERSION: string = (() => {
  try {
    let pkgPath = join(__dirname, '..', 'package.json');
    if (!existsSync(pkgPath)) {
      pkgPath = join(__dirname, '..', '..', 'package.json');
    }
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
    return typeof pkg?.version === 'string' && pkg.version ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
})();
