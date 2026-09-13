import { PluginContext } from '../../../core/plugin';
import { ocrService } from '../../../core/ocr/OcrService';
import { isDebugCaptureEnabled } from '../../../core/debugCapture';
import * as fs from 'fs/promises';
import * as path from 'path';
import sharp from 'sharp';
import { RokConfig } from '../index';
import { sharedGemPool } from '../state/sharedGemPool';
import { GemSearchWeights } from '../utils/gemSearchStrategies';
import {
  zoomOutToWorld,
  createSpiralState,
  searchAndClickGem,
  parseCoord,
  splitDigitsToXYCandidates,
  pickNearestToHome,
} from './gatherGem';
import { ensureInWorld } from '../utils/location';
import { locateByCoord } from '../utils/locateCoord';
import { maybePlayRandomEvent, RANDOM_EVENT_CHANCE } from './randomEvents';

const WORLD_SWITCH_BUTTON_RECT = { x1: 39, y1: 776, x2: 115, y2: 858 };
// 记录坐标时的调试截图保存目录（仅 dev / SLG_DEBUG_CAPTURE=1 时写入；与 gatherSharedGem 共用 shared_gem 目录）
const COORD_DEBUG_DIR = path.join(process.cwd(), 'temp', 'debug', 'shared_gem');

export interface ShareGemParams {
  poolAccountId?: string;
  accountId?: string;
  startX: number;
  startY: number;
  searchWeights?: GemSearchWeights;
  maxDistance?: number;
  /** 跨轮记忆：本次运行内已记录过的坐标（Home.tsx 从日志累计，start 时清空） */
  recordedCoords?: string[];
  /** 记录数量上限，达到就停止（默认无上限，即由螺旋步数耗尽结束） */
  targetCount?: number;
}

export interface ShareGemOutcome {
  result: 'success' | 'not_found' | 'aborted';
  shared: number;
}

export function addSharedGemCoordToPool(
  accountId: string,
  coordText: string,
  poolAccountId: string = accountId,
  homeCoord?: { x: number; y: number }
): Array<{ x: number; y: number }> {
  // 带 X/Y 标签：精确解析，只入一个
  const tagged = coordText.match(/x\s*[:：]?\s*(\d+)\D*y\s*[:：]?\s*(\d+)/i);
  if (tagged) {
    const c = {
      x: parseInt(tagged[1], 10),
      y: parseInt(tagged[2], 10),
    };
    return sharedGemPool.addUnique(poolAccountId, c) ? [c] : [];
  }
  // 纯数字串：3+4 / 4+3 等所有合法候选都入池，由消费端就近验证淘汰错误候选
  const digits = coordText.replace(/\D/g, '');
  const candidates = splitDigitsToXYCandidates(digits);
  // 已知主城堡坐标时，歧义直接按"谁离城堡更近"消解，只入一个
  const homeKnown = homeCoord && (homeCoord.x !== 0 || homeCoord.y !== 0);
  const toAdd = homeKnown && candidates.length > 1
    ? [pickNearestToHome(candidates, homeCoord!)]
    : candidates;
  const added: Array<{ x: number; y: number }> = [];
  for (const c of toAdd) {
    if (sharedGemPool.addUnique(poolAccountId, c)) added.push(c);
  }
  return added;
}

async function recordCurrentCoord(
  ctx: PluginContext,
  sharedCoords: string[],
  accountId?: string,
  poolAccountId?: string,
  homeCoord?: { x: number; y: number }
): Promise<void> {
  // 完整坐标区 "1361服 X:421 Y:750"：(330,9)-(538,45)，服务器编号完整纳入。
  // 开头的"杂音数字"其实就是 1361服 被截断的尾巴——完整纳入后 X:/Y: 锚定提取
  // 会天然跳过 X: 之前的一切。
  const coordRegionPath = await ctx.captureRegion(330, 9, 208, 36);
  // dev 环境把记录坐标时的截图以识别结果命名留档，便于排查 OCR 误读/区域边界
  const saveDebugShot = async (name: string): Promise<void> => {
    if (!isDebugCaptureEnabled()) return;
    try {
      await fs.mkdir(COORD_DEBUG_DIR, { recursive: true });
      const dumpPath = path.join(COORD_DEBUG_DIR, `coord_${name}.png`);
      await fs.copyFile(coordRegionPath, dumpPath);
      ctx.log(`  [debug] 坐标截图已保存: ${dumpPath}`);
    } catch { /* 调试留档失败不影响主流程 */ }
  };
  // 区域只有 32px 高，白字小字 tesseract 易把 7→T、4→A 还丢数字；放大 3 倍再 OCR
  const ocrPath = coordRegionPath + '.ocr.png';
  await sharp(coordRegionPath).resize({ width: 600, kernel: 'lanczos3' }).toFile(ocrPath);
  try {
    try {
      // 完整文本（含 1361服 前缀）。优先 X/Y 锚定提取（\D* 兼容无空格紧凑格式）；
      // OCR 常把 X/Y 字母本身读错（服→AR、X→%），此时锚定失效，改用"冒号+数字"
      // 组提取（服务器编号 1361 无冒号、不会被误收），取最后两组为 X、Y。
      const coordText = await ocrService.readText(ocrPath);
      const labelMatch = coordText.match(/x\s*[:：]?\s*(\d+)\D*y\s*[:：]?\s*(\d+)/i);
      let cleanText: string | null = null;
      if (labelMatch) {
        cleanText = `X:${labelMatch[1]} Y:${labelMatch[2]}`;
      } else {
        const groups = [...coordText.matchAll(/[:：]\s*(\d+)/g)].map(m => m[1]);
        if (groups.length >= 2) {
          cleanText = `X:${groups[groups.length - 2]} Y:${groups[groups.length - 1]}`;
          ctx.log(`  [坐标] 标签字母读错，改用冒号数字组提取: ${cleanText}（readText="${coordText}"）`);
        }
      }
      if (!cleanText) {
        // 两种提取都失败（如 X/Y 全被读成字母）——readCoordinates 兜底会把 1361
        // 也读进去，宁可漏一条（下一轮补）也不记录被服务器编号污染的垃圾坐标。
        ctx.log(`  ⚠️ [坐标] 无法提取坐标（readText="${coordText}"），跳过记录`);
        await saveDebugShot(`nolabel_${Date.now()}`);
        return;
      }
      const curCoord = parseCoord(cleanText);
      if (curCoord) {
        await saveDebugShot(curCoord);
        sharedCoords.push(curCoord);
        if (accountId) {
          const addedCoords = addSharedGemCoordToPool(accountId, cleanText, poolAccountId, homeCoord);
          if (addedCoords.length > 0) {
            const label = addedCoords.length === 1
              ? `x: ${addedCoords[0].x} y: ${addedCoords[0].y}`
              : addedCoords.map(c => `(${c.x},${c.y})`).join(' / ');
            ctx.log(`  [坐标] 记录已分享: ${label}`);
            ctx.log(`  [pool] 新增坐标 ${addedCoords.length} 个，当前 ${sharedGemPool.size(poolAccountId ?? accountId)}`);
          }
        }
      }
    } catch (e) {
      ctx.log(`  ⚠️ 坐标 OCR 失败，跳过记录: ${(e as Error).message}`);
      await saveDebugShot(`ocr_fail_${Date.now()}`);
    }
  } finally {
    await fs.unlink(coordRegionPath).catch(() => {});
    await fs.unlink(ocrPath).catch(() => {});
  }
}

export async function shareGem(
  ctx: PluginContext,
  config: RokConfig,
  params: ShareGemParams
): Promise<ShareGemOutcome> {
  const { startX, startY, searchWeights, maxDistance } = params;
  ctx.log(`=== 分享宝石矿 起点(${startX},${startY}) ===`);
  const worldBtn = config.resourceCollect.worldSwitchButton;

  ctx.log('[step 1] 切换到城外视角');
  await ensureInWorld(ctx, config);

  if (startX !== 0 || startY !== 0) {
    await locateByCoord(ctx, startX, startY);
  } else {
    ctx.log('[step 2] 起点为 (0,0)，跳过定位');
  }

  await ctx.sleep(2);
  ctx.log('[step 3] 缩地后开始螺旋搜索');
  await zoomOutToWorld(ctx, worldBtn);
  const spiralState = createSpiralState(config);
  const sharedCoords: string[] = params.recordedCoords ? [...params.recordedCoords] : [];
  if (sharedCoords.length > 0) ctx.log(`  [记忆] 携带已分享坐标 ${sharedCoords.length} 个`);
  let consecutiveFails = 0;
  let shared = 0;

  while (true) {
    const gem = await searchAndClickGem(ctx, config, spiralState, sharedCoords, {
      skipCaijiClick: true,
      skipVerifiedGemClick: true,
      // 随机看板事件：点击宝石放大、确认通过后低频插入，受首页「随机事件」开关控制
      onGemZoomed: async (c) => {
        if (config.homeFeatures?.gemGatherRandomEvents && Math.random() < RANDOM_EVENT_CHANCE) {
          await maybePlayRandomEvent(c);
        }
      },
    });
    if (!gem.found) {
      ctx.log('[step 3] 螺旋步数耗尽');
      await ctx.tapRect(WORLD_SWITCH_BUTTON_RECT.x1, WORLD_SWITCH_BUTTON_RECT.y1, WORLD_SWITCH_BUTTON_RECT.x2, WORLD_SWITCH_BUTTON_RECT.y2);
      await ctx.sleep(1.5 + Math.random() * 1.0);
      break;
    }

    shared++;
    await recordCurrentCoord(ctx, sharedCoords, params.accountId, params.poolAccountId, { x: startX, y: startY });
    if (params.targetCount && shared >= params.targetCount) {
      ctx.log(`[早退] 已记录 ${shared} 个 ≥ 目标 ${params.targetCount}，停止`);
      ctx.log(`=== 分享结束: 记录 ${shared} 个 ===`);
      return { result: 'success', shared };
    }

    // 记录完成后缩地回世界视角，才能继续螺旋搜索
    await zoomOutToWorld(ctx, worldBtn);
    await ctx.sleep(1);
  }

  ctx.log(`=== 分享结束: 记录 ${shared} 个 ===`);
  return {
    result: shared > 0 ? 'success' : 'not_found',
    shared,
  };
}
