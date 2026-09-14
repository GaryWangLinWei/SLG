import * as path from 'path';
import sharp from 'sharp';
import * as fs from 'fs/promises';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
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
  | 'no_rows_selected';

const TEMPLATES = {
  stationEntry: path.join(getTemplatesDir(), 'yizhan', 'icon_sealing.png'),
  freeRefresh: path.join(getTemplatesDir(), 'yizhan', 'btn_freerefresh.png'),
  goods: [
    path.join(getTemplatesDir(), 'yizhan', 'wood.png'),
    path.join(getTemplatesDir(), 'yizhan', 'food.png'),
  ],
};

/** 在货架区域内找置信度最高的 wood/food 商品；找不到返回 null */
async function findGoodsInRegion(ctx: PluginContext): Promise<{ x: number; y: number } | null> {
  const matches = await ctx.findAllImagesMultiTemplate(TEMPLATES.goods, TEMPLATE_THRESHOLD, [1.0]);
  const inRegion = matches.filter(m =>
    m.x >= SHELF_REGION.x1 && m.x <= SHELF_REGION.x2 &&
    m.y >= SHELF_REGION.y1 && m.y <= SHELF_REGION.y2
  );
  if (inRegion.length === 0) return null;
  const best = inRegion.reduce((a, b) => a.confidence > b.confidence ? a : b);
  return { x: Math.round(best.x), y: Math.round(best.y) };
}

/**
 * 资源不足弹窗恢复（镜像科技研究的三分支）：
 * 点一键补充 → 货架商品可见=资源补齐；弹窗中 yesBtn=保护提示点确认；
 * 其它弹窗=二次确认点确认(803,685) 后再查一次保护提示。
 * 返回 true 表示已恢复、可继续购买。
 */
async function recoverFromInsufficient(ctx: PluginContext): Promise<boolean> {
  ctx.log('  💰 资源不足，点击一键补充');
  await ctx.tap(1004, 624);
  await ctx.sleep(1);

  // 资源补齐：货架商品重新可见
  if (await findGoodsInRegion(ctx)) {
    ctx.log('  资源补充完成，货架商品可见');
    return true;
  }

  // 有弹窗，判断类型（yesBtn 模板比对，与科技研究一致）
  ctx.log('  有弹窗，判断弹窗类型...');
  const yesBtnTemplate = path.join(getTemplatesDir(), 'yesBtn.png');
  const { width = 200, height = 60 } = await sharp(yesBtnTemplate).metadata();
  const checkYesBtn = async (): Promise<boolean> => {
    const region = await ctx.captureRegion(567, 611, width, height);
    const diff = await ctx.compareImages(region, yesBtnTemplate);
    ctx.log(`  yesBtn 匹对差异: ${(diff * 100).toFixed(1)}%`);
    await fs.unlink(region).catch(() => {});
    return diff < 0.3;
  };

  if (await checkYesBtn()) {
    ctx.log('  资源超出保护提示，点击确认');
    await ctx.tap(567, 611);
    await ctx.sleep(1);
  } else {
    ctx.log('  二次确认弹窗，点击确认');
    await ctx.tap(803, 685);
    await ctx.sleep(1);
    if (await checkYesBtn()) {
      ctx.log('  资源超出保护提示，点击确认');
      await ctx.tap(567, 611);
      await ctx.sleep(1);
    }
  }
  return !!(await findGoodsInRegion(ctx));
}

/** 在货架区域内循环购买 wood/food，直到一轮无命中；资源不足时补足后继续。返回本排购买数 */
async function buyRow(ctx: PluginContext, config: RokConfig): Promise<number> {
  let bought = 0;
  let recoveries = 0;
  while (true) {
    const goods = await findGoodsInRegion(ctx);
    if (!goods) break;
    ctx.log(`    购买货架商品 (${goods.x}, ${goods.y})`);
    await ctx.tap(goods.x, goods.y);
    bought++;
    await ctx.sleep(1.2);
    // 复用科技研究的检测：资源不足弹窗出现 → 补足资源后继续购买
    if (await isInsufficientResourcesPopup(ctx, config)) {
      recoveries++;
      if (recoveries > 3) {
        ctx.log('  💰 资源持续不足（已补足 3 次仍弹窗），停止本排购买');
        break;
      }
      if (!(await recoverFromInsufficient(ctx))) break;
    }
  }
  return bought;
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
  await ctx.sleep(2);

  // [2/6] 识别驿站入口（阈值 0.6：跨账号缩放差异下模板置信度余量薄）
  const entry = await ctx.findImageWithLocation(TEMPLATES.stationEntry, 0.6);
  if (!entry.found) {
    ctx.log('未找到驿站入口按钮，直接结束');
    // dev 环境留存失败截图，便于排查模板匹配
    if (isDebugCaptureEnabled()) {
      try {
        const dir = path.join(process.cwd(), 'temp', 'debug', 'station');
        await fs.mkdir(dir, { recursive: true });
        const shot = await ctx.captureRegion(0, 0, 1600, 900);
        try {
          const out = path.join(dir, `station_entry_fail_${Date.now()}.png`);
          await fs.copyFile(shot, out);
          ctx.log(`  [调试] 驿站入口失败截图已保存: ${out}`);
        } finally {
          await fs.unlink(shot).catch(() => {});
        }
      } catch { /* 调试留档失败不影响主流程 */ }
    }
    return 'no_station_entry';
  }
  ctx.log(`  [2/6] 进入驿站 (${entry.x}, ${entry.y})`);
  await ctx.tap(entry.x, entry.y);
  await ctx.sleep(2);

  const rowFlags = [rows.row1, rows.row2, rows.row3, rows.row4];

  // 一轮完整购买（4 排）：勾选的排执行买排，未勾选的排只滑动保持位置对齐
  const buyAllRows = async (pass: number): Promise<void> => {
    ctx.log(`  [4/6] 第 ${pass} 轮购买`);
    for (let i = 0; i < 4; i++) {
      if (rowFlags[i]) {
        const bought = await buyRow(ctx, config);
        ctx.log(`    第 ${i + 1} 排（${['资源', '加速', '增益', '道具'][i]}）购买 ${bought} 件`);
      }
      if (i < 3) await swipeToNextRow(ctx);
    }
  };

  await buyAllRows(1);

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

  await buyAllRows(2);

  // [6/6] 返回结束
  ctx.log('  [6/6] 两轮购买完成，退出驿站');
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
  return 'success';
}
