import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from './location';
import * as path from 'path';

const BTN_TREATMENT_TEMPLATE = path.join(getTemplatesDir(), 'btn_treatment.png');
// 治疗弹窗「确认治疗」按钮固定坐标（与打野 treatWounded 一致）
const TREATMENT_CONFIRM_BUTTON = { x: 1198, y: 725 };
// 医院建筑在 buildingPositions 里的标注名
const HOSPITAL_BUILDING_KEY = '医院';

/**
 * 通用治疗流程（城内视角）：
 * 1. 重置城内视角
 * 2. 直接识别 btn_treatment.png：
 *    - 识别到 → 点击治疗按钮 → 点「确认治疗」(1198,725) → 请求帮助，结束
 *    - 识别不到 → 继续原流程（点医院建筑后再识别）
 * 3. 点医院建筑（buildingPositions['医院']，未标注则跳过）
 * 4. 识别 btn_treatment.png，识别不到 = 无伤兵，结束
 * 5. 点击治疗按钮
 * 6. 点「确认治疗」固定坐标 (1198,725)
 * 7. 再点医院建筑请求帮助，结束
 *
 * 返回是否实际执行了治疗。
 */
export async function treatWoundedInCity(ctx: PluginContext, config: RokConfig): Promise<boolean> {
  const hospital = config.buildingPositions?.[HOSPITAL_BUILDING_KEY];

  // 1. 重置城内视角
  ctx.log(`  [治疗] 重置城内视角`);
  await resetCityView(ctx, config);

  // 2. 治疗按钮在城内直接可见时（与打野同款视图），不必先点医院
  const directBtn = await ctx.findImageWithLocation(BTN_TREATMENT_TEMPLATE, 0.7);
  if (directBtn.found) {
    ctx.log(`  [治疗] 城内直接识别到治疗按钮 (${directBtn.x},${directBtn.y}) conf=${directBtn.confidence.toFixed(3)}，点击`);
    await ctx.tap(directBtn.x, directBtn.y);
    await ctx.sleep(1.5);

    ctx.log(`  [治疗] 点击确认治疗 (${TREATMENT_CONFIRM_BUTTON.x},${TREATMENT_CONFIRM_BUTTON.y})`);
    await ctx.tap(TREATMENT_CONFIRM_BUTTON.x, TREATMENT_CONFIRM_BUTTON.y);
    await ctx.sleep(1.5);

    // 请求帮助：有医院坐标就点医院；未标注时退到治疗按钮下方 70px（与打野一致）
    if (hospital) {
      ctx.log(`  [治疗] 点击医院请求帮助 (${hospital.x},${hospital.y})`);
      await ctx.tap(hospital.x, hospital.y);
    } else {
      const helpTarget = { x: directBtn.x, y: directBtn.y + 70 };
      ctx.log(`  [治疗] 未标注「${HOSPITAL_BUILDING_KEY}」坐标，点击治疗按钮下方请求帮助 (${helpTarget.x},${helpTarget.y})`);
      await ctx.tap(helpTarget.x, helpTarget.y);
    }
    await ctx.sleep(1.5);
    return true;
  }

  // 3. 原流程：点医院建筑再识别
  if (!hospital) {
    ctx.log(`  [治疗] 未标注「${HOSPITAL_BUILDING_KEY}」建筑坐标，跳过治疗`);
    return false;
  }

  ctx.log(`  [治疗] 点击医院建筑 (${hospital.x},${hospital.y})`);
  await ctx.tap(hospital.x, hospital.y);
  await ctx.sleep(1.5);

  // 4. 识别治疗按钮（识别不到 = 无伤兵）
  const btn = await ctx.findImageWithLocation(BTN_TREATMENT_TEMPLATE, 0.7);
  if (!btn.found) {
    ctx.log(`  [治疗] 未识别到治疗按钮（无伤兵），结束`);
    return false;
  }

  // 5. 点击治疗按钮
  ctx.log(`  [治疗] 识别到治疗按钮 (${btn.x},${btn.y}) conf=${btn.confidence.toFixed(3)}，点击`);
  await ctx.tap(btn.x, btn.y);
  await ctx.sleep(1.5);

  // 6. 确认治疗
  ctx.log(`  [治疗] 点击确认治疗 (${TREATMENT_CONFIRM_BUTTON.x},${TREATMENT_CONFIRM_BUTTON.y})`);
  await ctx.tap(TREATMENT_CONFIRM_BUTTON.x, TREATMENT_CONFIRM_BUTTON.y);
  await ctx.sleep(1.5);

  // 7. 再点医院建筑请求帮助
  ctx.log(`  [治疗] 点击医院请求帮助 (${hospital.x},${hospital.y})`);
  await ctx.tap(hospital.x, hospital.y);
  await ctx.sleep(1.5);
  return true;
}
