import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from '../utils/location';
import { isInsufficientResourcesPopup } from './researchTech';
import type { RokConfig } from '../index';

const RETURN_BUTTON = { x: 1362, y: 109 }; // 驿站界面返回按钮
const SHELF_REGION = { x1: 433, y1: 234, x2: 1378, y2: 801 }; // 货架识别区域
const TEMPLATE_THRESHOLD = 0.8;
const SWIPE_SETTLE_SEC = 1.5; // 排间滑动后列表稳定等待

export interface StationBuyRows {
  row1: boolean;
  row2: boolean;
  row3: boolean;
  row4: boolean;
}

export type BuyStationGoodsResult =
  | 'success'
  | 'no_station_entry'
  | 'no_rows_selected'
  | 'insufficient_resources';

const TEMPLATES = {
  stationEntry: path.join(getTemplatesDir(), 'yizhan', 'icon_sealing.png'),
  freeRefresh: path.join(getTemplatesDir(), 'yizhan', 'btn_freerefresh.png'),
  goods: [
    path.join(getTemplatesDir(), 'yizhan', 'wood.png'),
    path.join(getTemplatesDir(), 'yizhan', 'food.png'),
  ],
};

/** 在货架区域内循环购买 wood/food，直到一轮无命中或资源不足；返回本排购买数与是否因资源不足中止 */
async function buyRow(ctx: PluginContext, config: RokConfig): Promise<{ bought: number; insufficient: boolean }> {
  let bought = 0;
  while (true) {
    const matches = await ctx.findAllImagesMultiTemplate(TEMPLATES.goods, TEMPLATE_THRESHOLD, [1.0]);
    const inRegion = matches.filter(m =>
      m.x >= SHELF_REGION.x1 && m.x <= SHELF_REGION.x2 &&
      m.y >= SHELF_REGION.y1 && m.y <= SHELF_REGION.y2
    );
    if (inRegion.length === 0) break;
    // 置信度最高者优先点击
    const best = inRegion.reduce((a, b) => a.confidence > b.confidence ? a : b);
    ctx.log(`    购买货架商品 (${Math.round(best.x)}, ${Math.round(best.y)}) conf=${(best.confidence * 100).toFixed(1)}%`);
    await ctx.tap(Math.round(best.x), Math.round(best.y));
    bought++;
    await ctx.sleep(1.2);
    // 复用科技研究的检测：资源不足弹窗出现 → 关闭弹窗、中止购买
    if (await isInsufficientResourcesPopup(ctx, config)) {
      ctx.log('  💰 资源不足，停止购买');
      await ctx.tap(config.closePopupButton.x, config.closePopupButton.y);
      await ctx.sleep(1);
      return { bought, insufficient: true };
    }
  }
  return { bought, insufficient: false };
}

/** 排间滑动：直线、无惯性（curveScale=0 关曲线与噪声，precision 收尾不触发惯性） */
async function swipeToNextRow(ctx: PluginContext): Promise<void> {
  await ctx.swipeHuman(910, 631, 911, 420, 500, { mode: 'precision', curveScale: 0 });
  await ctx.sleep(SWIPE_SETTLE_SEC);
}

export async function buyStationGoods(
  ctx: PluginContext,
  config: RokConfig,
  rows: StationBuyRows
): Promise<BuyStationGoodsResult> {
  ctx.log('=== 驿站购买 ===');

  if (!rows.row1 && !rows.row2 && !rows.row3 && !rows.row4) {
    ctx.log('未勾选任何排，跳过');
    return 'no_rows_selected';
  }

  // [1/6] 重置城内视角
  await resetCityView(ctx, config);

  // [2/6] 识别驿站入口
  const entry = await ctx.findImageWithLocation(TEMPLATES.stationEntry, 0.7);
  if (!entry.found) {
    ctx.log('未找到驿站入口按钮，直接结束');
    return 'no_station_entry';
  }
  ctx.log(`  [2/6] 进入驿站 (${entry.x}, ${entry.y})`);
  await ctx.tap(entry.x, entry.y);
  await ctx.sleep(2);

  const rowFlags = [rows.row1, rows.row2, rows.row3, rows.row4];

  // 一轮完整购买（4 排）：勾选的排执行买排，未勾选的排只滑动保持位置对齐。
  // 返回是否因资源不足中止。
  const buyAllRows = async (pass: number): Promise<boolean> => {
    ctx.log(`  [4/6] 第 ${pass} 轮购买`);
    for (let i = 0; i < 4; i++) {
      if (rowFlags[i]) {
        const { bought, insufficient } = await buyRow(ctx, config);
        ctx.log(`    第 ${i + 1} 排（${['资源', '加速', '增益', '道具'][i]}）购买 ${bought} 件`);
        if (insufficient) return true;
      }
      if (i < 3) await swipeToNextRow(ctx);
    }
    return false;
  };

  if (await buyAllRows(1)) {
    ctx.log('  资源不足，退出驿站');
    await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
    await ctx.sleep(1.2);
    return 'insufficient_resources';
  }

  // [5/6] 免费刷新后买第二轮
  const refresh = await ctx.findImageWithLocation(TEMPLATES.freeRefresh, 0.7);
  if (!refresh.found) {
    ctx.log('  [5/6] 未找到免费刷新按钮，结束');
    await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
    await ctx.sleep(1.2);
    return 'success';
  }
  ctx.log(`  [5/6] 点击免费刷新 (${refresh.x}, ${refresh.y})`);
  await ctx.tap(refresh.x, refresh.y);
  await ctx.sleep(2);

  if (await buyAllRows(2)) {
    ctx.log('  资源不足，退出驿站');
    await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
    await ctx.sleep(1.2);
    return 'insufficient_resources';
  }

  // [6/6] 返回结束
  ctx.log('  [6/6] 两轮购买完成，退出驿站');
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
  return 'success';
}
