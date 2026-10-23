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
  detectStatusRegionTeamStates,
  detectTeamStates,
} from '../utils/teamStateDetection';
import {
  GATHER_AVATAR_ENABLED,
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
const AVATAR_OFFSET = { dx: -25, dy: -25 };
const COORD_OCR_REGION = { x: 400, y: 11, w: 137, h: 32 };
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
  avatar?: { accountId: string; avatarBusy: Set<number>; preknownIdle: Set<number> }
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
  const allZ = await detectTeamStates(ctx, ['zhuzha']);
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
  // 头像优先：在本方队伍的图标里找「徽章位置有 zhuzha 帐篷」的那个（任意槽位），
  // 避免 onnx 最上方把别的队伍（如采集队）当成接续对象；无档案/未命中回退 onnx 最上方
  let tapPos: { x: number; y: number } | null = null;
  if (avatar?.accountId) {
    try {
      const strip = await captureQueueStrip(ctx);
      try {
        for (const team of teams) {
          const st = await checkGatherTeamStatusInStrip(ctx, strip, avatar.accountId, team);
          if (!st.busy || !st.matchRect) continue;
          const pos = locateAvatarOnScreen(st.matchRect);
          const near = zStates.find(z => Math.abs((pos.x + 23) - z.x) <= 70 && Math.abs((pos.y + 32) - z.y) <= 70);
          if (near) {
            tapPos = pos;
            ctx.log(`  [驻扎] 头像定位队伍${team} (${pos.x},${pos.y})`);
            break;
          }
        }
      } finally {
        await fs.unlink(strip).catch(() => {});
      }
    } catch (e) {
      ctx.log(`  [驻扎] 头像定位异常，回退 onnx: ${(e as Error).message}`);
    }
  }
  if (!tapPos) {
    const topZ = [...zStates].sort((a, b) => a.y - b.y)[0];
    tapPos = { x: topZ.x + AVATAR_OFFSET.dx, y: topZ.y + AVATAR_OFFSET.dy };
    ctx.log(`  点击最上驻扎队伍头像 (${tapPos.x}, ${tapPos.y})`);
  }
  await ctx.tap(tapPos.x, tapPos.y);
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

  // 头像预检：采集档案（{accountId}_gather_team{N}.png）判各队在不在外。
  // 在外的队伍派兵会失败/点空，dispatch 时直接跳过；确认空闲的优先尝试。
  // GATHER_AVATAR_ENABLED=false（2026-10-22 暂时关闭）时整块跳过，恢复原流程。
  const avatarBusy = new Set<number>();
  const preknownIdle = new Set<number>();
  if (GATHER_AVATAR_ENABLED && accountId) {
    const strip0 = await captureQueueStrip(ctx).catch(() => null);
    if (strip0) {
      try {
        const uniqueTeams = [...new Set(teams)];
        const statuses: Array<{ team: number; busy: boolean; confidence?: number; matchRect?: { x: number; y: number } }> = [];
        for (const team of uniqueTeams) {
          const st = await checkGatherTeamStatusInStrip(ctx, strip0, accountId, team);
          statuses.push({ team, busy: st.busy, confidence: st.confidence, matchRect: st.matchRect });
          if (st.hasArchive && st.busy) avatarBusy.add(team);
          if (st.hasArchive && !st.busy) preknownIdle.add(team);
        }
        if (statuses.some(s => s.matchRect)) {
          const demoted = resolveSharedHeroConflicts(statuses.filter(s => s.busy));
          for (const t of demoted) { avatarBusy.delete(t); preknownIdle.add(t); }
        }
        if (avatarBusy.size > 0) ctx.log(`[预检] 队伍 ${[...avatarBusy].join(',')} 仍在城外，派兵时跳过`);
        if (preknownIdle.size > 0) ctx.log(`[预检] 队伍 ${[...preknownIdle].join(',')} 确认空闲`);
        if (teams.length > 0 && teams.every(t => avatarBusy.has(t))) {
          ctx.log('[预检] 所有配置队伍都在城外，本轮结束');
          return { result: 'no_team', gathered: 0 };
        }
      } finally {
        await fs.unlink(strip0).catch(() => {});
      }
    }
  }
  const avatarOpts = GATHER_AVATAR_ENABLED && accountId ? { accountId, avatarBusy, preknownIdle } : undefined;

  while (true) {
    // === step 1: 循环处理返回/驻扎队伍 ===
    while (true) {
      if (sharedGemPool.size(poolAccountId) === 0) {
        ctx.log('[step 1] 池空，跳出 step 1');
        break;
      }

      const states = await detectStatusRegionTeamStates(ctx, ['back', 'zhuzha']);
      if (states.length === 0) {
        ctx.log('[step 1] 无返回/驻扎队伍');
        break;
      }
      // 最上方
      const top = [...states].sort((a, b) => a.y - b.y)[0];
      const tx = top.x + AVATAR_OFFSET.dx;
      const ty = top.y + AVATAR_OFFSET.dy;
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
        ctx, config, target, anchor, poolAccountId, teams, nextTeamIdx, hasPaging, collectedCoords, teamPage, 'march', avatarOpts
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

    // === step 2: 配额检测 ===
    const states = await detectStatusRegionTeamStates(ctx, ['caiji', 'totarget', 'zhuzha']);
    const caijiCount = states.filter(s => s.state === 'caiji').length;
    const totargetCount = states.filter(s => s.state === 'totarget').length;
    const zhuzhaCount = states.filter(s => s.state === 'zhuzha').length;
    ctx.log(`[step 2] caiji=${caijiCount} totarget=${totargetCount} zhuzha=${zhuzhaCount}`);
    if (caijiCount + totargetCount >= teams.length) {
      ctx.log(`[step 2] 配额已满（${caijiCount + totargetCount}/${teams.length}），退出`);
      quotaFull = true;
      break;
    }

    // === step 3: 无驻扎路径 ===
    if (sharedGemPool.size(poolAccountId) === 0) {
      ctx.log('[step 3] 池空，退出');
      break;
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
      ctx.log(`  ⚠️ 派兵失败`);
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
