import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import { createResilientStep } from '../utils/resilientStep';
import { ensureInWorld } from '../utils/location';
import { maybePlayRandomEvent, RANDOM_EVENT_CHANCE } from './randomEvents';
import { Vision } from '../../../core/vision';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs/promises';
import sharp from 'sharp';
import { ocrService } from '../../../core/ocr/OcrService';
import { ensureTeamPage, TeamPage } from '../utils/teamPage';
import { getTeamButtons } from '../utils/teamButtons';

const vision = new Vision();

const TEMPLATE_DIR = getTemplatesDir();
const ADD_TEAM_BTN_TEMPLATE = path.join(TEMPLATE_DIR, 'AddTeamBtn.png');
const PAGE_INDICATOR_TEMPLATE = path.join(TEMPLATE_DIR, 'btn_page_indicator.png');
const PICKAXE_TEMPLATES = [
  path.join(TEMPLATE_DIR, '红色锄头.png'),
  path.join(TEMPLATE_DIR, '蓝色锄头.png'),
  // path.join(TEMPLATE_DIR, '黄色锄头.png'), // 暂时去掉黄色锄头判定
  // path.join(TEMPLATE_DIR, 'state_caiji.png'), // 改用 state.onnx YOLO 检测
];
const GEM_VERIFY_TEMPLATES = [
  path.join(TEMPLATE_DIR, 'gem', 'gem_day_center.png'),
  path.join(TEMPLATE_DIR, 'gem', 'gem_night_center.png'),
  path.join(TEMPLATE_DIR, 'gem', 'gem_old_day.png'),
  path.join(TEMPLATE_DIR, 'gem', 'gem_old_night.png'),
];

// 队伍选择坐标（复用 gatherResources）
const SELECT_TEAM_BUTTON = { x: 1259, y: 180 };
const WORLD_SWITCH_BUTTON_RECT = { x1: 39, y1: 776, x2: 115, y2: 858 };
const SELECT_TEAM_BUTTON_RECT = { x1: 1154, y1: 151, x2: 1373, y2: 214 };
const MARCH_BUTTON_RECT = { x1: 1031, y1: 754, x2: 1292, y2: 820 };
// 队伍按钮坐标改用共享工具 utils/teamButtons.ts（含 1–7 队坐标，与 gatherResources 保持一致）
const MARCH_BUTTON = { x: 1154, y: 791 };
const CLOSE_POPUP_BUTTON = { x: 1392, y: 57 };

// 中心坐标显示区域 (400,11)-(537,43)，格式 X:1023 Y:290
const COORD_REGION = { x: 400, y: 11, w: 137, h: 32 };
const COORD_TOLERANCE = 5;
// 中心附近检测区域：屏幕中心 ±200px
const GEM_VERIFY_REGION = { x: 800 - 200, y: 450 - 200, w: 400, h: 400 };
// 二次确认失败的截图保存目录（仅调试截图开关开启时写入）
const GEM_VERIFY_FAIL_DIR = path.join(process.cwd(), 'temp', 'debug', 'gem_verify_fail');

/** 直接返回纯数字串作为坐标标识，不分割 X/Y */
export function parseCoord(text: string): string | null {
  const digits = text.replace(/\D/g, '');
  return digits || null;
}

/**
 * 紧凑数字串的所有合法 X/Y 切分候选（万国觉醒 X、Y 均为 3-4 位）。
 * 7 位串可能同时有 3+4 与 4+3 两个候选（如 "2791605" → (279,1605)/(2791,605)），
 * 调用方应把全部候选交给消费端验证，而不是猜一个。
 * 长度不在 6-8 或没有合法切分时返回空数组。
 */
export function splitDigitsToXYCandidates(digits: string): Array<{ x: number; y: number }> {
  if (digits.length < 6 || digits.length > 8) return [];
  const mid = Math.floor(digits.length / 2);
  const result: Array<{ x: number; y: number }> = [];
  for (const lx of [mid, mid + 1]) {
    const ly = digits.length - lx;
    if (lx < 3 || lx > 4 || ly < 3 || ly > 4) continue;
    const x = parseInt(digits.slice(0, lx), 10);
    const y = parseInt(digits.slice(lx), 10);
    if (Number.isFinite(x) && Number.isFinite(y)) result.push({ x, y });
  }
  return result;
}

/** 紧凑数字串切分：取第一个合法候选（用于日志展示与自身位置读取）。 */
export function splitDigitsToXY(digits: string): { x: number; y: number } | null {
  return splitDigitsToXYCandidates(digits)[0] ?? null;
}

/**
 * 从候选坐标中选出离主城堡最近的（分享矿都围绕主城堡螺旋搜索得到，
 * 正确候选必然更靠近城堡；欧氏距离平方即可，无需开方）。
 */
export function pickNearestToHome(
  candidates: Array<{ x: number; y: number }>,
  home: { x: number; y: number }
): { x: number; y: number } {
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const dx = c.x - home.x;
    const dy = c.y - home.y;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/** 将 OCR 坐标转换为便于阅读的日志格式，避免 X/Y 连成一个数字串。 */
export function formatCoordForLog(text: string): string | null {
  const tagged = text.match(/x\s*[:：]?\s*(\d+)\D*y\s*[:：]?\s*(\d+)/i);
  if (tagged) return `x: ${tagged[1]} y: ${tagged[2]}`;

  const digits = text.replace(/\D/g, '');
  if (!digits) return null;
  const coord = splitDigitsToXY(digits);
  if (!coord) return null;
  return `x: ${coord.x} y: ${coord.y}`;
}

export function shouldClickVerifiedGem(
  options?: { skipVerifiedGemClick?: boolean }
): boolean {
  return !options?.skipVerifiedGemClick;
}

/** 检查坐标是否已采集（精确字符串匹配，容错 ±1 位误差） */
function isCoordRecorded(
  coordStr: string,
  recorded: string[]
): boolean {
  // 完全匹配直接返回
  if (recorded.includes(coordStr)) return true;
  // 字符串长度差异超过 2 直接跳过
  for (const r of recorded) {
    if (Math.abs(r.length - coordStr.length) > 2) continue;
    // 检查是否是连续子串匹配（容忍少量识别误差）
    if (r.includes(coordStr) || coordStr.includes(r)) return true;
  }
  return false;
}

const SPIRAL_DIRECTIONS = [
  { dx: 0, dy: -1 },  // 上
  { dx: 1, dy: 0 },   // 右
  { dx: 0, dy: 1 },   // 下
  { dx: -1, dy: 0 },  // 左
];
const SPIRAL_DIR_NAMES = ['↑', '→', '↓', '←'];

export function nextGemSearchPauseSeconds(): number {
  const roll = Math.random();
  if (roll >= 0.98) return 3.4 + Math.random() * 2;
  if (roll >= 0.90) return 2.2 + Math.random();
  return 1.3 + Math.random() * 0.7;
}

function isInChatZone(x: number, y: number): boolean {
  return x >= 0 && x <= 814 && y >= 794 && y <= 900;
}

// Right side UI area (hero avatar, multi-select buttons)
function isInRightUI(x: number, y: number): boolean {
  return x >= 1250 && y < 550;
}

// Bottom right mail area (mail icon, shields)
function isInBottomRightUI(x: number, y: number): boolean {
  return x >= 1350 && y >= 775;
}

// Check if coordinate is in UI overlay area
function isInUIArea(x: number, y: number): boolean {
  return isInChatZone(x, y) || isInRightUI(x, y) || isInBottomRightUI(x, y);
}

export interface GemCandidate {
  x: number;
  y: number;
  confidence: number;
}

/**
 * 优先返回非 UI 区候选；仅当所有候选都在 UI 区时，执行一次避让并原地重检。
 * 重检结果不会再次触发避让。
 */
export async function selectGemCandidateWithUiAvoidance(
  ctx: PluginContext,
  detections: GemCandidate[]
): Promise<GemCandidate | undefined> {
  const visible = detections.find(d => !isInUIArea(d.x, d.y));
  if (visible || detections.length === 0) return visible;

  const blocked = detections[0];
  const midX = Math.floor((blocked.x + 800) / 2);
  const midY = Math.floor((blocked.y + 450) / 2);
  ctx.log(`  [UI gem] swipe from (${midX}, ${midY}) to center`);
  await ctx.swipe(midX, midY, 800, 450, 500, false);
  await ctx.sleep(0.8);

  const redetected = await ctx.detectWithScreenshot(0.35);
  ctx.log(`  [UI gem] 原地重检找到 ${redetected.length} 个宝石候选`);
  return redetected.find(d => !isInUIArea(d.x, d.y));
}

/**
 * 二次确认宝石：用 bigGem.onnx 检测中心区域是否有宝石。
 * @returns found=true 且 x/y 为宝石检测框中心的全屏坐标
 */
/** bigGem 检测置信度阈值 */
const BIG_GEM_CONF_THRESHOLD = 0.5;

export async function verifyGemAtCenter(ctx: PluginContext): Promise<{ found: boolean; x?: number; y?: number }> {
  ctx.log('  [宝石二次确认] bigGem 检测中心附近宝石...');

  // 先截屏、对同一帧做检测：失败时保存的调试图就是模型实际看到的画面，
  // 排除"检测时画面与调试截图不一致"的诊断歧义。
  const shotBuffer = await ctx.getScreenshot();
  const detectPath = path.join(os.tmpdir(), `verifyGem-${Date.now()}.png`);
  await fs.writeFile(detectPath, shotBuffer);
  let detections: Array<{ x: number; y: number; confidence: number }> = [];
  try {
    detections = await ctx.detectBigGemImage(detectPath, BIG_GEM_CONF_THRESHOLD, [0]);
  } finally {
    await fs.unlink(detectPath).catch(() => {});
  }
  const centerDetections = detections.filter(d =>
    d.x >= GEM_VERIFY_REGION.x &&
    d.x <= GEM_VERIFY_REGION.x + GEM_VERIFY_REGION.w &&
    d.y >= GEM_VERIFY_REGION.y &&
    d.y <= GEM_VERIFY_REGION.y + GEM_VERIFY_REGION.h
  );

  if (centerDetections.length === 0) {
    ctx.log('  [宝石二次确认] bigGem 未命中，尝试宝石模板兜底...');
    for (const template of GEM_VERIFY_TEMPLATES) {
      const match = await ctx.findImageWithLocation(template, 0.7);
      if (
        match.found &&
        match.x >= GEM_VERIFY_REGION.x &&
        match.x <= GEM_VERIFY_REGION.x + GEM_VERIFY_REGION.w &&
        match.y >= GEM_VERIFY_REGION.y &&
        match.y <= GEM_VERIFY_REGION.y + GEM_VERIFY_REGION.h
      ) {
        ctx.log(`  ✅ 模板确认宝石矿 @ (${Math.round(match.x)}, ${Math.round(match.y)}) conf=${(match.confidence * 100).toFixed(1)}%`);
        return { found: true, x: Math.round(match.x), y: Math.round(match.y) };
      }
    }

    ctx.log('  ❌ bigGem 与模板均未在中心附近确认宝石，缩地继续螺旋搜索');
    if (isDebugCaptureEnabled()) {
      try {
        await fs.mkdir(GEM_VERIFY_FAIL_DIR, { recursive: true });
        // 保存的就是本次送检的那一帧（shotBuffer），不是事后补截的画面
        const outPath = path.join(GEM_VERIFY_FAIL_DIR, `fail_${Date.now()}_conf0.png`);
        await fs.writeFile(outPath, shotBuffer);
        ctx.log(`  [调试] 已保存检测帧: ${outPath}`);
      } catch (e) {
        ctx.log(`  [调试] 保存失败截图出错: ${(e as Error).message}`);
      }
    }
    return { found: false };
  }

  // 取验证区域内置信度最高的检测框，坐标已是全屏
  const best = centerDetections.reduce((a, b) => a.confidence > b.confidence ? a : b);

  ctx.log(`  ✅ bigGem 确认宝石矿 @ (${Math.round(best.x)}, ${Math.round(best.y)}) conf=${(best.confidence * 100).toFixed(1)}%`);
  return { found: true, x: Math.round(best.x), y: Math.round(best.y) };
}

/** 检测宝石是否被占用（有锄头 或 有自己的队伍头像在附近）
 * 先用锄头模板匹配宝石上方区域，再用 hero.onnx 全图检测英雄头像是否落在宝石附近区域
 */
export async function isGemOccupied(
  ctx: PluginContext,
  gemX: number,
  gemY: number
): Promise<boolean> {
  // 检测区域：宝石正上方 80x110（同锄头检测区域）
  const regionX = Math.max(0, Math.min(1600 - 80, gemX - 40));
  const regionY = Math.max(0, Math.min(900 - 110, gemY - 110));
  const regionW = 80;
  const regionH = 110;

  const regionPath = await ctx.captureRegion(Math.round(regionX), Math.round(regionY), regionW, regionH);
  try {
    let bestTemplateConfidence = 0;

    // 第一步：锄头模板匹配（红色、蓝色锄头）
    for (const template of PICKAXE_TEMPLATES) {
      const result = await vision.findImage(regionPath, template, 0.65);
      if (result.confidence > bestTemplateConfidence) {
        bestTemplateConfidence = result.confidence;
      }
      if (result.found) {
        ctx.log(`  检测到锄头图标 (confidence: ${result.confidence.toFixed(3)})，宝石已被占用`);
        return true;
      }
    }

    // 第二步：hero.onnx 全图检测英雄头像，看是否落在宝石上方检测区域内
    const heroDetections = await ctx.detectHeroWithScreenshot(0.5, [0]);
    for (const hero of heroDetections) {
      // 检查 hero 中心是否落在检测区域内
      if (
        hero.x >= regionX &&
        hero.x <= regionX + regionW &&
        hero.y >= regionY &&
        hero.y <= regionY + regionH
      ) {
        ctx.log(`  检测到自己队伍头像 (confidence: ${hero.confidence.toFixed(3)})，宝石已被自己占用`);
        return true;
      }
    }

    // 空闲宝石不保存截图（只有检测到占用时才保存，用于误判分析）

    return false;
  } finally {
    await fs.unlink(regionPath).catch(() => {});
  }
}

export interface SpiralState {
  step: number;
  dirIndex: number;
  moveCount: number;
  dirSwipes: number;
  checkedCenter: boolean;
  centerX: number;
  centerY: number;
  halfW: number;
  halfH: number;
  maxAttempts: number;
}

export function createSpiralState(config: RokConfig): SpiralState {
  const gg = config.gemGather;
  const dirIndex = Math.floor(Math.random() * 4);
  const centerX = 800 + Math.round((Math.random() * 2 - 1) * 40);
  const centerY = 450 + Math.round((Math.random() * 2 - 1) * 25);
  const maxAttemptScale = 0.9 + Math.random() * 0.2;
  return {
    step: 1,
    dirIndex,
    moveCount: 0,
    dirSwipes: 0,
    checkedCenter: false,
    centerX,
    centerY,
    halfW: Math.round(1600 * (gg.spiralSwipeRatioH ?? gg.spiralSwipeRatio) / 2),
    halfH: Math.round(900 * gg.spiralSwipeRatio / 2),
    maxAttempts: Math.max(1, Math.round(gg.searchMaxAttempts * maxAttemptScale)),
  };
}

const ZHANYONG_TEMPLATE = path.join(TEMPLATE_DIR, 'zhanyong.png');
const CHENGBAO_TEMPLATE = path.join(TEMPLATE_DIR, 'icon_chengbao.png');
const TEQUAN_TEMPLATE = path.join(TEMPLATE_DIR, 'tequan.png');
const TEQUAN_CHECK_REGION = { x: 124, y: 60, width: 163 - 124, height: 108 - 60 };
const ZOOM_TAP_POINT = { x: 322, y: 700 };

/** 检测城寨图标是否遮挡缩放点击点 */
async function isChengbaoBlockingZoom(ctx: PluginContext): Promise<{ blocked: boolean; x?: number; y?: number; dist?: number }> {
  const result = await ctx.findImageWithLocation(CHENGBAO_TEMPLATE, 0.7);
  if (!result.found) {
    ctx.log(`  [遮挡检测] 未识别到城寨图标`);
    return { blocked: false };
  }
  const dist = Math.sqrt(Math.pow(result.x - ZOOM_TAP_POINT.x, 2) + Math.pow(result.y - ZOOM_TAP_POINT.y, 2));
  ctx.log(`  [遮挡检测] 城寨 @ (${result.x}, ${result.y})，距离缩放点 ${Math.round(dist)}px`);

  // 距离 < 60px 时保存截图用于调试
  if (dist < 60 && isDebugCaptureEnabled()) {
    try {
      const debugDir = path.join(process.cwd(), 'temp', 'debug', 'chengbao_block');
      await fs.mkdir(debugDir, { recursive: true });
      const screenshotPath = path.join(debugDir, `block_${Date.now()}.png`);
      const screenshotBuffer = await ctx.getScreenshot();
      await fs.writeFile(screenshotPath, screenshotBuffer);
      ctx.log(`  [遮挡检测] 已保存遮挡截图: ${screenshotPath}`);
    } catch (e) {
      ctx.log(`  [遮挡检测] 截图保存失败: ${e}`);
    }
  }

  return { blocked: dist < 60, x: result.x, y: result.y, dist };
}

export async function zoomOutToWorld(
  ctx: PluginContext,
  worldBtn: { x: number; y: number }
): Promise<void> {
  const MAX_ZOOM_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ZOOM_ATTEMPTS; attempt++) {
    // 先检测城寨图标是否遮挡缩放点，有遮挡就先避让滑动
    let check = await isChengbaoBlockingZoom(ctx);
    let slideCount = 0;
    const MAX_SLIDES = 3;
    while (check.blocked && slideCount < MAX_SLIDES) {
      slideCount++;
      ctx.log(`  [遮挡检测] 城寨图标遮挡缩放点，第 ${slideCount} 次避让滑动 (600,454) → (647,310)`);
      await ctx.swipe(600, 454, 647, 310, 500, false);
      await ctx.sleep(0.8);
      check = await isChengbaoBlockingZoom(ctx);
    }

    if (check.blocked) {
      ctx.log(`  [遮挡检测] 滑动 ${MAX_SLIDES} 次后仍遮挡，强制点击缩放点`);
    } else {
      ctx.log(`  [遮挡检测] 无遮挡`);
    }

    ctx.log(`  长按城内外按钮 (${worldBtn.x}, ${worldBtn.y}) 2秒 (第 ${attempt}/${MAX_ZOOM_ATTEMPTS} 次)`);
    await ctx.swipeAndHold(worldBtn.x, worldBtn.y, worldBtn.x, worldBtn.y, 2000);
    await ctx.releaseHold();
    await ctx.sleep(0.5);

    ctx.log(`  点击缩放点 (${ZOOM_TAP_POINT.x}, ${ZOOM_TAP_POINT.y})`);
    await ctx.tap(ZOOM_TAP_POINT.x, ZOOM_TAP_POINT.y);
    await ctx.sleep(0.5);

    // 兜底：左上角特权图标区域识别 tequan.png，找到 = 还在特权界面 = 缩放未成功
    const tequanFound = await ctx.findImageWithLocation(TEQUAN_TEMPLATE, 0.75, [0.9, 1.0, 1.1], undefined, undefined, TEQUAN_CHECK_REGION);
    if (!tequanFound.found) {
      ctx.log(`  [缩放校验] 区域内未识别到 tequan，缩放完成 ✓`);
      return;
    }
    ctx.log(`  [缩放校验] 区域内识别到 tequan (conf=${tequanFound.confidence.toFixed(2)})，缩放未生效，准备重试`);
    await ctx.sleep(0.5);
  }
  ctx.log(`  [缩放校验] 已重试 ${MAX_ZOOM_ATTEMPTS} 次仍检测到 tequan，放弃继续尝试`);
}

export async function checkIdleTeamsAvailable(ctx: PluginContext): Promise<boolean> {
  const { width: addTeamW = 80, height: addTeamH = 80 } = await sharp(ADD_TEAM_BTN_TEMPLATE).metadata();
  const x = 1517 - Math.floor(addTeamW! / 2);
  const y = 130 - Math.floor(addTeamH! / 2);
  const regionPath = await ctx.captureRegion(x, y, addTeamW!, addTeamH!);
  try {
    const diff = await ctx.compareImages(regionPath, ADD_TEAM_BTN_TEMPLATE);
    ctx.log(`  AddTeamBtn 匹对差异: ${(diff * 100).toFixed(1)}%`);
    return diff < 0.3;
  } finally {
    await fs.unlink(regionPath).catch(() => {});
  }
}

/**
 * 螺旋搜矿 → 点击宝石 → 占用/重复检测 → 找采集按钮（点中）。
 * 内部循环：找到一颗满足条件的宝石（未占用、未重复采集、采集按钮可点）才返回 found:true。
 * 否则螺旋耗尽返回 found:false。
 *
 * 原地修改 spiralState（沿用螺旋进度）。collectedCoords 仅做读侧检查，写入由调用者负责。
 *
 * skipCaijiClick=true 时跳过最后的「找采集按钮 + 点击」步骤，仅保留二次确认，
 * 供分享矿等场景直接进入宝石详情弹窗（不进派兵）。
 *
 * onGemZoomed：在「点击宝石放大、二次确认通过」之后回调一次。仅为调用方在
 * 特定采集模式（如驻扎专注）插入随机看板事件用；普通采集/分享矿不传则不触发。
 */
export async function searchAndClickGem(
  ctx: PluginContext,
  config: RokConfig,
  spiralState: SpiralState,
  collectedCoords: string[],
  options?: {
    skipCaijiClick?: boolean;
    skipVerifiedGemClick?: boolean;
    humanSwipe?: boolean;
    onGemZoomed?: (ctx: PluginContext) => Promise<void>;
  }
): Promise<{ found: true; x: number; y: number } | { found: false }> {
  const gg = config.gemGather;
  const caijiBtnTemplate = path.join(TEMPLATE_DIR, gg.caijiBtnTemplate);
  const worldBtn = config.resourceCollect.worldSwitchButton;
  // 螺旋要连续走几十步，单步滑动的偶发失败不该毁掉整轮搜索
  const swipeStep = createResilientStep(ctx);
  // 拟人滑动默认开启；部分模拟器上 motionevent 通道不稳，用户可在首页取消勾选退回
  const useHumanSwipe = options?.humanSwipe ?? true;
  const doSpiralSwipe = (fromX: number, fromY: number, toX: number, toY: number) =>
    useHumanSwipe
      ? ctx.swipeHuman(fromX, fromY, toX, toY, 500, { mode: 'fling' })
      : ctx.swipe(fromX, fromY, toX, toY, 500, false);

  while (true) {
    let gemFound = false;
    let gemX = 0, gemY = 0;

    if (!spiralState.checkedCenter) {
      spiralState.checkedCenter = true;
      const initDets = await ctx.detectWithScreenshot(0.35);
      ctx.log(`  [搜索] 中心(5) 找到 ${initDets.length} 个宝石候选`);
      const initValid = await selectGemCandidateWithUiAvoidance(ctx, initDets);
      if (initValid) {
        if (await isGemOccupied(ctx, initValid.x, initValid.y)) {
          ctx.log(`  宝石 (${initValid.x}, ${initValid.y}) 已被占用，继续搜索`);
        } else {
          gemX = initValid.x; gemY = initValid.y;
          ctx.log(`  找到空闲宝石矿 (${gemX}, ${gemY}) confidence: ${initValid.confidence.toFixed(3)}`);
          gemFound = true;
        }
      }
    }

    while (!gemFound && spiralState.moveCount < spiralState.maxAttempts) {
      const dir = SPIRAL_DIRECTIONS[spiralState.dirIndex % 4];

      while (
        spiralState.dirSwipes < spiralState.step &&
        !gemFound &&
        spiralState.moveCount < spiralState.maxAttempts
      ) {
        const cx = spiralState.centerX;
        const cy = spiralState.centerY;
        // 每步滑动距离乘 0.85-1.15 的随机系数，避免步长序列完全可复现
        const scale = 0.85 + Math.random() * 0.3;
        const sw = spiralState.halfW * scale;
        const sh = spiralState.halfH * scale;
        const fromX = dir.dx !== 0 ? (cx + dir.dx * sw) : cx + 50;
        const fromY = dir.dy !== 0 ? (cy + dir.dy * sh) : cy;
        const toX   = dir.dx !== 0 ? (cx - dir.dx * sw) : cx + 50;
        const toY   = dir.dy !== 0 ? (cy - dir.dy * sh) : cy;
        spiralState.moveCount++;
        spiralState.dirSwipes++;
        // 滑动失败（如 adb 瞬时掉线）只跳过这一步，不终止整个搜索
        if (!await swipeStep('螺旋滑动', () => doSpiralSwipe(fromX, fromY, toX, toY))) {
          continue;
        }
        await ctx.sleep(nextGemSearchPauseSeconds());

        const detections = await ctx.detectWithScreenshot(0.35);
        ctx.log(`  [搜索] ${SPIRAL_DIR_NAMES[spiralState.dirIndex % 4]}(${spiralState.moveCount}) 找到 ${detections.length} 个宝石候选`);
        const validDet = await selectGemCandidateWithUiAvoidance(ctx, detections);
        if (validDet) {
          if (await isGemOccupied(ctx, validDet.x, validDet.y)) {
            ctx.log(`  宝石 (${validDet.x}, ${validDet.y}) 已被占用，继续搜索`);
          } else {
            gemX = validDet.x; gemY = validDet.y;
            ctx.log(`  找到空闲宝石矿 (${gemX}, ${gemY}) confidence: ${validDet.confidence.toFixed(3)}`);
            gemFound = true;
            break;
          }
        }
      }

      if (gemFound) break;
      if (spiralState.dirIndex % 2 === 1) spiralState.step++;
      spiralState.dirIndex++;
      spiralState.dirSwipes = 0;
    }

    if (!gemFound) return { found: false };

    // 点击候选宝石，等待地图聚焦
    ctx.log(`  [4/7] 点击宝石矿 (${gemX}, ${gemY})`);
    await ctx.tap(gemX, gemY);
    await ctx.sleep(1.5);

    const verified = await verifyGemAtCenter(ctx);
    if (!verified.found) {
      await zoomOutToWorld(ctx, worldBtn);
      await ctx.sleep(1);
      continue;
    }

    // 点击宝石放大、二次确认通过后回调（驻扎专注模式在此插入随机看板事件）
    if (options?.onGemZoomed) {
      await options.onGemZoomed(ctx);
    }

    // 占用检测：全屏匹配 zhanyong.png，命中 = 已被占领
    const occupyMatch = await ctx.findImageWithLocation(ZHANYONG_TEMPLATE, 0.7);
    if (occupyMatch.found) {
      ctx.log(`  🔄 已占用：检测到占领标识 @ (${occupyMatch.x}, ${occupyMatch.y}) confidence: ${occupyMatch.confidence.toFixed(3)}，缩地后继续螺旋`);
      await zoomOutToWorld(ctx, worldBtn);
      await ctx.sleep(1);
      continue;
    }

    // 重复坐标检测
    if (collectedCoords.length > 0) {
      const coordRegionPath = await ctx.captureRegion(
        COORD_REGION.x, COORD_REGION.y, COORD_REGION.w, COORD_REGION.h
      );
      try {
        const coordText = await ocrService.readCoordinates(coordRegionPath);
        const curCoord = parseCoord(coordText);
        ctx.log(`  [坐标] 当前: ${coordText} → ${curCoord ?? '解析失败'} | 已采集: [${collectedCoords.join(', ')}]`);
        if (curCoord && isCoordRecorded(curCoord, collectedCoords)) {
          ctx.log(`  ⚠️ 该宝石已采集过，缩地后继续螺旋`);
          await zoomOutToWorld(ctx, worldBtn);
          await ctx.sleep(1);
          continue;
        }
      } finally {
        await fs.unlink(coordRegionPath).catch(() => {});
      }
    }

    if (shouldClickVerifiedGem(options)) {
      ctx.log(`  点击二次确认后的宝石位置 (${verified.x}, ${verified.y})`);
      await ctx.tap(verified.x!, verified.y!);
      await ctx.sleep(1);
    }

    if (options?.skipCaijiClick) {
      return { found: true, x: gemX, y: gemY };
    }

    // 识别采集按钮
    ctx.log(`  搜索采集按钮 ${gg.caijiBtnTemplate}`);
    const caijiResult = await ctx.findImageWithLocation(caijiBtnTemplate, 0.7);
    if (caijiResult.found) {
      ctx.log(`  点击采集按钮 (${caijiResult.x}, ${caijiResult.y})`);
      await ctx.tap(caijiResult.x, caijiResult.y);
      await ctx.sleep(1.5);
      return { found: true, x: gemX, y: gemY };
    }
    ctx.log(`  ❌ 未找到采集按钮 (confidence: ${caijiResult.confidence.toFixed(3)})，缩地后继续螺旋`);
    await zoomOutToWorld(ctx, worldBtn);
    await ctx.sleep(1);
  }
}

export interface DispatchResult {
  dispatched: boolean;
  nextTeamIdx: number;
  hasPaging: boolean | null;
  allTeamsBusy: boolean;
  /** 实际派出的队伍序号（供调用方留档头像） */
  dispatchedTeam?: number;
}

/**
 * 派出队伍弹窗内逐个尝试队伍：从 nextTeamIdx 开始向后尝试到 teams 末尾（不回绕）。
 * 派出成功后追加当前坐标到 collectedCoords，再 OCR 检测剩余空闲队伍数。
 *
 * - hasPaging=null 时本函数会自检并写回结果（首次调用语义）
 * - allTeamsBusy=true 表示全部已派出（OCR 显示 N/N），调用者应停止采集
 * - dispatched=false 表示弹窗内所有可尝试队伍都不可用（已自动关闭弹窗）
 */
export async function dispatchToTeamPopup(
  ctx: PluginContext,
  config: RokConfig,
  teams: number[],
  nextTeamIdx: number,
  hasPaging: boolean | null,
  collectedCoords: string[],
  teamPage: TeamPage = 'gather',
  opts?: { avatarBusy?: Set<number>; preknownIdle?: Set<number> }
): Promise<DispatchResult> {
  ctx.log(`  [6/7] 点击选择队伍按钮 (${SELECT_TEAM_BUTTON.x}, ${SELECT_TEAM_BUTTON.y})`);
  await ctx.tapRect(SELECT_TEAM_BUTTON_RECT.x1, SELECT_TEAM_BUTTON_RECT.y1, SELECT_TEAM_BUTTON_RECT.x2, SELECT_TEAM_BUTTON_RECT.y2);
  await ctx.sleep(1);

  let pageSwitchButton: { x: number; y: number } | null = null;
  if (hasPaging === null) {
    const pageResult = await ctx.findImageWithLocation(PAGE_INDICATOR_TEMPLATE, 0.8);
    hasPaging = pageResult.found;
    if (hasPaging) {
      pageSwitchButton = { x: pageResult.x, y: pageResult.y };
      ctx.log(`  [检测] 换页按钮: 存在 (>7组) @ (${pageResult.x},${pageResult.y})`);
    } else {
      ctx.log(`  [检测] 换页按钮: 不存在 (≤7组)`);
    }
  } else if (hasPaging) {
    const pageResult = await ctx.findImageWithLocation(PAGE_INDICATOR_TEMPLATE, 0.8);
    if (pageResult.found) {
      pageSwitchButton = { x: pageResult.x, y: pageResult.y };
    }
  }

  if (hasPaging && pageSwitchButton) {
    const onTargetPage = await ensureTeamPage(ctx, teamPage, pageSwitchButton);
    if (!onTargetPage) {
      ctx.log(`  ⚠️ 未能切换到目标队伍页，关闭弹窗`);
      await ctx.tap(CLOSE_POPUP_BUTTON.x, CLOSE_POPUP_BUTTON.y);
      await ctx.sleep(0.5);
      return { dispatched: false, nextTeamIdx, hasPaging, allTeamsBusy: false };
    }
  }

  const teamButtons = getTeamButtons(hasPaging);

  if (nextTeamIdx >= teams.length) {
    ctx.log(`  所有配置队伍已派出（${teams.length}队），关闭弹窗`);
    await ctx.tap(CLOSE_POPUP_BUTTON.x, CLOSE_POPUP_BUTTON.y);
    await ctx.sleep(0.5);
    return { dispatched: false, nextTeamIdx, hasPaging, allTeamsBusy: false };
  }

  let dispatched = false;
  let allTeamsBusy = false;
  let newNextTeamIdx = nextTeamIdx;
  let dispatchedTeam: number | undefined;

  // 头像预检结果：在外（忙）的队伍直接跳过；确认空闲的排前面优先尝试
  const order: number[] = [];
  for (let ti = nextTeamIdx; ti < teams.length; ti++) {
    const t = teams[ti];
    if (opts?.avatarBusy?.has(t)) {
      ctx.log(`  [预检] 队伍${t}仍在城外，跳过`);
      continue;
    }
    order.push(ti);
  }
  if (opts?.preknownIdle && opts.preknownIdle.size > 0) {
    order.sort((a, b) => (opts.preknownIdle!.has(teams[b]) ? 1 : 0) - (opts.preknownIdle!.has(teams[a]) ? 1 : 0));
  }

  for (const ti of order) {
    const tryTeam = teams[ti];
    const teamBtn = teamButtons[tryTeam];
    if (!teamBtn) {
      ctx.log(`  ❌ 无效的队伍序号: ${tryTeam}`);
      continue;
    }

    ctx.log(`  [7/7] 尝试队伍 ${tryTeam} (配置第${ti + 1}队) 并检测状态变化...`);
    const stateResult = await ctx.checkButtonStateChange(teamBtn.x, teamBtn.y, 150, 50, 0.1);
    ctx.log(`  [debug] 像素变化率: ${(stateResult.diffPercentage * 100).toFixed(1)}%, changed: ${stateResult.changed}`);

    if (!stateResult.changed) {
      ctx.log(`  ⚠️ 队伍${tryTeam}不可用，尝试下一队`);
      continue;
    }

    await ctx.sleep(0.3 + Math.random() * 0.4);
    ctx.log(`  点击行军按钮 (${MARCH_BUTTON.x}, ${MARCH_BUTTON.y})`);
    await ctx.tapRect(MARCH_BUTTON_RECT.x1, MARCH_BUTTON_RECT.y1, MARCH_BUTTON_RECT.x2, MARCH_BUTTON_RECT.y2);
    await ctx.sleep(0.8 + Math.random() * 0.7);

    newNextTeamIdx = (ti === teams.length - 1) ? 0 : ti + 1;
    ctx.log(`  ✅ 队伍${tryTeam} 已派出（下次从第${newNextTeamIdx + 1}队开始）`);

    {
      const coordRegionPath = await ctx.captureRegion(
        COORD_REGION.x, COORD_REGION.y, COORD_REGION.w, COORD_REGION.h
      );
      try {
        const coordText = await ocrService.readCoordinates(coordRegionPath);
        ctx.log(`  [坐标] 记录已采集: ${coordText}`);
        const curCoord = parseCoord(coordText);
        if (curCoord) {
          collectedCoords.push(curCoord);
        } else {
          ctx.log(`  [坐标] 解析失败，跳过记录`);
        }
      } finally {
        await fs.unlink(coordRegionPath).catch(() => {});
      }
    }

    ctx.log(`  [OCR] 检测剩余空闲队伍数...`);
    const teamRegionPath = await ctx.captureRegion(1507, 169, 55, 31);
    try {
      const teamText = await ocrService.readTeamCount(teamRegionPath);
      ctx.log(`  [OCR] 结果: "${teamText}"`);
      const tm = teamText.match(/(\d+)\s*\/\s*(\d+)/);
      if (tm) {
        const used = parseInt(tm[1], 10);
        const total = parseInt(tm[2], 10);
        if (used === total) {
          ctx.log(`  ⏭️ 队伍已全部派出 (${used}/${total})`);
          allTeamsBusy = true;
        } else {
          ctx.log(`  剩余空闲队伍: ${total - used} (${used}/${total})`);
        }
      }
    } finally {
      await fs.unlink(teamRegionPath).catch(() => {});
    }

    dispatched = true;
    dispatchedTeam = tryTeam;
    break;
  }

  if (!dispatched) {
    ctx.log(`  所有队伍不可用，关闭弹窗`);
    await ctx.tap(CLOSE_POPUP_BUTTON.x, CLOSE_POPUP_BUTTON.y);
    await ctx.sleep(0.5);
  }

  return { dispatched, nextTeamIdx: newNextTeamIdx, hasPaging, allTeamsBusy, dispatchedTeam };
}

export interface GemGatherOutcome {
  result: 'success' | 'not_found' | 'no_idle_teams' | 'team_unavailable';
  dispatched: number;
}

export async function gatherGem(
  ctx: PluginContext,
  config: RokConfig,
  teams: number[],
  options?: { collectedCoords?: Array<{ x: number; y: number } | string>; teamPage?: TeamPage; humanSwipe?: boolean }
): Promise<GemGatherOutcome> {
  ctx.log(`=== 智能采集宝石 队伍[${teams.join(', ')}] ===`);

  const gg = config.gemGather;
  const caijiBtnTemplate = path.join(TEMPLATE_DIR, gg.caijiBtnTemplate);
  const worldBtn = config.resourceCollect.worldSwitchButton;

  let dispatched = 0;
  let hasPaging: boolean | null = null;
  let nextTeamIdx = 0;  // 下次从 teams[nextTeamIdx] 开始尝试
  let noIdleTeams = false;
  // 兼容旧格式，统一转成字符串数组
  const collectedCoords = (options?.collectedCoords ?? []).map(c =>
    typeof c === 'string' ? c : `${c.x}${c.y}`
  );
  const teamPage = options?.teamPage ?? 'gather';

  // [1/7] 重置城外默认视角（所有队伍共一次）
  ctx.log('[1/7] 重置城外默认视角');
  await ensureInWorld(ctx, config);

  // [2/7] 缩小地图（所有队伍共一次，后续在每队结束后缩地接续）
  ctx.log('[2/7] 缩小地图');
  // 双指缩放 → 改为：长按城内外按钮2秒 + 点击(322,700)
  // const p = gg.pinch;
  // // 缩放角度抖动：保持中心 (800,450) 和缩放比例不变，仅旋转捏合轴线
  // const pinchAngleJitter = 15 * Math.PI / 180; // ±15°
  // const doPinch = () => {
  //   const angle = (Math.random() * 2 - 1) * pinchAngleJitter;
  //   const cos = Math.cos(angle), sin = Math.sin(angle);
  //   const cx = 800, cy = 450;
  //   const startR = 500, endR = 250;
  //   // 手指1: 中心左侧, 手指2: 中心右侧，绕中心旋转 angle
  //   const f1sx = cx - startR * cos, f1sy = cy - startR * sin;
  //   const f1ex = cx - endR * cos,   f1ey = cy - endR * sin;
  //   const f2sx = cx + startR * cos, f2sy = cy + startR * sin;
  //   const f2ex = cx + endR * cos,   f2ey = cy + endR * sin;
  //   return ctx.pinch(
  //     Math.round(f1sx), Math.round(f1sy),
  //     Math.round(f2sx), Math.round(f2sy),
  //     Math.round(f1ex), Math.round(f1ey),
  //     Math.round(f2ex), Math.round(f2ey),
  //     p.duration
  //   );
  // };
  await zoomOutToWorld(ctx, worldBtn);
  await ctx.sleep(1);

  // 螺旋搜索状态（全程接续，不因换队重置）
  const spiralState = createSpiralState(config);

  ctx.log(`[3/7] 方形螺旋搜索宝石矿（YOLO 检测, 上限 ${gg.searchMaxAttempts} 步）`);

  let gemCount = 0;
  while (true) {
    gemCount++;
    ctx.log(`--- 搜索第 ${gemCount} 颗宝石矿 ---`);

    const gem = await searchAndClickGem(ctx, config, spiralState, collectedCoords, {
      humanSwipe: options?.humanSwipe ?? true,
      // 随机看板事件：点击宝石放大、确认通过后低频插入，受首页「随机事件」开关控制
      onGemZoomed: async (c) => {
        if (config.homeFeatures?.gemGatherRandomEvents && Math.random() < RANDOM_EVENT_CHANCE) {
          await maybePlayRandomEvent(c);
        }
      },
    });
    if (!gem.found) {
      ctx.log(`  ❌ 搜索耗尽(${spiralState.moveCount}步)，未找到空闲宝石矿，任务完成`);
      await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
      await ctx.sleep(1.5 + Math.random() * 1.0);
      break;
    }

    // [5/7] 检测空闲队伍
    ctx.log(`  [5/7] 检测是否有空闲队伍...`);
    const idleAvailable = await checkIdleTeamsAvailable(ctx);
    if (!idleAvailable) {
      ctx.log(`  ⚠️ 没有空闲队伍，停止采集，切换回城内`);
      await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
      await ctx.sleep(1.5 + Math.random() * 1.0);
      noIdleTeams = true;
      break;
    }
    ctx.log(`  有空闲队伍，继续`);

    const r = await dispatchToTeamPopup(ctx, config, teams, nextTeamIdx, hasPaging, collectedCoords, teamPage);
    hasPaging = r.hasPaging;
    nextTeamIdx = r.nextTeamIdx;
    if (r.dispatched) dispatched++;

    if (!r.dispatched) {
      ctx.log(`  无可用队伍，任务完成`);
      break;
    }
    if (r.allTeamsBusy) {
      ctx.log(`  队伍已全部派出，任务完成`);
      break;
    }

    // 缩地后接续螺旋搜索下一颗矿
    await zoomOutToWorld(ctx, worldBtn);
    await ctx.sleep(1);
  }

  ctx.log(`=== 宝石采集完成：派出 ${dispatched} 队 ===`);
  const result: GemGatherOutcome['result'] = noIdleTeams
    ? 'no_idle_teams'
    : dispatched > 0 ? 'success' : 'not_found';
  return { result, dispatched };
}
