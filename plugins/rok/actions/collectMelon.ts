import * as fs from 'fs/promises';
import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { resetCityView } from '../utils/location';
import { getTemplatesDir } from '../../../core/resourcePath';
import * as path from 'path';

const MELON_TEMPLATES = ['nangua1.png', 'nangua2.png'].map(name =>
  path.join(getTemplatesDir(), 'event', 'zhengxianggua', name)
);
const MATCH_THRESHOLD = 0.7;
const MATCH_SCALES = [0.7, 0.8, 0.9, 1, 1.1];
// 滑动切视角的 3 组轨迹（1600×900），配合初始视角共扫描 4 个视角
const VIEW_SWIPES: Array<[number, number, number, number]> = [
  [1237, 423, 909, 429],
  [711, 216, 1190, 694],
  [330, 543, 711, 216],
];
const ACTION_WAIT_SECONDS = 2;

export interface CollectMelonOutcome {
  found: boolean;
}

/**
 * 收取真香瓜（限时活动，单次执行）：
 * 重置城内视角后，在初始视角 + 3 次滑动共 4 个视角下多尺度匹配
 * nangua1/nangua2 模板，命中任意一个点击其中心即结束；全未命中返回 found=false。
 */
export async function collectMelon(ctx: PluginContext, config: RokConfig): Promise<CollectMelonOutcome> {
  for (const tpl of MELON_TEMPLATES) {
    try {
      await fs.access(tpl);
    } catch {
      ctx.log(`[真香瓜] 模板缺失: ${tpl}，跳过执行`);
      return { found: false };
    }
  }

  ctx.log('[真香瓜] 重置城内视角，开始扫描');
  await resetCityView(ctx, config);

  for (let view = 0; view <= VIEW_SWIPES.length; view++) {
    const hits = await ctx.findAllImagesMultiTemplate(MELON_TEMPLATES, MATCH_THRESHOLD, MATCH_SCALES);
    if (hits.length > 0) {
      const best = hits.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      ctx.log(`[真香瓜] 视角 ${view + 1} 命中 (${best.x}, ${best.y})，置信度 ${best.confidence.toFixed(3)}，点击收取`);
      await ctx.tap(best.x, best.y);
      await ctx.sleep(ACTION_WAIT_SECONDS);
      return { found: true };
    }
    if (view < VIEW_SWIPES.length) {
      const [x1, y1, x2, y2] = VIEW_SWIPES[view];
      ctx.log(`[真香瓜] 视角 ${view + 1} 未命中，滑动 (${x1},${y1})→(${x2},${y2}) 切换视角`);
      await ctx.swipe(x1, y1, x2, y2, 500);
      await ctx.sleep(ACTION_WAIT_SECONDS);
    }
  }

  ctx.log('[真香瓜] 4 个视角均未找到真香瓜');
  return { found: false };
}
