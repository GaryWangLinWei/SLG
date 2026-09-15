import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from '../utils/location';
import type { RokConfig } from '../index';

const RETURN_BUTTON = { x: 58, y: 50 }; // 结束时退出酒馆界面的返回坐标（用户指定）
const TEMPLATE_THRESHOLD = 0.7;
const MAX_BUTTON_CLICKS = 50; // 安全上限：按钮可能是"打开宝箱"也可能是"确认"，点击数不等于开箱数

export type TavernChestResult =
  | 'success'
  | 'no_chest'
  | 'no_tavern_entry'
  | 'no_tavern_config';

const TEMPLATES = {
  tavernEntry: path.join(getTemplatesDir(), 'jiuguan', 'pop_jiuguan_btn.png'),
  openBtn: path.join(getTemplatesDir(), 'jiuguan', 'btn_open.png'),
  tavernEntrySmall: path.join(getTemplatesDir(), 'jiuguan', 'pop_jiuguan_smallbtn.png'),
};

// 结果日志 `领取酒馆宝箱 → <result>` 由注册层（index.ts 的 run）统一打印，本 action 只打分步日志
export async function claimTavernChest(ctx: PluginContext, config: RokConfig): Promise<TavernChestResult> {
  ctx.log('=== 领取酒馆宝箱 ===');

  // [1/3] 重置城内视角，点击酒馆
  await resetCityView(ctx, config);
  const tavern = config.buildingPositions['酒馆'];
  if (!tavern) {
    ctx.log('未标记酒馆位置');
    return 'no_tavern_config';
  }
  ctx.log(`  [1/3] 点击酒馆 (${tavern.x}, ${tavern.y})`);

  // 酒馆在屏幕中部，不依赖底栏，全程不碰底部栏状态
  {
    await ctx.tap(tavern.x, tavern.y);
    await ctx.sleep(1.5);

    // [2/3] 进入酒馆界面：先匹配标准尺寸按钮，匹配不到再试小尺寸模板（均单 scale）
    let entry = await ctx.findImageWithLocation(TEMPLATES.tavernEntry, TEMPLATE_THRESHOLD);
    if (!entry.found) {
      entry = await ctx.findImageWithLocation(TEMPLATES.tavernEntrySmall, TEMPLATE_THRESHOLD);
    }
    if (!entry.found) {
      ctx.log('未找到酒馆入口按钮，直接结束');
      return 'no_tavern_entry';
    }
    ctx.log(`  [2/3] 进入酒馆 (${entry.x}, ${entry.y})`);
    await ctx.tap(entry.x, entry.y);
    await ctx.sleep(2);

    // [3/3] 循环点击开启按钮：按钮可能是"打开宝箱"也可能是"打开后的确认"，无法按点击数计数，直到找不到按钮为止
    let clicks = 0;
    for (;;) {
      if (clicks >= MAX_BUTTON_CLICKS) {
        ctx.log(`  达到按钮点击安全上限 ${MAX_BUTTON_CLICKS}，退出酒馆`);
        break;
      }
      const open = await ctx.findImageWithLocation(TEMPLATES.openBtn, TEMPLATE_THRESHOLD);
      if (!open.found) {
        ctx.log(clicks > 0 ? '  没有更多开启按钮，退出酒馆' : '  没有可开启的宝箱，退出酒馆');
        break;
      }
      ctx.log(`  [3/3] 点击开启按钮 (${open.x}, ${open.y})，等待 5s`);
      await ctx.tap(open.x, open.y);
      await ctx.sleep(5);
      clicks++;
    }

    await returnFromTavern(ctx);
    return clicks > 0 ? 'success' : 'no_chest';
  }
}

/** 退出酒馆界面返回城内 */
async function returnFromTavern(ctx: PluginContext): Promise<void> {
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
}
