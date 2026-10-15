import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import { getRokPackage } from './rokPackage';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import sharp from 'sharp';

const TEMPLATE_DIR = getTemplatesDir();

// ============================================
// 拖动建筑到屏幕中心（两点直线滑动 + 连点打断惯性）
// ============================================

const WORLD_SWITCH_BUTTON_RECT = { x1: 39, y1: 776, x2: 115, y2: 858 };

export async function tapWorldSwitchButton(ctx: PluginContext): Promise<void> {
  await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
}

/**
 * 把建筑拖到屏幕中心并点击选中：从建筑坐标到 (800,450) 的一段直线滑动，
 * 随后连点中心打断惯性。
 */
export async function swipeBuildingToCenter(
  ctx: PluginContext,
  buildPos: { x: number; y: number },
  label?: string
): Promise<void> {
  const name = label || '建筑';
  ctx.log(`  拖动 ${name} 到屏幕中心 (${buildPos.x},${buildPos.y}) → (800,450)`);
  await ctx.swipe(buildPos.x, buildPos.y, 800, 450, 1000, false, true);  // singleShot：一条 input swipe，不分段
  await ctx.tap(800, 450);  // 打断惯性
  await ctx.sleep(0.3);
  await ctx.tap(800, 450);
  await ctx.sleep(0.5);
  await ctx.tap(800, 450);
  await ctx.sleep(1);
}

// 切换按钮区域配置（中心点 + 区域大小）
const SWITCH_BUTTON_REGION = {
  centerX: 82,
  centerY: 814,
  width: 60,
  height: 60,
};

const LOCATION_TEMPLATES = {
  city: path.join(TEMPLATE_DIR, 'switch_in_city.png'),
  world: path.join(TEMPLATE_DIR, 'switch_in_world.png'),
};

// 底部栏展开状态检测：检测弹出的菜单项来判断是否展开
const BOTTOM_BAR_TEMPLATE = path.join(TEMPLATE_DIR, 'pop_mailBtn.png');
const BOTTOM_BAR_CHECK = { x: 1410, y: 837 };
const BOTTOM_BAR_COLLAPSE = { x: 1539, y: 837 };

export type Location = 'city' | 'world' | 'unknown';

/**
 * 检测当前在城内还是城外
 * 通过对比城内城外切换按钮的样式确定
 */
export async function getCurrentLocation(ctx: PluginContext): Promise<Location> {
  const regionX = SWITCH_BUTTON_REGION.centerX - Math.floor(SWITCH_BUTTON_REGION.width / 2);
  const regionY = SWITCH_BUTTON_REGION.centerY - Math.floor(SWITCH_BUTTON_REGION.height / 2);

  const result = await ctx.detectState(
    regionX,
    regionY,
    SWITCH_BUTTON_REGION.width,
    SWITCH_BUTTON_REGION.height,
    LOCATION_TEMPLATES,
    0.6
  );

  ctx.log(`  [位置检测] 当前=${result.state}, 差异 city=${(result.diffs.city * 100).toFixed(1)}%, world=${(result.diffs.world * 100).toFixed(1)}%`);
  return result.state as Location;
}

/**
 * 确保当前在城外。
 * - 如果在城内：切换到城外
 * - 如果已在城外：默认点 2 次切换（回城→出城）重置视角；resetView=false 时直接返回
 */
export async function ensureInWorld(
  ctx: PluginContext,
  config: RokConfig,
  options?: { resetView?: boolean }
): Promise<void> {
  const resetView = options?.resetView ?? true;
  const { x, y } = config.resourceCollect.worldSwitchButton;
  const location = await getCurrentLocation(ctx);
  if (location === 'world') {
    if (!resetView) {
      ctx.log('  [位置] 已在城外，无需切换');
      return;
    }
    ctx.log('  [位置] 已在城外，重置视角...');
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(1.5);
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
    return;
  }
  if (location === 'city') {
    ctx.log('  [位置] 在城内，切换到城外...');
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
    return;
  }
  // unknown 状态，保险起见点两次切换
  ctx.log('  [位置] 状态未知，尝试切换...');
  await tapWorldSwitchButton(ctx);
  await ctx.sleep(1.5);
  await tapWorldSwitchButton(ctx);
  await ctx.sleep(2);
}

/**
 * 重置城内视角：切到城外再切回来，重置摄像机到默认位置。
 * 先判断当前在城内还是城外，减少不必要的操作。
 */
export async function resetCityView(ctx: PluginContext, config: RokConfig): Promise<void> {
  const { x, y } = config.resourceCollect.worldSwitchButton;
  const location = await getCurrentLocation(ctx);
  if (location === 'world') {
    ctx.log(`  已在城外，直接切回城内 (${x}, ${y})`);
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
  } else {
    ctx.log(`  重置城内视角 (${x}, ${y})`);
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(1);
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
  }
}

/**
 * 确保当前在城内。如果在城外则切换到城内。
 */
export async function ensureInCity(ctx: PluginContext, config: RokConfig): Promise<void> {
  const location = await getCurrentLocation(ctx);
  if (location === 'city') {
    ctx.log('  [位置] 已在城内');
    return;
  }
  if (location === 'world') {
    ctx.log('  [位置] 在城外，切换到城内...');
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
    return;
  }
  ctx.log('  [位置] 状态未知，尝试切换...');
  await tapWorldSwitchButton(ctx);
  await ctx.sleep(2);
}

/**
 * 确保底部栏已收回。如果检测到底部栏展开则点击回收按钮。
 * 这个判断每次运行只做一次，通过 PluginContext 的 bottomBarChecked 标记。
 */
export async function ensureBottomBarCollapsed(ctx: PluginContext): Promise<void> {
  // @ts-ignore
  if (ctx.bottomBarChecked) {
    ctx.log('  [底部栏] 已检测过，跳过');
    return;
  }

  try {
    ctx.log(`  [底部栏] 开始检测，模板: ${BOTTOM_BAR_TEMPLATE}`);

    const { width: tplW, height: tplH } = await sharp(BOTTOM_BAR_TEMPLATE).metadata();
    ctx.log(`  [底部栏] 模板尺寸: ${tplW}x${tplH}`);

    const left = BOTTOM_BAR_CHECK.x - Math.floor(tplW! / 2);
    const top = BOTTOM_BAR_CHECK.y - Math.floor(tplH! / 2);
    ctx.log(`  [底部栏] 截取区域: (${left}, ${top}, ${tplW}, ${tplH})`);

    const regionPath = await ctx.captureRegion(left, top, tplW!, tplH!);
    try {
      const diff = await ctx.compareImages(regionPath, BOTTOM_BAR_TEMPLATE);
      ctx.log(`  [底部栏] 菜单匹配度: ${(diff * 100).toFixed(1)}%`);

      if (diff < 0.3) {
        ctx.log(`  [底部栏] 检测到菜单展开，点击收回 (${BOTTOM_BAR_COLLAPSE.x}, ${BOTTOM_BAR_COLLAPSE.y})`);
        await ctx.tap(BOTTOM_BAR_COLLAPSE.x, BOTTOM_BAR_COLLAPSE.y);
        await ctx.sleep(0.5);
      } else {
        ctx.log('  [底部栏] 已处于收回状态');
      }
    } finally {
      // captureRegion 不自删，OCR/compareImages 也不删输入，必须自己清理
      await fs.promises.unlink(regionPath).catch(() => {});
    }
  } catch (e: any) {
    ctx.log(`  [底部栏] 检测出错: ${e.message || e}`);
  }

  // @ts-ignore
  ctx.bottomBarChecked = true;
}

/**
 * 独立底部栏状态检测（不使用 bottomBarChecked 缓存）。
 * 判断当前底部栏与 target 是否一致；不一致点一次切换按钮再检查。
 * 仍不一致 → 记日志返回 false（不重试）。
 */
export async function ensureBottomBarState(
  ctx: PluginContext,
  target: 'expanded' | 'collapsed'
): Promise<boolean> {
  const detect = async (): Promise<'expanded' | 'collapsed' | 'unknown'> => {
    try {
      const { width: tplW, height: tplH } = await sharp(BOTTOM_BAR_TEMPLATE).metadata();
      const left = BOTTOM_BAR_CHECK.x - Math.floor(tplW! / 2);
      const top = BOTTOM_BAR_CHECK.y - Math.floor(tplH! / 2);
      const regionPath = await ctx.captureRegion(left, top, tplW!, tplH!);
      try {
        const diff = await ctx.compareImages(regionPath, BOTTOM_BAR_TEMPLATE);
        ctx.log(`  [底部栏-独立] 匹配度: ${(diff * 100).toFixed(1)}%`);
        return diff < 0.3 ? 'expanded' : 'collapsed';
      } finally {
        await fs.promises.unlink(regionPath).catch(() => {});
      }
    } catch (e: any) {
      ctx.log(`  [底部栏-独立] 检测出错: ${e.message || e}`);
      return 'unknown';
    }
  };

  const first = await detect();
  if (first === target) return true;
  if (first === 'unknown') return false;

  ctx.log(`  [底部栏-独立] 当前=${first}，目标=${target}，点击切换 (${BOTTOM_BAR_COLLAPSE.x}, ${BOTTOM_BAR_COLLAPSE.y})`);
  await ctx.tap(BOTTOM_BAR_COLLAPSE.x, BOTTOM_BAR_COLLAPSE.y);
  await ctx.sleep(0.5);

  const second = await detect();
  if (second === target) return true;
  ctx.log(`  [底部栏-独立] 切换后仍不匹配（${second}），放弃`);
  return false;
}

// ============================================
// 弹窗遮挡检测：若城内/城外切换按钮均不可见 → 认为被弹窗遮挡
// 处理：保存截图 → force-stop → launch-game
// ============================================

const POPUP_DEBUG_DIR = path.join(process.cwd(), 'temp', 'popup_blocked');

/**
 * 检测是否有弹窗遮挡（通过城内/城外切换按钮是否可见判断）。
 * 若被遮挡：保存截图 → force-stop → 用 launch-game action 重新上线，返回 true。
 * 未被遮挡返回 false，可继续执行任务。
 */
export async function ensureNoPopupBlocking(ctx: PluginContext, tag: string = 'popup-check'): Promise<boolean> {
  const cityTpl = path.join(TEMPLATE_DIR, 'switch_in_city.png');
  const worldTpl = path.join(TEMPLATE_DIR, 'switch_in_world.png');

  // 两个模板必须匹配同一帧，且落盘的就是这一帧。
  // 否则 city / world / dump 会各截一次屏，屏幕状态在期间变化会让存下来的图
  // 和真正判定失败的那一帧对不上，排查时看到"图里明明有按钮"。
  const framePath = path.join(os.tmpdir(), `popup-frame-${Date.now()}.png`);
  let city = { found: false, confidence: 0 };
  let world = { found: false, confidence: 0 };
  let frameSaved = false;
  try {
    fs.writeFileSync(framePath, await ctx.getScreenshot());
    frameSaved = true;
    city = await ctx.findImageWithLocationIn(framePath, cityTpl, 0.7);
    world = await ctx.findImageWithLocationIn(framePath, worldTpl, 0.7);
    if (city.found || world.found) {
      ctx.log(`  [${tag}] 切换按钮可见 (city=${city.confidence.toFixed(2)} world=${world.confidence.toFixed(2)})，无弹窗遮挡`);
      return false;
    }

    ctx.log(`  ⚠️ [${tag}] 切换按钮均不可见 (city=${city.confidence.toFixed(2)} world=${world.confidence.toFixed(2)})，判定弹窗遮挡`);

    // 保存刚刚用于判定的那一帧，便于排查（仅调试截图开关开启时）
    if (isDebugCaptureEnabled()) {
      try {
        if (!fs.existsSync(POPUP_DEBUG_DIR)) fs.mkdirSync(POPUP_DEBUG_DIR, { recursive: true });
        const dumpPath = path.join(POPUP_DEBUG_DIR, `${tag}_${Date.now()}.png`);
        fs.copyFileSync(framePath, dumpPath);
        ctx.log(`  [${tag}] 已保存遮挡截图: ${dumpPath}`);
      } catch (e: any) {
        ctx.log(`  [${tag}] 保存截图失败: ${e?.message || e}`);
      }
    }
  } finally {
    if (frameSaved) {
      try { fs.unlinkSync(framePath); } catch { /* ignore */ }
    }
  }

  // force-stop 游戏
  const pkg = getRokPackage(ctx);
  try {
    await ctx.execShell(`"am force-stop ${pkg}"`);
    ctx.log(`  [${tag}] 已 force-stop ${pkg}`);
  } catch (e: any) {
    ctx.log(`  [${tag}] force-stop 失败: ${e?.message || e}`);
  }
  await ctx.sleep(2);

  // 重新拉起（复用 launch-game action，内部含图标匹配、进游戏点击、进城轮询）
  try {
    ctx.log(`  [${tag}] 调用 launch-game 重新上线`);
    // 延迟 require 规避循环依赖（launchGame 内部不引 location）
    const { launchGame } = require('../actions/launchGame');
    await launchGame.run(ctx);
  } catch (e: any) {
    ctx.log(`  [${tag}] launch-game 调用失败: ${e?.message || e}`);
  }

  // 重置底部栏检测标记，防止旧状态误用
  // @ts-ignore
  ctx.bottomBarChecked = false;

  return true;
}
