import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from '../utils/location';
import type { RokConfig } from '../index';

const RETURN_BUTTON = { x: 58, y: 50 }; // 结束时退出酒馆界面的返回坐标（用户指定）
const TEMPLATE_THRESHOLD = 0.7;
const MAX_CHEST_ROUNDS = 5;   // 开箱循环上限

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
  let opened = 0;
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

    // [3/3] 循环开宝箱：找到开启按钮 → 点击 → 等 5s → 再找，上限 5 次
    for (let round = 1; round <= MAX_CHEST_ROUNDS; round++) {
      const open = await ctx.findImageWithLocation(TEMPLATES.openBtn, TEMPLATE_THRESHOLD);
      if (!open.found) {
        ctx.log(`  没有可开启的宝箱，共开启 ${opened} 个，退出酒馆`);
        await returnFromTavern(ctx);
        return opened > 0 ? 'success' : 'no_chest';
      }
      ctx.log(`  [3/3] 第 ${round}/${MAX_CHEST_ROUNDS} 次开启宝箱 (${open.x}, ${open.y})，等待 5s`);
      await ctx.tap(open.x, open.y);
      await ctx.sleep(5);
      opened++;
    }

    ctx.log(`  达到循环上限，共开启 ${opened} 个宝箱，退出酒馆`);
    await returnFromTavern(ctx);
    return 'success';
  }
}

/** 退出酒馆界面返回城内 */
async function returnFromTavern(ctx: PluginContext): Promise<void> {
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
}
