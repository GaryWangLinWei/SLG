import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import { ocrService } from '../../../core/ocr/OcrService';
import { RokConfig } from '../index';
import { sharedGemPool, SharedGemCoord } from '../state/sharedGemPool';
import { locateByCoord } from '../utils/locateCoord';
import { splitDigitsToXY } from './gatherGem';
import { getCurrentLocation, tapWorldSwitchButton } from '../utils/location';
import {
  dispatchToTeamPopup,
  verifyGemAtCenter,
} from './gatherGem';
import {
  detectTeamStatesZhuzhaAlias,
} from '../utils/teamStateDetection';
import {
  avatarOwnerKey,
  captureGatherTeamAvatar,
  captureQueueStrip,
  checkGatherTeamStatusInStrip,
  locateAvatarOnScreen,
  resolveSharedHeroConflicts,
} from '../utils/teamQueueAvatar';
import { TeamPage } from '../utils/teamPage';
import { maybePlayRandomEvent, RANDOM_EVENT_CHANCE } from './randomEvents';
import * as path from 'path';
import * as fs from 'fs/promises';
import sharp from 'sharp';

// 与 gatherGemFocus 同源
const ZHUZHA_BUTTON = { x: 800, y: 593 };
const COORD_OCR_REGION = { x: 400, y: 11, w: 137, h: 32 };
/** 放大面板（出征界面）驻扎徽章 → 头像中心的偏移 */
const AVATAR_OFFSET = { dx: -25, dy: -25 };
const WORLD_SWITCH_BUTTON = { x: 82, y: 814 };
const MARCH_BTN_TEMPLATE = path.join(getTemplatesDir(), 'btn_xingjun.png');
const MARCH_SEARCH_REGION = { x: 1068, y: 20, width: 362, height: 860 };
const LARGE_REGION = { x: 1443, y: 53, w: 152, h: 753 };

// 调试目录：仅在调试截图开关开启时写入（见 core/debugCapture.ts）
const DEBUG_DIR = path.join(process.cwd(), 'temp', 'debug', 'shared_gem');
async function saveDebugShot(ctx: PluginContext, tag: string): Promise<void> {
  if (!isDebugCaptureEnabled()) return;
  try {
    await fs.mkdir(DEBUG_DIR, { recursive: true });
    const buf = await ctx.getScreenshot();
    const out = path.join(DEBUG_DIR, `${tag}_${Date.now()}.png`);
    await sharp(buf).toFile(out);
    ctx.log(`  [调试] 截图: ${out}`);
  } catch (e) {
    ctx.log(`  [调试] 截图失败: ${(e as Error).message}`);
  }
}

export interface GatherSharedGemOutcome {
  result: 'ok' | 'empty' | 'no_team';
  gathered: number;
}

export interface GatherSharedGemParams {
  /** 组合模式下跨账号共用的池 key；普通模式默认使用 accountId。 */
  poolAccountId?: string;
  accountId: string;
  /** 配置方案名：头像档案按 profile 分开存，避免切号后互相误用旧模板 */
  avatarProfile?: string;
  teams: number[];
  teamPage?: TeamPage;
  homeX?: number;
  homeY?: number;
}

async function ensureInWorldLite(ctx: PluginContext): Promise<void> {
  const loc = await getCurrentLocation(ctx);
  if (loc !== 'world') {
    ctx.log('  [位置] 不在城外，切换');
    await tapWorldSwitchButton(ctx);
    await ctx.sleep(2);
  } else {
    ctx.log('  [位置] 已在城外');
  }
}

/** OCR 顶部当前坐标 (400,11,137,32) → {x, y}，失败返回 null */
async function readCurrentCoord(ctx: PluginContext): Promise<SharedGemCoord | null> {
  const clipPath = await ctx.captureRegion(
    COORD_OCR_REGION.x, COORD_OCR_REGION.y, COORD_OCR_REGION.w, COORD_OCR_REGION.h
  );
  try {
    const text = await ocrService.readText(clipPath);
    const m = text.match(/X[:：]?\s*(\d+)\s*Y[:：]?\s*(\d+)/i);
    if (m) {
      const x = parseInt(m[1], 10);
      const y = parseInt(m[2], 10);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    }
    // 兜底：readCoordinates 纯数字模式 → 从中间切分 4+3/3+4 位
    const digits = (await ocrService.readCoordinates(clipPath)).replace(/\D/g, '');
    const coord = splitDigitsToXY(digits);
    if (coord) {
      ctx.log(`  [坐标兜底] "${digits}" → (${coord.x},${coord.y})`);
      return coord;
    }
    ctx.log(`  ⚠️ 当前坐标 OCR 无法解析: "${text.trim()}" / "${digits}"`);
    await saveDebugShot(ctx, 'readCurrentCoord_fail');
    return null;
  } catch (e) {
    ctx.log(`  ⚠️ 当前坐标 OCR 失败: ${(e as Error).message}`);
    return null;
  } finally {
    await fs.unlink(clipPath).catch(() => {});
  }
}

/**
 * 从池中找到距 anchor 最近的坐标并 pop 出来。空池返回 null。
 */
function popNearest(poolAccountId: string, anchor: SharedGemCoord): SharedGemCoord | null {
  const snap = sharedGemPool.snapshot(poolAccountId);
  if (snap.length === 0) return null;
  let bestIdx = 0;
  let bestDist2 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < snap.length; i++) {
    const dx = snap[i].x - anchor.x;
    const dy = snap[i].y - anchor.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestIdx = i;
    }
  }
  return sharedGemPool.removeAt(poolAccountId, bestIdx) ?? null;
}

/**
 * 传送到坐标 → 中心验证 → 点宝石 → 找采集 → 根据 mode 派兵。
 *
 * 中心验证或采集按钮失败时不放弃：从池中继续找下一个最近矿重试，
 * 直到成功进入派兵阶段或池空。
 *
 * mode='dispatch': 走 dispatchToTeamPopup 弹队伍列表选空闲队伍派兵（用于 step 3）
 * mode='march':    检测驻扎队伍，若无驻扎点城内切换按钮并返回 needRestart；有则点最上驻扎头像 → 找行军按钮 → 点击（用于 step 1）
 */
async function gatherOne(
  ctx: PluginContext,
  config: RokConfig,
  firstTarget: SharedGemCoord,
  anchor: SharedGemCoord,
  poolAccountId: string,
  teams: number[],
  nextTeamIdx: number,
  hasPaging: boolean | null,
  collectedCoords: string[],
  teamPage: TeamPage,
  mode: 'dispatch' | 'march',
  avatar?: { accountId: string; avatarBusy: Set<number>; preknownIdle: Set<number> },
  zhuzhaRank?: number
): Promise<{ dispatched: boolean; allTeamsBusy: boolean; nextTeamIdx: number; hasPaging: boolean | null; skipped: boolean; needRestart: boolean }> {
  const caijiBtnTemplate = path.join(getTemplatesDir(), config.gemGather.caijiBtnTemplate);

  // 内层循环：不停从池取最近矿，直到成功点到采集按钮
  let target: SharedGemCoord | null = firstTarget;
  while (target) {
    ctx.log(`  [定位] 目标 (${target.x},${target.y})`);
    await locateByCoord(ctx, target.x, target.y);
    await ctx.sleep(2);

    // 低频随机看板事件：定位完成、进入验证前，打散「定位→验证」这段固定节拍。
    // 仅在首页「智能采集宝石」卡片勾选「随机看板事件」后才会触发。
    if (config.homeFeatures?.gemGatherRandomEvents && Math.random() < RANDOM_EVENT_CHANCE) {
      await maybePlayRandomEvent(ctx);
    }

    let verified = await verifyGemAtCenter(ctx);
    if (!verified.found) {
      // 远距离坐标的镜头飞行动画可能超过定位后的固定等待，验证时宝石还没到位。
      // 等 2.5s 重验一次再判失败，避免把"动画未结束"误判成"没矿"。
      ctx.log('  [宝石二次确认] 未命中，等待 2.5s 后重验一次（可能镜头动画未结束）');
      await ctx.sleep(2.5);
      verified = await verifyGemAtCenter(ctx);
    }
    if (!verified.found) {
      await saveDebugShot(ctx, 'verify_fail');
      ctx.log(`  ⚠️ (${target.x},${target.y}) 中心未确认宝石，从池找下一个最近矿`);
      target = popNearest(poolAccountId, anchor);
      continue;
    }

    // 占用检测：全屏匹配 zhanyong.png，命中 = 已被占领
    const occupyMatch = await ctx.findImageWithLocation(
      path.join(getTemplatesDir(), 'zhanyong.png'),
      0.7
    );
    if (occupyMatch.found) {
      ctx.log(`  ⚠️ (${target.x},${target.y}) 已占用：检测到占领标识 @ (${occupyMatch.x}, ${occupyMatch.y}) confidence: ${occupyMatch.confidence.toFixed(3)}，从池找下一个最近矿`);
      target = popNearest(poolAccountId, anchor);
      continue;
    }

    ctx.log(`  点击二次确认后的宝石位置 (${verified.x}, ${verified.y})`);
    await ctx.tap(verified.x!, verified.y!);
    await ctx.sleep(1);

    const caijiResult = await ctx.findImageWithLocation(caijiBtnTemplate, 0.7);
    if (!caijiResult.found) {
      ctx.log(`  ❌ (${target.x},${target.y}) 未找到采集按钮 (confidence: ${caijiResult.confidence.toFixed(3)})，从池找下一个最近矿`);
      target = popNearest(poolAccountId, anchor);
      continue;
    }
    ctx.log(`  点击采集按钮 (${caijiResult.x}, ${caijiResult.y})`);
    await ctx.tap(caijiResult.x, caijiResult.y);
    await ctx.sleep(1);
    break; // 成功进入派兵阶段
  }

  if (!target) {
    ctx.log(`  池已耗尽，没有可用矿点`);
    return { dispatched: false, allTeamsBusy: false, nextTeamIdx, hasPaging, skipped: true, needRestart: false };
  }

  if (mode === 'dispatch') {
    // 行军前队列条快照：成功后 diff 出本队新图标留档，无新图标 = 行军未生效
    const beforeStrip = avatar?.accountId ? await captureQueueStrip(ctx).catch(() => null) : null;
    let r;
    try {
      r = await dispatchToTeamPopup(ctx, config, teams, nextTeamIdx, hasPaging, collectedCoords, teamPage, {
        avatarBusy: avatar?.avatarBusy,
        preknownIdle: avatar?.preknownIdle,
      });
      if (r.dispatched && r.dispatchedTeam && avatar?.accountId && beforeStrip) {
        try {
          const archived = await captureGatherTeamAvatar(ctx, avatar.accountId, r.dispatchedTeam, beforeStrip);
          if (!archived) {
            ctx.log(`  ⚠️ 未检测到队伍${r.dispatchedTeam}的新图标，行军可能未生效，不计为派出`);
            r = { ...r, dispatched: false };
          }
        } catch (e) {
          ctx.log(`  [留档] 异常，忽略: ${(e as Error).message}`);
        }
      }
    } finally {
      if (beforeStrip) await fs.unlink(beforeStrip).catch(() => {});
    }
    return {
      dispatched: r.dispatched,
      allTeamsBusy: r.allTeamsBusy,
      nextTeamIdx: r.nextTeamIdx,
      hasPaging: r.hasPaging,
      skipped: false,
      needRestart: false,
    };
  }

  // mode === 'march': 驻扎接续行军（全屏检测后按 LARGE_REGION 过滤，避免拉伸漏检）
  const allZ = await detectTeamStatesZhuzhaAlias(ctx, ['zhuzha']);
  const zStates = allZ.filter(d =>
    d.x >= LARGE_REGION.x && d.x <= LARGE_REGION.x + LARGE_REGION.w &&
    d.y >= LARGE_REGION.y && d.y <= LARGE_REGION.y + LARGE_REGION.h
  );
  if (zStates.length === 0) {
    ctx.log(`  ⚠️ 驻扎队伍为 0，点城内切换按钮 (${WORLD_SWITCH_BUTTON.x},${WORLD_SWITCH_BUTTON.y})，重跑 step 1`);
    await saveDebugShot(ctx, 'zhuzha_zero');
    await ctx.tap(WORLD_SWITCH_BUTTON.x, WORLD_SWITCH_BUTTON.y);
    await ctx.sleep(2);
    return { dispatched: false, allTeamsBusy: false, nextTeamIdx, hasPaging, skipped: false, needRestart: true };
  }
  // 按钉住时记录的驻扎序号选队：窄条与放大队列顺序一致，头像档案在放大图标上匹配不上，
  // 不在这里使用。越界（onnx 漏检，后续补样本解决）取最后一个；未传序号回退最上方（旧行为）
  const sortedZ = [...zStates].sort((a, b) => a.y - b.y);
  let tapZ = sortedZ[0];
  if (zhuzhaRank !== undefined) {
    if (zhuzhaRank <= sortedZ.length) {
      tapZ = sortedZ[zhuzhaRank - 1];
      ctx.log(`  [驻扎] 放大队列共 ${sortedZ.length} 个驻扎，取第 ${zhuzhaRank} 个`);
    } else {
      tapZ = sortedZ[sortedZ.length - 1];
      ctx.log(`  ⚠️ 驻扎序号 ${zhuzhaRank} 超出检出数 ${sortedZ.length}，取最后一个`);
    }
  } else {
    ctx.log(`  [驻扎] 无驻扎序号，回退最上方驻扎队伍`);
  }
  await ctx.tap(tapZ.x + AVATAR_OFFSET.dx, tapZ.y + AVATAR_OFFSET.dy);
  await ctx.sleep(1.5);

  const march = await ctx.findImageWithLocation(
    MARCH_BTN_TEMPLATE, 0.7, undefined, undefined, undefined, MARCH_SEARCH_REGION
  );
  if (!march.found) {
    ctx.log(`  ⚠️ 未找到行军按钮 (confidence: ${march.confidence.toFixed(3)})，跳过`);
    return { dispatched: false, allTeamsBusy: false, nextTeamIdx, hasPaging, skipped: true, needRestart: false };
  }
  ctx.log(`  点击行军按钮 (${march.x}, ${march.y})`);
  await ctx.tap(march.x, march.y);
  await ctx.sleep(1.5);
  return { dispatched: true, allTeamsBusy: false, nextTeamIdx, hasPaging, skipped: false, needRestart: false };
}

/**
 * 采集分享矿（专注模式，就近派兵）：
 * - step 1: 循环处理返回/驻扎队伍
 *     - 最上方是驻扎 → 直接点头像 → 读当前队伍坐标 → 从池找最近矿 → gatherOne
 *     - 最上方是返回 → 点头像 → 点驻扎按钮钉住 → 读当前队伍坐标 → 找最近矿 → gatherOne
 *     - 循环直到 STATUS_REGION 里再无返回/驻扎
 * - step 2: 全屏检测采集/前往/驻扎状态，配额满退出
 * - step 3: 无驻扎路径。以主城堡为锚，从池中找最近矿 → gatherOne
 */
export async function gatherSharedGem(
  ctx: PluginContext,
  config: RokConfig,
  params: GatherSharedGemParams
): Promise<GatherSharedGemOutcome> {
  const { accountId, teams } = params;
  const poolAccountId = params.poolAccountId ?? accountId;
  const teamPage: TeamPage = params.teamPage ?? 'gather';
  ctx.log(`=== 采集分享矿（专注模式）account=${accountId} pool=${poolAccountId} teams=[${teams.join(',')}] ===`);

  ctx.log(`[准备] 确保在城外`);
  await ensureInWorldLite(ctx);
  if (sharedGemPool.size(poolAccountId) === 0) {
    ctx.log(`[准备] 池为空，本轮结束`);
    return { result: 'empty', gathered: 0 };
  }

  // 主城堡坐标（前端传入）：供 step 3 计算最近矿
  let homeCoord: SharedGemCoord | null = null;
  if (params.homeX && params.homeY) {
    homeCoord = { x: params.homeX, y: params.homeY };
    ctx.log(`[准备] 主城堡坐标 (${homeCoord.x},${homeCoord.y})`);
  } else {
    ctx.log(`[准备] 未配置主城堡坐标，step 3 将按 FIFO`);
  }

  const collectedCoords: string[] = [];
  let nextTeamIdx = 0;
  let hasPaging: boolean | null = null;
  let gathered = 0;
  let quotaFull = false;

  // 头像预检已移除（2026-10-28）：原开场队列条预检不再做，
  // avatarOpts 仅保留 accountId 供 dispatch 留档与 march 头像定位使用；
  // 两个集合保持为空 = dispatch 选队不做头像跳过/排序（原逻辑）
  const avatarOwner = avatarOwnerKey(accountId, params.avatarProfile);
  const avatarOpts = accountId
    ? { accountId: avatarOwner, avatarBusy: new Set<number>(), preknownIdle: new Set<number>() }
    : undefined;

  while (true) {
    // === step 1: 循环处理返回/驻扎队伍 ===
    while (true) {
      if (sharedGemPool.size(poolAccountId) === 0) {
        ctx.log('[step 1] 池空，跳出 step 1');
        break;
      }

      // 头像识别专用：用采集档案逐队定位队列条头像，徽章位置 ±70px 内有 onnx
      // back/zhuzha 检出才算候选（tap 坐标直接用头像中心）。
      // 不回退 onnx 最上方——那会点到非采集队的驻扎图标（如打野队）；无候选直接跳出 step 1
      let top: { x: number; y: number; state: string } | null = null;
      let zhuzhaRank: number | undefined;
      const strip1 = await captureQueueStrip(ctx).catch(() => null);
      if (strip1) {
        try {
          const onnx = await detectTeamStatesZhuzhaAlias(ctx, ['back', 'zhuzha']);
          const cands: Array<{ x: number; y: number; state: string }> = [];
          for (const team of teams) {
            const st = await checkGatherTeamStatusInStrip(ctx, strip1, avatarOwner, team);
            if (!st.busy || !st.matchRect) continue;
            const pos = locateAvatarOnScreen(st.matchRect);
            const badge = { x: pos.x + 23, y: pos.y + 32 };
            const near = onnx.find(s => Math.abs(s.x - badge.x) <= 70 && Math.abs(s.y - badge.y) <= 70);
            if (near) cands.push({ x: pos.x, y: pos.y, state: near.state });
          }
          if (cands.length > 0) {
            top = cands.sort((a, b) => a.y - b.y)[0];
            // 驻扎序号：与 march 端同口径（LARGE_REGION 内 zhuzha 检出，按 y 排序）。
            // 窄条与放大队列顺序一致；钉住的是 back 时按位置插入（点驻扎按钮后原地变驻扎）
            const stripZ = onnx.filter(s => s.state === 'zhuzha'
              && s.x >= LARGE_REGION.x && s.x <= LARGE_REGION.x + LARGE_REGION.w
              && s.y >= LARGE_REGION.y && s.y <= LARGE_REGION.y + LARGE_REGION.h)
              .sort((a, b) => a.y - b.y);
            const badge = { x: top.x + 23, y: top.y + 32 };
            const idx = stripZ.findIndex(z => Math.abs(z.x - badge.x) <= 70 && Math.abs(z.y - badge.y) <= 70);
            zhuzhaRank = idx >= 0 ? idx + 1 : stripZ.filter(z => z.y < badge.y).length + 1;
            ctx.log(`[step 1] 头像识别候选 ${cands.length} 个，最上方 ${top.state} 队伍头像 (${top.x}, ${top.y})，钉住队伍为第 ${zhuzhaRank} 个驻扎（共 ${stripZ.length} 个 zhuzha）`);
          }
        } finally {
          await fs.unlink(strip1).catch(() => {});
        }
      }
      if (!top) {
        ctx.log('[step 1] 无已留档采集队返程/驻扎，跳出 step 1');
        break;
      }
      const tx = top.x;
      const ty = top.y;
      const isBack = top.state === 'back';
      ctx.log(`[step 1] 最上方${isBack ? '返回' : '驻扎'}队伍头像 (${tx}, ${ty})`);
      await ctx.tap(tx, ty);
      await ctx.sleep(1.5);

      if (isBack) {
        ctx.log(`[step 1] 点驻扎按钮 (${ZHUZHA_BUTTON.x}, ${ZHUZHA_BUTTON.y}) 钉住`);
        await ctx.tap(ZHUZHA_BUTTON.x, ZHUZHA_BUTTON.y);
        await ctx.sleep(1.5);
      }

      // 读当前队伍坐标（视角已跟到该队伍所在处）
      let anchor = await readCurrentCoord(ctx);
      if (!anchor) {
        if (homeCoord) {
          ctx.log('[step 1] ocr坐标失败，使用主城坐标');
          anchor = homeCoord;
        } else {
          ctx.log('[step 1] ocr坐标失败且无主城坐标，跳过本队伍');
          continue;
        }
      }
      ctx.log(`[step 1] 参考坐标 (${anchor.x},${anchor.y})，从池找最近矿`);

      const target = popNearest(poolAccountId, anchor);
      if (!target) {
        ctx.log('[step 1] 池已空，跳出');
        break;
      }
      ctx.log(`[step 1] 最近矿 (${target.x},${target.y})`);

      const r = await gatherOne(
        ctx, config, target, anchor, poolAccountId, teams, nextTeamIdx, hasPaging, collectedCoords, teamPage, 'march', avatarOpts, zhuzhaRank
      );
      nextTeamIdx = r.nextTeamIdx;
      hasPaging = r.hasPaging;
      if (r.dispatched) {
        gathered++;
        ctx.log(`  ✅ 派兵成功，累计 ${gathered}`);
      } else if (!r.skipped && !r.needRestart) {
        ctx.log(`  ⚠️ 派兵失败`);
      }
      if (r.needRestart) {
        ctx.log('[step 1] 重跑 step 1');
        continue;
      }
      if (r.allTeamsBusy) {
        ctx.log(`[step 1] 队伍全忙，退出`);
        return { result: 'no_team', gathered };
      }
    }

    // === step 2: OCR 队伍计数（原 onnx 配额检测已移除：onnx 无法区分采集队归属，
    // 具体哪几队在外由 step 3 的头像快照判断；这里只做「还有没有空闲队伍」的全局门卫） ===
    const teamRegionPath = await ctx.captureRegion(1507, 169, 55, 31);
    try {
      const teamText = await ocrService.readTeamCount(teamRegionPath);
      ctx.log(`[step 2] OCR 队伍计数: "${teamText}"`);
      const tm = teamText.match(/(\d+)\s*\/\s*(\d+)/);
      if (tm) {
        const used = parseInt(tm[1], 10);
        const total = parseInt(tm[2], 10);
        if (used === total) {
          ctx.log(`[step 2] ⏭️ 队伍已全部派出 (${used}/${total})，退出`);
          quotaFull = true;
          break;
        }
        ctx.log(`[step 2] 剩余空闲队伍: ${total - used} (${used}/${total})`);
      } else {
        ctx.log(`[step 2] ⚠️ 未识别到队伍计数，继续`);
      }
    } finally {
      await fs.unlink(teamRegionPath).catch(() => {});
    }

    // === step 3: 无驻扎路径 ===
    if (sharedGemPool.size(poolAccountId) === 0) {
      ctx.log('[step 3] 池空，退出');
      break;
    }

    // dispatch 前快照：截一次队列条刷新各队忙闲，dispatch 跳过在外队伍、空闲队优先（2026-10-29 接回）
    if (avatarOpts) {
      const strip3 = await captureQueueStrip(ctx).catch(() => null);
      if (strip3) {
        try {
          avatarOpts.avatarBusy.clear();
          avatarOpts.preknownIdle.clear();
          const statuses: Array<{ team: number; busy: boolean; confidence?: number; matchRect?: { x: number; y: number } }> = [];
          for (const team of [...new Set(teams)]) {
            const st = await checkGatherTeamStatusInStrip(ctx, strip3, avatarOwner, team);
            statuses.push({ team, busy: st.busy, confidence: st.confidence, matchRect: st.matchRect });
            if (st.hasArchive && st.busy) avatarOpts.avatarBusy.add(team);
            if (st.hasArchive && !st.busy) avatarOpts.preknownIdle.add(team);
          }
          if (statuses.some(s => s.matchRect)) {
            const demoted = resolveSharedHeroConflicts(statuses.filter(s => s.busy));
            for (const t of demoted) { avatarOpts.avatarBusy.delete(t); avatarOpts.preknownIdle.add(t); }
          }
          if (avatarOpts.avatarBusy.size > 0) ctx.log(`[step 3 快照] 队伍 ${[...avatarOpts.avatarBusy].join(',')} 在外，派兵时跳过`);
          if (avatarOpts.preknownIdle.size > 0) ctx.log(`[step 3 快照] 队伍 ${[...avatarOpts.preknownIdle].join(',')} 确认空闲`);
          if (teams.length > 0 && teams.every(t => avatarOpts.avatarBusy.has(t))) {
            ctx.log('[step 3 快照] 所有配置队伍都在外，本轮结束');
            return { result: 'no_team', gathered };
          }
        } finally {
          await fs.unlink(strip3).catch(() => {});
        }
      }
    }

    let target: SharedGemCoord | null;
    if (homeCoord) {
      target = popNearest(poolAccountId, homeCoord);
      ctx.log(`[step 3] 主城堡最近矿 (${target?.x},${target?.y})`);
    } else {
      target = sharedGemPool.pop(poolAccountId) ?? null;
      ctx.log(`[step 3] FIFO pop 矿 (${target?.x},${target?.y})`);
    }
    if (!target) break;

    const step3Anchor = homeCoord ?? target;
    const r = await gatherOne(
      ctx, config, target, step3Anchor, poolAccountId, teams, nextTeamIdx, hasPaging, collectedCoords, teamPage, 'dispatch', avatarOpts
    );
    nextTeamIdx = r.nextTeamIdx;
    hasPaging = r.hasPaging;
    if (r.dispatched) {
      gathered++;
      ctx.log(`  ✅ 派兵成功，累计 ${gathered}`);
    } else if (!r.skipped) {
      // dispatch 已逐队尝试且全部不可用（弹窗已关闭）——矿本身没问题，放回池子供下轮再试
      sharedGemPool.restore(poolAccountId, target);
      ctx.log(`  ⚠️ 派兵失败，所有队伍不可用，矿点 (${target.x},${target.y}) 已放回池中，结束本轮采集`);
      return { result: 'no_team', gathered };
    }
    if (r.allTeamsBusy) {
      ctx.log(`[step 3] 队伍全忙，退出`);
      return { result: 'no_team', gathered };
    }
  }

  ctx.log(`=== 采集完成 gathered=${gathered} quotaFull=${quotaFull} ===`);
  return {
    result: quotaFull || gathered > 0 ? 'ok' : 'empty',
    gathered,
  };
}
