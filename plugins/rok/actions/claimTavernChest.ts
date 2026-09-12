import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from '../utils/location';
import type { RokConfig } from '../index';

const RETURN_BUTTON = { x: 58, y: 50 }; // 酒馆进不去时的返回坐标（用户指定）
const TEMPLATE_THRESHOLD = 0.7;
const MAX_CHEST_ROUNDS = 30;  // 防异常界面死循环
const MAX_SURE_CLICKS = 3;    // 确认弹窗上限（平常 1 次，开出统帅 2 次）

export type TavernChestResult =
  | 'success'
  | 'no_chest'
  | 'no_tavern_entry'
  | 'no_tavern_config';

const TEMPLATES = {
  tavernEntry: path.join(getTemplatesDir(), 'jiuguan', 'pop_jiuguan_btn.png'),
  openBtn: path.join(getTemplatesDir(), 'jiuguan', 'btn_open.png'),
  sureBtn: path.join(getTemplatesDir(), 'jiuguan', 'btn_sure.png'),
  tavernEntrySmall: path.join(getTemplatesDir(), 'jiuguan', 'pop_jiuguan_smallbtn.png'),
};

// 结果日志 `领取酒馆宝箱 → <result>` 由注册层（index.ts 的 run）统一打印，本 action 只打分步日志
export async function claimTavernChest(ctx: PluginContext, config: RokConfig): Promise<TavernChestResult> {
  ctx.log('=== 领取酒馆宝箱 ===');

  // [1/6] 重置城内视角（切出再切回，保证摄像机在默认位置且在城内）
  await resetCityView(ctx, config);
  const tavern = config.buildingPositions['酒馆'];
  if (!tavern) {
    ctx.log('未标记酒馆位置');
    return 'no_tavern_config';
  }
  ctx.log(`  [1/6] 点击酒馆 (${tavern.x}, ${tavern.y})`);

  // 酒馆在屏幕中部，不依赖底栏，全程不碰底部栏状态
  let opened = 0;
  {
    await ctx.tap(tavern.x, tavern.y);
    await ctx.sleep(1.5);

    // [2/6] 进入酒馆界面：先匹配标准尺寸按钮，匹配不到再试小尺寸模板（均单 scale）
    let entry = await ctx.findImageWithLocation(TEMPLATES.tavernEntry, TEMPLATE_THRESHOLD);
    if (!entry.found) {
      entry = await ctx.findImageWithLocation(TEMPLATES.tavernEntrySmall, TEMPLATE_THRESHOLD);
    }
    if (!entry.found) {
      ctx.log('未找到酒馆入口按钮');
      await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
      await ctx.sleep(1.2);
      return 'no_tavern_entry';
    }
    ctx.log(`  [2/6] 进入酒馆 (${entry.x}, ${entry.y})`);
    await ctx.tap(entry.x, entry.y);
    await ctx.sleep(2);

    // [3/6]-[6/6] 循环开宝箱
    for (let round = 1; round <= MAX_CHEST_ROUNDS; round++) {
      // [3/6] btn_open 与 btn_sure 图像相近，单独匹配 btn_open 会把确认按钮误认成
      // 开启按钮。两个都匹配，按置信度高者判定当前界面状态：
      // 确认按钮更明显 → 先点确认（补一次 [5/6]）；开启按钮更明显 → 开箱。
      const open = await ctx.findImageWithLocation(TEMPLATES.openBtn, TEMPLATE_THRESHOLD);
      const sure = await ctx.findImageWithLocation(TEMPLATES.sureBtn, TEMPLATE_THRESHOLD);
      const sureWins = sure.found && (!open.found || sure.confidence > open.confidence);
      if (sureWins) {
        ctx.log(`  [3/6] 确认弹窗仍在（conf=${sure.confidence.toFixed(3)} > open），先点确认`);
        await ctx.tap(sure.x, sure.y);
        await ctx.sleep(1.5);
        continue;
      }
      if (!open.found) {
        if (opened > 0) break; // 本轮已开到宝箱，正常收尾
        ctx.log('未找到开启宝箱按钮，退出酒馆');
        await returnFromTavern(ctx);
        return 'no_chest';
      }
      ctx.log(`  [4/6] 第 ${round} 次开启宝箱 (${open.x}, ${open.y})，等待 5s`);
      await ctx.tap(open.x, open.y);
      await ctx.sleep(5);
      opened++;

      // [5/6] 确认弹窗：平常 1 次，开出统帅 2 次，循环点到没有为止
      for (let i = 0; i < MAX_SURE_CLICKS; i++) {
        const sure = await ctx.findImageWithLocation(TEMPLATES.sureBtn, TEMPLATE_THRESHOLD);
        if (!sure.found) break;
        ctx.log(`  [5/6] 点击确认 (${sure.x}, ${sure.y})`);
        await ctx.tap(sure.x, sure.y);
        await ctx.sleep(1.5);
      }
    }

    ctx.log(`  [6/6] 共开启 ${opened} 个宝箱`);
    await returnFromTavern(ctx);
    return 'success';
  }
}

/** 退出酒馆界面返回城内（点返回按钮，与 no_tavern_entry 分支同一坐标） */
async function returnFromTavern(ctx: PluginContext): Promise<void> {
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
}
