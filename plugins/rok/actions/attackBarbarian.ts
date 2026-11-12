import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import { ensureInWorld, getCurrentLocation } from '../utils/location';
import { ensureTeamPage, TeamPage } from '../utils/teamPage';
import { getTeamButtons } from '../utils/teamButtons';
import { handleMarchWithStamina, remedyStaminaInPopup, readStaminaFromAvatar, useStaminaPotionsViaGovernor } from '../utils/stamina';
import { detectTeamStates, detectTeamStatesZhuzhaAlias } from '../utils/teamStateDetection';
import { AVATAR_OFFSET, detectTopZhuzha, recallTopGarrison } from '../utils/recallTroops';
import { avatarOwnerKey, captureAttackTeamAvatar, captureFirstMultiTeamAvatar, captureQueueStrip, checkAvatarInStrip, attackAvatarPathFor, locateAttackTeamInStrip, locateAvatarOnScreen } from '../utils/teamQueueAvatar';
import { ocrService } from '../../../core/ocr/OcrService';
import { parseTeamCount } from './rallyFort';
import * as path from 'path';
import * as fsp from 'fs/promises';
import sharp from 'sharp';
import { BadgeLevelReader, collectVisionTargets, collectRaiderTargets, VisionTarget } from '../utils/barbarianVision';
import { zoomOutToWorld } from './gatherGem';

const TEMPLATE_DIR = getTemplatesDir();
const BARB_MAX_LEVEL = 55;

const SEARCH_ENTRY_RECT = { x1: 42, y1: 645, x2: 110, y2: 704 };
const BARBARIAN_TAB_POINT = { x: 148, y: 294 };
const LEVEL_OCR_RECT = { x1: 126, y1: 425, x2: 564, y2: 454 };
const LEVEL_MINUS_RECT = { x1: 102, y1: 467, x2: 137, y2: 501 };
const LEVEL_PLUS_RECT = { x1: 539, y1: 467, x2: 576, y2: 501 };
const LEVEL_RESET_BTN = { x: 167, y: 486 };
// 搜索按钮固定点击坐标
const SEARCH_ACTION_POINT = { x: 340, y: 606 };
// 点搜索入口（放大镜）后，点击该坐标打开野蛮人界面
const BARBARIAN_ENTRY_POINT = { x: 323, y: 788 };

const WORLD_SWITCH_BUTTON_RECT = { x1: 39, y1: 776, x2: 115, y2: 858 };
const CLOSE_POPUP_BUTTON = { x: 1392, y: 57 };
const CLOSE_STAMINA_POPUP = { x: 1363, y: 103 };
const TILI_BUTTON_REGION = { x: 1014, y: 242, width: 1358 - 1014, height: 407 - 242 };

const BTN_ATTACK_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_attack.png');
// 搜索面板的「搜索」按钮（与城寨 rallyFort 同款面板/按钮）：消失 = 搜索触发
const BTN_SEARCH_TEMPLATE = path.join(TEMPLATE_DIR, 'jijie', 'btn_search.png');
// 搜索按钮探测区域（按钮 rect 外扩 40px）
const SEARCH_BUTTON_PROBE_REGION = { x: 204, y: 521, width: 272, height: 145 };
const BTN_TREATMENT_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_treatment.png');
// 治疗弹窗「确认治疗」按钮固定坐标
const TREATMENT_CONFIRM_BUTTON = { x: 1198, y: 725 };
const BTN_BIANDUI_TEMPLATE = path.join(TEMPLATE_DIR, 'jijie', 'btn_biandui.png');
const BTN_XINGJUN_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_xingjun.png');
const BTN_XINGJUN_REGION = { x: 1068, y: 20, width: 362, height: 860 };
const PAGE_INDICATOR_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_page_indicator.png');
// 劫掠者模式：实际可点击目标（斧头）在绿色菱形标记上方
const RAIDER_CLICK_OFFSET = { dx: -3, dy: -32 };

const MARCH_BUTTON_RECT = { x1: 1031, y1: 754, x2: 1292, y2: 820 };
const MARCH_BUTTON = { x: 1154, y: 791 };
// 多选（team=0）时派遣弹窗布局不同，行军按钮区域左移
const MARCH_BUTTON_RECT_ALL = { x1: 878, y1: 756, x2: 1162, y2: 818 };
// 派遣页「选择所有队伍」固定按钮（队伍下拉选“所有”时用）
const ALL_TEAMS_BUTTON = { x: 1384, y: 795 };
// 地图右侧队列：最后一个队伍状态图标 → 底部「多选」勾选框的固定偏移
// （四张实机截图 state.onnx 定标：偏移均为 (-83~-84,+48~49)）
const MULTI_SELECT_OFFSET = { dx: -83, dy: 48 };

const LARGE_REGION = { x: 1443, y: 53, w: 152, h: 753 };

const ZHUZHA_WAIT_TIMEOUT_SEC = 600;
const ZHUZHA_POLL_INTERVAL_SEC = 4;
const ZHUZHA_CONFIRM_INTERVAL_SEC = 2;

// vision 循环螺旋：连续这么多屏无可攻击目标即停止扫描（不设总屏数上限）
const SWEEP_EMPTY_STOP = 10;

// 识别不到行军按钮时的全屏截图保存目录（仅调试截图开关开启时写入）
const XINGJUN_FAIL_DIR = path.join(process.cwd(), 'temp', 'debug', 'xingjun_fail');

// 等待驻扎超时时的全屏截图保存目录（仅调试截图开关开启时写入）
const ZHUZHA_TIMEOUT_DIR = path.join(process.cwd(), 'temp', 'debug', 'zhuzha_timeout');

export type AttackBarbarianResult =
  | 'success' | 'not_found' | 'no_march_button' | 'no_biandui'
  | 'team_unavailable' | 'stamina_insufficient' | 'zhuzha_timeout'
  | 'team_still_out';

/** 等级范围 clamp 到 [1, BARB_MAX_LEVEL] 后的合法区间（升序） */
export function clampLevelRange(minLevel: number, maxLevel: number): number[] {
  const lo = Math.min(BARB_MAX_LEVEL, Math.max(1, Math.round(Math.min(minLevel, maxLevel))));
  const hi = Math.min(BARB_MAX_LEVEL, Math.max(1, Math.round(Math.max(minLevel, maxLevel))));
  const out: number[] = [];
  for (let lv = lo; lv <= hi; lv++) out.push(lv);
  return out;
}

export interface AttackBarbarianParams {
  levelMin: number;
  levelMax: number;
  count: number;
  team: number;
  teamPage: TeamPage;
  usePotion: boolean;
  /** 账号 id：打野队伍头像档案（{accountId}_attack_team{N}.png）的建档/识别用；空则回退蓝环 */
  accountId?: string;
  /** 配置方案名（profile）：头像档案按 profile 分开存，避免同本地账号切号后互相误用旧模板 */
  avatarProfile?: string;
  /** 已开启野蛮人城寨：走完整逻辑（点野蛮人页签 + 按范围设级）；未开启则跳过这两步 */
  fortressEnabled: boolean;
  /** 打野方式：search=搜索面板（默认），vision=YOLO 全屏扫描 */
  mode?: 'search' | 'vision';
  /** vision 模式读不出等级的目标处理：attack=照打（默认），skip=跳过 */
  visionUncertainLevel?: 'attack' | 'skip';
  /** vision 模式打劫掠者：模板匹配绿色菱形活动标记，不识别等级（活动期才出现） */
  raidTarget?: boolean;
  /** 有范围技能：勾选后驻扎检测做二次确认，防止行军蓝旗误判为驻扎；不勾选单次确认 */
  aoESkill?: boolean;
  /** vision 模式依赖（测试注入用；生产用默认实现） */
  visionDeps?: { collect: typeof collectVisionTargets };
}

/** 在范围内从 start 开始按就近（±1, ±2...）排列，不越出 range */
export function fallbackOrderWithinRange(start: number, range: Set<number>): number[] {
  const order = [start];
  if (!range.has(start)) return order;
  for (let d = 1; d < 100; d++) {
    if (!range.has(start - d) && !range.has(start + d)) break;
    if (range.has(start - d)) order.push(start - d);
    if (range.has(start + d)) order.push(start + d);
  }
  return order;
}

/** 从候选中按注入 rng 选一个；rng 返回 [0,1) */
export function pickRandomLevel(candidates: number[], rng: () => number): number {
  const idx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[idx];
}

/** OCR 读取搜索面板当前野蛮人等级，失败返回 null */
async function readCurrentLevel(ctx: PluginContext): Promise<number | null> {
  let shot: string | null = null;
  let processed: string | null = null;
  try {
    shot = await ctx.captureRegion(
      LEVEL_OCR_RECT.x1, LEVEL_OCR_RECT.y1,
      LEVEL_OCR_RECT.x2 - LEVEL_OCR_RECT.x1,
      LEVEL_OCR_RECT.y2 - LEVEL_OCR_RECT.y1,
    );
    processed = shot.replace(/\.png$/i, '_lvl.png');
    await sharp(shot)
      .resize({ width: (LEVEL_OCR_RECT.x2 - LEVEL_OCR_RECT.x1) * 3, kernel: 'nearest' })
      .grayscale()
      .normalise()
      .toFile(processed);

    const txt = await ocrService.readChineseText(processed);
    ctx.log(`  [OCR] 打野等级原始识别: "${txt.replace(/\s+/g, ' ')}"`);

    const m = txt.match(/等\s*级[^\d]{0,5}(\d{1,2})/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= BARB_MAX_LEVEL) return n;
    }
    const nums = txt.match(/\d{1,2}/g) || [];
    for (const s of nums) {
      const n = parseInt(s, 10);
      if (n >= 1 && n <= BARB_MAX_LEVEL) return n;
    }
    return null;
  } catch (e) {
    ctx.log(`  [OCR] 打野等级识别异常: ${(e as Error).message}`);
    return null;
  } finally {
    if (shot) await fsp.unlink(shot).catch(() => {});
    if (processed) await fsp.unlink(processed).catch(() => {});
  }
}

/** 设置搜索等级到 targetLevel，返回 targetLevel */
async function setSearchLevel(ctx: PluginContext, targetLevel: number): Promise<number> {
  const ocrLevel = await readCurrentLevel(ctx);
  if (ocrLevel !== null) {
    const diff = targetLevel - ocrLevel;
    if (diff > 0) {
      for (let i = 0; i < diff; i++) {
        await ctx.tapRect(LEVEL_PLUS_RECT.x1, LEVEL_PLUS_RECT.y1, LEVEL_PLUS_RECT.x2, LEVEL_PLUS_RECT.y2);
        await ctx.sleep(0.15);
      }
    } else if (diff < 0) {
      for (let i = 0; i < -diff; i++) {
        await ctx.tapRect(LEVEL_MINUS_RECT.x1, LEVEL_MINUS_RECT.y1, LEVEL_MINUS_RECT.x2, LEVEL_MINUS_RECT.y2);
        await ctx.sleep(0.15);
      }
    }
    return targetLevel;
  }
  await ctx.tap(LEVEL_RESET_BTN.x, LEVEL_RESET_BTN.y);
  await ctx.sleep(0.3);
  for (let i = 0; i < targetLevel - 1; i++) {
    await ctx.tapRect(LEVEL_PLUS_RECT.x1, LEVEL_PLUS_RECT.y1, LEVEL_PLUS_RECT.x2, LEVEL_PLUS_RECT.y2);
    await ctx.sleep(0.15);
  }
  return targetLevel;
}

type SearchAttackState = 'attacked' | 'not_found';

/**
 * 设级并搜索一次。
 * 注意：搜索按钮自身的按下动画会让 checkButtonStateChangeRect 误判为"有变化"，
 * 因此最终以"攻击按钮是否真的出现"作为搜到目标的判据；没出现就视为该等级未搜到，
 * 交由上层降级重试相邻等级。
 */
async function searchAndAttack(ctx: PluginContext, level: number, setLevel: boolean): Promise<SearchAttackState> {
  if (setLevel) {
    // 已开启野蛮人城寨：按本次目标等级 +/- 调整面板等级
    await setSearchLevel(ctx, level);
    ctx.log(`  点击搜索按钮 Lv.${level}`);
  } else {
    // 未开启：不调等级，用面板当前等级直接搜索
    ctx.log(`  点击搜索按钮 Lv.${level}（跳过设级，使用面板当前等级）`);
  }
  await ctx.tap(SEARCH_ACTION_POINT.x, SEARCH_ACTION_POINT.y);
  // 模板消失检测：与城寨 rallyFort 同款——搜索按钮还在面板上 = 未触发搜索
  await ctx.sleep(1);
  const stillThere = await ctx.findImageWithLocation(BTN_SEARCH_TEMPLATE, 0.7, [1.0], false, undefined, SEARCH_BUTTON_PROBE_REGION);
  if (stillThere.found) {
    ctx.log(`  ❌ Lv.${level} 搜索未触发（搜索按钮仍可见 conf=${stillThere.confidence.toFixed(3)}）`);
    return 'not_found';
  }
  await ctx.sleep(1.5);
  const atk = await ctx.findImageWithLocation(BTN_ATTACK_TEMPLATE, 0.7, [0.9, 1.0, 1.1]);
  if (!atk.found) {
    ctx.log(`  ❌ Lv.${level} 附近未找到野蛮人（无攻击按钮 conf=${atk.confidence.toFixed(3)}），尝试相邻等级`);
    return 'not_found';
  }
  await ctx.tap(atk.x, atk.y);
  await ctx.sleep(1.5);
  return 'attacked';
}

/** 从 startLevel 开始，在允许范围内按就近依次尝试；reopenPanel 控制首次是否需要重开面板。
 *  全部等级都搜不到时返回 null。 */
async function searchWithinRange(
  ctx: PluginContext,
  startLevel: number,
  allowedRange: Set<number>,
  reopenPanel: boolean,
  setLevel: boolean,
): Promise<{ level: number } | null> {
  if (reopenPanel) {
    await ctx.tapRect(SEARCH_ENTRY_RECT.x1, SEARCH_ENTRY_RECT.y1, SEARCH_ENTRY_RECT.x2, SEARCH_ENTRY_RECT.y2);
    await ctx.sleep(1.5);
    // 点搜索入口后，点击打开野蛮人界面
    ctx.log(`  点击野蛮人入口 (${BARBARIAN_ENTRY_POINT.x},${BARBARIAN_ENTRY_POINT.y}) 打开野蛮人界面`);
    await ctx.tap(BARBARIAN_ENTRY_POINT.x, BARBARIAN_ENTRY_POINT.y);
    await ctx.sleep(1.5);
  }
  const candidates = fallbackOrderWithinRange(startLevel, allowedRange);
  for (const lv of candidates) {
    const r = await searchAndAttack(ctx, lv, setLevel);
    if (r === 'attacked') return { level: lv };
  }
  return null;
}

/** 点击回城按钮。已在城内时跳过（再点会切到城外） */
async function backToCity(ctx: PluginContext): Promise<void> {
  // 注意：在世界地图点一次切换按钮只是关闭派遣界面、回到世界视图，并不会回城；
  // 真正回城需要在世界视图下再点一次（调用方按各自流程决定是否再点）。
  const loc = await getCurrentLocation(ctx);
  if (loc === 'city') {
    ctx.log(`  [回城] 已在城内，跳过切换按钮`);
    return;
  }
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(2);
}

/**
 * 从仍打开的搜索面板退出：第一次点击关面板（回世界视图），第二次点击回城。
 * recallGarrison=true 时在关面板后（世界视图下）先召回驻扎中的部队再回城
 * （本轮前面次数攻击过、部队还在野外时）。
 */
async function backFromSearchPanel(ctx: PluginContext, opts?: { recallGarrison?: boolean; raised?: boolean; accountId?: string }): Promise<void> {
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(1);
  if (opts?.recallGarrison) await recallTopGarrison(ctx, opts.raised ?? false, opts.accountId ?? '');
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(2);
}

/** 关闭弹窗并回城 */
async function closeAndCity(ctx: PluginContext): Promise<void> {
  await ctx.tap(CLOSE_POPUP_BUTTON.x, CLOSE_POPUP_BUTTON.y);
  await ctx.sleep(0.5);
  await backToCity(ctx);
}

/** 点击编队按钮，未检测到时等待 2s 重试一次 */
async function tapBiandui(ctx: PluginContext): Promise<boolean> {
  let btn = await ctx.findImageWithLocation(BTN_BIANDUI_TEMPLATE, 0.6);
  if (!btn.found) {
    ctx.log(`  未检测到编队按钮，等待 2s 后重试一次`);
    await ctx.sleep(2);
    btn = await ctx.findImageWithLocation(BTN_BIANDUI_TEMPLATE, 0.6);
  }
  if (!btn.found) {
    ctx.log(`  重试后仍未检测到编队按钮`);
    return false;
  }
  await ctx.tap(btn.x, btn.y);
  await ctx.sleep(1);
  return true;
}

type SelectMarchResult = 'marched' | 'team_unavailable' | 'stamina_insufficient';

/**
 * 勾选地图右侧队列底部的「多选」勾选框（vision 模式 team=0 时让所有队伍一起出征）。
 * 定位：state.onnx 检测队列内最后一个队伍状态图标 + 固定偏移 (-83,+48)；
 * 已知残余风险：若最后一个队伍的状态角标不属于 back/caiji/totarget/zhuzha/jijie 五类，
 * 锚点会指到倒数第二个队伍（差约 95px），靠 checkButtonStateChange 勾选验证兜底。
 * checkButtonStateChange 自带点击动作，返回是否确认勾选状态变化。
 */
async function clickMapMultiSelectCheckbox(ctx: PluginContext): Promise<boolean> {
  const dets = await ctx.detectStateWithScreenshot(0.5, [0, 1, 2, 3, 4]);
  const inCol = dets.filter(d => d.x > 1440).sort((a, b) => a.y - b.y);
  const last = inCol[inCol.length - 1];
  if (!last) {
    ctx.log(`  ⚠️ [多选] 队列内未检测到队伍状态图标，跳过多选`);
    return false;
  }
  const cx = Math.round(last.x + MULTI_SELECT_OFFSET.dx);
  const cy = Math.round(last.y + MULTI_SELECT_OFFSET.dy);
  ctx.log(`  [多选] 最后状态 (${Math.round(last.x)},${Math.round(last.y)}) → 勾选框 (${cx},${cy})`);
  const changed = await ctx.checkButtonStateChange(cx, cy, 40, 40, 0.1);
  ctx.log(`  [多选] 勾选检测: changed=${changed.changed} 变化率 ${(changed.diffPercentage * 100).toFixed(1)}%`);
  return changed.changed;
}

/** 选队并行军（含体力处理）。team=0 表示选择当前页签下的所有队伍（固定全选按钮） */
async function selectTeamAndMarch(
  ctx: PluginContext,
  team: number,
  teamPage: TeamPage,
  usePotion: boolean,
  logPrefix: string,
): Promise<SelectMarchResult> {
  const page = await ctx.findImageWithLocation(PAGE_INDICATOR_TEMPLATE, 0.8);
  if (page.found) {
    const ok = await ensureTeamPage(ctx, teamPage, { x: page.x, y: page.y });
    if (!ok) return 'team_unavailable';
  }

  // 所有队伍：选好页签后点派遣页固定「全选」按钮，不走单队坐标表
  if (team === 0) {
    ctx.log(`${logPrefix} 选择所有队伍 (${ALL_TEAMS_BUTTON.x},${ALL_TEAMS_BUTTON.y}) 并检测选中状态`);
    const changed = await ctx.checkButtonStateChange(ALL_TEAMS_BUTTON.x, ALL_TEAMS_BUTTON.y, 150, 50, 0.1);
    ctx.log(`${logPrefix} 全选按钮选中检测: changed=${changed.changed} 变化率 ${(changed.diffPercentage * 100).toFixed(1)}%`);
    if (!changed.changed) return 'team_unavailable';
    return await marchWithStamina(ctx, usePotion, logPrefix, true);
  }

  // 选队弹窗布局与采集一致（非 joinRally 的集结列表），共用 teamButtons 坐标表
  const buttons = getTeamButtons(page.found);
  const btn = buttons[team];
  if (!btn) return 'team_unavailable';

  ctx.log(`${logPrefix} 选择队伍${team} 并检测选中状态`);
  const changed = await ctx.checkButtonStateChange(btn.x, btn.y, 150, 50, 0.1);
  ctx.log(`${logPrefix} 队伍${team} 选中检测: changed=${changed.changed} 变化率 ${(changed.diffPercentage * 100).toFixed(1)}%`);
  if (!changed.changed) return 'team_unavailable';

  return await marchWithStamina(ctx, usePotion, logPrefix);
}

/** 选队完成后的行军（含体力处理），selectTeamAndMarch 的公共尾部。allTeams=多选模式，行军按钮区域不同 */
async function marchWithStamina(ctx: PluginContext, usePotion: boolean, logPrefix: string, allTeams: boolean = false): Promise<SelectMarchResult> {
  const rect = allTeams ? MARCH_BUTTON_RECT_ALL : MARCH_BUTTON_RECT;
  const r = await handleMarchWithStamina(
    ctx,
    TILI_BUTTON_REGION,
    usePotion,
    async () => {
      ctx.log(`  点击行军区域 (${rect.x1},${rect.y1})-(${rect.x2},${rect.y2})`);
      await ctx.tapRect(rect.x1, rect.y1, rect.x2, rect.y2);
    },
    async () => {
      await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
      await ctx.sleep(0.5);
      await closeAndCity(ctx);
    },
  );

  return r === 'marched' ? 'marched' : 'stamina_insufficient';
}

/** 等待最上方槽位出现驻扎状态，超时返回 false。
 *  需连续两次检测都识别到蓝环才算驻扎：第一次通过后等 2s 再测一次，两次都通过才确认，避免误判。
 *  raised=true 时按抬高视野后的圆环位置检测（vision 模式第 2 次及以后）。 */
/**
 * 打野队伍驻扎判定（混合）：头像定位本队图标（可在任意槽位）+ state.onnx zhuzha 帐篷确认。
 * 仅凭青色徽章不行——行军蓝旗与驻扎蓝帐篷同为青色系；onnx 的 zhuzha 类只认帐篷形态，
 * 出现在本队头像右下附近即为本队已驻扎。
 * 返回驻扎队伍的头像屏幕坐标与帐篷（徽章）位置；未驻扎/无档案返回 null。
 */
async function findStationedAttackTeam(
  ctx: PluginContext,
  accountId: string,
  teams: number[],
): Promise<{ team: number; avatarPos: { x: number; y: number }; badgePos: { x: number; y: number } } | null> {
  if (!accountId) return null;
  const strip = await captureQueueStrip(ctx);
  try {
    const zhuzha = await detectTeamStatesZhuzhaAlias(ctx, ['zhuzha']);
    for (const team of teams) {
      const loc = await locateAttackTeamInStrip(ctx, strip, accountId, team);
      if (!loc.found || !loc.rect) continue;
      const avatarPos = locateAvatarOnScreen(loc.rect);
      // 帐篷徽章在头像右下（实测偏移约 +22,+19 ~ +24,+45，随图标尺寸浮动）
      const badgePos = { x: avatarPos.x + 23, y: avatarPos.y + 32 };
      const near = zhuzha.find(s => Math.abs(s.x - badgePos.x) <= 60 && Math.abs(s.y - badgePos.y) <= 60);
      if (near) {
        ctx.log(`  [驻扎检测] 队伍${team} 头像 (${avatarPos.x},${avatarPos.y}) 附近有 zhuzha 帐篷 (${Math.round(near.x)},${Math.round(near.y)}) conf=${(near.confidence * 100).toFixed(0)}% → 驻扎`);
        return { team, avatarPos, badgePos };
      }
      ctx.log(`  [驻扎检测] 队伍${team} 头像在 (${avatarPos.x},${avatarPos.y})，附近无 zhuzha 帐篷 → 非驻扎（行军中或其他状态）`);
    }
    return null;
  } finally {
    await fsp.unlink(strip).catch(() => {});
  }
}

/** 等待驻扎超时时保存全屏截图，便于离线排查（仅调试截图开关开启时写入）。
 *  必须在回城等收尾操作之前调用，否则现场（队列条/地图状态）已被破坏。 */
async function saveZhuzhaTimeoutShot(ctx: PluginContext, lastDetail: string): Promise<void> {
  if (!isDebugCaptureEnabled()) return;
  try {
    const shot = await ctx.captureRegion(0, 0, 1600, 900);
    try {
      await fsp.mkdir(ZHUZHA_TIMEOUT_DIR, { recursive: true });
      const dumpPath = path.join(ZHUZHA_TIMEOUT_DIR, `zhuzha_timeout_${Date.now()}.png`);
      await fsp.copyFile(shot, dumpPath);
      ctx.log(`  [debug] 等待驻扎超时截图已保存: ${dumpPath}（最后一次检测: ${lastDetail || '无'}）`);
    } finally {
      await fsp.unlink(shot).catch(() => {});
    }
  } catch (e) {
    ctx.log(`  [debug] 保存截图失败: ${(e as Error).message}`);
  }
}

export async function waitForTopZhuzha(ctx: PluginContext, raised: boolean = false, accountId: string = '', team: number = 1, doubleConfirm: boolean = true): Promise<boolean> {
  const deadline = Date.now() + ZHUZHA_WAIT_TIMEOUT_SEC * 1000;
  let pending = false; // 已通过第一次检测，等待第二次确认
  let lastDetail = ''; // 最后一次检测的描述，超时保存截图时随日志输出
  while (Date.now() < deadline) {
    // 检测主体：有打野头像档案时用混合判定（头像定位 + onnx 帐篷确认）；
    // 无档案时回退蓝环像素比对
    let detected = false;
    let detail = '';
    let usedAvatar = false;
    if (accountId) {
      try {
        // 多选（team=0）用第一个队伍的档案作整批状态代表
        const st = await findStationedAttackTeam(ctx, accountId, [team]);
        usedAvatar = true;
        if (st) {
          detected = true;
          detail = `头像+帐篷确认 (${st.avatarPos.x},${st.avatarPos.y})`;
        } else {
          detail = '头像在但无帐篷';
        }
      } catch (e) {
        ctx.log(`  [驻扎检测] 头像识别异常，回退蓝环: ${(e as Error).message}`);
      }
    }
    if (!usedAvatar) {
      const slot = await detectTopZhuzha(ctx, raised);
      if (slot) {
        detected = true;
        detail = `蓝环比=${(slot.ratio * 100).toFixed(0)}%`;
      }
    }
    lastDetail = detail;
    if (detected) {
      if (pending) {
        ctx.log(`  队伍已驻扎 ${detail}（二次确认通过）`);
        return true;
      }
      if (!doubleConfirm) {
        ctx.log(`  队伍已驻扎 ${detail}（单次确认）`);
        return true;
      }
      ctx.log(`  首次检测到驻扎 ${detail}，${ZHUZHA_CONFIRM_INTERVAL_SEC}s 后二次确认`);
      pending = true;
    } else {
      if (pending) ctx.log(`  二次确认未检测到驻扎，继续等待`);
      pending = false;
    }
    const waitSec = pending ? ZHUZHA_CONFIRM_INTERVAL_SEC : ZHUZHA_POLL_INTERVAL_SEC;
    for (let i = 0; i < waitSec; i++) {
      if (Date.now() >= deadline) break;
      await ctx.sleep(1);
    }
  }
  ctx.log(`  ⚠️ 等待驻扎超时（${ZHUZHA_WAIT_TIMEOUT_SEC}s 内未确认驻扎），保存现场截图`);
  await saveZhuzhaTimeoutShot(ctx, lastDetail);
  return false;
}

/** 用 state.onnx 定位第一个槽位的驻扎队伍图标中心，未检测到返回 null。
 *  detectTeamStates 已按 y 升序排列；本队只会出现在第一个（最上方）槽位，
 *  因此直接取最靠上的驻扎检测，不做 y 区间过滤（ONNX 帐篷图标中心 y≈173，
 *  与头像右下角蓝环 y≈258 不是同一个点，不能套用蓝环的 202–320 范围）。
 *  未命中时用低阈值(0.1)再检一次，把所有驻扎类候选坐标+置信度打到日志，便于诊断模型漏检。 */
async function detectTopZhuzhaOnnx(ctx: PluginContext): Promise<{ x: number; y: number; confidence: number } | null> {
  const states = await detectTeamStatesZhuzhaAlias(ctx, ['zhuzha']);
  const top = states[0];
  if (top) return { x: top.x, y: top.y, confidence: top.confidence };

  // 诊断：低阈值看模型到底有没有给出驻扎候选
  try {
    const low = await ctx.detectStateWithScreenshot(0.1, [3]);
    if (low.length === 0) {
      ctx.log(`  [诊断] state.onnx 低阈值(0.1)仍无任何驻扎候选`);
    } else {
      const desc = low
        .sort((a, b) => a.y - b.y)
        .map(d => `(${Math.round(d.x)},${Math.round(d.y)}) conf=${(d.confidence * 100).toFixed(1)}%`)
        .join(', ');
      ctx.log(`  [诊断] state.onnx 低阈值(0.1)驻扎候选: ${desc}`);
    }
  } catch (e) {
    ctx.log(`  [诊断] state.onnx 低阈值检测异常: ${(e as Error).message}`);
  }
  return null;
}

/** 点击驻扎中队伍头像并点行军，继续攻击下一个目标（含体力处理）。
 *  定位优先混合判定（头像定位本队 + onnx 帐篷确认，队伍可在任意槽位）；
 *  无档案时回退 state.onnx 最上方驻扎定位（旧行为，假定本队在第一槽位）。 */
async function marchFromGarrison(
  ctx: PluginContext,
  usePotion: boolean,
  accountId: string = '',
  team: number = 1,
): Promise<'marched' | 'no_march_button' | 'stamina_insufficient'> {
  let avatarTap: { x: number; y: number } | null = null;
  try {
    const st = await findStationedAttackTeam(ctx, accountId, [team]);
    if (st) {
      avatarTap = st.avatarPos;
      ctx.log(`  混合定位驻扎队伍${st.team} (${st.avatarPos.x},${st.avatarPos.y})`);
    }
  } catch (e) {
    ctx.log(`  混合定位异常，回退 onnx: ${(e as Error).message}`);
  }
  if (!avatarTap) {
    const z = await detectTopZhuzhaOnnx(ctx);
    if (!z) {
      ctx.log(`  ⚠️ 未找到驻扎队伍（state.onnx）`);
      return 'no_march_button';
    }
    ctx.log(`  state.onnx 定位驻扎队伍 (${z.x},${z.y}) conf=${(z.confidence * 100).toFixed(0)}%`);
    // 图标在头像右下角，头像在其左上方 → 用偏移点头像
    avatarTap = { x: z.x + AVATAR_OFFSET.dx, y: z.y + AVATAR_OFFSET.dy };
  }
  await ctx.tap(avatarTap.x, avatarTap.y);
  await ctx.sleep(1);

  // 先确认行军按钮存在，再进入体力流程；否则 util 会在没点行军的情况下误判体力弹窗并误点药水
  const btn = await ctx.findImageWithLocation(
    BTN_XINGJUN_TEMPLATE, 0.7, [0.9, 1.0, 1.1], false, undefined, BTN_XINGJUN_REGION,
  );
  if (!btn.found) {
    ctx.log(`  ⚠️ 未找到行军按钮 (conf=${btn.confidence.toFixed(3)})`);
    if (isDebugCaptureEnabled()) {
      try {
        const shot = await ctx.captureRegion(0, 0, 1600, 900);
        try {
          await fsp.mkdir(XINGJUN_FAIL_DIR, { recursive: true });
          const dumpPath = path.join(XINGJUN_FAIL_DIR, `xingjun_fail_${Date.now()}.png`);
          await fsp.copyFile(shot, dumpPath);
          ctx.log(`  [debug] 未找到行军按钮截图已保存: ${dumpPath}`);
        } finally {
          // mkdir/copyFile 抛错时也要清理，否则残留全屏图
          await fsp.unlink(shot).catch(() => {});
        }
      } catch (e) {
        ctx.log(`  [debug] 保存截图失败: ${(e as Error).message}`);
      }
    }
    return 'no_march_button';
  }

  const result = await handleMarchWithStamina(
    ctx,
    TILI_BUTTON_REGION,
    usePotion,
    async () => {
      await ctx.tap(btn.x, btn.y);
    },
    async () => {
      await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
      await ctx.sleep(0.5);
      await closeAndCity(ctx);
    },
  );

  return result === 'marched' ? 'marched' : 'stamina_insufficient';
}

/**
 * 回城后治疗伤兵：识别治疗按钮 → 点击 → 确认治疗 → 请求帮助。
 * 治疗需要时间：下次进入本函数时，上一次治疗好的兵会以"收兵"图标盖在治疗按钮位置上，
 * 导致按钮识别不到——此时用记录的上次按钮坐标点一次收兵（收兵按钮 = 上次按钮位置 +(0,70)，
 * 与请求帮助同位），收完后再识别一次治疗按钮，有剩余伤兵就继续治疗一轮。
 */
let lastTreatmentBtn: { x: number; y: number } | null = null;

async function treatWounded(ctx: PluginContext): Promise<void> {
  let btn = await ctx.findImageWithLocation(BTN_TREATMENT_TEMPLATE, 0.7);
  if (!btn.found && lastTreatmentBtn) {
    ctx.log(`  未识别到治疗按钮，尝试收取上一次治疗好的兵 (${lastTreatmentBtn.x},${lastTreatmentBtn.y + 70})`);
    await ctx.tap(lastTreatmentBtn.x, lastTreatmentBtn.y + 70);
    await ctx.sleep(1.5);
    btn = await ctx.findImageWithLocation(BTN_TREATMENT_TEMPLATE, 0.7);
  }
  if (!btn.found) {
    ctx.log(`  未识别到治疗按钮，跳过治疗`);
    return;
  }
  lastTreatmentBtn = { x: btn.x, y: btn.y };
  ctx.log(`  识别到治疗按钮 (${btn.x},${btn.y}) conf=${btn.confidence.toFixed(3)}，点击`);
  await ctx.tap(btn.x, btn.y);
  await ctx.sleep(1.5);
  ctx.log(`  点击确认治疗 (${TREATMENT_CONFIRM_BUTTON.x},${TREATMENT_CONFIRM_BUTTON.y})`);
  await ctx.tap(TREATMENT_CONFIRM_BUTTON.x, TREATMENT_CONFIRM_BUTTON.y);
  await ctx.sleep(1.5);
  // 点治疗按钮坐标 +(0,70) 请求帮助
  const helpTarget = { x: btn.x, y: btn.y + 70 };
  ctx.log(`  请求帮助 (${helpTarget.x},${helpTarget.y})`);
  await ctx.tap(helpTarget.x, helpTarget.y);
  await ctx.sleep(1.5);
}

/**
 * 收取上一轮治疗好的伤兵（打野循环第二轮起、任务创建前调用）。
 * 直接在城内视角点击上次治疗按钮下方 70px 的"请求帮助/收取"位；
 * 已在城内不重置视角，在城外先点切换按钮进城（最多两次，中途复查位置）。
 * 无历史治疗坐标（重启后首次治疗之前）只切城不点击。
 */
export async function collectWounded(ctx: PluginContext): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const loc = await getCurrentLocation(ctx);
    if (loc === 'city') break;
    ctx.log(`  [收取伤兵] 当前城外，切回城内 (${i + 1}/2)`);
    await backToCity(ctx);
  }
  const loc = await getCurrentLocation(ctx);
  if (loc !== 'city') {
    ctx.log(`  ⚠️ [收取伤兵] 未回到城内，跳过`);
    return;
  }
  if (!lastTreatmentBtn) {
    ctx.log(`  [收取伤兵] 无历史治疗坐标，跳过`);
    return;
  }
  const target = { x: lastTreatmentBtn.x, y: lastTreatmentBtn.y + 70 };
  ctx.log(`  [收取伤兵] 点击 (${target.x},${target.y})`);
  await ctx.tap(target.x, target.y);
  await ctx.sleep(1.5);
}

/** 轮询约 4s 看城内外切换按钮是否仍可见；一直不可见即被弹窗盖住（直接攻击的体力不足判定）。 */
async function isStaminaPopupShown(ctx: PluginContext): Promise<boolean> {
  const switchInCityTpl = path.join(getTemplatesDir(), 'switch_in_city.png');
  const switchInWorldTpl = path.join(getTemplatesDir(), 'switch_in_world.png');
  for (let probe = 0; probe < 4; probe++) {
    await ctx.sleep(1);
    const cityResult = await ctx.findImageWithLocation(switchInCityTpl, 0.7);
    const worldResult = await ctx.findImageWithLocation(switchInWorldTpl, 0.7);
    ctx.log(`  [vision] 切换按钮[${probe + 1}/4]: city=${cityResult.found ? cityResult.confidence.toFixed(3) : 'not found'}, world=${worldResult.found ? worldResult.confidence.toFixed(3) : 'not found'}`);
    if (cityResult.found || worldResult.found) {
      return false;
    }
  }
  return true;
}

/**
 * 体力不足收尾（搜索面板/编队行军路径）：召回滞留在野外的驻扎部队并治疗伤兵。
 * 走到这里时体力不足弹窗已被关闭（closePopupAndCity），右侧队伍槽列同样可见，
 * 因此直接在槽列点头像召回。vision 模式的体力不足不用此函数，
 * 而是用 finishVisionStaminaInsufficient（点城堡召回，点击即去）。
 * 首次攻击就体力不足时没有驻扎队伍，recallTopGarrison 会记日志跳过，可安全无条件调用。
 */
async function finishAfterStaminaInsufficient(ctx: PluginContext, accountId: string = ''): Promise<void> {
  ctx.log(`  --- 体力不足收尾：召回部队 ---`);
  await recallTopGarrison(ctx, false, accountId);
  // 召回在世界地图上完成，此时还在世界视图；再点一次切换按钮才真正回城，
  // 治疗按钮只在城内可见。
  ctx.log(`  --- 切回城内 ---`);
  await backToCity(ctx);
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);
}

/** OCR 队伍计数，满队返回 false；OCR 失败/无法解析时返回 true（不阻塞打野） */
async function hasFreeTeam(ctx: PluginContext): Promise<boolean> {
  const shot = await ctx.captureRegion(1507, 169, 55, 31);
  try {
    const text = (await ocrService.readTeamCount(shot)).trim();
    ctx.log(`[预备] 队伍计数 OCR: "${text}"`);
    const teamCount = parseTeamCount(text);
    if (teamCount && teamCount.used >= teamCount.total) {
      ctx.log(`⏭️ 无空闲队伍 (${teamCount.used}/${teamCount.total})，跳过打野`);
      return false;
    }
    return true;
  } finally {
    await fsp.unlink(shot).catch(() => {});
  }
}

export async function attackBarbarian(
  ctx: PluginContext,
  config: RokConfig,
  params: AttackBarbarianParams,
): Promise<{ result: AttackBarbarianResult }> {
  const { teamPage, usePotion } = params;
  const fortressEnabled = params.fortressEnabled === true;
  const count = Math.max(1, Math.round(params.count) || 1);
  // 「所有」队伍仅 vision 模式生效：搜索面板模式下回退队伍 1（防御旧配置/直调参数）
  const team = params.team === 0 && params.mode !== 'vision' ? 1 : params.team;
  // 本轮允许的等级范围 [min,max]（clamp 到 [1,55]），每次攻击在范围内随机起点，搜不到只在本范围内回退
  const allowedLevels = new Set(clampLevelRange(params.levelMin, params.levelMax));
  const rangeLabel = `${Math.min(...allowedLevels)}~${Math.max(...allowedLevels)}`;
  ctx.log(`=== 自动打野 Lv.${rangeLabel} 队伍${team} 共${count}次 野蛮人城寨=${fortressEnabled ? '已开启' : '未开启'} ===`);

  // 第二轮起：头像预检——队列条上还有本队头像 = 队伍未回城，跳过本轮（前端不消耗轮次）。
  // 首轮还没有头像档案，checkAvatarInStrip 对无档案自动放行，天然只在有档案后生效。
  const accountIdForAvatar = avatarOwnerKey(params.accountId ?? '', params.avatarProfile);
  if (accountIdForAvatar) {
    const avatarTpl = attackAvatarPathFor(accountIdForAvatar, team);
    const hasArchive = await fsp.access(avatarTpl).then(() => true, () => false);
    if (hasArchive) {
      const stripPath = await captureQueueStrip(ctx).catch(() => null);
      if (stripPath) {
        try {
          const st = await checkAvatarInStrip(ctx, stripPath, avatarTpl, `打野队伍${team}`, false);
          if (st.busy) {
            ctx.log(`⏭️ 打野队伍${team}仍在城外，跳过本轮`);
            return { result: 'team_still_out' };
          }
        } finally {
          await fsp.unlink(stripPath).catch(() => {});
        }
      }
    }
  }

  // 预备：OCR 队伍计数，满队跳过
  if (!await hasFreeTeam(ctx)) {
    await backToCity(ctx);
    return { result: 'team_unavailable' };
  }

  if (params.mode === 'vision') {
    return runVisionAttack(ctx, config, params, allowedLevels, count);
  }

  await ensureInWorld(ctx, config, { resetView: false });

  // 头像相关调用统一用 profile 维度键；为空表示未启用头像识别
  const accountId = avatarOwnerKey(params.accountId ?? '', params.avatarProfile);
  for (let i = 0; i < count; i++) {
    // 每次攻击都在允许范围内随机一个搜索起点等级
    const startLevel = pickRandomLevel([...allowedLevels], Math.random);
    ctx.log(`--- 第 ${i + 1}/${count} 次攻击，本次搜索 Lv.${startLevel}（范围 ${rangeLabel}）---`);

    if (i === 0) {
      // 首攻行军前的队列条快照：首攻是从城内出发、会新增队列图标，用于留档与行军验证
      let beforeStrip: string | null = accountId ? await captureQueueStrip(ctx).catch(() => null) : null;
      await ctx.tapRect(SEARCH_ENTRY_RECT.x1, SEARCH_ENTRY_RECT.y1, SEARCH_ENTRY_RECT.x2, SEARCH_ENTRY_RECT.y2);
      await ctx.sleep(1.5);
      // 点搜索入口后，点击打开野蛮人界面
      ctx.log(`  点击野蛮人入口 (${BARBARIAN_ENTRY_POINT.x},${BARBARIAN_ENTRY_POINT.y}) 打开野蛮人界面`);
      await ctx.tap(BARBARIAN_ENTRY_POINT.x, BARBARIAN_ENTRY_POINT.y);
      await ctx.sleep(1.5);
      // 已开启野蛮人城寨时需切到野蛮人页签；未开启时面板默认已在该页签，无需点击
      if (fortressEnabled) {
        await ctx.tap(BARBARIAN_TAB_POINT.x, BARBARIAN_TAB_POINT.y);
        await ctx.sleep(1);
      }

      const r = await searchWithinRange(ctx, startLevel, allowedLevels, false, fortressEnabled);
      // 首轮搜不到：没有部队在外，回城收尾只做治疗（无伤兵时自动跳过）
      if (!r) { await backFromSearchPanel(ctx); await treatWounded(ctx); return { result: 'not_found' }; }

      if (!await tapBiandui(ctx)) { await closeAndCity(ctx); return { result: 'no_biandui' }; }

      const mr = await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[首次]');
      if (beforeStrip) {
        try {
          if (mr === 'marched') {
            // 单队：留档本队；多选（team=0）：多图标归属不明，取最上方新增图标作为整批代表
            const archived = team >= 1
              ? await captureAttackTeamAvatar(ctx, accountId, team, beforeStrip)
              : await captureFirstMultiTeamAvatar(ctx, accountId, beforeStrip);
            if (!archived) ctx.log(`  ⚠️ 未检测到新图标，行军可能未生效`);
          }
        } catch (e) {
          ctx.log(`  [留档] 异常，忽略: ${(e as Error).message}`);
        } finally {
          await fsp.unlink(beforeStrip).catch(() => {});
          beforeStrip = null;
        }
      }
      if (mr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
      if (mr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx, accountId);
        return { result: 'stamina_insufficient' };
      }
    } else {
      const r = await searchWithinRange(ctx, startLevel, allowedLevels, true, fortressEnabled);
      // 非首轮搜不到：前面次数的部队还驻扎在野外，回城时先召回，再治疗伤兵
      if (!r) { await backFromSearchPanel(ctx, { recallGarrison: true, accountId }); await treatWounded(ctx); return { result: 'not_found' }; }

      const gr = await marchFromGarrison(ctx, usePotion, accountId, team);
      if (gr === 'no_march_button') { await closeAndCity(ctx); return { result: 'no_march_button' }; }
      if (gr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
    }

    // 每次攻击后都等待驻扎；末次等待是为了确认部队驻扎后召回
    ctx.log(`  等待队伍驻扎...`);
    const ok = await waitForTopZhuzha(ctx, false, accountId, team, params.aoESkill === true);
    if (!ok) {
      ctx.log(`  ⚠️ 等待驻扎超时（${ZHUZHA_WAIT_TIMEOUT_SEC}s）`);
      await backToCity(ctx);
      return { result: 'zhuzha_timeout' };
    }

    if (i === count - 1) {
      ctx.log(`  末次攻击完成，召回部队`);
      await recallTopGarrison(ctx, false, accountId);
    }
  }

  await backToCity(ctx);

  // 回城后治疗伤兵（识别到才治，并记录坐标供下次任务收兵）
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);

  ctx.log(`=== 自动打野完成，共 ${count} 次 ===`);
  return { result: 'success' };
}

/**
 * vision 扫描的锚点式整屏滑动（与宝石采集 gatherGem 的螺旋同款思路）：
 * 每步以屏幕中心为锚，从「中心+方向×半屏」滑到「中心−方向×半屏」，一次滑过整屏，
 * 视野即沿该方向移动约一屏。滑动端点略出屏幕由系统截断，不影响视野移动量。
 */
const SWEEP_DIRECTIONS: Array<{ dx: number; dy: number; name: string }> = [
  { dx: 1, dy: 0, name: '右' },
  { dx: 0, dy: 1, name: '下' },
  { dx: -1, dy: 0, name: '左' },
  { dx: 0, dy: -1, name: '上' },
];

/**
 * 循环螺旋的方向序列（共 48 滑，顺时针）：
 * 前 24 滑外旋（右1→下1→左2→上2→右3→下3→左4→上4→右4），恰好扫过以初始位置为中心的
 * 5×5 屏幕格，第 24 滑停在右上角；后 24 滑内旋（下4→左4→上4→右3→下3→左2→上2→右1→下1）
 * 沿环收回，回到初始位置。之后从头循环，不再向外扩张。
 */
const SWEEP_CYCLE: Array<{ dx: number; dy: number; name: string }> = (() => {
  const [right, down, left, up] = SWEEP_DIRECTIONS;
  const runs: Array<[{ dx: number; dy: number; name: string }, number]> = [
    // 外旋 24 滑：中心 → 5×5 右上角
    [right, 1], [down, 1], [left, 2], [up, 2], [right, 3], [down, 3], [left, 4], [up, 4], [right, 4],
    // 内旋 24 滑：右上角 → 回到中心
    [down, 4], [left, 4], [up, 4], [right, 3], [down, 3], [left, 2], [up, 2], [right, 1], [down, 1],
  ];
  const out: Array<{ dx: number; dy: number; name: string }> = [];
  for (const [dir, n] of runs) for (let i = 0; i < n; i++) out.push(dir);
  return out;
})();

/** vision 第 cursor 滑的平移：方向取循环螺旋第 (cursor % 48) 步；中心锚点式整屏滑动（0.85~1.15 随机系数防步长固化）。
 *  步长与宝石采集螺旋一致：横向 1600×spiralSwipeRatioH/2、纵向 900×spiralSwipeRatio/2。 */
async function sweepMap(ctx: PluginContext, cursor: number, halfW: number, halfH: number): Promise<void> {
  const step = cursor % SWEEP_CYCLE.length;
  const dir = SWEEP_CYCLE[step];
  const scale = 0.85 + Math.random() * 0.3;
  const sw = Math.round(halfW * scale); // 单程 = 半屏步长 × 随机系数
  const sh = Math.round(halfH * scale);
  const fromX = dir.dx !== 0 ? 800 + dir.dx * sw : 800 + 50;
  const fromY = dir.dy !== 0 ? 450 + dir.dy * sh : 450;
  const toX = dir.dx !== 0 ? 800 - dir.dx * sw : 800 + 50;
  const toY = dir.dy !== 0 ? 450 - dir.dy * sh : 450;
  ctx.log(`  [vision] 扫描滑动 ${dir.name}（循环第${step + 1}/${SWEEP_CYCLE.length}滑） (${fromX},${fromY})→(${toX},${toY})`);
  // 与宝石采集一致：拟人甩动（fling），有惯性滑行
  await ctx.swipeHuman(fromX, fromY, toX, toY, 500, { mode: 'fling' });
  await ctx.sleep(1.5);
}

/**
 * vision 召回（点城堡方式）：判断城内/城外重置视角（城外点 2 次切换按钮=进城再出城，
 * 城内 1 次）→ 点击屏幕中心的自己城堡，让驻扎在外的部队回到城堡 → 切回城内。
 */
async function visionRecallByCastle(ctx: PluginContext): Promise<void> {
  const loc = await getCurrentLocation(ctx);
  const taps = loc === 'world' ? 2 : 1;
  ctx.log(`  [vision] 重置视角：当前${loc === 'world' ? '城外' : '城内'}，切换按钮点 ${taps} 次`);
  for (let t = 0; t < taps; t++) {
    await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
    await ctx.sleep(2);
  }
  await ctx.tap(800, 450);
  await ctx.sleep(1.5);
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(2);
}

/** vision 模式体力不足收尾：点城堡召回（点击即去）→ 治疗伤兵 */
async function finishVisionStaminaInsufficient(ctx: PluginContext): Promise<void> {
  ctx.log(`  --- 体力不足收尾：点城堡召回部队 ---`);
  await visionRecallByCastle(ctx);
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);
}

async function runVisionAttack(
  ctx: PluginContext,
  config: RokConfig,
  params: AttackBarbarianParams,
  allowedLevels: Set<number>,
  count: number,
): Promise<{ result: AttackBarbarianResult }> {
  const { team, teamPage, usePotion } = params;
  const uncertain = params.visionUncertainLevel === 'skip' ? 'skip' as const : 'attack' as const;
  // 螺旋滑动步长与宝石采集一致（读同一组配置，缺省 0.7/0.8）
  const gg = config.gemGather;
  const sweepHalfW = Math.round(1600 * (gg?.spiralSwipeRatioH ?? gg?.spiralSwipeRatio ?? 0.7) / 2);
  const sweepHalfH = Math.round(900 * (gg?.spiralSwipeRatio ?? 0.8) / 2);
  const reader = new BadgeLevelReader(path.join(process.cwd(), 'temp', 'barbarian_levels'));
  // 劫掠者模式：目标=模板匹配绿色菱形标记（不识别等级），点击点在标记上方的斧头
  const raidMode = params.raidTarget === true;
  const collect = raidMode
    ? (c: PluginContext) => collectRaiderTargets(c)
    : (params.visionDeps?.collect ?? collectVisionTargets);
  const clickOffset = raidMode ? RAIDER_CLICK_OFFSET : { dx: 0, dy: 0 };
  const worldBtn = {
    x: Math.round((WORLD_SWITCH_BUTTON_RECT.x1 + WORLD_SWITCH_BUTTON_RECT.x2) / 2),
    y: Math.round((WORLD_SWITCH_BUTTON_RECT.y1 + WORLD_SWITCH_BUTTON_RECT.y2) / 2),
  };

  ctx.log(`=== 自动打野(vision) 共${count}次 循环螺旋(${SWEEP_CYCLE.length}滑/圈) 连续${SWEEP_EMPTY_STOP}屏无目标即停 uncertain=${uncertain} ===`);
  // 多选模式（team=0）每轮开始前体力预检：仅当用户勾选「自动使用体力药水」时检测，
  // 读头像弧形体力条，接近见底则执政官界面兜底判断后用 3 瓶药水
  if (team === 0 && usePotion) {
    const level = await readStaminaFromAvatar(ctx);
    ctx.log(`  [体力预检] ${level}`);
    if (level === 'low') await useStaminaPotionsViaGovernor(ctx);
  }
  // 进野：直接抬高视野（长按城内外切换按钮，不再 ensureInWorld）
  await zoomOutToWorld(ctx, worldBtn);
  // 首攻（从城内出发）会新增队列图标：行军前快照供留档（仅单队模式；所有队伍模式多图标 diff 归属不明，不留档）
  const accountId = avatarOwnerKey(params.accountId ?? '', params.avatarProfile);
  const visionBeforeStrip: string | null = accountId ? await captureQueueStrip(ctx).catch(() => null) : null;

  let attacked = 0;
  let teamOut = false; // 部队是否已派出（驻扎中/行军中）
  // 螺旋滑动游标：跨攻击累计，方向按循环螺旋取模（外旋24滑到 5×5 右上角，再内旋24滑
  // 回到原点，如此往复）；连续 SWEEP_EMPTY_STOP 屏无可攻击目标即停止整个 vision 扫描
  let sweepCursor = 0;
  let emptyStreak = 0;

  try {
    // ---- 第一次攻击：常规视野 → 点最近斧头 → 画面放大 → 屏幕中心选中 → 攻击按钮 → 编队流程 ----
    let firstDone = false;
    for (let sweep = 0; !firstDone; sweep++) {
      if (sweep > 0) { sweepCursor++; await sweepMap(ctx, sweepCursor, sweepHalfW, sweepHalfH); } // 无候选 → 循环螺旋滑到下一屏
      const targets: VisionTarget[] = await collect(ctx, reader, allowedLevels, uncertain);
      ctx.log(`  [vision] 首攻第${sweep + 1}屏 候选 ${targets.length} 个`);
      for (const t of targets) {
        const cx = Math.round(t.x + t.w / 2 + clickOffset.dx);
        const cy = Math.round(t.y + t.h / 2 + clickOffset.dy);
        ctx.log(`  [vision] 点击最近斧头 (${cx},${cy}) conf=${t.conf.toFixed(2)}${t.level !== null ? ` Lv${t.level}` : ''}`);
        await ctx.tap(cx, cy);
        await ctx.sleep(1.5); // 等画面放大到目标（未指定队伍，不会直接攻击）
        await ctx.tap(800, 450); // 点击屏幕中心选中目标
        await ctx.sleep(1); // 等选中动画、攻击按钮出现
        const atk = await ctx.findImageWithLocation(BTN_ATTACK_TEMPLATE, 0.7, [0.9, 1.0, 1.1]);
        if (!atk.found) {
          // 画面被拉近但没有攻击按钮：抬高视野换下一屏
          ctx.log(`  [vision] 未识别到攻击按钮 (conf=${atk.confidence.toFixed(2)})，抬高视野换下一屏`);
          await zoomOutToWorld(ctx, worldBtn);
          break;
        }
        ctx.log(`  [vision] 点击攻击按钮 (${atk.x},${atk.y})`);
        await ctx.tap(atk.x, atk.y);
        if (!await tapBiandui(ctx)) { await closeAndCity(ctx); return { result: 'no_biandui' }; }
        const mr = await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[vision首次]');
        if (visionBeforeStrip) {
          try {
            if (mr === 'marched') {
              // 单队留档本队；多选（team=0）取最上方新增图标作为整批代表
              const archived = team >= 1
                ? await captureAttackTeamAvatar(ctx, accountId, team, visionBeforeStrip)
                : await captureFirstMultiTeamAvatar(ctx, accountId, visionBeforeStrip);
              if (!archived) ctx.log(`  ⚠️ 未检测到新图标，行军可能未生效`);
            }
          } catch (e) {
            ctx.log(`  [留档] 异常，忽略: ${(e as Error).message}`);
          } finally {
            await fsp.unlink(visionBeforeStrip).catch(() => {});
          }
        }
        if (mr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
        if (mr === 'stamina_insufficient') {
          // 首次攻击体力不足：队伍还没派出，无需召回。
          // selectTeamAndMarch 的关弹窗回调已关弹窗并点过一次切换按钮回城，
          // 这里不能再点（再点会切回城外），直接治疗伤兵。
          ctx.log(`  --- 体力不足收尾：队伍未派出，已在城内 ---`);
          ctx.log(`  --- 治疗伤兵 ---`);
          await treatWounded(ctx);
          return { result: 'stamina_insufficient' };
        }
        firstDone = true;
        break;
      }
      // 首攻未能在本屏发起（无候选，或有候选但攻击按钮识别失败）→ 计入连续空屏
      emptyStreak++;
      if (emptyStreak >= SWEEP_EMPTY_STOP) {
        ctx.log(`  [vision] 连续${SWEEP_EMPTY_STOP}屏无可攻击目标，停止扫描`);
        break;
      }
    }
    if (firstDone) {
      attacked = 1;
      teamOut = true;
      ctx.log(`  等待队伍驻扎...`);
      if (!await waitForTopZhuzha(ctx, false, accountId, team, params.aoESkill === true)) {
        ctx.log(`  ⚠️ 等待驻扎超时`);
        await backToCity(ctx);
        return { result: 'zhuzha_timeout' };
      }
    } else {
      // 首攻未能完成（连续空屏或始终找不到攻击按钮）：队伍从未出门，
      // 直接攻击流程点斧头并不会出征、只会误等驻扎超时，跳过剩余次数直接收尾
      ctx.log(`  [vision] 首攻未能完成，跳过剩余次数直接收尾`);
    }

    // ---- 第二次及以后：点斧头直接发起攻击（驻扎队伍自动出兵，无行军按钮）----
    for (let i = 1; firstDone && i < count; i++) {
      if (i === 1) {
        // 第一次攻击后画面处于拉近状态：先抬高视野（仅第 2 次需要，之后视野保持在高处）
        ctx.log(`  [vision] 第 2 次攻击前抬高视野`);
        await zoomOutToWorld(ctx, worldBtn);
      }
      // 每次攻击前的选队前置（直接攻击）：混合定位本队驻扎头像（可在任意槽位）；
      // 多选（team=0）用第一个队伍的档案作代表；无档案/未驻扎时回退固定坐标
      let avatarTapped = false;
      if (accountId) {
        try {
          const st = await findStationedAttackTeam(ctx, accountId, [team]);
          if (st) {
            ctx.log(`  [vision] 混合定位驻扎队伍${st.team} (${st.avatarPos.x},${st.avatarPos.y})，点击`);
            await ctx.tap(st.avatarPos.x, st.avatarPos.y);
            avatarTapped = true;
          } else {
            ctx.log(`  [vision] 头像未处于驻扎状态，回退固定坐标`);
          }
        } catch (e) {
          ctx.log(`  [vision] 头像定位异常，回退固定坐标: ${(e as Error).message}`);
        }
      }
      if (!avatarTapped) {
        ctx.log(`  [vision] 点击驻扎队伍头像 (1536,266)`);
        await ctx.tap(1536, 266);
      }
      // 多选模式（team=0）新增操作：选中头像后再勾选地图右侧「多选」勾选框，
      // 让所有队伍一起出征；勾选未确认时继续按原流程（仅驻扎队伍）执行
      if (team === 0) {
        const ok = await clickMapMultiSelectCheckbox(ctx);
        if (!ok) ctx.log(`  ⚠️ [多选] 勾选未确认，继续按原流程执行`);
      }
      await ctx.sleep(1);
      // 扫描屏循环：找最近符合等级的斧头点击（直接发起攻击）。
      // 体力不足补救（免费体力/药水）后视野可能被目标位移打乱，补救成功会
      // 把 sweep 置 -1 从当前屏重新识别斧头，而不是重按原坐标。
      let clicked = false;
      let staminaShort = false;
      let staminaRetried = false;
      let sweepStopped = false; // 连续空屏达上限，放弃剩余次数
      sweepLoop:
      for (let sweep = 0; !clicked && !sweepStopped; sweep++) {
        if (sweep > 0) { sweepCursor++; await sweepMap(ctx, sweepCursor, sweepHalfW, sweepHalfH); }
        const targets: VisionTarget[] = await collect(ctx, reader, allowedLevels, uncertain);
        ctx.log(`  [vision] 第${i + 1}次攻击 第${sweep + 1}屏 候选 ${targets.length} 个`);
        for (const t of targets) {
          const cx = Math.round(t.x + t.w / 2 + clickOffset.dx);
          const cy = Math.round(t.y + t.h / 2 + clickOffset.dy);
          ctx.log(`  [vision] 点击斧头 (${cx},${cy}) conf=${t.conf.toFixed(2)}${t.level !== null ? ` Lv${t.level}` : ''}（直接发起攻击）`);
          await ctx.tap(cx, cy);
          if (!await isStaminaPopupShown(ctx)) {
            clicked = true;
            break;
          }
          if (staminaRetried) {
            ctx.log(`  ⚠️ [vision] 补救后重试仍体力不足，放弃`);
            staminaShort = true;
            break sweepLoop;
          }
          staminaRetried = true;
          ctx.log(`  [vision] 体力不足，尝试免费体力/药水补救`);
          const remedied = await remedyStaminaInPopup(ctx, TILI_BUTTON_REGION, usePotion);
          if (remedied) {
            ctx.log(`  [vision] 体力已补足，关闭弹窗重新识别斧头`);
            await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
            await ctx.sleep(0.8);
            sweep = -1; // 下一轮 sweep=0：从当前屏重新扫描
          } else {
            // 弹窗保持打开，由下方 staminaShort 收尾统一关闭
            ctx.log(`  [vision] 免费体力/药水用尽仍未补足，收尾`);
            staminaShort = true;
            break sweepLoop;
          }
          break;
        }
        // 本屏无候选 → 计入连续空屏（有候选但体力弹窗流程的屏不算空屏）
        if (targets.length === 0) {
          emptyStreak++;
          if (emptyStreak >= SWEEP_EMPTY_STOP) {
            ctx.log(`  [vision] 连续${SWEEP_EMPTY_STOP}屏无可攻击目标，停止扫描`);
            sweepStopped = true;
          }
        } else {
          emptyStreak = 0;
        }
      }
      if (staminaShort) {
        // 两个放弃分支的弹窗都保持打开，此处统一关闭一次
        await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
        await ctx.sleep(0.5);
        await finishVisionStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
      if (sweepStopped) break; // 连续空屏达上限 → 放弃剩余次数，直接收尾
      ctx.log(`  等待队伍驻扎...`);
      // 抬高视野后右侧队伍列下移；头像识别在整条队列条内搜索，不受下移影响
      if (!await waitForTopZhuzha(ctx, true, accountId, team, params.aoESkill === true)) {
        ctx.log(`  ⚠️ 等待驻扎超时`);
        await backToCity(ctx);
        return { result: 'zhuzha_timeout' };
      }
      attacked++;
      // vision 直接攻击模式下召回交给收尾 visionRecallByCastle（重置视角后点屏幕中心城堡）
    }
  } catch (e) {
    ctx.log(`  ⚠️ [vision] 异常，放弃剩余次数直接回城: ${(e as Error).message}`);
  }

  // vision 收尾：重置视角 + 点城堡召回 + 切回城内 + 治疗伤兵
  // （打不完不再回退搜索面板补足，剩余次数直接放弃）
  await visionRecallByCastle(ctx);
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);
  ctx.log(`=== 自动打野(vision)完成 ${attacked}/${count} ===`);
  return { result: attacked >= 1 ? 'success' : 'not_found' };
}
