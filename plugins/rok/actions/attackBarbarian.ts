import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import { ensureInWorld } from '../utils/location';
import { ensureTeamPage, TeamPage } from '../utils/teamPage';
import { getTeamButtons } from '../utils/teamButtons';
import { detectZhuzhaRingFile, ZhuzhaSlot, ZHUZHA_RING_RECT } from '../utils/zhuzhaRing';
import { detectTeamStates } from '../utils/teamStateDetection';
import { handleMarchWithStamina } from '../utils/stamina';
import { ocrService } from '../../../core/ocr/OcrService';
import { parseTeamCount } from './rallyFort';
import * as path from 'path';
import * as fsp from 'fs/promises';
import sharp from 'sharp';
import { BadgeLevelReader, collectVisionTargets, VisionTarget } from '../utils/barbarianVision';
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
const BTN_TREATMENT_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_treatment.png');
// 治疗弹窗「确认治疗」按钮固定坐标
const TREATMENT_CONFIRM_BUTTON = { x: 1198, y: 725 };
const BTN_BIANDUI_TEMPLATE = path.join(TEMPLATE_DIR, 'jijie', 'btn_biandui.png');
const BTN_XINGJUN_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_xingjun.png');
const BTN_XINGJUN_REGION = { x: 1068, y: 20, width: 362, height: 860 };
const PAGE_INDICATOR_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_page_indicator.png');

const MARCH_BUTTON_RECT = { x1: 1031, y1: 754, x2: 1292, y2: 820 };
const MARCH_BUTTON = { x: 1154, y: 791 };

const LARGE_REGION = { x: 1443, y: 53, w: 152, h: 753 };
const AVATAR_OFFSET = { dx: -25, dy: -25 };
/** 召回部队按钮（点开驻扎队伍信息面板后） */
const RECALL_BUTTON = { x: 924, y: 570 };

const ZHUZHA_WAIT_TIMEOUT_SEC = 600;
const ZHUZHA_POLL_INTERVAL_SEC = 4;
const ZHUZHA_CONFIRM_INTERVAL_SEC = 2;

// 识别不到行军按钮时的全屏截图保存目录（仅调试截图开关开启时写入）
const XINGJUN_FAIL_DIR = path.join(process.cwd(), 'temp', 'debug', 'xingjun_fail');

export type AttackBarbarianResult =
  | 'success' | 'not_found' | 'no_march_button' | 'no_biandui'
  | 'team_unavailable' | 'stamina_insufficient' | 'zhuzha_timeout';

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
  /** 已开启野蛮人城寨：走完整逻辑（点野蛮人页签 + 按范围设级）；未开启则跳过这两步 */
  fortressEnabled: boolean;
  /** 打野方式：search=搜索面板（默认），vision=YOLO 全屏扫描 */
  mode?: 'search' | 'vision';
  /** vision 模式最大平移次数（额外扫的屏数），默认 4 */
  visionMaxSweeps?: number;
  /** vision 模式读不出等级的目标处理：attack=照打（默认），skip=跳过 */
  visionUncertainLevel?: 'attack' | 'skip';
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
  await ctx.sleep(2.5);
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

/** 点击回城按钮 */
async function backToCity(ctx: PluginContext): Promise<void> {
  // 注意：在世界地图点一次切换按钮只是关闭派遣界面、回到世界视图，并不会回城；
  // 真正回城需要在世界视图下再点一次（调用方按各自流程决定是否再点）。
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(2);
}

/**
 * 从仍打开的搜索面板退出：第一次点击关面板（回世界视图），第二次点击回城。
 * recallGarrison=true 时在关面板后（世界视图下）先召回驻扎中的部队再回城
 * （本轮前面次数攻击过、部队还在野外时）。
 */
async function backFromSearchPanel(ctx: PluginContext, opts?: { recallGarrison?: boolean }): Promise<void> {
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
  await ctx.sleep(1);
  if (opts?.recallGarrison) await recallTopGarrison(ctx);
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

/** 选队并行军（含体力处理） */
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

  // 选队弹窗布局与采集一致（非 joinRally 的集结列表），共用 teamButtons 坐标表
  const buttons = getTeamButtons(page.found);
  const btn = buttons[team];
  if (!btn) return 'team_unavailable';

  ctx.log(`${logPrefix} 选择队伍${team} 并检测选中状态`);
  const changed = await ctx.checkButtonStateChange(btn.x, btn.y, 150, 50, 0.1);
  if (!changed) return 'team_unavailable';

  const r = await handleMarchWithStamina(
    ctx,
    TILI_BUTTON_REGION,
    usePotion,
    async () => {
      ctx.log(`  点击行军 (${MARCH_BUTTON.x},${MARCH_BUTTON.y})`);
      await ctx.tapRect(MARCH_BUTTON_RECT.x1, MARCH_BUTTON_RECT.y1, MARCH_BUTTON_RECT.x2, MARCH_BUTTON_RECT.y2);
    },
    async () => {
      await ctx.tap(CLOSE_STAMINA_POPUP.x, CLOSE_STAMINA_POPUP.y);
      await ctx.sleep(0.5);
      await closeAndCity(ctx);
    },
  );

  return r === 'marched' ? 'marched' : 'stamina_insufficient';
}

/**
 * 截图并检测第一个（最上方）槽位头像右下角的驻扎蓝环。
 * 自动打野关注的队伍只会出现在第一个槽位，蓝环在该头像右下角是固定位置
 * （ZHUZHA_RING_RECT 那一小条），因此只检测这一个固定区域，不沿列滑动、
 * 也不扫其他槽位——避免误取下方其他队伍驻扎槽而拉错队伍。
 * ONNX 对该形态置信度过低，改用圆环上弧蓝色像素判定，见 utils/zhuzhaRing。
 * 返回命中时其坐标即圆环中心；未命中返回 null。
 */
async function detectTopZhuzha(ctx: PluginContext): Promise<ZhuzhaSlot | null> {
  const shot = await ctx.captureRegion(0, 0, 1600, 900);
  try {
    const r = await detectZhuzhaRingFile(shot);
    if (!r.found) return null;
    return {
      x: ZHUZHA_RING_RECT.x + ZHUZHA_RING_RECT.width / 2,
      y: ZHUZHA_RING_RECT.y + ZHUZHA_RING_RECT.height / 2,
      ratio: r.ratio,
    };
  } finally {
    await fsp.unlink(shot).catch(() => {});
  }
}

/** 等待最上方槽位出现驻扎状态，超时返回 false。
 *  需连续两次检测都识别到蓝环才算驻扎：第一次通过后等 2s 再测一次，两次都通过才确认，避免误判。 */
async function waitForTopZhuzha(ctx: PluginContext): Promise<boolean> {
  const deadline = Date.now() + ZHUZHA_WAIT_TIMEOUT_SEC * 1000;
  let pending = false; // 已通过第一次检测，等待第二次确认
  while (Date.now() < deadline) {
    const slot = await detectTopZhuzha(ctx);
    if (slot) {
      const detail = `蓝环比=${(slot.ratio * 100).toFixed(0)}%`;
      if (pending) {
        ctx.log(`  队伍已驻扎 ${detail}（二次确认通过）`);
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
  return false;
}

/** 末次攻击后：点开最上方驻扎队伍并召回部队 */
async function recallTopGarrison(ctx: PluginContext): Promise<boolean> {
  const found = await detectTopZhuzha(ctx);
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

/** 用 state.onnx 定位第一个槽位的驻扎队伍图标中心，未检测到返回 null。
 *  detectTeamStates 已按 y 升序排列；本队只会出现在第一个（最上方）槽位，
 *  因此直接取最靠上的驻扎检测，不做 y 区间过滤（ONNX 帐篷图标中心 y≈173，
 *  与头像右下角蓝环 y≈258 不是同一个点，不能套用蓝环的 202–320 范围）。
 *  未命中时用低阈值(0.1)再检一次，把所有驻扎类候选坐标+置信度打到日志，便于诊断模型漏检。 */
async function detectTopZhuzhaOnnx(ctx: PluginContext): Promise<{ x: number; y: number; confidence: number } | null> {
  const states = await detectTeamStates(ctx, ['zhuzha']);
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
 *  第 2 次起用 state.onnx 定位驻扎队伍（与蓝环位置一致，头像在其左上方）。 */
async function marchFromGarrison(
  ctx: PluginContext,
  usePotion: boolean,
): Promise<'marched' | 'no_march_button' | 'stamina_insufficient'> {
  const z = await detectTopZhuzhaOnnx(ctx);
  if (!z) {
    ctx.log(`  ⚠️ 未找到驻扎队伍（state.onnx）`);
    return 'no_march_button';
  }
  ctx.log(`  state.onnx 定位驻扎队伍 (${z.x},${z.y}) conf=${(z.confidence * 100).toFixed(0)}%`);
  // 图标在头像右下角，头像在其左上方 → 用偏移点头像
  await ctx.tap(z.x + AVATAR_OFFSET.dx, z.y + AVATAR_OFFSET.dy);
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

/** 末次召回回城后：识别治疗按钮，识别到则点击，再点弹窗中的确认治疗并请求帮助 */
async function treatWounded(ctx: PluginContext): Promise<void> {
  const btn = await ctx.findImageWithLocation(BTN_TREATMENT_TEMPLATE, 0.7);
  if (!btn.found) {
    ctx.log(`  未识别到治疗按钮，跳过治疗`);
    return;
  }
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
 * 体力不足收尾：召回滞留在野外的驻扎部队并治疗伤兵。
 * 走到这里时 closePopupAndCity 已经把画面切回城内，右侧队伍槽列在城内同样可见，
 * 因此直接在城内召回，不再切回世界视图。首次攻击就体力不足时没有驻扎队伍，
 * recallTopGarrison 会记日志跳过，可安全无条件调用。
 */
async function finishAfterStaminaInsufficient(ctx: PluginContext): Promise<void> {
  ctx.log(`  --- 体力不足收尾：召回部队 ---`);
  await recallTopGarrison(ctx);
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
  const { team, teamPage, usePotion } = params;
  const fortressEnabled = params.fortressEnabled === true;
  const count = Math.max(1, Math.round(params.count) || 1);
  // 本轮允许的等级范围 [min,max]（clamp 到 [1,55]），每次攻击在范围内随机起点，搜不到只在本范围内回退
  const allowedLevels = new Set(clampLevelRange(params.levelMin, params.levelMax));
  const rangeLabel = `${Math.min(...allowedLevels)}~${Math.max(...allowedLevels)}`;
  ctx.log(`=== 自动打野 Lv.${rangeLabel} 队伍${team} 共${count}次 野蛮人城寨=${fortressEnabled ? '已开启' : '未开启'} ===`);

  // 预备：OCR 队伍计数，满队跳过
  if (!await hasFreeTeam(ctx)) {
    await backToCity(ctx);
    return { result: 'team_unavailable' };
  }

  if (params.mode === 'vision') {
    return runVisionAttack(ctx, params, allowedLevels, count);
  }

  await ensureInWorld(ctx, config, { resetView: false });

  for (let i = 0; i < count; i++) {
    // 每次攻击都在允许范围内随机一个搜索起点等级
    const startLevel = pickRandomLevel([...allowedLevels], Math.random);
    ctx.log(`--- 第 ${i + 1}/${count} 次攻击，本次搜索 Lv.${startLevel}（范围 ${rangeLabel}）---`);

    if (i === 0) {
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
      if (mr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
      if (mr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
    } else {
      const r = await searchWithinRange(ctx, startLevel, allowedLevels, true, fortressEnabled);
      // 非首轮搜不到：前面次数的部队还驻扎在野外，回城时先召回，再治疗伤兵
      if (!r) { await backFromSearchPanel(ctx, { recallGarrison: true }); await treatWounded(ctx); return { result: 'not_found' }; }

      const gr = await marchFromGarrison(ctx, usePotion);
      if (gr === 'no_march_button') { await closeAndCity(ctx); return { result: 'no_march_button' }; }
      if (gr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
    }

    // 每次攻击后都等待驻扎；末次等待是为了确认部队驻扎后召回
    ctx.log(`  等待队伍驻扎...`);
    const ok = await waitForTopZhuzha(ctx);
    if (!ok) {
      ctx.log(`  ⚠️ 等待驻扎超时（${ZHUZHA_WAIT_TIMEOUT_SEC}s）`);
      await backToCity(ctx);
      return { result: 'zhuzha_timeout' };
    }

    if (i === count - 1) {
      ctx.log(`  末次攻击完成，召回部队`);
      await recallTopGarrison(ctx);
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
 * 螺旋扫描：第 step 步（1-based）的视野累计位移，单位=半屏（x:800, y:450）。
 * 方向序列 右1 → 下1 → 左2 → 上2 → 右3 → 下3 → …（标准方形螺旋）。
 */
export function spiralViewOffset(step: number): { vx: number; vy: number } {
  let vx = 0, vy = 0;
  let leg = 1, dir = 0, remaining = leg; // dir: 0=右 1=下 2=左 3=上
  for (let s = 1; s <= step; s++) {
    if (dir === 0) vx += 1;
    else if (dir === 1) vy += 1;
    else if (dir === 2) vx -= 1;
    else vy -= 1;
    remaining--;
    if (remaining === 0) {
      dir = (dir + 1) % 4;
      if (dir % 2 === 0) leg++;
      remaining = leg;
    }
  }
  return { vx, vy };
}

/**
 * vision 第 sweep 屏的平移：从螺旋第 sweep-1 步位移到第 sweep 步。
 * 拖拽方向与视野位移相反（拖地图反方向露出新区域）；单次拖拽距离 clamp 到屏幕内。
 */
async function sweepMap(ctx: PluginContext, sweep: number): Promise<void> {
  const prev = spiralViewOffset(sweep - 1);
  const cur = spiralViewOffset(sweep);
  const CLAMP_X = 700, CLAMP_Y = 350;
  const dx = Math.max(-CLAMP_X, Math.min(CLAMP_X, (cur.vx - prev.vx) * 800));
  const dy = Math.max(-CLAMP_Y, Math.min(CLAMP_Y, (cur.vy - prev.vy) * 450));
  ctx.log(`  [vision] 螺旋平移 第${sweep}步：拖拽 (${800},${450})→(${800 - dx},${450 - dy})`);
  await ctx.swipe(800, 450, 800 - dx, 450 - dy, 600);
  await ctx.sleep(1.5);
}

async function runVisionAttack(
  ctx: PluginContext,
  params: AttackBarbarianParams,
  allowedLevels: Set<number>,
  count: number,
): Promise<{ result: AttackBarbarianResult }> {
  const { team, teamPage, usePotion } = params;
  const maxSweeps = Math.max(0, Math.round(params.visionMaxSweeps ?? 4));
  const uncertain = params.visionUncertainLevel === 'skip' ? 'skip' as const : 'attack' as const;
  const reader = new BadgeLevelReader(path.join(process.cwd(), 'temp', 'barbarian_levels'));
  const collect = params.visionDeps?.collect ?? collectVisionTargets;

  ctx.log(`=== 自动打野(vision) 共${count}次 maxSweeps=${maxSweeps} uncertain=${uncertain} ===`);
  // 进野：直接抬高视野（复用分享宝石矿的「长按城内外切换按钮 + 点缩放点」方法，自带 tequan 校验重试）；
  // 不再 ensureInWorld——长按城内外按钮本身就能完成城内外切换 + 抬高。
  const worldBtn = {
    x: Math.round((WORLD_SWITCH_BUTTON_RECT.x1 + WORLD_SWITCH_BUTTON_RECT.x2) / 2),
    y: Math.round((WORLD_SWITCH_BUTTON_RECT.y1 + WORLD_SWITCH_BUTTON_RECT.y2) / 2),
  };
  await zoomOutToWorld(ctx, worldBtn);
  let attacked = 0;
  let first = true;

  try {
    // ---- 第一次攻击：抬高视野下逐屏扫描（螺旋），点击最近斧头 → 画面放大 → 攻击按钮 → 编队流程 ----
    for (let sweep = 0; sweep <= maxSweeps && attacked < 1; sweep++) {
      if (sweep > 0) await sweepMap(ctx, sweep); // 无候选 → 滑动去下一屏
      const targets: VisionTarget[] = await collect(ctx, reader, allowedLevels, uncertain);
      ctx.log(`  [vision] 首攻第${sweep + 1}屏 候选 ${targets.length} 个`);
      if (targets.length === 0) {
        // 诊断：候选为 0 时留档实际截图（仅 dev）
        if (isDebugCaptureEnabled()) {
          try {
            const diagDir = path.join(process.cwd(), 'temp', 'debug', 'vision_empty');
            await fsp.mkdir(diagDir, { recursive: true });
            const shot = await ctx.getScreenshot();
            await fsp.writeFile(path.join(diagDir, `empty_${Date.now()}.png`), shot);
            ctx.log(`  [vision] 候选为 0，截图已存 temp/debug/vision_empty/`);
          } catch { /* 留档失败不影响主流程 */ }
        }
      }
      if (targets.length === 0) continue;
      const t = targets[0]; // 最近斧头
      const cx = Math.round(t.x + t.w / 2);
      const cy = Math.round(t.y + t.h / 2);
      ctx.log(`  [vision] 点击最近斧头 (${cx},${cy}) conf=${t.conf.toFixed(2)}${t.level !== null ? ` Lv${t.level}` : ''}`);
      await ctx.tap(cx, cy);
      await ctx.sleep(1.5); // 等画面放大到目标（第一轮未指定队伍，不会直接攻击）
      await ctx.tap(800, 450); // 点击屏幕中心选中目标
      await ctx.sleep(1); // 等选中动画、攻击按钮出现
      const atk = await ctx.findImageWithLocation(BTN_ATTACK_TEMPLATE, 0.7, [0.9, 1.0, 1.1]);
      if (!atk.found) {
        // 点击斧头后画面被拉近：重新抬高视野，继续扫下一屏
        ctx.log(`  [vision] 未识别到攻击按钮 (conf=${atk.confidence.toFixed(2)})，重新抬高视野后扫下一屏`);
        await zoomOutToWorld(ctx, worldBtn);
        continue;
      }
      ctx.log(`  [vision] 点击攻击按钮 (${atk.x},${atk.y})`);
      await ctx.tap(atk.x, atk.y);
      if (!await tapBiandui(ctx)) { await closeAndCity(ctx); return { result: 'no_biandui' }; }
      const mr = await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[vision首次]');
      if (mr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
      if (mr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
      attacked = 1;
      first = false;
      ctx.log(`  等待队伍驻扎...`);
      if (!await waitForTopZhuzha(ctx)) {
        ctx.log(`  ⚠️ 等待驻扎超时`);
        await backToCity(ctx);
        return { result: 'zhuzha_timeout' };
      }
    }
    if (attacked === 0) {
      ctx.log(`  [vision] 首攻未能完成，剩余次数回退搜索面板`);
    }

    // ---- 第二次及以后：第二次攻击前先抬高视野（第一次点击目标后画面处于拉近状态）----
    for (let i = 1; i < count; i++) {
      if (i === 1) {
        ctx.log(`  [vision] 第 2 次攻击前抬高视野`);
        await zoomOutToWorld(ctx, worldBtn);
      }
      let marched = false;
      for (let sweep = 0; sweep <= maxSweeps && !marched; sweep++) {
        if (sweep > 0) await sweepMap(ctx, sweep);
        const targets: VisionTarget[] = await collect(ctx, reader, allowedLevels, uncertain);
        ctx.log(`  [vision] 第${i + 1}次攻击 第${sweep + 1}屏 候选 ${targets.length} 个`);
        for (const t of targets) {
          if (marched) break;
          const cx = Math.round(t.x + t.w / 2);
          const cy = Math.round(t.y + t.h / 2);
          ctx.log(`  [vision] 点击斧头 (${cx},${cy}) conf=${t.conf.toFixed(2)}${t.level !== null ? ` Lv${t.level}` : ''}`);
          await ctx.tap(cx, cy);
          await ctx.sleep(1.5);
          // 视野高度在抬高后保持不变（无需再抬高），直接持续检测驻扎队伍并发起行军
          // 每 4s 一轮，最长 300s
          const deadline = Date.now() + 300 * 1000;
          marched = false;
          while (!marched && Date.now() < deadline) {
            const mr = await marchFromGarrison(ctx, usePotion);
            if (mr === 'stamina_insufficient') {
              await finishAfterStaminaInsufficient(ctx);
              return { result: 'stamina_insufficient' };
            }
            if (mr === 'marched') { marched = true; break; }
            // no_march_button：驻扎队伍暂未识别到（相机状态/动画），等 4s 再检测
            ctx.log(`  [vision] 未检测到驻扎队伍，4s 后重试（持续检测直到超时）`);
            await ctx.sleep(4);
          }
          if (!marched) {
            ctx.log(`  ⚠️ 持续检测超时，未发起行军`);
            await closeAndCity(ctx);
            return { result: 'no_march_button' };
          }
        }
      }
      if (!marched) break; // 本轮扫描无候选 → 交由回退 search 补足
      ctx.log(`  等待队伍驻扎...`);
      if (!await waitForTopZhuzha(ctx)) {
        ctx.log(`  ⚠️ 等待驻扎超时`);
        await backToCity(ctx);
        return { result: 'zhuzha_timeout' };
      }
      attacked++;
      if (attacked >= count) await recallTopGarrison(ctx);
    }
  } catch (e) {
    ctx.log(`  ⚠️ [vision] 异常，剩余次数回退搜索面板: ${(e as Error).message}`);
  }

  if (attacked < count) {
    ctx.log(`  [vision] 已攻击 ${attacked}/${count}，回退搜索面板补足`);
    const startLevel = pickRandomLevel([...allowedLevels], Math.random);
    for (let i = attacked; i < count; i++) {
      const lv = fallbackOrderWithinRange(startLevel, allowedLevels)[0];
      // 每次都重开面板：上一轮 searchWithinRange 结束时面板已被关闭（点攻击按钮离开）
      const r = await searchWithinRange(ctx, lv, allowedLevels, true, params.fortressEnabled === true);
      // 面板内无候选 → 关面板+回城后直接收尾（backFromSearchPanel 已点两次切换，
      // 不能再落到段尾的 backToCity 多敲第三次把画面切回世界视图），对齐 search 模式语义。
      // attacked>=1 视为部分成功：需治疗伤兵；attacked===0 对齐 search 模式 not_found，不治疗。
      if (!r) {
        if (attacked >= 1) { ctx.log(`  --- 治疗伤兵 ---`); await treatWounded(ctx); }
        return { result: attacked >= 1 ? 'success' : 'not_found' };
      }
      const gr = first
        ? await (async () => {
            // 回退段首次编队失败 = 面板无候选且无队伍可派，直接收尾 return（与 vision 主循环的 continue 不同）
            if (!await tapBiandui(ctx)) { await closeAndCity(ctx); return 'no_march_button' as const; }
            return await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[回退首次]');
          })()
        : await marchFromGarrison(ctx, usePotion);
      first = false;
      // closeAndCity 已回城；部分成功需治疗伤兵，attacked===0 对齐 search 模式 not_found 不治疗
      if (gr === 'no_march_button') {
        if (attacked >= 1) { ctx.log(`  --- 治疗伤兵 ---`); await treatWounded(ctx); }
        return { result: attacked >= 1 ? 'success' : 'not_found' };
      }
      if (gr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
      if (gr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
      const ok = await waitForTopZhuzha(ctx);
      if (!ok) { await backToCity(ctx); return { result: 'zhuzha_timeout' }; }
      attacked++;
      if (attacked >= count) await recallTopGarrison(ctx);
    }
  }

  await backToCity(ctx);
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);
  ctx.log(`=== 自动打野(vision)完成 ${attacked}/${count} ===`);
  return { result: attacked >= 1 ? 'success' : 'not_found' };
}
