import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import * as path from 'path';
import * as fsp from 'fs/promises';
import sharp from 'sharp';

export type StaminaColor = 'green' | 'yellow' | 'unknown';
export type StaminaLevel = 'full' | 'usable' | 'low';

export const STAMINA_BAR_RECT = { x1: 557, y1: 174, x2: 575, y2: 197 };
/** 主界面头像下方弧形体力条的采样矩形（1600×900） */
export const AVATAR_STAMINA_RECT = { x1: 10, y1: 75, x2: 110, y2: 105 };
/**
 * 执政官资料弹窗内横向体力条的轨道区域（1600×900）。
 * 注意这是"当前执政官"的弹窗（点击主界面头像进入）；轨道两侧的试管图标/绿色"+"按钮不在此矩形内。
 */
export const GOVERNOR_STAMINA_TRACK = { x: 242, y: 558, width: 200, height: 26 };
/** 轨道总列数参考值（实测满条填充约 203 列，取 242~442 内的 200 列做归一化） */
export const GOVERNOR_STAMINA_TRACK_COLS = 200;
export const POTION_USE_BUTTON = { x: 1200, y: 326 };
export const CLOSE_STAMINA_POPUP = { x: 1363, y: 103 };
export const MAX_FREE_TILI_CLICKS = 2;
export const MAX_POTION_USES = 10;

export interface Rect { x: number; y: number; width: number; height: number; }

/** 根据平均 RGB 判定体力条颜色：绿/黄/未知 */
export function classifyStaminaColor(r: number, g: number, b: number): StaminaColor {
  if (g > r + 20 && g > b + 20) return 'green';
  if (r > 120 && g > 90 && Math.abs(r - g) < 60 && b < Math.min(r, g) - 40) return 'yellow';
  return 'unknown';
}

/** 采样体力条区域平均 RGB，判定绿/黄/未知 */
export async function readStaminaColor(ctx: PluginContext): Promise<StaminaColor> {
  let shot: string | null = null;
  try {
    shot = await ctx.captureRegion(
      STAMINA_BAR_RECT.x1, STAMINA_BAR_RECT.y1,
      STAMINA_BAR_RECT.x2 - STAMINA_BAR_RECT.x1,
      STAMINA_BAR_RECT.y2 - STAMINA_BAR_RECT.y1,
    );
    const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let sumR = 0, sumG = 0, sumB = 0;
    const pixels = info.width * info.height;
    for (let i = 0; i < data.length; i += 3) {
      sumR += data[i];
      sumG += data[i + 1];
      sumB += data[i + 2];
    }
    const r = sumR / pixels, g = sumG / pixels, b = sumB / pixels;
    ctx.log(`  [体力条] RGB=(${r.toFixed(0)},${g.toFixed(0)},${b.toFixed(0)})`);
    return classifyStaminaColor(r, g, b);
  } catch (e) {
    ctx.log(`  [体力条] 采样异常: ${(e as Error).message}`);
    return 'unknown';
  } finally {
    if (shot) await fsp.unlink(shot).catch(() => {});
  }
}

/** 按绿色像素数分档体力：满(≥~90%)/可用/不足(<~15%)。线性拟合 像素≈49+3.32×百分比；实测满 381、一半 215、快没 104、接近见底 91 */
export function classifyStaminaLevel(greenPx: number): StaminaLevel {
  if (greenPx >= 330) return 'full';
  if (greenPx >= 100) return 'usable';
  return 'low';
}

/** 统计 RGB raw buffer 中绿色像素数（g 显著大于 r、b） */
export function countGreenPixels(data: Buffer): number {
  let count = 0;
  for (let i = 0; i + 2 < data.length; i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (g > 110 && g > r + 40 && g > b + 40) count++;
  }
  return count;
}

/** 判断执政官体力条是否过半（填充比例 > 50%） */
export function isGovernorStaminaAboveHalf(fillRatio: number): boolean {
  return fillRatio > 0.5;
}

/**
 * 统计 RGB raw buffer 中"绿色列"数（一列中绿色像素 ≥ minGreenPerCol 视为该列有填充）。
 * 用于横向体力条：按列而不是按像素计数，可以忽略条上白色数字文字挖掉的像素。
 */
export function countGreenColumns(data: Buffer, width: number, minGreenPerCol = 3): number {
  const height = Math.floor(data.length / 3 / width);
  let cols = 0;
  for (let x = 0; x < width; x++) {
    let green = 0;
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 3;
      if (i + 2 >= data.length) break;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (g > 110 && g > r + 40 && g > b + 40) green++;
    }
    if (green >= minGreenPerCol) cols++;
  }
  return cols;
}

/**
 * 执政官资料弹窗内读横向体力条，只判断是否过半（>50%）。需先打开弹窗（主界面点头像）。
 *
 * 坐标已封装在 GOVERNOR_STAMINA_TRACK，调用方只需 `readStaminaFromGovernor(ctx)`。
 * 返回 true=过半（实测满条 200/200 列、421/1500≈25% 时 49 列，两者分界清晰）；
 * false=不过半或采样异常（保守按不足处理）。
 * 体力不足弹窗的补救逻辑请用 remedyStaminaInPopup，与本函数无关。
 */
export async function readStaminaFromGovernor(ctx: PluginContext): Promise<boolean> {
  let shot: string | null = null;
  try {
    shot = await ctx.captureRegion(
      GOVERNOR_STAMINA_TRACK.x, GOVERNOR_STAMINA_TRACK.y,
      GOVERNOR_STAMINA_TRACK.width, GOVERNOR_STAMINA_TRACK.height,
    );
    const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const filledCols = countGreenColumns(data, info.width);
    const ratio = filledCols / GOVERNOR_STAMINA_TRACK_COLS;
    ctx.log(`  [体力条] 执政官弹窗填充列=${filledCols}/${GOVERNOR_STAMINA_TRACK_COLS}（约 ${(ratio * 100).toFixed(0)}%）`);
    return isGovernorStaminaAboveHalf(ratio);
  } catch (e) {
    ctx.log(`  [体力条] 执政官弹窗采样异常: ${(e as Error).message}`);
    return false;
  } finally {
    if (shot) await fsp.unlink(shot).catch(() => {});
  }
}

/**
 * 主界面直接采样头像下方弧形体力条并分档，无需打开体力弹窗。
 *
 * 坐标已封装在 AVATAR_STAMINA_RECT，调用方只需 `readStaminaFromAvatar(ctx)`，不要自己传区域。
 * 返回三档（按采样区绿色像素数，阈值见 classifyStaminaLevel）：
 *   - 'full'   体力基本满（约 ≥90%）
 *   - 'usable' 有可用体力（约 15%~90%）
 *   - 'low'    体力 <15%，或采样异常（保守按不足处理）
 * 不是"绿/非绿"二值判断。调用方按需选档：宽松预检用 `!== 'low'`，保守用 `=== 'full'`。
 * 体力不足弹窗里的领免费体力/用药水补救请用 remedyStaminaInPopup，与本函数无关。
 */
export async function readStaminaFromAvatar(ctx: PluginContext): Promise<StaminaLevel> {
  let shot: string | null = null;
  try {
    shot = await ctx.captureRegion(
      AVATAR_STAMINA_RECT.x1, AVATAR_STAMINA_RECT.y1,
      AVATAR_STAMINA_RECT.x2 - AVATAR_STAMINA_RECT.x1,
      AVATAR_STAMINA_RECT.y2 - AVATAR_STAMINA_RECT.y1,
    );
    const { data } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const greenPx = countGreenPixels(data);
    ctx.log(`  [体力条] 头像弧条绿色像素=${greenPx}`);
    return classifyStaminaLevel(greenPx);
  } catch (e) {
    ctx.log(`  [体力条] 头像弧条采样异常: ${(e as Error).message}`);
    return 'low';
  } finally {
    if (shot) await fsp.unlink(shot).catch(() => {});
  }
}

/** 多选模式体力预检流程的固定坐标（执政官界面用体力药水） */
const GOVERNOR_AVATAR_POINT = { x: 65, y: 47 };     // 头像 → 执政官界面
const GOVERNOR_STAMINA_TAB = { x: 468, y: 571 };    // 使用体力入口
const GOVERNOR_POTION_POINT = { x: 1193, y: 321 };  // 体力药水使用按钮
const CLOSE_STAMINA_TAB = { x: 1363, y: 103 };      // 关闭体力界面
const CLOSE_GOVERNOR = { x: 1457, y: 89 };          // 关闭执政官界面

/**
 * 主动使用体力：执政官界面连用 3 次体力药水（多选模式每轮开始前体力不足时调用）。
 * 流程：头像(65,47) → 执政官体力条兜底判断（过半=足够，直接关界面返回）→
 * 使用体力(468,571) → 药水(1193,321)×3 → 关体力界面(1363,103) → 关执政官(1457,89)。
 */
export async function useStaminaPotionsViaGovernor(ctx: PluginContext): Promise<void> {
  ctx.log(`  [体力预检] 头像弧条不足，打开执政官界面兜底判断`);
  await ctx.tap(GOVERNOR_AVATAR_POINT.x, GOVERNOR_AVATAR_POINT.y);
  await ctx.sleep(1.5);
  // 兜底判断：头像弧条读数保守（low 含采样异常），执政官体力条过半则足够，不用药
  if (await readStaminaFromGovernor(ctx)) {
    ctx.log(`  [体力预检] 执政官体力条过半，足够，跳过用药`);
    await ctx.tap(CLOSE_GOVERNOR.x, CLOSE_GOVERNOR.y);
    await ctx.sleep(1.5);
    return;
  }
  await ctx.tap(GOVERNOR_STAMINA_TAB.x, GOVERNOR_STAMINA_TAB.y);
  await ctx.sleep(1);
  for (let i = 0; i < 3; i++) {
    ctx.log(`  [体力预检] 使用药水 #${i + 1} → (${GOVERNOR_POTION_POINT.x},${GOVERNOR_POTION_POINT.y})`);
    await ctx.tap(GOVERNOR_POTION_POINT.x, GOVERNOR_POTION_POINT.y);
    await ctx.sleep(0.9);
  }
  await ctx.tap(CLOSE_STAMINA_TAB.x, CLOSE_STAMINA_TAB.y);
  await ctx.sleep(0.5);
  await ctx.tap(CLOSE_GOVERNOR.x, CLOSE_GOVERNOR.y);
  await ctx.sleep(1.5);
}

/** 循环点击 btn_tili 领取免费体力，最多 MAX_FREE_TILI_CLICKS 次或按钮消失 */
export async function claimAllFreeStamina(ctx: PluginContext, region: Rect): Promise<number> {
  const tpl = path.join(getTemplatesDir(), 'btn_tili.png');
  let claimed = 0;
  for (let i = 0; i < MAX_FREE_TILI_CLICKS; i++) {
    const btn = await ctx.findImageWithLocation(tpl, 0.8, [0.9, 1.0, 1.1], false, undefined, region);
    ctx.log(`  [体力] 免费按钮检测 #${i + 1}: found=${btn.found} conf=${btn.confidence.toFixed(3)}`);
    if (!btn.found) break;
    ctx.log(`  [体力] 点击免费按钮 (${btn.x}, ${btn.y})`);
    await ctx.tap(btn.x, btn.y);
    await ctx.sleep(0.8);
    claimed++;
  }
  return claimed;
}

/**
 * 在体力不足弹窗内补救：领免费体力 → 读体力条颜色 → 黄且 usePotion 时逐瓶用药水。
 * 体力转绿返回 true（弹窗保持打开，由调用方关闭）；用尽仍不足返回 false。
 */
export async function remedyStaminaInPopup(
  ctx: PluginContext,
  tiliRegion: Rect,
  usePotion: boolean,
): Promise<boolean> {
  const claimed = await claimAllFreeStamina(ctx, tiliRegion);
  ctx.log(`  [体力] 免费领取 ${claimed} 次`);

  const color = await readStaminaColor(ctx);
  ctx.log(`  [体力] 判定颜色: ${color}`);

  if (color === 'green') {
    return true;
  }

  // 黄色=体力条部分可用；unknown 多为低填充黄条变暗（如 RGB 96,95,28）。
  // usePotion 时两者都逐瓶用药水，转绿即止——unknown 不再直接放弃
  if ((color === 'yellow' || color === 'unknown') && usePotion) {
    for (let i = 0; i < MAX_POTION_USES; i++) {
      ctx.log(`  [体力] 使用药水 #${i + 1} → (${POTION_USE_BUTTON.x}, ${POTION_USE_BUTTON.y})`);
      await ctx.tap(POTION_USE_BUTTON.x, POTION_USE_BUTTON.y);
      await ctx.sleep(0.9);
      const c = await readStaminaColor(ctx);
      if (c === 'green') return true;
    }
    ctx.log(`  [体力] 药水用尽仍未转绿`);
    return false;
  }

  ctx.log(`  [体力] 不足（color=${color}, usePotion=${usePotion}）`);
  return false;
}

/**
 * 点击行军并根据行动力不足弹窗自动领免费体力/用药水，失败重试一次。
 * marchTap：点击行军按钮的动作，回调只执行点击（含点击后立即出现的二次确认，如胜算不足 surego），
 *   不要在回调里加行军后的 settle 延迟——工具会在回调返回后统一等待 1s 再检测切换按钮等结果。
 * closePopupAndCity：关闭弹窗并回城的兜底动作。
 * 返回 'marched' 表示行军已发起，'insufficient' 表示体力不足已回城。
 */
export async function handleMarchWithStamina(
  ctx: PluginContext,
  tiliRegion: Rect,
  usePotion: boolean,
  marchTap: () => Promise<void>,
  closePopupAndCity: () => Promise<void>,
): Promise<'marched' | 'insufficient'> {
  const switchInCityTpl = path.join(getTemplatesDir(), 'switch_in_city.png');
  const switchInWorldTpl = path.join(getTemplatesDir(), 'switch_in_world.png');

  for (let marchAttempt = 1; marchAttempt <= 2; marchAttempt++) {
    await ctx.sleep(0.5);
    await marchTap();

    // 出兵后会有部队出发动画/镜头平移，切换按钮可能 1s 内还没出现；
    // 轮询最多约 4s 确认，避免把"动画中"误判成体力不足弹窗而重试点行军。
    let isStaminaInsufficient = true;
    for (let probe = 0; probe < 4; probe++) {
      await ctx.sleep(1);
      const switchCityResult = await ctx.findImageWithLocation(switchInCityTpl, 0.7);
      const switchWorldResult = await ctx.findImageWithLocation(switchInWorldTpl, 0.7);
      ctx.log(`  切换按钮[${probe + 1}/4]: city=${switchCityResult.found ? switchCityResult.confidence.toFixed(3) : 'not found'}, world=${switchWorldResult.found ? switchWorldResult.confidence.toFixed(3) : 'not found'}`);
      if (switchCityResult.found || switchWorldResult.found) {
        isStaminaInsufficient = false;
        break;
      }
    }
    if (!isStaminaInsufficient) {
      return 'marched';
    }

    ctx.log(`  ⚠️ 切换按钮不可见 → 行动力不足弹窗`);

    if (marchAttempt >= 2) {
      await closePopupAndCity();
      return 'insufficient';
    }

    const remedied = await remedyStaminaInPopup(ctx, tiliRegion, usePotion);
    if (remedied) {
      ctx.log(`  [体力] 充足 → 关闭弹窗重试行军`);
      await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
      await ctx.sleep(0.8);
      continue;
    }

    await closePopupAndCity();
    return 'insufficient';
  }

  // 理论上不可达：循环内要么 return marched，要么第二次失败 return insufficient
  return 'insufficient';
}
