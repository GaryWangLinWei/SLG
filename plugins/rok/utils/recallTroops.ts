import { PluginContext } from '../../../core/plugin';
import path from 'path';
import { RokConfig } from '../index';
import * as fsp from 'fs/promises';
import sharp from 'sharp';
import { getTemplatesDir } from '../../../core/resourcePath';
import { scoreZhuzhaRing, ZHUZHA_RING_RECT, ZHUZHA_RING_RECT_RAISED, ZhuzhaSlot } from './zhuzhaRing';
import { ensureInCity } from './location';
import { captureQueueStrip, locateAttackTeamInStrip, locateAvatarOnScreen } from './teamQueueAvatar';
import { detectTeamStates, detectTeamStatesZhuzhaAlias, DetectedState } from './teamStateDetection';

const TEMPLATE_DIR = getTemplatesDir();

/** 驻扎帐篷图标中心 → 头像的偏移（图标在头像右下角） */
export const AVATAR_OFFSET = { dx: -25, dy: -25 };
/** 召回部队按钮（点开队伍信息面板后） */
export const RECALL_BUTTON = { x: 924, y: 570 };
/** 召回按钮模板：采集面板与行军/驻扎面板的召回按钮位置不一样，优先按模板定位 */
const RECALL_BUTTON_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_zhaohui.png');

/**
 * 截图并检测第一个（最上方）槽位头像右下角的驻扎蓝环。
 * 自动打野关注的队伍只会出现在第一个槽位，蓝环在该头像右下角是固定位置
 * （ZHUZHA_RING_RECT 那一小条），因此只检测这一个固定区域，不沿列滑动、
 * 也不扫其他槽位——避免误取下方其他队伍驻扎槽而拉错队伍。
 * ONNX 对该形态置信度过低，改用圆环上弧蓝色像素判定，见 utils/zhuzhaRing。
 * 返回命中时其坐标即圆环中心；未命中返回 null。
 */
/**
 * 检测最上方槽位的驻扎状态。
 * raised=true：图像识别模式抬高视野后，右侧队伍列下移，圆环在 (1557,297)；
 * raised=false（默认）：常规视野，圆环在 (1557,265)（校准位）。
 */
export async function detectTopZhuzha(ctx: PluginContext, raised: boolean = false): Promise<ZhuzhaSlot | null> {
  const shot = await ctx.captureRegion(0, 0, 1600, 900);
  try {
    const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const rect = raised ? ZHUZHA_RING_RECT_RAISED : ZHUZHA_RING_RECT;
    const r = scoreZhuzhaRing(data, info.width, 3, rect);
    if (!r.found) return null;
    return {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      ratio: r.ratio,
    };
  } catch {
    return null;
  } finally {
    await fsp.unlink(shot).catch(() => {});
  }
}

/** 召回驻扎部队（点开最上方驻扎队伍并召回部队）。raised=true：图像识别模式抬高视野后，圆环在下移位 (1557,297)。
 *  定位优先混合判定（打野档案头像定位本队 + onnx 帐篷确认，队伍可在任意槽位，取最靠上者）；
 *  无档案/未命中回退蓝环比对。accountId 为空（旧调用方未传）时直接走蓝环。 */
export async function recallTopGarrison(ctx: PluginContext, raised: boolean = false, accountId: string = ''): Promise<boolean> {
  if (accountId) {
    try {
      const strip = await captureQueueStrip(ctx);
      try {
        const zhuzha = await detectTeamStatesZhuzhaAlias(ctx, ['zhuzha']);
        const stationed: Array<{ team: number; avatarPos: { x: number; y: number } }> = [];
        for (let team = 1; team <= 7; team++) {
          const loc = await locateAttackTeamInStrip(ctx, strip, accountId, team);
          if (!loc.found || !loc.rect) continue;
          const avatarPos = locateAvatarOnScreen(loc.rect);
          const near = zhuzha.find(s => Math.abs(s.x - (avatarPos.x + 23)) <= 60 && Math.abs(s.y - (avatarPos.y + 32)) <= 60);
          if (near) stationed.push({ team, avatarPos });
        }
        if (stationed.length > 0) {
          stationed.sort((a, b) => a.avatarPos.y - b.avatarPos.y);
          const top = stationed[0];
          ctx.log(`  [召回] 混合定位驻扎队伍${top.team} (${top.avatarPos.x},${top.avatarPos.y})，点击`);
          await ctx.tap(top.avatarPos.x, top.avatarPos.y);
          await ctx.sleep(1.5);
          ctx.log(`  点击召回部队 (${RECALL_BUTTON.x},${RECALL_BUTTON.y})`);
          await ctx.tap(RECALL_BUTTON.x, RECALL_BUTTON.y);
          await ctx.sleep(1.5);
          return true;
        }
        ctx.log(`  [召回] 头像未找到驻扎中的打野队伍，回退蓝环检测`);
      } finally {
        await fsp.unlink(strip).catch(() => {});
      }
    } catch (e) {
      ctx.log(`  [召回] 头像定位异常，回退蓝环: ${(e as Error).message}`);
    }
  }
  const found = await detectTopZhuzha(ctx, raised);
  if (!found) {
    ctx.log(`  ⚠️ 未在最上方槽位找到驻扎队伍，跳过召回`);
    return false;
  }
  // 蓝环位置加偏移点头像（与发起进攻一致）
  await ctx.tap(
    Math.round(found.x + AVATAR_OFFSET.dx),
    Math.round(found.y + AVATAR_OFFSET.dy)
  );
  await ctx.sleep(1.5);
  ctx.log(`  点击召回部队 (${RECALL_BUTTON.x},${RECALL_BUTTON.y})`);
  await ctx.tap(RECALL_BUTTON.x, RECALL_BUTTON.y);
  await ctx.sleep(1.5);
  return true;
}

export type RecallAllTroopsResult = 'recalled' | 'no_teams' | 'failed';

/** 召回依赖（测试注入用；生产用默认实现） */
export interface RecallDeps {
  detect?: typeof detectTeamStates;
  ensureInCityFn?: typeof ensureInCity;
  /** 点开队伍面板后定位召回按钮；返回 null 走固定坐标兜底 */
  locateRecallButton?: typeof locateRecallButton;
}

/**
 * 点开队伍面板后定位召回按钮：先模板匹配 btn_zhaohui.png，
 * 未命中（含 ctx 不支持或匹配异常）返回 null，由调用方回退固定坐标 RECALL_BUTTON。
 */
export async function locateRecallButton(ctx: PluginContext): Promise<{ x: number; y: number } | null> {
  try {
    const m = await ctx.findImageWithLocation(RECALL_BUTTON_TEMPLATE, 0.8);
    if (m.found) return { x: m.x, y: m.y };
  } catch {}
  return null;
}

const TEAM_TAP_MIN_GAP = 15;   // 与上一次点击坐标小于该距离视为同一队伍（防重入）
const MAX_RECALL_TEAMS = 5;

/**
 * 召回所有在城外队伍（驻扎/采集/行军中；back 已在返程不处理）。
 * 流程：逐个：最上方未点过的队伍点头像 + 召回按钮 → 重新检测；
 * 全无检测结束 → 回城内。任何异常 → 'failed'。
 */
export async function recallAllTeams(
  ctx: PluginContext,
  config: RokConfig,
  deps?: RecallDeps,
): Promise<RecallAllTroopsResult> {
  const detect = deps?.detect ?? detectTeamStatesZhuzhaAlias;
  const ensureInCityFn = deps?.ensureInCityFn ?? ensureInCity;
  const locateRecallButtonFn = deps?.locateRecallButton ?? locateRecallButton;

  ctx.log('=== 召回所有城外队伍 ===');
  try {
    let recalledAny = false;
    // 已点击过的坐标集合；驻扎检测位置漂移可达 ~35px，必须对全部历史坐标做防重入，
    // 只记 lastTap 会把漂移后的残影当成新队伍重复点击
    const visited: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < MAX_RECALL_TEAMS; i++) {
      const dets = await detect(ctx, ['zhuzha', 'caiji', 'totarget']);
      const target = dets.find(d =>
        !visited.some(v => Math.abs(d.x - v.x) < TEAM_TAP_MIN_GAP && Math.abs(d.y - v.y) < TEAM_TAP_MIN_GAP)
      );
      if (!target) break;

      ctx.log(`  召回 [${target.state}] (${target.x},${target.y}) conf=${(target.confidence * 100).toFixed(0)}%`);
      await ctx.tap(target.x + AVATAR_OFFSET.dx, target.y + AVATAR_OFFSET.dy);
      await ctx.sleep(1.5);
      // 采集/行军/驻扎面板的召回按钮位置不一样：优先模板定位，未命中回退固定坐标
      const btn = await locateRecallButtonFn(ctx);
      if (btn) {
        await ctx.tap(btn.x, btn.y);
      } else {
        ctx.log(`  未匹配到召回按钮模板，点击固定坐标 (${RECALL_BUTTON.x},${RECALL_BUTTON.y})`);
        await ctx.tap(RECALL_BUTTON.x, RECALL_BUTTON.y);
      }
      await ctx.sleep(1.5);
      visited.push({ x: target.x, y: target.y });
      recalledAny = true;
    }

    await ensureInCityFn(ctx, config);
    const result = recalledAny ? 'recalled' : 'no_teams';
    ctx.log(`=== 召回所有城外队伍结束: ${result} ===`);
    return result;
  } catch (e) {
    ctx.log(`❌ 召回所有城外队伍异常: ${(e as Error).message}`);
    return 'failed';
  }
}
