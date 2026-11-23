import * as path from 'path';
import * as fs from 'fs/promises';
import sharp from 'sharp';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { ocrService } from '../../../core/ocr/OcrService';
import { getCurrentLocation, ensureNoPopupBlocking } from '../utils/location';
import { getRokPackage } from '../utils/rokPackage';
import { solveCaptchaIfPresent } from '../utils/captchaSolver';
import { TAP_REGION } from './launchGame';

const DROPDOWN_OCR_MAX_TRIES = 5;

export type SwitchAccountResult = 'success' | 'already_active' | 'not_found' | 'settings_failed' | 'load_timeout' | 'switched_load_timeout' | 'dropdown_ocr_failed';

const AVATAR_TAP = { x: 58, y: 48 };          // (34,23)-(83,73) 中心
const SETTINGS_BTN = { x: 1358, y: 747 };     // (1329,719)-(1388,775) 中心
const SWITCH_BTN = { x: 727, y: 97 };
const DROPDOWN_BTN = { x: 994, y: 408 };
const SURE_SWITCH_TEMPLATE = path.join(getTemplatesDir(), 'btn_sureswitch.png');

/**
 * 点击"确认登录"后的通用进城等待：等 15s → 点 TAP_REGION → 等 20s → 每 2s 轮询城内最多 60s。
 * 常规账号切换与连体号切换共用。
 */
export async function waitForCityAfterLogin(ctx: PluginContext): Promise<'success' | 'switched_load_timeout'> {
  ctx.log(`  等待 15s 进入开始界面`);
  await ctx.sleep(15);

  const tx = randInt(TAP_REGION.x1, TAP_REGION.x2);
  const ty = randInt(TAP_REGION.y1, TAP_REGION.y2);
  ctx.log(`  点击 (${tx}, ${ty}) 进入游戏`);
  await ctx.tap(tx, ty);

  ctx.log(`  等待 20s 加载...`);
  await ctx.sleep(20);

  ctx.log(`  每 2s 轮询进城，最多 60s（期间监测滑块验证弹窗，无弹窗不打日志）`);
  let pollDeadline = Date.now() + 60_000;
  while (Date.now() < pollDeadline) {
    await ctx.sleep(2);
    // 登录加载中可能弹出滑块拼图验证：检测到就先自动求解，并重置轮询窗口
    if (await solveCaptchaIfPresent(ctx)) {
      ctx.log(`  验证处理完毕，重置进城轮询窗口`);
      pollDeadline = Date.now() + 60_000;
      continue;
    }
    const loc = await getCurrentLocation(ctx);
    if (loc === 'city') {
      ctx.log(`  ✅ 已回到城内，切号成功`);
      return 'success';
    }
  }
  ctx.log(`  ❌ 账号已切换，但 60s 内未检测到城内界面`);
  return 'switched_load_timeout';
}

const REGION1 = { x: 676, y: 495, w: 862 - 676, h: 520 - 495, tap: { x: 769, y: 508 } };
const REGION2 = { x: 676, y: 569, w: 862 - 676, h: 594 - 569, tap: { x: 769, y: 582 } };
/**
 * 账号页左上角"编号: 1234567"那一行 —— 当前登录账号编号。
 * 宽 400px 给长编号预留（7 位只占约 80px，9~14 位仍在这一行内），右边界避开"切换账号"按钮，
 * 下边界避开下面"最近登录 2026-11-23"的日期数字（否则 8 位日期会和 8 位编号撞车）。
 */
const CURRENT_ACCOUNT_REGION = { x: 136, y: 76, w: 404, h: 32 };

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/**
 * 等长数字串是否匹配：要求除 0↔9 外完全一致，且 0↔9 不一致的位置最多 1 个。
 * 游戏小号字体 OCR 下 0 和 9 最易互相误识；其他任何数字（如 1↔8）对不上即判定不匹配。
 */
function fuzzyEqualLength(ocrDigits: string, target: string): boolean {
  if (ocrDigits.length !== target.length) return false;
  let zeroNineMismatch = 0;
  for (let i = 0; i < target.length; i++) {
    const a = ocrDigits[i];
    const b = target[i];
    if (a === b) continue;
    const isZeroNine = (a === '0' && b === '9') || (a === '9' && b === '0');
    if (!isZeroNine) return false;
    zeroNineMismatch++;
    if (zeroNineMismatch > 1) return false;
  }
  return true;
}

/**
 * 判断 OCR 文本中是否包含目标账号编号（容许 1 位数字误差，0↔9 视为相同）。
 *
 * OCR 可能把编号周围文本一起读入、或在首尾多读/漏读字符。策略：
 * 提取所有长度 ≥ 目标长度的纯数字串，对其取与目标等长的滑动窗口逐一模糊比对，
 * 任一窗口命中即认为匹配。
 */
export function accountIdMatches(ocrText: string, target: string): boolean {
  if (!ocrText || !target) return false;
  if (ocrText.replace(/\D/g, '').includes(target)) return true;

  const candidates = ocrText.match(/\d+/g) || [];
  for (const cand of candidates) {
    if (cand.length < target.length) continue;
    for (let i = 0; i + target.length <= cand.length; i++) {
      const window = cand.slice(i, i + target.length);
      if (fuzzyEqualLength(window, target)) return true;
    }
  }
  return false;
}

/**
 * 切换游戏账号：头像 → 设置 → 账号 → 切换账号 → 核对当前账号 → 展开下拉 → OCR 匹配 → 登录 → 等加载
 * @param targetName 目标账号编号（如 "241872258"），OCR 结果用 includes 匹配
 */
export async function switchAccount(ctx: PluginContext, targetName: string): Promise<SwitchAccountResult> {
  ctx.log(`=== 切换账号 target=${targetName} ===`);

  const first = await switchAccountOnce(ctx, targetName);
  if (first !== 'dropdown_ocr_failed') return first;

  // 下拉 OCR 5 次都空 → 重启游戏再来一遍
  ctx.log(`  ⚠️ 下拉 OCR 连续失败 ${DROPDOWN_OCR_MAX_TRIES} 次，重启游戏后重试切号`);
  const pkg = getRokPackage(ctx);
  await ctx.execShell(`am force-stop ${pkg}`);
  ctx.log(`  [KILL] force-stop ${pkg}`);
  await ctx.sleep(2);
  await ctx.execShell(`"monkey -p ${pkg} -c android.intent.category.LAUNCHER 1"`);
  ctx.log(`  [LAUNCH] monkey 拉起 ${pkg}，等 25s 进入开始界面`);
  await ctx.sleep(25);
  const tx = randInt(TAP_REGION.x1, TAP_REGION.x2);
  const ty = randInt(TAP_REGION.y1, TAP_REGION.y2);
  ctx.log(`  点击 (${tx}, ${ty}) 进入游戏`);
  await ctx.tap(tx, ty);
  ctx.log(`  等待 25s 加载...`);
  await ctx.sleep(25);

  // 轮询回到城内后再执行切号
  const pollStart = Date.now();
  let inCity = false;
  while (Date.now() - pollStart < 60_000) {
    await ctx.sleep(2);
    if ((await getCurrentLocation(ctx)) === 'city') { inCity = true; break; }
  }
  if (!inCity) {
    ctx.log(`  ❌ 重启后 60s 内未回到城内，放弃切号`);
    return 'load_timeout';
  }
  ctx.log(`  ✅ 重启后回到城内，重试切号`);
  return await switchAccountOnce(ctx, targetName);
}

/** 已在目标账号时退出面板的三级关闭按钮：切换账号页 → 设置页 → 执政官资料页。 */
const CLOSE_SWITCH_PAGE = { x: 1563, y: 24 };
const CLOSE_SETTINGS_PAGE = { x: 1395, y: 56 };
const CLOSE_PLAYER_PAGE = { x: 1452, y: 91 };

/**
 * 从切号面板退回城内：依次点掉三层页面的关闭按钮（真机已验证）。
 * 不做"按到城内为止"的重试——坐标是固定的，多点会误触城内其它界面。
 * 万一三层关完后不在城内（界面变化/弹窗），只记警告，由下一个任务开头的
 * ensureNoPopupBlocking force-stop 重启兜底，不影响"已在目标账号"的结论。
 */
async function closeAccountPanelsToCity(ctx: PluginContext): Promise<void> {
  const steps = [
    { at: CLOSE_SWITCH_PAGE, label: '切换账号页' },
    { at: CLOSE_SETTINGS_PAGE, label: '设置页' },
    { at: CLOSE_PLAYER_PAGE, label: '执政官资料页' },
  ];
  for (const { at, label } of steps) {
    ctx.log(`  关闭${label} (${at.x}, ${at.y})`);
    await ctx.tap(at.x, at.y);
    await ctx.sleep(0.6);
  }
  const loc = await getCurrentLocation(ctx);
  if (loc === 'city') {
    ctx.log('  ✅ 已回到城内');
  } else {
    ctx.log(`  ⚠️ 关闭面板后位置检测=${loc}，交给下个任务的弹窗预检兜底`);
  }
}

/**
 * 读账号页左上角"编号: xxx"——当前登录的账号编号。
 *
 * 切号前用它核对设备是否已经在目标账号上：下拉列表只列"其它已保存账号"、不含当前登录号，
 * 所以"目标不在下拉里"既可能是已在目标账号，也可能是目标根本没保存；直接读页面编号可以区分。
 * 用户把编号填错时不会误判——填错的编号不会出现在页面上，仍会走下拉匹配并按失败处理。
 *
 * 灰度 + 3 倍放大再 OCR：不处理时小字号会读出前后杂字（真机实测 "编号: 1966438" 读成
 * "11966438"/"19664387"），处理后读数与编号完全一致；比对仍走 accountIdMatches 容错兜底。
 * 读不到（OCR 空）返回空串，调用方按"未知"继续走正常切号流程。
 */
async function readCurrentAccountNumber(ctx: PluginContext): Promise<string> {
  const raw = await ctx.captureRegion(
    CURRENT_ACCOUNT_REGION.x, CURRENT_ACCOUNT_REGION.y, CURRENT_ACCOUNT_REGION.w, CURRENT_ACCOUNT_REGION.h,
  );
  const enhanced = `${raw}.enhanced.png`;
  try {
    await sharp(raw)
      .grayscale()
      .resize({ width: CURRENT_ACCOUNT_REGION.w * 3, kernel: 'lanczos3' })
      .toFile(enhanced);
    return (await ocrService.readDigits(enhanced)).trim();
  } finally {
    await fs.unlink(raw).catch(() => {});
    await fs.unlink(enhanced).catch(() => {});
  }
}

async function switchAccountOnce(ctx: PluginContext, targetName: string): Promise<SwitchAccountResult> {
  // 0. 弹窗遮挡预检（与其他任务一致）：切换按钮均不可见 → force-stop 重启上线后再继续
  await ensureNoPopupBlocking(ctx, 'switch-account');

  // 1. 点头像 → 打开用户中心边栏
  ctx.log(`  [1/6] 点头像 (${AVATAR_TAP.x}, ${AVATAR_TAP.y})`);
  await ctx.tap(AVATAR_TAP.x, AVATAR_TAP.y);
  await ctx.sleep(0.5);

  // 2. 点设置按钮 → 打开用户中心
  ctx.log(`  [2/6] 点设置按钮 (${SETTINGS_BTN.x}, ${SETTINGS_BTN.y})`);
  await ctx.tap(SETTINGS_BTN.x, SETTINGS_BTN.y);
  await ctx.sleep(1);

  // 3. 找账号按钮
  const iconAccountPath = path.join(getTemplatesDir(), 'icon_account.png');
  const accountIcon = await ctx.findImageWithLocation(iconAccountPath, 0.75);
  ctx.log(`  [3/6] icon_account.png found=${accountIcon.found} conf=${accountIcon.confidence.toFixed(3)}`);
  if (!accountIcon.found) {
    ctx.log('  ❌ 未找到账号图标，无法进入切号流程');
    return 'settings_failed';
  }
  await ctx.tap(accountIcon.x, accountIcon.y);
  await ctx.sleep(1);

  // 3.5 核对当前账号：账号页左上角的"编号"就是当前登录的账号。
  //     与目标一致 → 设备已在目标账号（下拉里也不会出现它），跳过登录，退回城内按成功上报，
  //     让前端把方案切到目标，下一轮自然对齐。
  //     页面可能还在淡入，首次 OCR 空时再等 1s 读一次（读不到就按未知继续正常切号）。
  let pageAccount = await readCurrentAccountNumber(ctx);
  if (!pageAccount) {
    await ctx.sleep(1);
    pageAccount = await readCurrentAccountNumber(ctx);
  }
  ctx.log(`  [当前账号] 账号页编号 OCR="${pageAccount}"`);
  if (accountIdMatches(pageAccount, targetName)) {
    ctx.log(`  ℹ️ 设备已登录在目标账号 ${targetName}，跳过登录`);
    await closeAccountPanelsToCity(ctx);
    return 'already_active';
  }

  // 4. 点"切换账号"按钮
  ctx.log(`  [4/6] 点切换账号 (${SWITCH_BTN.x}, ${SWITCH_BTN.y})`);
  await ctx.tap(SWITCH_BTN.x, SWITCH_BTN.y);
  await ctx.sleep(1);

  // 5. 展开下拉 + OCR 匹配（最多 5 次，全空视为异常）
  let tap: { x: number; y: number } | null = null;
  let lastText1 = '', lastText2 = '';
  for (let attempt = 1; attempt <= DROPDOWN_OCR_MAX_TRIES; attempt++) {
    ctx.log(`  [5/6] 展开下拉 (${DROPDOWN_BTN.x}, ${DROPDOWN_BTN.y}) attempt ${attempt}/${DROPDOWN_OCR_MAX_TRIES}`);
    await ctx.tap(DROPDOWN_BTN.x, DROPDOWN_BTN.y);
    await ctx.sleep(1);

    const region1Img = await ctx.captureRegion(REGION1.x, REGION1.y, REGION1.w, REGION1.h);
    const region2Img = await ctx.captureRegion(REGION2.x, REGION2.y, REGION2.w, REGION2.h);
    let text1: string, text2: string;
    try {
      [text1, text2] = await Promise.all([
        ocrService.readDigits(region1Img),
        ocrService.readDigits(region2Img),
      ]);
    } finally {
      // captureRegion 不自删，OCR 也不删输入；这里在重试循环内，每轮都要清
      await Promise.all([
        fs.unlink(region1Img).catch(() => {}),
        fs.unlink(region2Img).catch(() => {}),
      ]);
    }
    lastText1 = text1.trim(); lastText2 = text2.trim();
    ctx.log(`  [OCR] 区域1="${lastText1}" 区域2="${lastText2}"`);

    // 两区都空 → 下拉未展开，重点一次
    if (lastText1 === '' && lastText2 === '') continue;

    if (accountIdMatches(text1, targetName)) tap = REGION1.tap;
    else if (accountIdMatches(text2, targetName)) tap = REGION2.tap;
    break; // OCR 有结果就跳出，成功匹配走下面点击，不匹配 → not_found
  }

  if (lastText1 === '' && lastText2 === '') {
    ctx.log(`  ⚠️ 下拉 OCR 连续 ${DROPDOWN_OCR_MAX_TRIES} 次为空`);
    return 'dropdown_ocr_failed';
  }
  if (!tap) {
    ctx.log(`  ⚠️ 未匹配到目标账号 ${targetName}`);
    return 'not_found';
  }

  ctx.log(`  匹配成功，点击 (${tap.x}, ${tap.y})`);
  await ctx.tap(tap.x, tap.y);
  await ctx.sleep(0.5);

  // 6. 识别并点击确认切换按钮 + 等加载（与 launchGame 一致）
  const sureSwitch = await ctx.findImageWithLocation(SURE_SWITCH_TEMPLATE, 0.7);
  ctx.log(`  [6/6] btn_sureswitch.png found=${sureSwitch.found} conf=${sureSwitch.confidence.toFixed(3)}`);
  if (!sureSwitch.found) {
    ctx.log('  ❌ 未找到确认切换按钮，账号尚未切换');
    return 'settings_failed';
  }
  ctx.log(`  [6/6] 点登录 (${sureSwitch.x}, ${sureSwitch.y})`);
  await ctx.tap(sureSwitch.x, sureSwitch.y);
  ctx.log(`  ✅ 已点击登录，账号切换完成；继续等待新账号进入城内`);

  return await waitForCityAfterLogin(ctx);
}
