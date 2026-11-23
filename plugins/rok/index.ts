import { Plugin, PluginContext } from '../../core/plugin';
import { collectResources } from './actions/collectResources';
import { upgradeSingleBuilding } from './actions/upgradeBuildings';
import { gatherSingleResource, GatherTask } from './actions/gatherResources';
import { GATHER_AVATAR_ENABLED, avatarOwnerKey, captureQueueStrip, captureGatherTeamAvatar, checkGatherTeamStatusInStrip, resolveSharedHeroConflicts } from './utils/teamQueueAvatar';
import { researchTech, TECH_TEMPLATES, ECONOMIC_TECHS, MILITARY_TECHS } from './actions/researchTech';
import { trainTroopsSingle } from './actions/trainTroops';
import { explore } from './actions/explore';
import { helpTeammates } from './actions/helpTeammates';
import { claimAllianceTerritory } from './actions/claimAllianceTerritory';
import { claimTavernChest } from './actions/claimTavernChest';
import { buyStationGoods, StationBuyRows } from './actions/buyStationGoods';
import { donateAllianceTech } from './actions/donateAllianceTech';
import { aidAllianceResources, summarizeRemaining } from './actions/aidAllianceResources';
import { readQueueOverview } from './actions/readQueueOverview';
import { rallyFort } from './actions/rallyFort';
import { rallyFortSpiral } from './actions/rallyFortSpiral'; // 已废弃路线：仅保留 rally-fort-spiral 动作，首页循环不调度
import { joinRally } from './actions/joinRally';
import { attackBarbarian, collectWounded } from './actions/attackBarbarian';
import { gatherGem } from './actions/gatherGem';
import { gatherGemFocus } from './actions/gatherGemFocus';
import { shareGem } from './actions/shareGem';
import { runSilkRoadCheck } from './actions/silkRoad';
import { collectSharedGemCoords } from './actions/collectSharedGemCoords';
import { gatherSharedGem } from './actions/gatherSharedGem';
import { runQuizMaster } from './actions/quizMaster';
import { sharedGemPool } from './state/sharedGemPool';
import { clearSharedGemPool } from './actions/clearSharedGemPool';
import { caveExplore, resetCaveExploreState } from './actions/caveExplore';
import { produceEquipMaterial, MaterialType } from './actions/produceEquipMaterial';
import { readGemCount } from './actions/readGemCount';
import { sendWorldChat, sendWorldChatFirstRun } from './actions/sendWorldChat';
import { killGame } from './actions/killGame';
import { launchGame } from './actions/launchGame';
import { solveCaptcha } from './actions/solveCaptcha';
import { checkGameRunning } from './actions/checkGameRunning';
import { detectBarbarian } from './actions/detectBarbarian';
import { checkAttack } from './actions/checkAttack';
import { autoShield } from './actions/autoShield';
import { recallAllTeams } from './utils/recallTroops';
import { switchAccount } from './actions/switchAccount';
import { switchRole } from './actions/switchRole';
import { ensureInCity, ensureInWorld, ensureBottomBarCollapsed, ensureNoPopupBlocking } from './utils/location';
import { RANDOM_EVENTS, RandomEventName, playRandomEvent } from './actions/randomEvents';
import { TeamPage } from './utils/teamPage';
import { ocrService } from '../../core/ocr/OcrService';
import * as fs from 'fs/promises';
import { getTemplatesDir } from '../../core/resourcePath';
import * as path from 'path';

// 万国觉醒 - 配置项
// 这些坐标需要根据你的实际屏幕分辨率进行调整

import { HomeFeatures, DEFAULT_HOME_FEATURES } from './homeFeatures';
export { HomeFeatures, DEFAULT_HOME_FEATURES };

export interface RokConfig {
  // 返回按钮
  backButton: { x: number; y: number };

  // 所有建筑位置（按名称索引）
  buildingPositions: Record<string, { x: number; y: number }>;

  // 建筑升级 - 弹出升级按钮模板图（所有建筑共用）
  popupUpgradeTemplate: string;
  // 弹窗关闭按钮模板图（工人忙和资源不足弹窗共用）
  closeBtnTemplate: string;
  // 资源不足弹窗关闭按钮
  closePopupButton: { x: number; y: number };

  // 科技研究配置
  techResearch: {
    // 研究学院建筑名（引用 buildingPositions）
    researchBuilding: string;
    // 弹出研究按钮偏移量
    popupResearchOffset: { x: number; y: number };
    // 科技详情页中的研究按钮
    detailResearchButton: { x: number; y: number };
    swipeFromX: number;
    swipeToX: number;
    swipeY: number;
    availableTechs: string[];
    economicTechs: string[];
    militaryTechs: string[];
  };

  // 城内资源收集（引用 buildingPositions 中的建筑名）
  resources: Array<{
    building: string;
    collectOffset: { x: number; y: number };
  }>;

  // 城外资源采集
  resourceCollect: {
    worldSwitchButton: { x: number; y: number };
    searchButton: { x: number; y: number };
    gatherTemplate: string;
    resourceTypes: Record<string, {
      button: { x: number; y: number };
      minusOffset: { x: number; y: number };
      plusOffset: { x: number; y: number };
      searchOffset: { x: number; y: number };
    }>;
  };

  // 队列速览 OCR（读取建造/训练/研究倒计时）
  queueOverview?: {
    openButton: { x: number; y: number };
    closeButton?: { x: number; y: number };
    // 打开面板后向下滑动，确保所有队列都出现
    swipeDown?: { fromX: number; fromY: number; toX: number; toY: number };
    rows: {
      build1: { x: number; y: number; w: number; h: number };
      build2: { x: number; y: number; w: number; h: number };
      train_bingying: { x: number; y: number; w: number; h: number };
      train_majiu: { x: number; y: number; w: number; h: number };
      train_bachang: { x: number; y: number; w: number; h: number };
      train_gongcheng: { x: number; y: number; w: number; h: number };
      research: { x: number; y: number; w: number; h: number };
    };
    // 建筑队列名称区域（格式：等级8 学院），用于识别哪个建筑正在升级
    buildNameRows?: {
      build1: { x: number; y: number; w: number; h: number };
      build2: { x: number; y: number; w: number; h: number };
    };
  };

  // ========== 世界喊话 ==========
  worldChat: {
    chatButton: { x: number; y: number };
    inputBox: { x: number; y: number };
    sendButton: { x: number; y: number };
  };

  // ========== 城寨搜索 ==========
  fortSearch: {
    searchButton: { x: number; y: number };
    barbarianButton: { x: number; y: number };
    fortTab: { x: number; y: number };
    minusButton: { x: number; y: number };
    plusButton: { x: number; y: number };
    searchActionButton: { x: number; y: number };
    rallyButton: { x: number; y: number };
  };

  // ========== 城寨螺旋搜索（已废弃：仅 rally-fort-spiral 使用，主流程用 fortSearch） ==========
  fortSpiral: {
    pinch: {
      from1: { x: number; y: number };
      from2: { x: number; y: number };
      to1: { x: number; y: number };
      to2: { x: number; y: number };
      duration: number;
    };
    spiralCenterX: number;
    spiralCenterY: number;
    searchMaxAttempts: number;
    spiralSwipeRatio: number;
    searchScales: number[];
    searchThreshold: number;
  };

  // ========== 宝石采集 ==========
  gemGather: {
    baoshiTemplates: string[];
    caijiBtnTemplate: string;
    pinch: {
      from1: { x: number; y: number };
      from2: { x: number; y: number };
      to1: { x: number; y: number };
      to2: { x: number; y: number };
      duration: number;
    };
    spiralCenterX: number;
    spiralCenterY: number;
    searchMaxAttempts: number;
    spiralSwipeRatio: number;
    spiralSwipeRatioH?: number;
    searchScales: number[];
  };

  accountSwitch: {
    accountName: string;    // 游戏账号编号
    /**
     * 星标序号（1 开始），仅当同一账号编号有多个配置方案参与轮换时需要。
     * 类型（account/role）不存储，由切号列表按账号编号分组推导。
     */
    starredIndex?: number;
  };
  homeFeatures?: HomeFeatures;
}

export const DEFAULT_ROK_CONFIG: RokConfig = {
  backButton: { x: 1365, y: 103 },

  // ========== 所有建筑位置（通过坐标配置页面标注） ==========
  buildingPositions: {},

  // ========== 升级相关（所有建筑共用） ==========
  popupUpgradeTemplate: 'btn_upgrade.png',
  closeBtnTemplate: 'closeBtn.png',
  closePopupButton: { x: 1263, y: 176 },

  // ========== 科技研究 ==========
  techResearch: {
    researchBuilding: '',
    popupResearchOffset: { x: 131, y: 146 },
    detailResearchButton: { x: 1161, y: 682 },
    swipeFromX: 1400,
    swipeToX: 610,
    swipeY: 826,
    availableTechs: Object.keys(TECH_TEMPLATES),
    economicTechs: Array.from(ECONOMIC_TECHS),
    militaryTechs: Array.from(MILITARY_TECHS)
  },

  // ========== 资源收集（默认采集这4种建筑，通过 buildingPositions 找坐标） ==========
  resources: [
    { building: '农场', collectOffset: { x: 0, y: 50 } },
    { building: '木材厂', collectOffset: { x: 0, y: 50 } },
    { building: '采石场', collectOffset: { x: 0, y: 50 } },
    { building: '金矿', collectOffset: { x: 0, y: 50 } },
  ],

  // ========== 城外资源采集 ==========
  resourceCollect: {
    worldSwitchButton: { x: 82, y: 814 },
    searchButton: { x: 82, y: 671 },
    gatherTemplate: 'btn_gather.png',
    resourceTypes: {
      '农田': {
        button: { x: 567, y: 794 },
        minusOffset: { x: -183, y: -269 },
        plusOffset: { x: 167, y: -269 },
        searchOffset: { x: 0, y: -185 },
      },
      '伐木场': {
        button: { x: 800, y: 794 },
        minusOffset: { x: -183, y: -269 },
        plusOffset: { x: 167, y: -269 },
        searchOffset: { x: 0, y: -185 },
      },
      '石矿': {
        button: { x: 1042, y: 794 },
        minusOffset: { x: -183, y: -269 },
        plusOffset: { x: 167, y: -269 },
        searchOffset: { x: 0, y: -185 },
      },
      '金矿': {
        button: { x: 1282, y: 794 },
        minusOffset: { x: -183, y: -269 },
        plusOffset: { x: 167, y: -269 },
        searchOffset: { x: 0, y: -185 },
      },
    }
  },

  // ========== 队列速览 OCR ==========
  queueOverview: {
    openButton: { x: 42, y: 161 },
    closeButton:{ x: 415, y: 459 },
    swipeDown: { fromX: 300, fromY: 524, toX: 300, toY: 300 },
    rows: {
      build1: { x: 103, y: 585, w: 267, h: 23 },
      build2: { x: 103, y: 665, w: 267, h: 23 },
      train_bingying: { x: 103, y: 201, w: 267, h: 23 },
      train_majiu: { x: 104, y: 362, w: 267, h: 23 },
      train_bachang: { x: 103, y: 280, w: 267, h: 23 },
      train_gongcheng: { x: 103, y: 444, w: 267, h: 23 },
      research: { x: 103, y: 805, w: 267, h: 23 }
    },
    buildNameRows: {
      build1: { x: 98, y: 548, w: 266, h: 26 },
      build2: { x: 98, y: 630, w: 266, h: 26 },
    },
  },

  // ========== 世界喊话 ==========
  worldChat: {
    chatButton: { x: 418, y: 845 },
    inputBox: { x: 601, y: 837 },
    sendButton: { x: 1518, y: 848 },
  },

  // ========== 城寨搜索 ==========
  fortSearch: {
    searchButton: { x: 78, y: 677 },
    barbarianButton: { x: 318, y: 795 },
    fortTab: { x: 380, y: 300 },
    minusButton: { x: 121, y: 484 },
    plusButton: { x: 559, y: 481 },
    searchActionButton: { x: 336, y: 593 },
    rallyButton: { x: 1181, y: 615 },
  },

  // ========== 城寨螺旋搜索（已废弃：仅 rally-fort-spiral 使用，主流程用 fortSearch） ==========
  fortSpiral: {
    pinch: {
      from1: { x: 350, y: 550 },
      from2: { x: 850, y: 550 },
      to1: { x: 500, y: 550 },
      to2: { x: 700, y: 550 },
      duration: 600,
    },
    spiralCenterX: 800,
    spiralCenterY: 450,
    searchMaxAttempts: 16,
    spiralSwipeRatio: 0.8,
    searchScales: [0.8, 0.9, 1.0],
    searchThreshold: 0.7,
  },

  // ========== 宝石采集 ==========
  gemGather: {
    baoshiTemplates: ['baoshi.png', 'baoshi_night.png', 'baoshi_afternoon.png'],
    caijiBtnTemplate: 'btn_caiji.png',
    pinch: {
      from1: { x: 300, y: 450 },
      from2: { x: 1300, y: 450 },
      to1: { x: 570, y: 450 },
      to2: { x: 1030, y: 450 },
      duration: 600,
    },
    spiralCenterX: 800,
    spiralCenterY: 450,
    searchMaxAttempts: 100,
    spiralSwipeRatio: 0.8,
    spiralSwipeRatioH: 0.7,
    searchScales: [0.8, 0.9, 1.0],
  },

  accountSwitch: {
    accountName: '',
  },
  homeFeatures: DEFAULT_HOME_FEATURES,
};

/**
 * 账号切换后若未检测到进城，给游戏留的界面稳定等待秒数（再进角色切换）。
 * 见 switch-account action：进城未确认时游戏可能仍在加载过渡态，
 * 角色切换的名称/头像点击会落空，多等一段再继续避免整个步骤被无谓重试。
 */
const ACCOUNT_TIMEOUT_SETTLE_SEC = 5;

export const RiseOfKingdomsPlugin: Plugin = {
  id: 'com.rok.automation',
  name: '万国觉醒自动化',
  version: '1.0.0',
  description: '专门针对万国觉醒 (Rise of Kingdoms) 的自动化插件',
  author: 'SLG Auto Framework',

  config: {
    collectInterval: {
      type: 'number',
      default: 300,
      description: '资源收集间隔（秒）'
    },
    upgradeInterval: {
      type: 'number',
      default: 600,
      description: '建筑升级检查间隔（秒）'
    }
  },

  actions: [
    {
      id: 'ensure-bottom-bar',
      name: '底部栏检测',
      description: '检测底部栏是否展开，展开时自动收回（每次运行只执行一次）',
      run: async (ctx) => {
        await ensureBottomBarCollapsed(ctx);
      }
    },
    {
      id: 'collect-resources',
      name: '收集所有资源',
      description: '遍历所有资源建筑并收集产出',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'collect-resources')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        await collectResources(ctx, config);
      }
    },
    {
      id: 'upgrade-buildings',
      name: '升级建筑',
      description: '按顺序升级多个建筑，成功的会从队列移除',
      run: async (ctx, params: { targetBuildings: string[] }) => {
        if (await ensureNoPopupBlocking(ctx, 'upgrade-buildings')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const buildings = params.targetBuildings.filter(b => b);

        const done = new Set<string>();
        for (let i = 0; i < buildings.length; i++) {
          if (done.has(buildings[i])) {
            ctx.log(`--- [${i + 1}/${buildings.length}] ⏭ ${buildings[i]} 与前面同名，跳过`);
            continue;
          }
          ctx.log(`--- [${i + 1}/${buildings.length}] ---`);
          const result = await upgradeSingleBuilding(ctx, config, buildings[i]);
          if (result === 'success') {
            ctx.log(`✅ ${buildings[i]} 升级成功，已从队列移除`);
            done.add(buildings[i]);
          } else if (result === 'busy') {
            ctx.log(`⏳ ${buildings[i]} 队列满，可重试`);
            break;
          } else {
            ctx.log(`❌ ${buildings[i]} 升级失败 (${result})`);
          }
        }
        ctx.log('=== 升级队列执行完毕 ===');
      }
    },
    {
      id: 'gather-resources',
      name: '采集城外资源',
      description: '按队列采集城外资源，5个队伍按顺序派出',
      run: async (ctx, params: { gatherTasks: GatherTask[]; teamPage?: TeamPage; accountId?: string; avatarProfile?: string }) => {
        if (await ensureNoPopupBlocking(ctx, 'gather-resources')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        let hasPaging: boolean | null = null;
        const teamPage = params.teamPage ?? 'gather';
        // 头像档案按 profile 分开存，避免切号后互相误用旧模板
        const accountId = avatarOwnerKey(params.accountId ?? '', params.avatarProfile);
        // 头像识别暂时关闭（GATHER_AVATAR_ENABLED=false），关闭时整条流程回到原逻辑
        const avatarEnabled = GATHER_AVATAR_ENABLED && !!accountId;

        // Pre-check: OCR team count to skip round if no idle teams
        ctx.log('[预备] OCR 检测空闲队伍数...');
        const regionPath = await ctx.captureRegion(1507, 169, 55, 31);
        const teamCountText = await ocrService.readTeamCount(regionPath);
        await fs.unlink(regionPath).catch(() => {});
        ctx.log(`[预备] OCR 结果: "${teamCountText}"`);

        // Parse fraction like "2/4", "3/3", "5/5"
        const match = teamCountText.match(/(\d+)\s*\/\s*(\d+)/);
        if (match) {
          const used = parseInt(match[1], 10);
          const total = parseInt(match[2], 10);
          if (used === total) {
            ctx.log(`⏭️ 无空闲队伍 (${used}/${total})，跳过本轮采集`);
            return;
          }
          ctx.log(`有空闲队伍 (${used}/${total})，继续采集`);
        } else {
          // OCR 可能漏掉斜杠，如 "33" → 3/3, "55" → 5/5
          const digitsOnly = teamCountText.replace(/\D/g, '');
          if (digitsOnly.length >= 2 && /^(\d)\1+$/.test(digitsOnly)) {
            ctx.log(`⏭️ 无空闲队伍 (OCR识别为 "${digitsOnly}"，推测全部忙碌)，跳过本轮采集`);
            return;
          }
          ctx.log('⚠️ 未识别到队伍计数，继续采集');
        }

        // 二次验证：用 state.onnx 全屏检测采集状态数量（不再拖动展开面板）
        // 类别索引 1 = caiji（采集）；只保留右侧面板区域 (1476,206,114×472) 内的检测框
        const activeTaskCount = params.gatherTasks.filter(t => t.type).length;
        ctx.log('[预备] state.onnx 全屏检测采集状态（面板区域）...');
        const allCaiji = await ctx.detectStateWithScreenshot(0.35, [1]);
        const PANEL = { x1: 1476, y1: 206, x2: 1476 + 114, y2: 206 + 472 };
        const caijiInPanel = allCaiji.filter((d: { x: number; y: number }) => d.x >= PANEL.x1 && d.x <= PANEL.x2 && d.y >= PANEL.y1 && d.y <= PANEL.y2);
        ctx.log(`[预备] 检测到 ${caijiInPanel.length} 个采集状态（面板内 / 全屏 ${allCaiji.length}，配置任务数: ${activeTaskCount}）`);
        if (caijiInPanel.length >= activeTaskCount && activeTaskCount > 0) {
          ctx.log(`⏭️ 已派出队伍数 (${caijiInPanel.length}) ≥ 配置任务数 (${activeTaskCount})，认为无空闲采集队伍，跳过本轮采集`);
          return;
        }

        // 首次打开队伍面板时一次性探测所有目标队伍是否空闲，后续任务据此跳过忙队伍
        const probeTeams = [...new Set(params.gatherTasks.map(t => t.team))];
        let idleTeams: Set<number> | null = null;

        // 头像预检：采集队伍独立建档（{accountId}_gather_team{N}.png）。
        // 开场截一次队列条：有档案且匹配到 = 队伍在外，直接跳过；有档案且没匹配到 = 确认空闲，
        // 跳过像素探测；无档案 = 走旧探测。 accountId 为空时全部走旧逻辑。
        // 头像预检/留档都按世界视图的队列条标定，先确保在城外（已在城外则无操作）
        if (avatarEnabled) await ensureInWorld(ctx, config, { resetView: false });
        const strip0 = avatarEnabled ? await captureQueueStrip(ctx).catch(() => null) : null;
        const avatarBusyTeams = new Set<number>();
        const preknownIdle = new Set<number>();
        if (strip0) {
          const statuses: Array<{ team: number; busy: boolean; confidence?: number; matchRect?: { x: number; y: number } }> = [];
          for (const team of probeTeams) {
            const st = await checkGatherTeamStatusInStrip(ctx, strip0, accountId, team);
            statuses.push({ team, busy: st.busy, confidence: st.confidence, matchRect: st.matchRect });
            if (st.hasArchive && st.busy) avatarBusyTeams.add(team);
            if (st.hasArchive && !st.busy) preknownIdle.add(team);
          }
          // 消歧：多队配了同一统领时，模板会命中同一个图标；一场行军只属于其中一支，
          // 置信度明显更高的那队是图标主人，其余判定为空闲
          const demoted = resolveSharedHeroConflicts(statuses);
          for (const team of demoted) {
            avatarBusyTeams.delete(team);
            preknownIdle.add(team);
            ctx.log(`[预备] 队伍${team}与更高置信队伍命中同一图标（同统领），判定空闲`);
          }
          if (avatarBusyTeams.size > 0) {
            ctx.log(`[预备] 头像预检：队伍 ${[...avatarBusyTeams].join(',')} 仍在城外，本轮跳过`);
          }
        }

        const effectiveTasks = params.gatherTasks.filter(t => !avatarBusyTeams.has(t.team));
        const effectiveProbeTeams = probeTeams.filter(t => !avatarBusyTeams.has(t));

        let dispatchedCount = 0;
        for (let i = 0; i < effectiveTasks.length; i++) {
          const task = effectiveTasks[i];
          ctx.log(`--- 队伍 ${task.team} ---`);
          let beforeStrip: string | null = null;
          let result;
          try {
            // 行军前队列条快照：供行军成功后 diff 出本队新图标留档（每队现截，前一支派遣会改变队列条）
            beforeStrip = avatarEnabled ? await captureQueueStrip(ctx).catch(() => null) : null;
            result = await gatherSingleResource(ctx, config, task, hasPaging, teamPage, idleTeams, effectiveProbeTeams, preknownIdle);
            if (hasPaging === null) hasPaging = result.hasPaging;
            idleTeams = result.idleTeams;
            if (result.success && avatarEnabled && beforeStrip) {
              try {
                const archived = await captureGatherTeamAvatar(ctx, accountId, task.team, beforeStrip);
                // 行军验证：点击行军后队列条没有新增图标 = 行军实际未生效，
                // 不计为成功（gatherSingleResource 点完行军就返回 success，无验证）
                if (!archived) {
                  ctx.log(`  ⚠️ 未检测到队伍${task.team}的新图标，行军可能未生效，不计为成功`);
                  result = { ...result, success: false };
                }
              } catch (e) {
                ctx.log(`  [留档] 异常，忽略: ${(e as Error).message}`);
              }
            }
          } finally {
            if (beforeStrip) await fs.unlink(beforeStrip).catch(() => {});
          }
          if (result.success) dispatchedCount++;
          if (result.noIdleTeams) {
            ctx.log('⛔ 没有空闲队伍，停止采集任务');
            await ensureInCity(ctx, config);
            if (strip0) await fs.unlink(strip0).catch(() => {});
            return;
          }
        }
        if (strip0) await fs.unlink(strip0).catch(() => {});
        if (avatarEnabled && dispatchedCount === 0 && effectiveTasks.length < params.gatherTasks.length) {
          ctx.log('⏭️ 所有采集队伍都在城外，本轮无事可做');
          return;
        }

        // 所有队伍采集完成后，等待2秒，然后智能切换回城内
        ctx.log('--- 所有队伍完成，等待2秒后切换回城内 ---');
        await ctx.sleep(2);
        await ensureInCity(ctx, config);

        ctx.log('=== 采集队列执行完毕 ===');
      }
    },
    {
      id: 'loop-collect',
      name: '循环收集资源',
      description: '定时循环收集资源',
      run: async (ctx) => {
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const interval = ctx.getConfig('collectInterval', 300);

        ctx.log('开始循环收集资源模式');
        ctx.log(`收集间隔: ${interval}秒`);

        while (true) {
          ctx.log('--- 执行资源收集 ---');
          await collectResources(ctx, config);
          ctx.log(`等待 ${interval} 秒后继续下一次收集...`);
          await ctx.sleep(interval);
        }
      }
    },
    {
      id: 'loop-upgrade',
      name: '循环升级建筑',
      description: '定时循环升级队列中的建筑，成功自动移除',
      run: async (ctx, params: { targetBuildings: string[] }) => {
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const interval = ctx.getConfig('upgradeInterval', 600);
        const pending = params.targetBuildings.filter(b => b);

        ctx.log(`循环升级队列: [${pending.join(', ')}]`);
        ctx.log(`检查间隔: ${interval}秒`);

        while (pending.length > 0) {
          ctx.log(`--- 当前队列 [${pending.join(', ')}] ---`);
          const remaining: string[] = [];

          for (const building of pending) {
            const result = await upgradeSingleBuilding(ctx, config, building);
            if (result === 'success') {
              ctx.log(`✅ ${building} 升级成功，移出队列`);
            } else if (result === 'busy') {
              ctx.log(`⏳ ${building} 队列满，下轮重试`);
              remaining.push(building);
            } else {
              ctx.log(`❌ ${building} 失败 (${result})`);
            }
          }

          if (remaining.length === 0) {
            ctx.log('=== 所有建筑升级完成 ===');
            break;
          }
          pending.length = 0;
          pending.push(...remaining);
          ctx.log(`等待 ${interval} 秒后继续...`);
          await ctx.sleep(interval);
        }
      }
    },
    {
      id: 'research-tech',
      name: '自动研究科技',
      description: '自动滑动寻找并研究科技',
      run: async (ctx, params: { targetTech?: string; researchBuilding?: string } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'research-tech')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const targetTech = params.targetTech || config.techResearch.availableTechs[0];
        await researchTech(ctx, config, targetTech, params.researchBuilding);
      }
    },
    {
      id: 'research-tech-queue',
      name: '研究科技队列',
      description: '按队列顺序研究科技，成功自动移除',
      run: async (ctx, params: { targetTechs: string[]; researchBuilding?: string }) => {
        if (await ensureNoPopupBlocking(ctx, 'research-tech-queue')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const queue = params.targetTechs.filter(t => t);

        ctx.log(`研究队列: [${queue.join(', ')}]`);

        for (let i = 0; i < queue.length; i++) {
          ctx.log(`--- [${i + 1}/${queue.length}] ${queue[i]} ---`);
          const result = await researchTech(ctx, config, queue[i], params.researchBuilding);
          if (result === 'success') {
            ctx.log(`✅ ${queue[i]} 研究成功，已从队列移除`);
            break;
          } else if (result === 'busy') {
            ctx.log(`⏳ ${queue[i]} 正在研究中，停止队列`);
            break;
          } else {
            ctx.log(`❌ ${queue[i]} 研究失败 (${result})`);
          }
        }
        ctx.log('=== 研究队列执行完毕 ===');
      }
    },
    {
      id: 'train-troops',
      name: '训练兵种',
      description: '按队列训练兵种，busy 时停止',
      run: async (ctx, params: { trainQueue: { building: string; tier: number; promote?: boolean }[] }) => {
        if (await ensureNoPopupBlocking(ctx, 'train-troops')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const queue = params.trainQueue.filter(t => t.building && t.tier);

        ctx.log(`训练队列: [${queue.map(t => `${t.building} T${t.tier}${t.promote ? '(晋升)' : ''}`).join(', ')}]`);

        for (let i = 0; i < queue.length; i++) {
          const task = queue[i];
          ctx.log(`--- [${i + 1}/${queue.length}] ${task.building} T${task.tier} ---`);
          const result = await trainTroopsSingle(ctx, config, task.building, task.tier, task.promote);
          if (result === 'success') {
            ctx.log(`✅ ${task.building} T${task.tier} ${task.promote ? '晋升' : '训练'}完成`);
          } else if (result === 'busy') {
            ctx.log(`⏳ ${task.building} 正在训练中，跳过`);
          } else {
            ctx.log(`❌ ${task.building} 训练失败 (${result})`);
          }
        }
        ctx.log('=== 训练队列执行完毕 ===');
      }
    },
    {
      id: 'help-teammates',
      name: '帮助盟友',
      description: '检测帮助图标并点击帮助盟友',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'help-teammates')) return;
        await helpTeammates(ctx);
      }
    },
    {
      id: 'claim-alliance-territory',
      name: '领取联盟领土收益',
      description: '打开联盟领土页领取收益，每4小时执行',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'claim-alliance-territory')) return;
        await claimAllianceTerritory(ctx);
      }
    },
    {
      id: 'claim-tavern-chest',
      name: '领取酒馆宝箱',
      description: '进入酒馆开启宝箱，白银领完后自动降频',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'claim-tavern-chest')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const result = await claimTavernChest(ctx, config);
        ctx.log(`领取酒馆宝箱 → ${result}`); // 结果日志统一由注册层打印，避免与 action 内重复
      }
    },
    {
      id: 'buy-station-goods',
      name: '驿站购买',
      description: '进驿站按排购买货架 wood/food 商品，免费刷新后买第二轮',
      run: async (ctx, params: { rows?: StationBuyRows }) => {
        if (await ensureNoPopupBlocking(ctx, 'buy-station-goods')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const rows: StationBuyRows = params.rows ?? { row1: true, row2: true, row3: true, row4: true };
        const result = await buyStationGoods(ctx, config, rows);
        ctx.log(`驿站购买 → ${result}`);
      }
    },
    {
      id: 'donate-alliance-tech',
      name: '联盟科技捐献',
      description: '打开联盟科技，按推荐科技捐献剩余次数，每4小时执行',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'donate-alliance-tech')) return;
        await donateAllianceTech(ctx);
      }
    },
    {
      id: 'aid-alliance-resources',
      name: '联盟资源援助',
      description: '向目标坐标盟友运输食物/木材/石料/金币，次数由首页配置',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'aid-alliance-resources')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const hf = config.homeFeatures ?? DEFAULT_HOME_FEATURES;
        const remaining = await aidAllianceResources(ctx, config, { x: hf.resourceAidX, y: hf.resourceAidY }, hf.resourceAidCounts);
        ctx.log(`剩余次数: ${summarizeRemaining(remaining)}`);
      }
    },
    {
      id: 'explore',
      name: '迷雾探索',
      description: '派出斥候探索迷雾',
      run: async (ctx, params: { scoutBuilding?: string } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'explore')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const outcome = await explore(ctx, config, params.scoutBuilding);
        ctx.log(`派出斥候: ${outcome.dispatched} 个 (${outcome.result})`);
      }
    },
    {
      id: 'cave-explore',
      name: '山洞探索',
      description: '派出闲置斥候探索山洞',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'cave-explore')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const result = await caveExplore(ctx, config);
        ctx.log(`山洞探索: ${result}`);
      }
    },
    {
      id: 'produce-equip-material',
      name: '生产装备材料',
      description: '在铁匠铺生产指定装备材料',
      run: async (ctx, params: { material?: MaterialType } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'produce-equip-material')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const material = params.material || 'leather';
        const result = await produceEquipMaterial(ctx, config, material);
        ctx.log(`生产装备材料: ${result}`);
      }
    },
    {
      id: 'reset-cave-explore',
      name: '重置山洞探索状态',
      description: '清空已记录的山洞坐标，用于重新开始探索',
      run: async (ctx) => {
        resetCaveExploreState();
      }
    },
    {
      id: 'read-gem-count',
      name: '读取宝石数量',
      description: 'OCR 读取游戏界面宝石数量显示',
      run: async (ctx) => {
        const count = await readGemCount(ctx);
        ctx.log(`宝石数量: ${count ?? '解析失败'}`);
      }
    },
    {
      id: 'send-world-chat',
      name: '发送世界喊话',
      description: '在世界频道发送用户预设的消息',
      run: async (ctx, params: { message: string; isFirst?: boolean }) => {
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        if (params.isFirst) {
          await sendWorldChatFirstRun(ctx, config, params.message);
        } else {
          await sendWorldChat(ctx, config, params.message);
        }
      }
    },
    {
      id: 'read-queue-overview',
      name: '读取队列倒计时',
      description: '打开队列速览面板，OCR 读取建造/训练/研究倒计时',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'read-queue-overview')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        await readQueueOverview(ctx, config);
      }
    },
    {
      id: 'rally-fort',
      name: '攻打城寨',
      description: '使用游戏内置搜索查找野蛮人城寨并发起集结',
      run: async (ctx, params: { accountId?: string; avatarProfile?: string; level?: number; team?: number; downgrade?: boolean; teamPage?: TeamPage; usePotion?: boolean; fallbackTeam?: boolean; fallbackTeamNum?: number; fallbackTroopType?: 'any' | 'infantry' | 'cavalry' | 'archer'; troopType?: 'any' | 'infantry' | 'cavalry' | 'archer'; marauder?: boolean; autoTreatment?: boolean } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'rally-fort')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const level = params.level || 5;
        const team = params.team || 1;
        const downgrade = params.downgrade !== false;

        // Pre-check: OCR team count to skip if no idle teams
        ctx.log('[预备] OCR 检测空闲队伍数...');
        const regionPath = await ctx.captureRegion(1507, 169, 55, 31);
        const teamCountText = await ocrService.readTeamCount(regionPath);
        await fs.unlink(regionPath).catch(() => {});
        ctx.log(`[预备] OCR 结果: "${teamCountText}"`);

        // Parse fraction like "2/4", "3/3", "5/5"
        const match = teamCountText.match(/(\d+)\s*\/\s*(\d+)/);
        if (match) {
          const used = parseInt(match[1], 10);
          const total = parseInt(match[2], 10);
          if (used === total) {
            ctx.log(`⏭️ 无空闲队伍 (${used}/${total})，跳过城寨集结`);
            return;
          }
          ctx.log(`有空闲队伍 (${used}/${total})，继续城寨集结`);
        } else {
          // OCR 可能漏掉斜杠，如 "33" → 3/3, "55" → 5/5
          const digitsOnly = teamCountText.replace(/\D/g, '');
          if (digitsOnly.length >= 2 && /^(\d)\1+$/.test(digitsOnly)) {
            ctx.log(`⏭️ 无空闲队伍 (OCR识别为 "${digitsOnly}"，推测全部忙碌)，跳过城寨集结`);
            return;
          }
          ctx.log('⚠️ 未识别到队伍计数，继续城寨集结');
        }

        const outcome = await rallyFort(ctx, config, level, team, downgrade, params.teamPage ?? 'attack', params.usePotion === true, params.troopType ?? 'any', params.fallbackTeam === true, params.fallbackTeamNum || 2, params.fallbackTroopType ?? 'any', params.marauder === true, params.accountId ?? '', params.autoTreatment === true, params.avatarProfile ?? '');
        ctx.log(`城寨集结: Lv.${outcome.foundLevel || level} 队伍${team} → ${outcome.result}`);
      }
    },
    {
      id: 'collect-wounded',
      name: '收取伤兵',
      description: '切回城内视角后点击上次治疗按钮下方的收取位，收走上一轮治疗好的伤兵',
      run: async (ctx) => {
        await collectWounded(ctx);
        ctx.log('收取伤兵: done');
      },
    },
    {
      id: 'attack-barbarian',
      name: '自动打野',
      description: '搜索并攻击野蛮人，循环复用驻扎队伍连续攻击',
      run: async (ctx, params: { accountId?: string; avatarProfile?: string; levelMin?: number; levelMax?: number; count?: number; team?: number; teamPage?: TeamPage; usePotion?: boolean; fortressEnabled?: boolean; mode?: 'search' | 'vision'; visionUncertainLevel?: 'attack' | 'skip' } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'attack-barbarian')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const homeFeatures = config.homeFeatures ?? DEFAULT_HOME_FEATURES;
        const levelMin = Math.max(1, Math.min(55, Math.round(params.levelMin ?? homeFeatures.attackBarbarianLevelMin)));
        const levelMax = Math.max(levelMin, Math.min(55, Math.round(params.levelMax ?? homeFeatures.attackBarbarianLevelMax)));
        const outcome = await attackBarbarian(ctx, config, {
          levelMin,
          levelMax,
          count: Math.max(1, params.count ?? 5),
          team: params.team ?? 1,
          teamPage: params.teamPage ?? 'attack',
          usePotion: params.usePotion === true,
          fortressEnabled: params.fortressEnabled === true,
          mode: params.mode ?? (homeFeatures.attackBarbarianMode === 'vision' ? 'vision' : 'search'),
          visionUncertainLevel: params.visionUncertainLevel ?? homeFeatures.attackBarbarianVisionUncertainLevel,
          raidTarget: homeFeatures.attackBarbarianRaidTarget === true,
          aoESkill: homeFeatures.attackBarbarianAoESkill === true,
          accountId: params.accountId ?? '',
          avatarProfile: params.avatarProfile ?? '',
        });
        ctx.log(`自动打野: ${outcome.result}`);
      }
    },
    // ⚠️ 已废弃：攻打城寨主流程走上面的 rally-fort（游戏内置搜索），
    // 这条螺旋搜索路线不再被首页循环调度，仅为历史代码保留，勿在此新增功能。
    {
      id: 'rally-fort-spiral',
      name: '攻打城寨（螺旋搜索，已废弃）',
      description: '【已废弃】使用图像识别螺旋搜索城寨图标并发起集结；主流程已改用游戏内置搜索（rally-fort）',
      run: async (ctx, params: { level?: number; team?: number } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'rally-fort-spiral')) return;
        ctx.log('⚠️ 该动作为废弃路线（螺旋搜索），首页循环不会调度；主流程请用「攻打城寨」(rally-fort)');
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const level = params.level || 5;
        const team = params.team || 1;

        // Pre-check: OCR team count
        ctx.log('[预备] OCR 检测空闲队伍数...');
        const regionPath = await ctx.captureRegion(1507, 169, 55, 31);
        const teamCountText = await ocrService.readTeamCount(regionPath);
        await fs.unlink(regionPath).catch(() => {});
        ctx.log(`[预备] OCR 结果: "${teamCountText}"`);

        const match = teamCountText.match(/(\d+)\s*\/\s*(\d+)/);
        if (match) {
          const used = parseInt(match[1], 10);
          const total = parseInt(match[2], 10);
          if (used === total) {
            ctx.log(`⏭️ 无空闲队伍 (${used}/${total})，跳过城寨集结`);
            return;
          }
          ctx.log(`有空闲队伍 (${used}/${total})，继续城寨集结`);
        } else {
          const digitsOnly = teamCountText.replace(/\D/g, '');
          if (digitsOnly.length >= 2 && /^(\d)\1+$/.test(digitsOnly)) {
            ctx.log(`⏭️ 无空闲队伍 (OCR识别为 "${digitsOnly}"，推测全部忙碌)，跳过城寨集结`);
            return;
          }
          ctx.log('⚠️ 未识别到队伍计数，继续城寨集结');
        }

        const outcome = await rallyFortSpiral(ctx, config, level, team);
        ctx.log(`城寨集结（螺旋）: Lv.${outcome.foundLevel || level} 队伍${team} → ${outcome.result}`);
      }
    },
    {
      id: 'join-rally',
      name: '加入集结',
      description: '自动加入联盟的城寨/洛哈集结，按距离排序选择',
      run: async (ctx, params: {
        team?: number;
        teamPage?: TeamPage;
        targetFort?: boolean;
        targetLohar?: boolean;
        maxDistance?: number;
        firstRun?: boolean;
        usePotion?: boolean;
        useDefaultTeam?: boolean;
        autoTreatment?: boolean;
      } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'join-rally')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const team = params.team || 1;

        const outcome = await joinRally(ctx, config, {
          team,
          teamPage: params.teamPage ?? 'attack',
          targetFort: params.targetFort ?? true,
          targetLohar: params.targetLohar ?? true,
          maxDistance: params.maxDistance ?? 50,
          firstRun: params.firstRun,
          usePotion: params.usePotion === true,
          useDefaultTeam: params.useDefaultTeam === true,
          autoTreatment: params.autoTreatment === true,
        });
        ctx.log(`加入集结: ${outcome.targetType === 'fort' ? '城寨' : outcome.targetType === 'lohar' ? '洛哈' : '未知'} ${outcome.distance || 0}公里 → ${outcome.result}`);
      }
    },
    {
      id: 'gem-gather',
      name: '智能采集宝石',
      description: '使用图像识别螺旋搜索宝石矿并派出队伍采集',
      run: async (ctx, params: { teams?: number[]; teamPage?: TeamPage; searchWeights?: any; maxDistance?: number; extraSwipePauseSec?: number; humanSwipe?: boolean } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'gem-gather')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const teams = params.teams || [1];

        // Pre-check: OCR team count
        ctx.log('[预备] OCR 检测空闲队伍数...');
        const regionPath = await ctx.captureRegion(1507, 169, 55, 31);
        const teamCountText = await ocrService.readTeamCount(regionPath);
        await fs.unlink(regionPath).catch(() => {});
        ctx.log(`[预备] OCR 结果: "${teamCountText}"`);

        const match = teamCountText.match(/(\d+)\s*\/\s*(\d+)/);
        if (match) {
          const used = parseInt(match[1], 10);
          const total = parseInt(match[2], 10);
          if (used === total) {
            ctx.log(`⏭️ 无空闲队伍 (${used}/${total})，跳过宝石采集`);
            return;
          }
          ctx.log(`有空闲队伍 (${used}/${total})，继续宝石采集`);
        } else {
          const digitsOnly = teamCountText.replace(/\D/g, '');
          if (digitsOnly.length >= 2 && /^(\d)\1+$/.test(digitsOnly)) {
            ctx.log(`⏭️ 无空闲队伍 (OCR识别为 "${digitsOnly}"，推测全部忙碌)，跳过宝石采集`);
            return;
          }
          ctx.log('⚠️ 未识别到队伍计数，继续宝石采集');
        }

        const outcome = await gatherGem(ctx, config, teams, { teamPage: params.teamPage ?? 'gather', humanSwipe: params.humanSwipe ?? true });
        ctx.log(`宝石采集: 队伍[${teams.join(', ')}] → ${outcome.result}，派出 ${outcome.dispatched} 队`);
      }
    },
    {
      id: 'gem-gather-focus',
      name: '宝石采集驻扎模式',
      description: '独占运行，持续采集宝石，暂停城寨/资源/建筑/科技/练兵/社交等所有其他功能',
      run: async (ctx, params: { teams?: number[]; teamPage?: TeamPage; searchWeights?: any; maxDistance?: number; humanSwipe?: boolean } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'gem-gather-focus')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const teams = params.teams || [1];
        const outcome = await gatherGemFocus(ctx, config, teams, params.teamPage ?? 'gather', params.searchWeights, params.maxDistance, undefined, params.humanSwipe ?? true);
        ctx.log(`宝石采集(驻扎): 队伍[${teams.join(', ')}] → ${outcome.result}，派出 ${outcome.dispatched} 队`);
      }
    },
    {
      id: 'share-gem',
      name: '分享宝石矿',
      description: '从指定起点缩地螺旋搜宝石矿，记录坐标到分享池',
      run: async (ctx, params: { accountId?: string; poolAccountId?: string; startX?: number; startY?: number; searchWeights?: any; maxDistance?: number; recordedCoords?: string[]; targetCount?: number } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'share-gem')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const outcome = await shareGem(ctx, config, {
          startX: params.startX ?? 0,
          startY: params.startY ?? 0,
          searchWeights: params.searchWeights,
          maxDistance: params.maxDistance,
          recordedCoords: params.recordedCoords,
          targetCount: params.targetCount,
          accountId: params.accountId,
          poolAccountId: params.poolAccountId,
        });
        ctx.log(`分享宝石矿: → ${outcome.result}，记录 ${outcome.shared} 个`);
      }
    },
    {
      id: 'silk-road-check',
      name: '丝绸之路检测',
      description: '检测丝绸之路活动标记：开启则跟牛车，未开启则保证队伍在出发点附近',
      run: async (ctx, params: { startX?: number; startY?: number; goingToStart?: boolean } = {}) => {
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const outcome = await runSilkRoadCheck(ctx, config, {
          startX: params.startX ?? 0,
          startY: params.startY ?? 0,
          goingToStart: params.goingToStart ?? false,
        });
        // 前端子循环按此行解析活动状态/出征结果，格式勿改
        ctx.log(`[SILK-ROAD] activity=${outcome.activityOpen ? 'open' : 'closed'} marched=${outcome.marched}`);
      }
    },
    {
      id: 'collect-shared-gem-coords',
      name: '收集分享矿坐标',
      description: '打开聊天读取主号分享的宝石矿坐标并加入池（按账号隔离）',
      run: async (ctx, params: { accountId: string }) => {
        if (!params?.accountId) {
          ctx.log('❌ 缺少 accountId 参数');
          return;
        }
        const outcome = await collectSharedGemCoords(ctx, params.accountId);
        ctx.log(`收集分享矿: ${outcome.result} 新增=${outcome.collected} 池=${outcome.poolSize}`);
      }
    },
    {
      id: 'gather-shared-gem',
      name: '采集分享矿',
      description: '从池出队坐标定位并派兵采集',
      run: async (ctx, params: { accountId: string; poolAccountId?: string; avatarProfile?: string; teams?: number[]; teamPage?: 'gather' | 'attack' | 'other'; homeX?: number; homeY?: number } = { accountId: '' }) => {
        if (!params?.accountId) {
          ctx.log('❌ 缺少 accountId 参数');
          return;
        }
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const teams = params.teams ?? [1];
        const poolAccountId = params.poolAccountId ?? params.accountId;
        const outcome = await gatherSharedGem(ctx, config, {
          accountId: params.accountId,
          avatarProfile: params.avatarProfile,
          poolAccountId,
          teams,
          teamPage: params.teamPage ?? 'gather',
          homeX: params.homeX,
          homeY: params.homeY,
        });
        ctx.log(`采集分享矿: → ${outcome.result}，采集 ${outcome.gathered} 队，pool=${sharedGemPool.size(poolAccountId)}`);
      }
    },
    {
      id: 'clear-shared-gem-pool',
      name: '清空分享矿池',
      description: '清空所有账号的分享矿坐标池（点击开始运行时调用一次）',
      run: async (ctx) => {
        await clearSharedGemPool(ctx);
      }
    },
    // ===== 随机事件手动测试 action（正式接线进采集前逐个验证用） =====
    ...(Object.keys(RANDOM_EVENTS) as RandomEventName[]).map((name) => ({
      id: `random-event-${name}`,
      name: `随机事件测试：${RANDOM_EVENTS[name].title}`,
      description: `手动触发随机事件「${RANDOM_EVENTS[name].title}」，观察能否走通`,
      run: async (ctx: PluginContext) => {
        await playRandomEvent(ctx, name);
      },
    })),
    killGame,
    launchGame,
    solveCaptcha,
    checkGameRunning,
    detectBarbarian,
    {
      id: 'check-attack',
      name: '检测被攻击',
      description: '在屏幕右下角搜索攻击图标，日志输出 [CHECK-ATTACK] attacked=true/false',
      run: async (ctx) => {
        await checkAttack(ctx);
      }
    },
    {
      id: 'auto-shield',
      name: '自动开盾',
      description: '展开底部栏 → 道具 → 增益页 → 使用护盾（含已在盾中的取消处理）',
      run: async (ctx) => {
        const result = await autoShield(ctx);
        ctx.log(`自动开盾: ${result}`);
      }
    },
    {
      id: 'recall-all-troops',
      name: '召回所有队伍',
      description: '受攻击时召回所有在城外的队伍（驻扎/采集/行军中），完成后回城内',
      run: async (ctx) => {
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const result = await recallAllTeams(ctx, config);
        ctx.log(`召回所有队伍: ${result}`);
      }
    },
    {
      id: 'switch-account',
      name: '切换账号',
      description: '按显式步骤切换游戏账号和/或同账号下的星标角色',
      run: async (ctx, params) => {
        // 前端算好步骤传进来，这里只顺序执行，不再做隐式方式推断。
        const accountStep = params?.accountSwitch as { accountName?: string } | undefined;
        const roleStep = params?.roleSwitch as { starredIndex?: number } | undefined;

        // 统一收口失败结果：每类失败独立结果串便于真机排查，错误详情走 ❌ 日志。
        // 这些结果都非 success 前缀，前端只用 includes('切换账号: success'/'switched_load_timeout') 判定成功，不受影响。
        const finish = (result: string, error?: string) => {
          if (error) ctx.log(`❌ ${error}`);
          ctx.log(`切换账号: ${result}`);
        };

        // 完全没传任何步骤：前端没算出步骤，或直接裸调本 action。
        if (!accountStep && !roleStep) {
          finish('no_steps', '未提供任何切换步骤');
          return;
        }

        if (accountStep) {
          const targetName = (accountStep.accountName || '').trim();
          if (!targetName) {
            finish('bad_account_param', 'accountSwitch 缺少 accountName');
            return;
          }
          const accResult = await switchAccount(ctx, targetName);
          // already_active：账号页显示的当前编号就是目标（例如手动切过号，脚本还以为在上一号），
          // 对调用方等价于成功，日志保持 "切换账号: success" 前缀。
          if (accResult !== 'success' && accResult !== 'switched_load_timeout' && accResult !== 'already_active') {
            finish(accResult);
            return;
          }
          if (accResult === 'already_active') {
            ctx.log('  ℹ️ 设备已登录在目标账号，无需切换');
            if (!roleStep) {
              ctx.log('切换账号: success (已在目标账号)');
              return;
            }
          }
          if (accResult === 'switched_load_timeout') {
            ctx.log('  ⚠️ 账号已切换但未检测到进城');
            if (roleStep) {
              // 进城未确认时游戏可能还在加载过渡态，角色切换的头像点击会落空。
              // 多等一段再继续，避免整个步骤（含账号切换）被无谓重试。
              ctx.log(`  ⏳ 额外等待 ${ACCOUNT_TIMEOUT_SETTLE_SEC}s 让界面稳定后再切角色`);
              await ctx.sleep(ACCOUNT_TIMEOUT_SETTLE_SEC);
            }
          }
          // 若没有角色步骤，此处即可返回：账号步骤的结果即最终结果。
          if (!roleStep) {
            ctx.log(`切换账号: ${accResult}`);
            return;
          }
        }

        const starredIndex = roleStep?.starredIndex;
        if (typeof starredIndex !== 'number') {
          finish('bad_role_param', 'roleSwitch 缺少 starredIndex');
          return;
        }
        const roleResult = await switchRole(ctx, starredIndex);
        if (roleResult === 'already_active') {
          ctx.log('  ℹ️ 目标角色已是当前角色，跳过登录');
        }
        // already_active 对调用方等价于成功：日志保持 "切换账号: success" 前缀，
        // Home.tsx 的成功判定依赖 includes('切换账号: success')。
        ctx.log(`切换账号: ${roleResult === 'already_active' ? 'success (角色已在目标位置)' : roleResult}`);
      }
    },
    {
      id: 'quiz-master',
      name: '国士无双答题',
      description: '识别当前答题界面,题库/豆包作答一题',
      run: async (ctx, params: { bankOnly?: boolean } = {}) => {
        await runQuizMaster(ctx, undefined, { bankOnly: params.bankOnly === true });
      },
    },
  ],

  onLoad: async () => {
    console.log('[万国觉醒插件] 插件已加载');
  },

  onUnload: async () => {
    console.log('[万国觉醒插件] 插件已卸载');
  }
};
