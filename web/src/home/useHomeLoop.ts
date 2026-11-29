/**
 * 首页的全部调度逻辑：设备连接、任务创建、各功能子循环、切号、日志。
 *
 * 本文件是从 Home.tsx 整体搬迁而来，逻辑未做任何改动。改动它时注意两条铁律：
 *
 * 1. 子循环内读配置一律走 featuresRef.current，绝不读闭包快照 features。
 *    子循环是长生命周期 IIFE，闭包里的 features 永远是启动那一刻的值；
 *    切号后 setFeatures 更新了 state 和 ref，闭包变量不变，会导致新账号
 *    沿用旧配置，或守卫条件永不满足造成死循环。
 * 2. 同一账号只能同时执行一个后端任务，取消靠 stopRequested / abort。
 *    新增长循环必须继续使用 PluginContext 提供的可取消封装。
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { useAccount } from '../contexts/AccountContext';
import { useLicense } from '../contexts/LicenseContext';
import { DEFAULT_HOME_FEATURES, DEFAULT_COLLECT_RESOURCES_INTERVAL_MINUTES, MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES, getCollectResourcesIntervalSeconds } from '../../../plugins/rok/homeFeatures';
import { remoteApi } from '../api/remote';
import { isComboGemActive, shouldFireComboTimeUp, resolveComboTimeUpAction } from '../utils/comboGemMode';
import { isTeamPageChoice } from './teamPage';
import { getGemStatus, setGemStatus, subscribeGemStatus, unsubscribeGemStatus, resetAllGemStatus, type GemStatusState } from './gemStatusStore';
import { setGatherPause, isGatherPaused, clearGatherPause } from './gatherPauseStore';

// Electron 打包后 HTML 走 file://，相对路径 /api 会失败；必须显式指向本地后端
import { API_ORIGIN as LOCAL_API_BASE } from '../utils/apiBase';
/** 账号调度最大槽位：dev 放开到 4 便于本地多号测试，生产保持 2。 */
export const MAX_SWITCH_SLOTS = import.meta.env.DEV ? 4 : 2;
import { createLoopCancellationPredicate, guardedCreateTask, isCurrentLoopGeneration } from '../utils/loopGeneration';
import { persistRunningSession, readRunningSession, RunningSession } from '../utils/runningIntent';
import { deriveRunningControlView, OperationState } from '../utils/runningControlView';
import { buildSwitchSteps, nextSwitchTargetIdx, validateSwitchProfiles, type ProfileSwitchMeta } from '../utils/accountSwitchPlan';
import {
  FORT_FALLBACK_MS,
  createFortVisitState,
  detectFortVisitMode,
  expireJoinWait,
  hasFortTeamConflict,
  noteFortVisitAction,
  shouldDeferFallback,
  shouldSwitchAfterAction,
  shouldWaitForJoin,
  syncFortVisitState,
  type FortVisitMode,
  type FortVisitSource,
  type FortVisitState,
} from '../utils/fortVisit';

// Module-level loop state — survives component unmount/remount during SPA navigation
let browserRunningSession: RunningSession = { running: false, accountId: null };
let loopStopped = false;
let loopRunning = false;
// generation counter：每次 handleStop 递增，用于让旧的 loop 感知到"我这一代已经作废"
// 修复 bug：连点停止→开始，前一次 loop 卡在 `await api.tasks.run` 上，等 stop 让它 resolve 时
// 新的 loopStopped 已被下一次 handleStartAll 置回 false，旧 loop 继续跑，导致点停止无效。
let loopGen = 0;
let killInFlight = false;
let loopLogs: string[] = [];
let loopCompletedBuildings: boolean[] = [false, false, false, false, false];
let loopCompletedTechs: boolean[] = [false, false, false, false, false];
// 供 Home.tsx 的「清除已完成」按钮写回模块级进度（原先是同文件内直接赋值）——ESM import 绑定只读，跨模块不能直接赋值，必须走 setter
export function setLoopCompletedBuildings(completed: boolean[]) { loopCompletedBuildings = completed; }
export function setLoopCompletedTechs(completed: boolean[]) { loopCompletedTechs = completed; }
let deviceBusy = false;
let attackPreempt = false;   // 攻击检测抢占旗：其它子循环 acquireLock 时让路
let barbarianPreempt = false; // 自动打野抢占旗：打野待执行时优先于普通功能拿锁
const GATHER_LOOP_INTERVAL = 300; // 城外采集独立循环间隔（秒）
// 宝石已采集坐标跨轮次记忆：按 accountId 隔离，1 小时 TTL 自动过期
const GEM_COORD_TTL_MS = 60 * 60 * 1000;
const gemCoordMemory: Map<string, { coord: string; ts: number }[]> = new Map();

// 分享矿已分享坐标记忆：按 accountId 隔离，无 TTL，start 时清空、stop 保留、切号不影响
const sharedGemCoordMemory: Map<string, Set<string>> = new Map();
function getSharedGemCoords(accountId: string): string[] {
  return [...(sharedGemCoordMemory.get(accountId) ?? new Set<string>())];
}
const COMBO_GEM_POOL_ACCOUNT_ID = 'combo-gem';

function recordSharedGemCoordsFromLogs(accountId: string, logs: string[]): number {
  const set = sharedGemCoordMemory.get(accountId) ?? new Set<string>();
  let added = 0;
  for (const line of logs) {
    const tagged = line.match(/\[坐标\]\s*记录已分享:\s*x:\s*(\d+)\s*y:\s*(\d+)/i);
    const legacy = line.match(/\[坐标\]\s*记录已分享:\s*(\S+)/);
    const coord = tagged ? `${tagged[1]}${tagged[2]}` : legacy?.[1].replace(/[^0-9]/g, '');
    if (coord && !set.has(coord)) {
      set.add(coord);
      added++;
    }
  }
  if (added > 0) sharedGemCoordMemory.set(accountId, set);
  return added;
}
function clearAllSharedGemMemory() {
  sharedGemCoordMemory.clear();
}

function getFreshGemCoords(accountId: string): string[] {
  const now = Date.now();
  const arr = gemCoordMemory.get(accountId) ?? [];
  const fresh = arr.filter(e => now - e.ts < GEM_COORD_TTL_MS);
  if (fresh.length !== arr.length) gemCoordMemory.set(accountId, fresh);
  return fresh.map(e => e.coord);
}
function recordGemCoordsFromLogs(accountId: string, logs: string[]): number {
  const now = Date.now();
  const arr = gemCoordMemory.get(accountId) ?? [];
  const known = new Set(arr.map(e => e.coord));
  let added = 0;
  for (const line of logs) {
    const m = line.match(/\[坐标\]\s*记录已采集:\s*(\S+)/);
    if (m) {
      // 复用 action 内的规则：只保留数字字符
      const coord = m[1].replace(/[^0-9]/g, '');
      if (coord && !known.has(coord)) {
        arr.push({ coord, ts: now });
        known.add(coord);
        added++;
      }
    }
  }
  if (added > 0) gemCoordMemory.set(accountId, arr);
  return added;
}
// 旧字段 gemGatherFocusMode -> 新字段 gemGatherMode 迁移
function migrateGemMode(raw: any): 'normal' | 'focus' | 'mixed' {
  if (raw?.gemGatherMode === 'focus' || raw?.gemGatherMode === 'mixed' || raw?.gemGatherMode === 'normal') {
    return raw.gemGatherMode;
  }
  if (raw?.gemGatherFocusMode === true) return 'focus';
  return 'normal';
}
const NIGHT_START_MINUTE = 2 * 60;
const NIGHT_END_MINUTE = 5 * 60;
const NIGHT_START_JITTER_MIN = -15;
const NIGHT_START_JITTER_MAX = 20;
const NIGHT_END_JITTER_MIN = -10;
const NIGHT_END_JITTER_MAX = 30;
const monotonicNow = () => performance.now(); // 不受用户修改系统时间影响，用于持续时间计时
// 宝石运行时状态（初始数/已采数/休息倒计时）迁入 gemStatusStore：
// 循环跨 Home 卸载/重挂载运行，模块快照供重挂载恢复，监听槽供当前实例接收更新
let offlineActive = false;             // 当前是否处于下线状态
let lastOfflineState = false;          // 上次的状态（用于边沿检测）
let moduleGemRestActive = false;       // 宝石采集 rest 阶段标志
let nightStartOffsetMinutes = 0;       // 夜间下线开始抖动（每次开始运行生成一次）
let nightEndOffsetMinutes = 0;         // 夜间下线结束抖动（每次开始运行生成一次）
let bottomBarChecked = false;          // 主循环是否已确认底部菜单栏（launch-game 后需重置）
let researchSkipReason: string | null = null; // 上次已提示过的「学院空闲却不研究」原因，避免每轮刷屏；原因变化或恢复研究时重置
let relaunchRequested = false;         // launch-game 后请求各子循环重置状态、从头开始（等价于重新点开始运行）
let cooldownResetSeq = 0;               // 切号后各子循环打断 CD 等待用；每次重置 +1，等待循环里对比初值
let pendingAccountSwitch = false;    // 切号触发 flag：per-round 每轮末尾置 true；per-time setTimeout 到点置 true
let switchTargetIdx = 0;             // 下一个要切到的 profile 索引（0 或 1）
// 组合采集到时切指定配置 C：绕过轮换名单限制，accountSwitchLoop 检测到它时优先以它为目标。
// C 可以是任意已保存方案（不限 A/B 轮换名单）；切到后停用账号调度。
let forcedSwitchTarget: string | null = null;
let comboSessionStartAt = 0;         // 组合采集会话开始（monotonicNow，毫秒）
let comboTimeUpFired = false;        // 本次会话到时只触发一次
let switchTimerId: ReturnType<typeof setTimeout> | null = null;
let fortModeFallbackTimerId: ReturnType<typeof setTimeout> | null = null;  // 寨子模式兜底：切号后 20 分钟内无成功也触发切号
// 寨子双角色（两号都能开/进）本轮访问状态：profile、join/rally 是否已尝试等
let fortVisitState: FortVisitState = createFortVisitState('', 'off', 0);
// rally 失败后的下次重试时间点（Date.now 计时）；兜底定时器在此时间内不强制切号
let fortVisitNextRetryAt = 0;

// 日志聚合：loopLogs 是唯一真源；组件挂载时注册 setter，卸载时置 null。
// 这样即使 Home 被卸载（切页/后台），日志也不会因 setter 失效而丢失。
let logSetter: ((updater: (prev: string[]) => string[]) => void) | null = null;
function pushLog(msg: string) {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  loopLogs = [...loopLogs, line];
  if (logSetter) {
    try { logSetter(prev => [...prev, line]); } catch {}
  }
}
// 直接追加已带时间戳的原始日志行（来自后端 task.logs），不再重复加时间戳。
// 导出供独立一次性操作（如国士无双答题）把任务日志写进首页日志面板。
export function appendLogLines(rawLines: string[]) {
  if (rawLines.length === 0) return;
  // 前端展示不需要 [PluginContext] 前缀(后端日志都经它输出)
  const lines = rawLines.map((l) => l.replace(/\[PluginContext\]\s*/g, ''));
  loopLogs = [...loopLogs, ...lines];
  if (logSetter) {
    try { logSetter(prev => [...prev, ...lines]); } catch {}
  }
}

const LOOP_STATE_KEY = 'loop-state';
const randomBiasedOffset = (min: number, max: number) => {
  const negativeSize = Math.abs(Math.min(0, min));
  const positiveSize = Math.max(0, max);
  const chooseNegative = Math.random() < negativeSize / (negativeSize + positiveSize);
  const limit = chooseNegative ? negativeSize : positiveSize;
  const magnitude = Math.round(limit * Math.random() * Math.random());
  return chooseNegative ? -magnitude : magnitude;
};
const formatMinuteOfDay = (minute: number) => {
  const normalized = ((minute % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

function saveLoopState(accountId: string) {
  try {
    sessionStorage.setItem(LOOP_STATE_KEY, JSON.stringify({
      accountId,
      logs: loopLogs.slice(-200)
    }));
  } catch {}
}

/**
 * 切号完成后把合并后的 features 落盘（localStorage + 后端目标配置）。
 *
 * 循环跨 Home 卸载存活，而卸载期间 React 状态更新是 no-op、持久化 effect 的
 * 800ms 防抖保存会被 cleanup 取消——切号点不在循环里直接落盘的话，用户回到
 * 首页时 loadFeatures 会从 localStorage 读回切号前的旧配置（调度开关、功能
 * 勾选全部回退），渲染同步行再把旧值覆盖回 featuresRef，运行中的循环也跟着
 * 用回旧配置。实测事故：组合采集到时切 C 后回到首页，调度仍是勾选状态。
 */
async function persistMergedFeatures(accountId: string, profileName: string, merged: Record<string, any>): Promise<void> {
  try {
    localStorage.setItem('home-features', JSON.stringify(merged));
  } catch { /* localStorage 满/禁用：后端保存仍会执行 */ }
  try {
    const { completedBuildings: _cb, completedTechs: _ct, ...homeFeatures } = merged;
    await api.config.saveRokConfig(accountId, { homeFeatures }, profileName);
  } catch { /* best effort：挂载 effect 会按 backend active 重拉 */ }
}

function clearLoopState() {
  loopLogs = [];
  resetAllGemStatus();
  clearGatherPause();
  offlineActive = false;
  lastOfflineState = false;
  moduleGemRestActive = false;
  nightStartOffsetMinutes = 0;
  nightEndOffsetMinutes = 0;
  bottomBarChecked = false;
  researchSkipReason = null;
  relaunchRequested = false;
  try { sessionStorage.removeItem(LOOP_STATE_KEY); } catch {}
}

// 开发期多实例守卫的存活实例计数；递减必须放在 effect cleanup 里，
// 否则 StrictMode 的「挂载-卸载-再挂载」会让计数虚高、误报。
let mountedInstances = 0;

/**
 * 本 hook 持有模块级单例状态（loopRunning / loopGen / deviceBusy / logSetter 等），
 * 全应用只允许一个存活实例，且必须在 HomePage 顶部无条件调用一次
 * ——在 `!currentAccountId` 早返回之前。
 *
 * 第二处调用会正常编译、也不会被 lint 拦住（web/ 下没有 ESLint 配置），
 * 但它会产生第二份独立的组件状态，同时与第一处共享上面那些模块级 let；
 * 其中 logSetter 只有一个槽位，后挂载者会静默抢走日志投递。
 */
export function useHomeLoop() {
  // 开发期守卫：本 hook 只允许一个存活实例，第二个会静默抢走 logSetter（见上方注释）。
  // 特意放在搬迁区块最开头，作为明确新增的第 1 个 hook，原有 38 个 hook 的相对顺序不变。
  useEffect(() => {
    mountedInstances++;
    if (mountedInstances > 1) {
      console.error(
        `[useHomeLoop] 检测到 ${mountedInstances} 个存活实例。` +
        '本 hook 持有模块级单例状态，多实例会导致日志投递被静默抢走、设备锁状态错乱。'
      );
    }
    return () => { mountedInstances--; };
  }, []);

  // ↓↓↓ 从 Home.tsx 的 HomePage 函数体原样搬入，保持原有顺序 ↓↓↓
  const { currentAccountId } = useAccount();
  const location = useLocation();
  const { status: licenseStatus, refreshStatus, setExpiredMessage } = useLicense();
  const isPro = licenseStatus?.tier === 'pro';
  const PRO_FEATURES = ['gemGather', 'autoSwitchAccount', 'joinRally', 'shareGem', 'attackBarbarian'];
  const isFeatureLocked = (featureId: string) => !isPro && PRO_FEATURES.includes(featureId);
  const [activeConfigName, setActiveConfigName] = useState('');
  const [accountScheduleExpanded, setAccountScheduleExpandedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('accountScheduleExpanded') === 'true';
    } catch {
      return false;
    }
  });
  const setAccountScheduleExpanded = (v: boolean) => {
    setAccountScheduleExpandedState(v);
    try { localStorage.setItem('accountScheduleExpanded', v ? 'true' : 'false'); } catch {}
  };
  const [deviceConnected, setDeviceConnected] = useState(false);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [loopRunningState, setLoopRunningState] = useState(false);
  const [runningIntent, setRunningIntent] = useState(false);
  const [runningOwnerAccountId, setRunningOwnerAccountId] = useState<string | null>(null);
  const [intentLoaded, setIntentLoaded] = useState(false);
  const [intentLoadError, setIntentLoadError] = useState<string | null>(null);
  const [operationState, setOperationState] = useState<OperationState>('idle');
  const operationLockRef = useRef(false);
  const startHandlerRef = useRef<(source?: 'local' | 'remote') => Promise<void>>(async () => {});
  const stopHandlerRef = useRef<() => Promise<void>>(async () => {});
  const runningTaskIdsRef = useRef<string[]>([]);
  const lastPostedLogIndexRef = useRef(0);
  const pendingLogBatchRef = useRef<string[]>([]);
  const flushTimerRef = useRef<number | null>(null);

  const scheduleLogFlush = () => {
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      const batch = pendingLogBatchRef.current;
      pendingLogBatchRef.current = [];
      batch.forEach(msg => {
        fetch(`${LOCAL_API_BASE}/api/logs/append`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: msg }),
        }).catch(() => { /* best effort */ });
      });
    }, 100);
  };
  const [_runningTaskIds, setRunningTaskIds] = useState<string[]>([]);
  const [logs, setLogs] = useState<string[]>(loopLogs);
  // 宝石运行时状态按 profile 分桶：初值读当前激活 profile 的快照；
  // 切号（activeConfigName 变化）由下方 useEffect 重新灌对应 profile 的快照
  const [gemRestCountdown, setGemRestCountdown] = useState<string>(getGemStatus(activeConfigName).restCountdown);
  const [gemInitialCount, setGemInitialCount] = useState<number | null>(getGemStatus(activeConfigName).initialCount);
  const [gemCollectedCount, setGemCollectedCount] = useState<number>(getGemStatus(activeConfigName).collectedCount);
  const [remoteCodeModal, setRemoteCodeModal] = useState(false);
  const [remoteInfo, setRemoteInfo] = useState<{ shortId: string; hasPassword: boolean } | null>(null);
  const [remoteInfoLoading, setRemoteInfoLoading] = useState(false);
  const [remoteInfoError, setRemoteInfoError] = useState('');
  const [passwordModal, setPasswordModal] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  async function loadRemoteInfo() {
    setRemoteInfoLoading(true);
    setRemoteInfoError('');
    try {
      const result = await remoteApi.getDeviceInfo();
      if (result.success && result.shortId) {
        setRemoteInfo({ shortId: result.shortId, hasPassword: !!result.hasPassword });
      } else {
        setRemoteInfoError(result.error || '获取识别码失败');
      }
    } catch (e: any) {
      setRemoteInfoError('网络错误: ' + (e.message || e));
    } finally {
      setRemoteInfoLoading(false);
    }
  }

  async function handleOpenRemoteControl() {
    setRemoteCodeModal(true);
    setRemoteInfo(null);
    await loadRemoteInfo();
  }

  async function handleSavePassword() {
    if (!/^\d{6}$/.test(passwordInput)) {
      setPasswordError('请输入 6 位数字');
      return;
    }
    setPasswordSaving(true);
    setPasswordError('');
    try {
      const result = await remoteApi.setPassword(passwordInput);
      if (result.success) {
        setPasswordModal(false);
        setPasswordInput('');
        await loadRemoteInfo();
      } else {
        setPasswordError(result.error || '保存失败');
      }
    } catch (e: any) {
      setPasswordError('网络错误: ' + (e.message || e));
    } finally {
      setPasswordSaving(false);
    }
  }
  useEffect(() => {
    // 挂载时把 loopLogs 灌到 UI；卸载时不再写回（pushLog 是 loopLogs 的唯一写入者）
    logSetter = setLogs;
    setLogs(loopLogs);
    return () => { logSetter = null; };
  }, []);
  // 宝石运行时状态：监听 store 写入并按当前 profile 过滤（旧实例卸载后循环的更新改投到这里），
  // 卸载时取消；activeConfigName 变化（切号/配置载入）时重新灌对应 profile 的快照。
  // 切号不再清空计数：各 profile 的桶保留，切回来显示即恢复。
  useEffect(() => {
    const apply = (profile: string, s: GemStatusState) => {
      if (profile !== activeConfigName) return;
      setGemInitialCount(s.initialCount);
      setGemCollectedCount(s.collectedCount);
      setGemRestCountdown(s.restCountdown);
    };
    apply(activeConfigName, getGemStatus(activeConfigName));
    subscribeGemStatus(apply);
    return () => { unsubscribeGemStatus(); };
  }, [activeConfigName]);
  const logContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);
  const DEFAULT_FEATURES = {
    ...DEFAULT_HOME_FEATURES,
    completedBuildings: [false, false, false, false, false] as boolean[],
    completedTechs: [false, false, false, false, false] as boolean[],
  };

  // 老数据 gatherTasks 只有 5 项，从任何来源（localStorage / 云端 config）载入后都要补齐到 7 项
  const padGatherTasks = (f: any) => {
    if (Array.isArray(f?.gatherTasks)) {
      while (f.gatherTasks.length < 7) {
        f.gatherTasks.push({ type: '', level: 1 });
      }
    }
    return f;
  };

  // 切 profile 时保留的全局字段（不属于任何单个账号）
  // quizDoubaoApiKey/quizDoubaoModel 是设备级配置，不随账号配置切换被冲掉
  const GLOBAL_FIELDS = ['autoSwitchAccount', 'switchMode', 'switchIntervalMinutes', 'switchProfileIds', 'quizDoubaoApiKey', 'quizDoubaoModel',
    'comboGemDurationHours', 'comboGemTimeUpAction', 'comboGemTimeUpProfile'] as const;
  const preserveGlobalFields = (prev: any, next: any) => {
    const out = { ...next };
    for (const k of GLOBAL_FIELDS) {
      if (prev[k] !== undefined) out[k] = prev[k];
    }
    return out;
  };

  // 老配置可能把 switchIntervalMinutes 存成单个 number，统一读成长度 = MAX_SWITCH_SLOTS 的数组
  const normalizeIntervals = (raw: unknown): number[] => {
    const fallback = typeof raw === 'number' ? raw : 30;
    const arr = Array.isArray(raw) ? raw.slice() : [];
    while (arr.length < MAX_SWITCH_SLOTS) arr.push(fallback);
    return arr.slice(0, MAX_SWITCH_SLOTS).map((v: any) => Math.max(1, parseInt(String(v), 10) || 30));
  };

  const loadFeatures = () => {    try {
      const saved = localStorage.getItem('home-features');
      if (saved) {
        const parsed = JSON.parse(saved);
        // 迁移旧版 trainTasks 数组格式 → Record 格式
        if (Array.isArray(parsed.trainTasks)) {
          parsed.trainTasks = DEFAULT_FEATURES.trainTasks;
        }
        // 老配置缺 trainPromote 时补默认
        if (!parsed.trainPromote || typeof parsed.trainPromote !== 'object') {
          parsed.trainPromote = DEFAULT_FEATURES.trainPromote;
        }
        if (typeof parsed.attackBarbarianLoopCount !== 'number') {
          parsed.attackBarbarianLoopCount = DEFAULT_FEATURES.attackBarbarianLoopCount;
        }
        // Migrate old state without completed arrays
        const merged = { ...DEFAULT_FEATURES, ...parsed };
        if (!Array.isArray(merged.completedBuildings) || merged.completedBuildings.length !== 5) {
          merged.completedBuildings = [false, false, false, false, false];
        }
        if (!Array.isArray(merged.completedTechs) || merged.completedTechs.length !== 5) {
          merged.completedTechs = [false, false, false, false, false];
        }
        // Migrate old rallyFortTasks array to rallyFortLevel/rallyFortTeam
        if (Array.isArray(merged.rallyFortTasks)) {
          const firstActive = merged.rallyFortTasks.find((t: any) => t.level > 0);
          merged.rallyFortLevel = firstActive ? firstActive.level : 0;
          merged.rallyFortTeam = firstActive ? firstActive.team : 1;
          delete merged.rallyFortTasks;
        }
        if (typeof merged.rallyFortLevel !== 'number') merged.rallyFortLevel = DEFAULT_FEATURES.rallyFortLevel;
        if (typeof merged.rallyFortTeam !== 'number') merged.rallyFortTeam = DEFAULT_FEATURES.rallyFortTeam;
        if (!isTeamPageChoice(merged.rallyFortTeamPage)) merged.rallyFortTeamPage = DEFAULT_FEATURES.rallyFortTeamPage;
        if (!isTeamPageChoice(merged.resourceGatherTeamPage)) merged.resourceGatherTeamPage = DEFAULT_FEATURES.resourceGatherTeamPage;
        if (!isTeamPageChoice(merged.gemGatherTeamPage)) merged.gemGatherTeamPage = DEFAULT_FEATURES.gemGatherTeamPage;
        // 旧配置迁移：level+levelMode → levelMin/levelMax（旧字段存在且新字段缺失时）
        if (typeof merged.attackBarbarianLevel === 'number' && typeof merged.attackBarbarianLevelMin !== 'number') {
          const delta = merged.attackBarbarianLevelMode === 'fixed' ? 0 : merged.attackBarbarianLevelMode === 'plusMinus1' ? 1 : 2;
          merged.attackBarbarianLevelMin = Math.max(1, merged.attackBarbarianLevel - delta);
          merged.attackBarbarianLevelMax = Math.min(55, merged.attackBarbarianLevel + delta);
        }
        if (typeof merged.attackBarbarianLevelMin !== 'number') merged.attackBarbarianLevelMin = DEFAULT_FEATURES.attackBarbarianLevelMin;
        if (typeof merged.attackBarbarianLevelMax !== 'number') merged.attackBarbarianLevelMax = DEFAULT_FEATURES.attackBarbarianLevelMax;
        if (typeof merged.attackBarbarianCount !== 'number') merged.attackBarbarianCount = DEFAULT_FEATURES.attackBarbarianCount;
        if (typeof merged.attackBarbarianTeam !== 'number') merged.attackBarbarianTeam = DEFAULT_FEATURES.attackBarbarianTeam;
        if (!isTeamPageChoice(merged.attackBarbarianTeamPage)) merged.attackBarbarianTeamPage = DEFAULT_FEATURES.attackBarbarianTeamPage;
        if (typeof merged.attackBarbarianUsePotion !== 'boolean') merged.attackBarbarianUsePotion = DEFAULT_FEATURES.attackBarbarianUsePotion;
        if (typeof merged.attackBarbarianIntervalMinutes !== 'number') merged.attackBarbarianIntervalMinutes = DEFAULT_FEATURES.attackBarbarianIntervalMinutes;
        if (typeof merged.attackBarbarianFortressEnabled !== 'boolean') merged.attackBarbarianFortressEnabled = DEFAULT_FEATURES.attackBarbarianFortressEnabled;
        if (typeof merged.autoAttackBarbarian !== 'boolean') merged.autoAttackBarbarian = DEFAULT_FEATURES.autoAttackBarbarian;
        if (typeof merged.rallyFortDowngrade !== 'boolean') merged.rallyFortDowngrade = DEFAULT_FEATURES.rallyFortDowngrade;
        if (typeof merged.rallyFortUsePotion !== 'boolean') merged.rallyFortUsePotion = DEFAULT_FEATURES.rallyFortUsePotion;
        if (typeof merged.rallyFortMarauder !== 'boolean') merged.rallyFortMarauder = DEFAULT_FEATURES.rallyFortMarauder;
        if (typeof merged.rallyFortFallbackTeam !== 'boolean') merged.rallyFortFallbackTeam = DEFAULT_FEATURES.rallyFortFallbackTeam;
        if (typeof merged.rallyFortFallbackTeamNum !== 'number') merged.rallyFortFallbackTeamNum = DEFAULT_FEATURES.rallyFortFallbackTeamNum;
        if (typeof merged.joinRallyAutoTreatment !== 'boolean') merged.joinRallyAutoTreatment = DEFAULT_FEATURES.joinRallyAutoTreatment;
        if (typeof merged.rallyFortAutoTreatment !== 'boolean') merged.rallyFortAutoTreatment = DEFAULT_FEATURES.rallyFortAutoTreatment;
        if (typeof merged.internationalServer !== 'boolean') merged.internationalServer = DEFAULT_FEATURES.internationalServer;
        if (!['any','infantry','cavalry','archer'].includes(merged.rallyFortFallbackTroopType)) merged.rallyFortFallbackTroopType = DEFAULT_FEATURES.rallyFortFallbackTroopType;
        if (!Number.isFinite(Number(merged.collectResourcesIntervalMinutes))) merged.collectResourcesIntervalMinutes = DEFAULT_COLLECT_RESOURCES_INTERVAL_MINUTES;
        merged.collectResourcesIntervalMinutes = Math.max(MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, Number(merged.collectResourcesIntervalMinutes));
        if (!Number.isFinite(Number(merged.autoReconnectIntervalMinutes))) merged.autoReconnectIntervalMinutes = DEFAULT_AUTO_RECONNECT_INTERVAL_MINUTES;
        merged.autoReconnectIntervalMinutes = Math.max(0, Number(merged.autoReconnectIntervalMinutes));
        merged.gemGatherMode = migrateGemMode(merged);
        delete merged.gemGatherFocusMode;
        padGatherTasks(merged);
        return merged;
      }
    } catch {}
    return DEFAULT_FEATURES;
  };

  const [features, setFeatures] = useState(loadFeatures);
  const [showExtraGatherSlots, setShowExtraGatherSlots] = useState(false);
  const [showGemAdvanced, setShowGemAdvanced] = useState(false);
  const featuresRef = useRef(features);
  featuresRef.current = features;
  const activeConfigNameRef = useRef(activeConfigName);
  activeConfigNameRef.current = activeConfigName;

  // 寨子双角色：根据当前 profile 的勾选与 PRO 锁定实时判定本轮模式
  const resolveFortVisitMode = (): FortVisitMode => detectFortVisitMode(featuresRef.current, {
    autoSwitchAccountLocked: isFeatureLocked('autoSwitchAccount'),
    joinRallyLocked: isFeatureLocked('joinRally'),
  });

  const warnFortTeamConflict = () => {
    if (resolveFortVisitMode() !== 'dual') return;
    const f = featuresRef.current;
    if (!hasFortTeamConflict(f)) return;
    pushLog(`[寨子双角色] 攻打城寨与加入集结都使用队伍${f.rallyFortTeam}，两动作会互相 team_busy；请改写其中一个队伍，或给加入集结勾选「使用系统编队」`);
  };

  const featuresToPersist = (f: typeof DEFAULT_FEATURES): typeof DEFAULT_HOME_FEATURES => {
    const { completedBuildings, completedTechs, ...rest } = f;
    return rest;
  };

  const [configNames, setConfigNames] = useState<string[]>([]);
  // 每个 profile 的账号编号，用于账号调度下拉禁用"未填编号"的选项
  const [profileAccountNames, setProfileAccountNames] = useState<Record<string, string>>({});
  const [profileStarredIndexes, setProfileStarredIndexes] = useState<Record<string, number | undefined>>({});
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    localStorage.setItem('home-features', JSON.stringify(features));
    if (!currentAccountId || !activeConfigName) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      api.config.saveRokConfig(currentAccountId, { homeFeatures: featuresToPersist(features) }, activeConfigName).catch(() => {});
    }, 800);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [features, currentAccountId, activeConfigName]);

  const [buildingOptions, setBuildingOptions] = useState<string[]>([]);
  const [_techOptions, setTechOptions] = useState<string[]>(['耕犁', '锯木厂', '铸币', '机械']);
  const [economicTechs, setEconomicTechs] = useState<string[]>([]);
  const [militaryTechs, setMilitaryTechs] = useState<string[]>([]);

  const checkDeviceStatus = async () => {
    if (!currentAccountId) return;
    try {
      const result = await api.device.status(currentAccountId);
      setDeviceConnected(!!result.connected);
    } catch { setDeviceConnected(false); }
  };

  const intentRequestIdRef = useRef(0);
  const intentMountedRef = useRef(false);
  const loadRunningIntent = async () => {
    const requestId = ++intentRequestIdRef.current;
    setIntentLoaded(false);
    setIntentLoadError(null);
    try {
      const session = await readRunningSession(
        'electronAPI' in window,
        window.electronAPI?.getRunningSession,
        browserRunningSession,
      );
      if (!intentMountedRef.current || requestId !== intentRequestIdRef.current) return;
      setRunningIntent(session.running);
      setRunningOwnerAccountId(session.accountId);
      setIntentLoaded(true);
    } catch (error) {
      if (!intentMountedRef.current || requestId !== intentRequestIdRef.current) return;
      setIntentLoadError(error instanceof Error && error.message
        ? error.message
        : '无法读取运行状态');
    }
  };

  const persistSession = async (session: RunningSession): Promise<RunningSession> => {
    const persisted = await persistRunningSession(
      'electronAPI' in window,
      window.electronAPI?.setRunningSession,
      session,
    );
    if (!('electronAPI' in window)) browserRunningSession = persisted;
    setRunningIntent(persisted.running);
    setRunningOwnerAccountId(persisted.accountId);
    return persisted;
  };

  /** 循环内部发起的终态停止（组合采集到时/降级/…）：除了 loopStopped 还必须同步
   * 运行状态 UI 并落盘会话，否则右上角永远停留在"停止运行"，且会话仍标记
   * running，重启软件后会被误恢复成运行态。与 stopImpl 的差别：不走操作锁
   * （调用方已在循环终态里）、当前任务直接一并停止。 */
  const finalizeLoopStop = async (): Promise<void> => {
    loopStopped = true;
    loopGen++;
    loopRunning = false;
    setLoopRunningState(false);
    clearLoopState();
    runningTaskIdsRef.current = [];
    setRunningTaskIds([]);
    setGemRestCountdown('');
    try {
      if (currentAccountId) await api.tasks.stopByAccount(currentAccountId);
    } catch { /* 当前任务可能已自行结束 */ }
    try {
      await persistSession({ running: false, accountId: null });
    } catch { /* 会话落盘失败不阻塞终态 */ }
  };

  // 组合采集剩余时长（顶栏显示在宝石数量旁）：每秒算一次。
  // 条件：调度开 + combo-gem 模式 + 时长>0 + 循环运行中 + 会话已开始 + 未到时。
  const [comboTimeLeft, setComboTimeLeft] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => {
      const feat = featuresRef.current;
      const hours = Number(feat.comboGemDurationHours) || 0;
      const active = feat.autoSwitchAccount
        && feat.switchMode === 'combo-gem'
        && hours > 0
        && loopRunning
        && comboSessionStartAt > 0
        && !comboTimeUpFired;
      if (!active) { setComboTimeLeft(null); return; }
      const remaining = comboSessionStartAt + hours * 3600 * 1000 - performance.now();
      if (remaining <= 0) { setComboTimeLeft(null); return; }
      const h = Math.floor(remaining / 3600000);
      const m = Math.floor((remaining % 3600000) / 60000);
      const s = Math.floor((remaining % 60000) / 1000);
      setComboTimeLeft(h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  // Running intent belongs to the Electron/browser session, so restore it once per mount.
  useEffect(() => {
    intentMountedRef.current = true;
    void loadRunningIntent();
    return () => {
      intentMountedRef.current = false;
      intentRequestIdRef.current++;
    };
  }, []);

  useEffect(() => {
    checkDeviceStatus();
    const interval = setInterval(checkDeviceStatus, 5000);
    return () => clearInterval(interval);
  }, [currentAccountId]);

  useEffect(() => {
    if (!currentAccountId) return;
    api.plugins.getConfig('com.rok.automation', currentAccountId).then(res => {
      if (res.defaultConfig?.buildingPositions) {
        setBuildingOptions(Object.keys(res.defaultConfig.buildingPositions));
      }
      if (res.defaultConfig?.techResearch?.availableTechs) {
        setTechOptions(res.defaultConfig.techResearch.availableTechs);
      }
      if (res.defaultConfig?.techResearch?.economicTechs) {
        setEconomicTechs(res.defaultConfig.techResearch.economicTechs);
      }
      if (res.defaultConfig?.techResearch?.militaryTechs) {
        setMilitaryTechs(res.defaultConfig.techResearch.militaryTechs);
      }
    }).catch(() => {});
  }, [currentAccountId]);

  // profile 的账号编号 / 星标序号缓存刷新。原先在初始化 effect 与 focus effect 里
  // 各写了一遍几乎相同的 Promise.all，这里合并为单一入口。
  const refreshProfileSwitchMeta = useCallback(async (): Promise<{ profiles: string[]; active: string } | null> => {
    if (!currentAccountId) return null;
    try {
      const pRes = await api.config.getProfiles(currentAccountId);
      if (!pRes.success) return null;
      setConfigNames(pRes.profiles);
      const nameMap: Record<string, string> = {};
      const idxMap: Record<string, number | undefined> = {};
      await Promise.all(pRes.profiles.map(async (p: string) => {
        try {
          const cfg = await api.config.getRokConfig(currentAccountId, p);
          nameMap[p] = ((cfg.config as any)?.accountSwitch?.accountName || '').trim();
          const idx = (cfg.config as any)?.accountSwitch?.starredIndex;
          idxMap[p] = typeof idx === 'number' ? idx : undefined;
        } catch { nameMap[p] = ''; idxMap[p] = undefined; }
      }));
      setProfileAccountNames(nameMap);
      setProfileStarredIndexes(idxMap);
      return { profiles: pRes.profiles, active: pRes.active };
    } catch { return null; }
  }, [currentAccountId]);

  // 把某组 profile 名映射成校验用的元信息
  const toSwitchMeta = useCallback((names: string[]): ProfileSwitchMeta[] =>
    names.filter(Boolean).map(n => ({
      name: n,
      accountName: profileAccountNames[n] || '',
      starredIndex: profileStarredIndexes[n],
    })), [profileAccountNames, profileStarredIndexes]);

  // On mount + account change: load features from config, migrate from localStorage if needed
  useEffect(() => {
    if (!currentAccountId) return;
    (async () => {
      try {
        const res = await api.config.getRokConfig(currentAccountId);
        if (res.success && res.config?.homeFeatures) {
          setFeatures((prev: typeof DEFAULT_FEATURES) => preserveGlobalFields(prev, padGatherTasks({
            ...DEFAULT_HOME_FEATURES,
            ...res.config.homeFeatures,
            gemGatherMode: migrateGemMode(res.config.homeFeatures),
            completedBuildings: prev.completedBuildings,
            completedTechs: prev.completedTechs,
          })));
        } else {
          // One-shot migration: save current localStorage features to config
          setFeatures((prev: typeof DEFAULT_FEATURES) => {
            api.config.saveRokConfig(currentAccountId, { homeFeatures: featuresToPersist(prev) }, activeConfigName || '默认配置').catch(() => {});
            return prev;
          });
        }
      } catch {}
      try {
        const res = await refreshProfileSwitchMeta();
        if (res && !activeConfigNameRef.current) setActiveConfigName(res.active);
      } catch {}
    })();
  }, [currentAccountId, refreshProfileSwitchMeta]);

  // 窗口重新获得焦点、或从其它页面切回 Home 时，重拉 profile 的账号编号/星标序号缓存，
  // 使账号调度下拉里的禁用状态与提示跟着更新。
  useEffect(() => {
    if (!currentAccountId) return;
    refreshProfileSwitchMeta();
    const onFocus = () => { refreshProfileSwitchMeta(); };
    const onVis = () => { if (document.visibilityState === 'visible') refreshProfileSwitchMeta(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [currentAccountId, location.pathname, refreshProfileSwitchMeta]);

  // 载入指定 profile 的功能开关并合并进当前 features。
  // 返回合并后的对象，调用方决定是否还要写 featuresRef（切号循环需要，手动切换不需要）。
  const buildFeaturesForProfile = (hf: any) => preserveGlobalFields(featuresRef.current, padGatherTasks({
    ...DEFAULT_HOME_FEATURES,
    ...hf,
    gemGatherMode: migrateGemMode(hf),
    completedBuildings: [false, false, false, false, false],
    completedTechs: [false, false, false, false, false],
  }));

  const handleConfigSwitch = async (newName: string) => {
    if (!currentAccountId || newName === activeConfigName) return;
    // 运行中禁止手动切换配置：自动切号循环排队等锁期间若 profile 被手动换掉，
    // 会导致本次自动切号被判定为过期决策而放弃。停止后再切换。
    if (runningIntent) {
      pushLog('⚠️ 运行中无法手动切换配置，请先停止');
      return;
    }
    // Cancel any pending debounce save
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    // Save current features to old config immediately
    try {
      await api.config.saveRokConfig(currentAccountId, { homeFeatures: featuresToPersist(features) }, activeConfigName);
    } catch {}
    // Switch profile
    try {
      await api.config.switchProfile(currentAccountId, newName);
      setActiveConfigName(newName);
      const res = await api.config.getRokConfig(currentAccountId);
      if (res.success && res.config?.homeFeatures) {
        const merged = buildFeaturesForProfile(res.config.homeFeatures) as any;
        // 若开启自动切号且新 active 不在 switchProfileIds → 找空槽填，无空槽覆盖槽 0
        if (merged.autoSwitchAccount) {
          const cur: string[] = (merged.switchProfileIds || []).slice(0, MAX_SWITCH_SLOTS);
          while (cur.length < MAX_SWITCH_SLOTS) cur.push('');
          if (!cur.includes(newName)) {
            const emptyIdx = cur.findIndex((s: string) => !s);
            const slotIdx = emptyIdx >= 0 ? emptyIdx : 0;
            cur[slotIdx] = newName;
            merged.switchProfileIds = cur;
          }
        }
        setFeatures(merged);
      } else {
        setFeatures((prev: typeof DEFAULT_FEATURES) => preserveGlobalFields(prev, { ...DEFAULT_FEATURES }));
      }
      loopCompletedBuildings = [false, false, false, false, false];
      loopCompletedTechs = [false, false, false, false, false];
    } catch (e: any) {
      pushLog(`⚠️ 配置切换失败: ${e.message}`);
    }
  };

  /** 连接设备；返回是否连接成功（调用方可据此决定后续动作） */
  const handleConnectDevice = async (): Promise<boolean> => {
    if (!currentAccountId) return false;
    setDeviceLoading(true);
    let connected = false;
    try {
      const result = await api.device.connect(currentAccountId);
      connected = result.connected;
      setDeviceConnected(result.connected);
      if (result.connected) {
        // 新连接 → 重置运行状态
        loopStopped = true;
        loopRunning = false;
        setLoopRunningState(false);
        clearLoopState();
        for (const id of runningTaskIdsRef.current) {
          try { await api.tasks.stop(id); } catch {}
        }
        runningTaskIdsRef.current = [];
        setRunningTaskIds([]);
      }
    } catch (e) {
      console.error('连接失败', e);
    }
    setDeviceLoading(false);
    return connected;
  };

  const startAllImpl = async (source: 'local' | 'remote' = 'local') => {
    // ============================================================================
    // ⚠️ 循环读配置约定（本 bug 家族第三例，务必遵守）：
    // startAllImpl 内所有子循环（main、喊话、gather/help/collect/rally/attackBarbarian/…）
    // 每轮求值配置必须读 featuresRef.current —— 它是每帧同步的 ref。
    // 直接读外层 `features`（React state）拿到的是"循环启动那一刻"的闭包快照：
    // 切号后 setFeatures(merged) 只更新了 state 与 ref，闭包里 stale 的 features 永不变化。
    // 后果：第1个账号勾的功能被后面所有账号无脑沿用（前车之鉴：全员升级建筑/金矿），
    //       或 while(!isStopped() && features.autoWorldChat) 这类守卫永远为真而卡死。
    // ============================================================================
    if (!currentAccountId) {
      pushLog(`❌ 未选择账号`);
      return;
    }
    if (!deviceConnected) {
      await handleConnectDevice();
      return;
    }
    if (deviceLoading) return;  // 连接过程中重复触发防抖
    if (loopRunning) return;    // 循环已在启动/运行中，防止重入（远程 SSE 二次触发时挡住）
    // 清空本次运行前的所有日志：本地 UI + 后端环形缓冲 + 云端历史 + 手机端 UI（通过 SSE / WS 广播）
    loopLogs = [];
    setLogs([]);
    lastPostedLogIndexRef.current = 0;
    pendingLogBatchRef.current = [];
    const sourceLabel = source === 'remote' ? '📱 手机端' : '💻 电脑端';
    pushLog(`${sourceLabel} 触发开始运行`);
    console.log('[LogClear] calling /api/logs/clear');
    fetch(`${LOCAL_API_BASE}/api/logs/clear`, { method: 'POST' })
      .then(r => r.json())
      .then(d => console.log('[LogClear] result:', d))
      .catch(e => console.log('[LogClear] error:', e));
    // 头像只在单次运行期间可信：清空上次运行留的档案，本轮任务重新建档
    api.avatars.clear()
      .then(r => { if (r.cleared > 0) pushLog(`🧹 已清空 ${r.cleared} 个队伍头像档案，本轮重新建档`); })
      .catch(() => {});
    if (!deviceConnected) {
      setDeviceLoading(true);
      try {
        const result = await api.device.connect(currentAccountId);
        setDeviceConnected(result.connected);
        if (!result.connected) {
          pushLog(`❌ 设备连接失败: ${result.message}`);
          setDeviceLoading(false);
          return;
        }
        pushLog(`✅ 设备已连接`);
      } catch (e: any) {
        pushLog(`❌ 设备连接异常: ${e.message || e}`);
        setDeviceLoading(false);
        return;
      }
      setDeviceLoading(false);
    }

    // 远程触发：确保游戏已启动（launchGame 内部已做进程检测，已跑则跳过）
    if (source === 'remote') {
      try {
        pushLog(`📱 远程启动：确认游戏进程`);
        // 通知手机端进入"启动游戏中"状态，按钮显示等待
        fetch(`${LOCAL_API_BASE}/api/remote-control/starting-state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ starting: true }),
        }).catch(() => {});
        const r = await api.tasks.create(currentAccountId, 'com.rok.automation', 'launch-game');
        if (r.success) {
          await api.tasks.run(r.task.id);
        }
      } catch (e: any) {
        pushLog(`⚠️ launchGame 失败: ${e.message || e}`);
      } finally {
        fetch(`${LOCAL_API_BASE}/api/remote-control/starting-state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ starting: false }),
        }).catch(() => {});
      }
    }

    const hasAnyFeature =
      (features.upgradeBuildings && features.selectedBuildings.some((b: string) => b)) ||
      (features.autoResearch && features.selectedTechs.some((t: string) => t)) ||
      (features.gatherResources && features.gatherTasks.some((t: any) => t.type)) ||
      (features.trainTroops && Object.values(features.trainTasks as Record<string, number>).some((v: number) => v > 0)) ||
      features.autoExplore ||
      (features.autoWorldChat && features.worldChatMessages.some((m: string) => m.trim())) ||
      (features.autoRallyFort && features.rallyFortLevel > 0) ||
      (features.autoAttackBarbarian && features.attackBarbarianLevelMin > 0 && !isFeatureLocked('attackBarbarian')) ||
      (features.gemGatherEnabled && (features.gemGatherEnabled && features.gemGatherMode === 'focus')) ||
      (features.gemGatherEnabled && features.gemGatherTeams.some((t: number) => t)) ||
      features.autoCaveExplore ||
      features.helpTeammates ||
      features.collectResources ||
      (features.joinRallyEnabled && !isFeatureLocked('joinRally')) ||
      (features.gemGatherEnabled && features.shareGemEnabled && !isFeatureLocked('shareGem')) ||
      features.produceMaterialEnabled ||
      features.claimAllianceTerritoryEnabled ||
      features.claimTavernChestEnabled ||
      features.stationBuyEnabled ||
      features.donateAllianceTechEnabled ||
      features.resourceAidEnabled ||
      features.silkRoadEnabled ||
      features.recallTroopsEnabled ||
      features.attackDetectEnabled;
    if (!hasAnyFeature) {
      alert('请先开启至少一个功能再运行');
      return;
    }

    if (loopRunning) return;
    if (killInFlight) {
      setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ⚠️ 游戏关闭任务尚未完成，请稍后重试`]);
      return;
    }

    const myGen = ++loopGen;
    loopRunning = true;
    setLoopRunningState(true);
    loopStopped = false;
    clearLoopState();
    try {
      await persistSession({ running: true, accountId: currentAccountId });
    } catch (error) {
      loopStopped = true;
      loopRunning = false;
      setLoopRunningState(false);
      clearLoopState();
      const message = error instanceof Error && error.message ? error.message : String(error);
      setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ❌ 保存运行状态失败: ${message}`]);
      return;
    }
    // 清空所有账号的分享矿坐标池（每次开始运行归零）
    try {
      const cr = await guardedCreateTask(
        () => api.tasks.create(currentAccountId, 'com.rok.automation', 'clear-shared-gem-pool'),
        taskId => api.tasks.stop(taskId),
        () => loopStopped || myGen !== loopGen,
      );
      if (cr.success) await api.tasks.run(cr.task.id);
    } catch {}
    clearAllSharedGemMemory();
    saveLoopState(currentAccountId);

    pendingAccountSwitch = false;
    fortVisitState = createFortVisitState(activeConfigNameRef.current, resolveFortVisitMode(), monotonicNow());
    fortVisitNextRetryAt = 0;
    warnFortTeamConflict();
    if (featuresRef.current.autoSwitchAccount && !isFeatureLocked('autoSwitchAccount')) {
      const cur: string[] = (featuresRef.current.switchProfileIds || []).slice(0, MAX_SWITCH_SLOTS);
      while (cur.length < MAX_SWITCH_SLOTS) cur.push('');
      const active = activeConfigNameRef.current;
      if (active && !cur.includes(active)) {
        // 找第一个空槽填；满了就覆盖槽 0（最老的）
        const emptyIdx = cur.findIndex((s: string) => !s);
        const slotIdx = emptyIdx >= 0 ? emptyIdx : 0;
        cur[slotIdx] = active;
        const nextIds = cur.slice(0, MAX_SWITCH_SLOTS);
        const merged = { ...featuresRef.current, switchProfileIds: nextIds } as any;
        featuresRef.current = merged;
        setFeatures(merged);
        pushLog(`🔀 当前账号 ${active} 不在切号列表，自动填入槽位 ${slotIdx + 1} → [${nextIds.join(', ')}]`);
      }
    }
    const initialIds = (featuresRef.current.switchProfileIds || []).filter((s: string) => !!s);
    switchTargetIdx = nextSwitchTargetIdx(initialIds, activeConfigNameRef.current);
    pushLog(`🔀 自动切号目标索引 = ${switchTargetIdx}（当前 active=${activeConfigNameRef.current}, ids=[${initialIds.join(',')}]）`);
    // 组合采集会话计时：从本次开始运行起算，运行中改时长不生效（需重新开始）
    comboSessionStartAt = monotonicNow();
    comboTimeUpFired = false;
    forcedSwitchTarget = null;
    {
      const feat = featuresRef.current;
      const comboHours = Number(feat.comboGemDurationHours) || 0;
      if (feat.autoSwitchAccount && !isFeatureLocked('autoSwitchAccount') && feat.switchMode === 'combo-gem' && comboHours > 0) {
        const endWall = Date.now() + comboHours * 3600 * 1000;
        const actionDesc = feat.comboGemTimeUpAction === 'switch-profile'
          ? `自动切换到「${feat.comboGemTimeUpProfile || '（未选目标）'}」继续挂机`
          : '自动停止运行';
        pushLog(`💎 组合采集时长 ${comboHours} 小时，${new Date(endWall).toLocaleTimeString()} 后${actionDesc}`);
      }
    }
    if (switchTimerId) { clearTimeout(switchTimerId); switchTimerId = null; }
    const scheduleSwitchTimer = () => {
      if (switchTimerId) clearTimeout(switchTimerId);
      const feat = featuresRef.current;
      if (!feat.autoSwitchAccount || isFeatureLocked('autoSwitchAccount') || feat.switchMode !== 'per-time') return;
      const ids = feat.switchProfileIds || [];
      const curIdx = ids.indexOf(activeConfigNameRef.current);
      const intervals = normalizeIntervals(feat.switchIntervalMinutes);
      const minutes = intervals[curIdx >= 0 ? curIdx : 0];
      pushLog(`⏲️ 切号定时器: ${minutes} 分钟后切号（当前 ${activeConfigNameRef.current}）`);
      switchTimerId = setTimeout(() => {
        pendingAccountSwitch = true;
        scheduleSwitchTimer();
      }, minutes * 60 * 1000);
    };
    scheduleSwitchTimer();

    const isExploreMode = features.autoExplore;
    const isWorldChatMode = features.autoWorldChat;
    const interval = isExploreMode ? 60 : isWorldChatMode ? features.worldChatInterval : GATHER_LOOP_INTERVAL;    nightStartOffsetMinutes = randomBiasedOffset(NIGHT_START_JITTER_MIN, NIGHT_START_JITTER_MAX);
    nightEndOffsetMinutes = randomBiasedOffset(NIGHT_END_JITTER_MIN, NIGHT_END_JITTER_MAX);
    const modeLabel = isWorldChatMode ? '自动喊话' : '自动循环';
    const initialLogs = [`[${new Date().toLocaleTimeString()}] 🚀 开始${modeLabel} (间隔${interval}秒)`];
    if (features.nightMode) {
      initialLogs.push(`[${new Date().toLocaleTimeString()}] 🌙 夜间下线窗口：${formatMinuteOfDay(NIGHT_START_MINUTE + nightStartOffsetMinutes)} - ${formatMinuteOfDay(NIGHT_END_MINUTE + nightEndOffsetMinutes)}`);
    }
    loopLogs = initialLogs;
    setLogs(initialLogs);

    // Reset completion state for a fresh run (module-level for loop, state for UI)
    loopCompletedBuildings = [false, false, false, false, false];
    loopCompletedTechs = [false, false, false, false, false];
    setFeatures((prev: typeof DEFAULT_FEATURES) => ({
      ...prev,
      completedBuildings: [false, false, false, false, false],
      completedTechs: [false, false, false, false, false],
    }));

    const isStopped = createLoopCancellationPredicate(myGen, () => loopGen, () => loopStopped);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const resetAllCooldowns = () => {
      // 切号后新号所有子任务都要从头跑，等价于重启循环：
      bottomBarChecked = false;
      researchSkipReason = null;   // 新号的开关/科技不同，允许重新提示一次
      relaunchRequested = true;    // 让宝石 active/rest 循环 break 出去重新开始
      cooldownResetSeq += 1;       // 让 rally/attackBarbarian/joinRally/cave/produceMaterial 的 CD 等待打断
      clearGatherPause();          // 受攻击召回的采集暂停不跨账号
      // 宝石计数按 profile 分桶，切号不清空：新号读自己的空 baseline 自动重新 readCount，
      // 旧号的 baseline/已采数保留，切回来显示即恢复
      moduleGemRestActive = false;
    };

    const sleep = async (s: number) => new Promise(r => setTimeout(r, s * 1000));
    // 返回判别联合 {success:true;task} | {success:false;error?}（spec §5.5）：
    // PRO action 在非 pro 许可证下返回失败结果而非抛出，下面的 if (createResult.success)
    // 分支自然跳过，不会打断整轮循环。
    const createTask = (...args: Parameters<typeof api.tasks.create>) => guardedCreateTask(
      () => api.tasks.create(...args),
      taskId => api.tasks.stop(taskId),
      isStopped,
    );

    const acquireLock = async (opts?: { ignorePendingSwitch?: boolean }): Promise<boolean> => {
      // 记录排队前的 profile；排队期间发生切号（profile 变了）时拒绝拿锁 ——
      // 老账号的活单在切号完成那一刻就作废，工人 continue 回顶部重读牌子后自然按新账号跑。
      const startProfile = activeConfigNameRef.current;
      // ignorePendingSwitch：组合采集到时的强制切号专用——此刻它自己就是要发起切号的一方，
      // 若还等待 pendingAccountSwitch（等待期间 markRoundDone 可能反复置 true）会死锁。
      while ((deviceBusy || attackPreempt || barbarianPreempt || (pendingAccountSwitch && !opts?.ignorePendingSwitch)) && !isStopped()) { await sleep(0.3); }
      if (isStopped()) return false;
      if (activeConfigNameRef.current !== startProfile) return false;
      deviceBusy = true;
      return true;
    };
    const releaseLock = () => { deviceBusy = false; };

    // per-round 切号：本轮已完成一次的 source 集合；集齐所有勾选的 source 才触发切号
    const roundActionsDone = new Set<string>();
    // 记录循环启动时的日期，供"0点之后捐献"门控判定跨过 0 点
    const loopStartDate = new Date().toDateString();
    // 判断联盟科技捐献当天是否被"0点之后捐献"门控挡住。
    // computeExpectedActions 与 allianceTechLoop 共用此函数，避免两处判定漂移。
    const isAllianceTechBlockedToday = (): boolean =>
      !!featuresRef.current.donateAfterMidnight && new Date().toDateString() === loopStartDate;
    // 打野循环用尽 attackBarbarianLoopCount 后置位，供 expected 判定本轮不应再等打野。
    // 与 allianceTech 同理：避免"配置开着但运行时已被门控挡住"导致 per-round 永久卡死。
    let barbarianExhausted = false;
    // combo-gem: 触发条件（分享矿跑完 或 采集分享矿后 pool<5）命中即当场切号，
    // 不再累计 triggered 旗，也不再等其他 action 凑齐一轮
    const computeExpectedActions = (): Set<string> => {
      const f = featuresRef.current;
      const exp = new Set<string>();
      if (f.autoWorldChat) return exp; // 喊话模式独占，不参与 per-round
      if (f.autoExplore) exp.add('explore');
      if (f.helpTeammates) exp.add('help');
      if (f.collectResources) exp.add('collect');
      if (f.gatherResources && f.gatherTasks.some((t: any) => t.type)) exp.add('gather');
      if (f.autoRallyFort && f.rallyFortLevel > 0) exp.add('rally-fort');
      if (f.autoAttackBarbarian && f.attackBarbarianLevelMin > 0 && !isFeatureLocked('attackBarbarian') && !barbarianExhausted) exp.add('attack-barbarian');
      if (f.joinRallyEnabled && !isFeatureLocked('joinRally')) exp.add('join-rally');
      if (f.autoCaveExplore) exp.add('cave');
      if (f.gemGatherEnabled && f.shareGemEnabled && !isFeatureLocked('shareGem')) exp.add('share-gem');
      if (f.produceMaterialEnabled) exp.add('produce-material');
      if (f.claimAllianceTerritoryEnabled) exp.add('alliance-territory');
      if (f.claimTavernChestEnabled) exp.add('tavern-chest');
      if (f.stationBuyEnabled && (f.stationBuyRow1 || f.stationBuyRow2 || f.stationBuyRow3 || f.stationBuyRow4)) exp.add('station-buy');
      if (f.donateAllianceTechEnabled && !isAllianceTechBlockedToday()) exp.add('alliance-tech');
      if (f.resourceAidEnabled) exp.add('resource-aid');
      // gemGather 与 shareGem 互斥：勾了分享，gemLoop 会 skip，不计入 expected
      if (f.gemGatherEnabled && !isFeatureLocked('gemGather') && f.gemGatherTeams.length > 0 && !(f.shareGemEnabled && !isFeatureLocked('shareGem'))) exp.add('gem');
      if (f.upgradeBuildings || f.autoResearch || f.trainTroops) exp.add('main');
      return exp;
    };

    // 子循环执行完一个 action 后调用；根据 switchMode 触发切号 flag
    // source: 参与 per-round / fort-mode / combo-gem 的动作标识；isSuccess: fort-mode 用；extra: combo-gem 传入 { poolSize }
    const markRoundDone = (source: string = 'other', isSuccess: boolean = false, extra?: { poolSize?: number }) => {
      const feat = featuresRef.current;
      if (!feat.autoSwitchAccount || isFeatureLocked('autoSwitchAccount')) return;
      if (feat.switchMode === 'per-round') {
        roundActionsDone.add(source);
        const expected = computeExpectedActions();
        const missing = [...expected].filter(s => !roundActionsDone.has(s));
        if (expected.size > 0 && missing.length === 0) {
          pushLog(`🔁 本轮已完成 [${[...expected].join(',')}]，触发切号`);
          roundActionsDone.clear();
          pendingAccountSwitch = true;
        } else if (expected.size > 0) {
          pushLog(`⏳ 轮次进度 ${expected.size - missing.length}/${expected.size}，等待 [${missing.join(',')}]`);
        }
      } else if (feat.switchMode === 'fort-mode') {
        // 双角色（两号都勾了开+进）：一轮内先进后开；join 完成不切号，开成功才切；
        // 开失败留在本号按 CD 重试（体力不足等 75 分钟），由兜底定时器防止真正卡死。
        const visitMode = resolveFortVisitMode();
        if (visitMode === 'dual' && (source === 'join-rally' || source === 'rally-fort')) {
          const now = monotonicNow();
          fortVisitState = syncFortVisitState(fortVisitState, activeConfigNameRef.current, visitMode, now);
          fortVisitState = noteFortVisitAction(fortVisitState, source as FortVisitSource, isSuccess, now);
          // 任何动作都重置兜底计时（兜底只在长时间无动作时触发）
          scheduleFortModeFallback();
          if (shouldSwitchAfterAction(fortVisitState, visitMode, source as FortVisitSource, isSuccess)) {
            pushLog(`🔁 寨子双角色：开集结成功，触发切号`);
            pendingAccountSwitch = true;
            roundActionsDone.clear();
          } else if (source === 'join-rally') {
            pushLog(`↪️ 寨子双角色：加入集结${isSuccess ? '成功' : '未成功'}，等待本号开集结`);
          }
          return;
        }
        // 寨子模式语义：rally-fort 成功、join-rally 成功或失败，即立刻切号，不等其他慢周期任务凑齐一轮
        // （produce-material 间隔 2~4h，若混在同一 expected 集合里等它，会永远卡住）
        if (source === 'rally-fort' && isSuccess) {
          pushLog(`🔁 寨子模式：rally-fort 成功，立即触发切号`);
          pendingAccountSwitch = true;
          scheduleFortModeFallback();
          roundActionsDone.clear();
          return;
        }
        if (source === 'join-rally') {
          pushLog(`🔁 寨子模式：join-rally ${isSuccess ? '成功' : '失败'}，立即触发切号`);
          pendingAccountSwitch = true;
          scheduleFortModeFallback();
          roundActionsDone.clear();
          return;
        }
        // 失败/其他 action 走"跑完一轮再判决"的老逻辑，用于打日志与状态复位
        roundActionsDone.add(source);
        const expected = computeExpectedActions();
        const missing = [...expected].filter(s => !roundActionsDone.has(s));
        if (expected.size > 0 && missing.length === 0) {
          pushLog(`⏳ 寨子模式：本轮完成但无 rally-fort/join-rally 成功，继续下一轮`);
          roundActionsDone.clear();
        }
      } else if (feat.switchMode === 'combo-gem') {
        // 组合采集语义：触发条件命中即立刻切号，不等其他慢周期任务凑齐一轮
        // - 小号勾了分享宝石矿：跑完一次分享 → 立即切给大号采
        // - 大号勾了采集分享矿：pool<5 说明分享池快耗尽 → 立即切回小号补
        const triggered =
          source === 'share-gem' ||
          (source === 'gem' && typeof extra?.poolSize === 'number' && extra.poolSize < 5);
        if (triggered) {
          pushLog(`🔁 组合采集：${source === 'share-gem' ? '分享矿跑完' : `池=${extra?.poolSize} < 5`}，立即触发切号`);
          pendingAccountSwitch = true;
          roundActionsDone.clear();
          return;
        }
        // 其他 action 走"跑完一轮再判决"的老逻辑，仅用于打日志和状态复位
        roundActionsDone.add(source);
        const expected = computeExpectedActions();
        const missing = [...expected].filter(s => !roundActionsDone.has(s));
        if (expected.size > 0 && missing.length === 0) {
          pushLog(`⏳ 组合采集：本轮完成但未触发（分享矿未跑 或 池≥5），继续下一轮`);
          roundActionsDone.clear();
        }
      }
    };

    const scheduleFortModeFallback = (delayMs: number = FORT_FALLBACK_MS) => {
      if (fortModeFallbackTimerId) clearTimeout(fortModeFallbackTimerId);
      const feat = featuresRef.current;
      if (!feat.autoSwitchAccount || isFeatureLocked('autoSwitchAccount') || feat.switchMode !== 'fort-mode') return;
      fortModeFallbackTimerId = setTimeout(() => {
        // 双角色下开失败会按 CD 重试（体力不足 75 分钟）：重试期内不强制切号，
        // 只有长时间没有任何动作（真正卡死）才兜底切号
        const now = Date.now();
        if (shouldDeferFallback(resolveFortVisitMode(), fortVisitNextRetryAt, now)) {
          scheduleFortModeFallback(Math.max(60_000, fortVisitNextRetryAt - now + 60_000));
          return;
        }
        pushLog(`⏰ 寨子模式兜底：长时间无动作，强制切号`);
        pendingAccountSwitch = true;
        scheduleFortModeFallback();  // 重排下一次
      }, delayMs);
    };

    if (fortModeFallbackTimerId) { clearTimeout(fortModeFallbackTimerId); fortModeFallbackTimerId = null; }
    scheduleFortModeFallback();

    // 攻击检测专用锁：不受 attackPreempt 阻塞（自己就是抢占方）
    const acquireLockForAttack = async (): Promise<boolean> => {
      while (deviceBusy && !isStopped()) { await sleep(0.3); }
      if (isStopped()) return false;
      deviceBusy = true;
      return true;
    };

    // 自动打野专用锁：不受 barbarianPreempt 阻塞（自己就是抢占方）。
    // 但仍给攻击检测（attackPreempt）让路——被打时开盾优先于一切。
    const acquireLockForBarbarian = async (): Promise<boolean> => {
      while ((deviceBusy || attackPreempt) && !isStopped()) { await sleep(0.3); }
      if (isStopped()) return false;
      deviceBusy = true;
      return true;
    };

    // 检测游戏进程；掉线则按设定分钟数等待后拉起。0 分钟视为关闭。调用者必须已持锁。
    const ensureGameRunning = async (): Promise<void> => {
      const f = featuresRef.current;
      const waitMin = Math.max(0, Number(f.autoReconnectIntervalMinutes) || 0);
      console.log(`[ensureGameRunning] waitMin=${waitMin}`);
      if (waitMin === 0) return; // 0 分钟 = 关闭断线重连
      try {
        const cr = await createTask(currentAccountId, 'com.rok.automation', 'check-game-running');
        if (!cr.success) { console.log(`[ensureGameRunning] check-game-running create 失败`); return; }
        const rr = await api.tasks.run(cr.task.id);
        const logs = rr.task?.logs ?? [];
        const runningLine = logs.find((l: string) => l.includes('[CHECK-GAME] running='));
        const isRunning = runningLine?.includes('running=true');
        console.log(`[ensureGameRunning] runningLine=${runningLine} isRunning=${isRunning}`);
        if (isRunning) return;

        // 掉线 → 等待用户设定的分钟数再拉起
        const waitMs = waitMin * 60 * 1000;
        const msg1 = `🔌 检测到游戏掉线，等待 ${waitMin} 分钟后打开游戏`;
        console.log(`[ensureGameRunning] ${msg1}`);
        pushLog(`${msg1}`);
        const startWait = monotonicNow();
        while (!isStopped() && (monotonicNow() - startWait) < waitMs) {
          await sleep(1);
        }
        if (isStopped()) return;

        const msg2 = `🎮 尝试拉起游戏`;
        console.log(`[ensureGameRunning] ${msg2}`);
        pushLog(`${msg2}`);
        const lr = await createTask(currentAccountId, 'com.rok.automation', 'launch-game');
        if (lr.success) await api.tasks.run(lr.task.id);
        // 启动后界面变化，强制主循环重新检查底部菜单栏
        bottomBarChecked = false;
      } catch (e) {
        console.error('[ensureGameRunning] failed:', e);
      }
    };

    // Fire and forget, stop button will cancel via task IDs
    (async () => {
      let round = 0;

      // 城外采集独立循环 — 按固定间隔执行，不受 OCR 调度影响
      const gatherLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.gatherResources && !featuresRef.current.autoWorldChat && !isGatherPaused(currentAccountId)) {
            const gatherTasks = featuresRef.current.gatherTasks
              .map((t: { type: string; level: number }, i: number) => ({ ...t, team: i + 1 }))
              .filter((t: { type: string; level: number; team: number }) => t.type);
            if (gatherTasks.length > 0) {
              if (!await acquireLock()) continue;
              if (offlineActive) { releaseLock(); await sleep(30); continue; }
              await ensureGameRunning();
              try {
                const createResult = await createTask(currentAccountId, 'com.rok.automation', 'gather-resources', { accountId: currentAccountId, avatarProfile: activeConfigNameRef.current, gatherTasks, teamPage: featuresRef.current.resourceGatherTeamPage });
                if (createResult.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const runResult = await api.tasks.run(createResult.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const logs = runResult.task?.logs ?? [];
                  const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                  if (hasExpiredLog) {
                    pushLog(`⛔ 许可证已到期，停止运行`);
                    loopStopped = true;
                    setExpiredMessage('激活码已到期，请重新激活');
                    refreshStatus();
                  } else {
                    pushLog(`✅ 城外采集 完成`);
                    markRoundDone('gather');
                  }
                }
              } catch {} finally { releaseLock(); }
            }
          }
          const jitteredInterval = GATHER_LOOP_INTERVAL * (0.85 + Math.random() * 0.3);
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < jitteredInterval * 1000) {
            await sleep(1);
          }
        }
      })();

      // 帮助盟友独立循环 — 每 60s
      const helpLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.helpTeammates && !featuresRef.current.autoWorldChat) {
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'help-teammates');
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  pushLog(`✅ 帮助盟友 完成`);
                  markRoundDone('help');
                }
              }
            } catch {} finally { releaseLock(); }
          }
          const helpInterval = 60 * (0.85 + Math.random() * 0.3); // 51-69s
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < helpInterval * 1000) {
            await sleep(1);
          }
        }
      })();

      // 收集资源独立循环 — 按用户设置间隔执行，并叠加随机抖动
      const collectLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.collectResources && !featuresRef.current.autoWorldChat) {
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'collect-resources');
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  pushLog(`✅ 收集资源 完成`);
                  markRoundDone('collect');
                }
              }
            } catch {} finally { releaseLock(); }
          }
          const collectInterval = getCollectResourcesIntervalSeconds(featuresRef.current.collectResourcesIntervalMinutes);
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < collectInterval * 1000) {
            await sleep(1);
          }
        }
      })();

      // 自动切号独立循环 — 消费 pendingAccountSwitch flag
      const accountSwitchLoop = (async () => {
        while (!isStopped()) {
          await sleep(5);
          if (isStopped()) break;
          if (!featuresRef.current.autoSwitchAccount || isFeatureLocked('autoSwitchAccount')) continue;

          // ── 组合采集时长到点检测（5s tick，±5s 误差）──
          // 到时后：完全停止，或强制切到指定配置 C 并在切完时停用账号调度
          if (!comboTimeUpFired && shouldFireComboTimeUp(featuresRef.current, isFeatureLocked('autoSwitchAccount'), comboSessionStartAt, monotonicNow())) {
            comboTimeUpFired = true;
            const feat = featuresRef.current;
            const comboHours = Number(feat.comboGemDurationHours) || 0;
            // 用后端真相校验目标方案存在性（前端 configNames 是快照，运行中可能已增删）
            let profilesNow: string[] = [];
            try {
              const pRes = await api.config.getProfiles(currentAccountId);
              if (pRes.success) profilesNow = pRes.profiles || [];
            } catch { /* 读取失败按未知处理，下方降级逻辑兜底 */ }
            const decision = resolveComboTimeUpAction(feat, profilesNow);
            if (decision.action === 'stop') {
              pushLog(`⏰ 组合采集时长已到（${comboHours} 小时）${decision.reason ? `：${decision.reason}，` : ''}停止运行`);
              pendingAccountSwitch = false;  // 清孤儿 flag：调度不再消费它，别让 worker 卡在等锁上
              void finalizeLoopStop();
              continue;
            }
            pushLog(`⏰ 组合采集时长已到（${comboHours} 小时），切换到「${decision.profile}」继续挂机`);
            // 此时不关调度：切号循环依赖 autoSwitchAccount 消费 flag；切到 C 后再停用。
            // 不置 pendingAccountSwitch——consumer 直接看 forcedSwitchTarget，
            // 借道 pending 会在"采集任务收尾时 markRoundDone 重新置 true"时造成 acquireLock 死锁。
            forcedSwitchTarget = decision.profile;
            continue;
          }

          if (!pendingAccountSwitch && !forcedSwitchTarget) continue;
          const ids = featuresRef.current.switchProfileIds;
          const validIds = (ids || []).filter((s: string) => !!s);
          const forced = forcedSwitchTarget;
          // 组合采集到时切 C：绕过"名单 ≥2"与"只在名单内选号"两个限制
          if (!forced && validIds.length < 2) { pendingAccountSwitch = false; continue; }

          pendingAccountSwitch = false;
          const nextProfile = forced ?? validIds[switchTargetIdx];
          if (forced) {
            pushLog(`🎯 组合采集到时切号 → ${nextProfile}（强制目标）`);
          } else {
            pushLog(`🔀 切号 → ${nextProfile} (targetIdx=${switchTargetIdx}, validIds=[${validIds.join(',')}])`);
          }
          if (!await acquireLock(forced ? { ignorePendingSwitch: true } : undefined)) {
            // 等锁期间用户停止 或 profile 已变（决策过期）。前者 break 退出循环；
            // 后者 continue 回顶部等下一个 pendingAccountSwitch，不能 break——
            // accountSwitchLoop 只在启动时拉起一次，break 后再无消费者，切号会永久失效。
            if (isStopped()) break;
            pushLog(`⏭️ 切号 acquireLock 时配置已切换，放弃本次过期切号，等待下一次`);
            continue;
          }
          try {
            const currentProfile = activeConfigNameRef.current;
            // 切号决策必须基于后端真相：UI 缓存（profileAccountNames/profileStarredIndexes）
            // 是切号循环启动时的快照，运行中用户改配置读不到，会导致类型推导用过期分组。
            // 单个 profile 读失败降级成空 accountName，会被下方"未填账号编号"分支跳过，不让整批挂掉。
            // 强制目标可能不在轮换名单内：metas 需覆盖 名单 ∪ {C}（同账号多角色的星标查重需要全组）
            const metaNames = forced && !validIds.includes(forced) ? [...validIds, forced] : validIds;
            const metas: ProfileSwitchMeta[] = await Promise.all(
              metaNames.map(async (n: string) => {
                try {
                  const c = await api.config.getRokConfig(currentAccountId, n);
                  const idx = (c.config as any)?.accountSwitch?.starredIndex;
                  return {
                    name: n,
                    accountName: ((c.config as any)?.accountSwitch?.accountName || '').trim(),
                    starredIndex: typeof idx === 'number' ? idx : undefined,
                  };
                } catch {
                  return { name: n, accountName: '', starredIndex: undefined };
                }
              }),
            );
            const targetMeta = metas.find(m => m.name === nextProfile)!;
            const currentMeta = metas.find(m => m.name === currentProfile);
            const steps = buildSwitchSteps(currentMeta, targetMeta, metas);
            // 对 fresh 读到的 metas 做一次槽位校验，找出目标自身的问题并给出可诊断日志。
            // validateSwitchProfiles 同时覆盖 no-account，故原来是单独的 !targetName 判断也被统一到这里。
            const issue = validateSwitchProfiles(metas).find(x => x.profileName === nextProfile);
            // 强制切号时忽略"星标序号与同账号其它方案重复"：C 与 B 是同一游戏账号的
            // 不同配置（如 B=采集分享矿、C=日常任务）是用户有意的用法，切换步骤由 C
            // 自己的账号编号+星标直接决定，不存在歧义；该检查只对"轮换列表选谁"有意义。
            const targetIssue = forced && issue?.reason === 'duplicate-starred-index' ? undefined : issue;
            if (targetIssue) {
              const why = targetIssue.reason === 'missing-starred-index' ? '未填星标序号'
                : targetIssue.reason === 'invalid-starred-index' ? '星标序号非法'
                : targetIssue.reason === 'duplicate-starred-index' ? '星标序号与同账号其它方案重复'
                : '未填账号编号';
              if (forced) {
                // 强制目标是用户指定的，不能像轮转那样"跳过切下一个"——降级为停止
                pushLog(`⚠️ 目标配置 "${nextProfile}" 不可用（${why}），降级为停止运行`);
                forcedSwitchTarget = null;
                pendingAccountSwitch = false;
                void finalizeLoopStop();
              } else {
                pushLog(`⏭️ 跳过 ${nextProfile}：${why}（同账号多角色需在配置页填写星标序号）`);
                switchTargetIdx = (switchTargetIdx + 1) % validIds.length;
              }
            } else if (!steps.accountSwitch && !steps.roleSwitch && !forced) {
              pushLog(`⚠️ profile "${nextProfile}" 与当前身份无差异，跳过`);
              switchTargetIdx = (switchTargetIdx + 1) % validIds.length;
            } else {
              // 强制目标与当前身份相同时无需切号 action，直接走配置切换
              let ok = !steps.accountSwitch && !steps.roleSwitch;
              for (let attempt = 1; !ok && attempt <= 2 && !isStopped(); attempt++) {
                pushLog(`  🔀 步骤: ${steps.accountSwitch ? `切账号→${steps.accountSwitch.accountName} ` : ''}${steps.roleSwitch ? `切角色→星标#${steps.roleSwitch.starredIndex}` : ''}`);
                const cr = await createTask(currentAccountId, 'com.rok.automation', 'switch-account', {
                  accountSwitch: steps.accountSwitch,
                  roleSwitch: steps.roleSwitch,
                });
                if (!cr.success) break;
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, cr.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const rr = await api.tasks.run(cr.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== cr.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                if (isStopped()) break;
                const logs = rr.task?.logs ?? [];
                const accountSwitched = logs.some((l: string) =>
                  l.includes('切换账号: success') ||
                  l.includes('切换账号: switched_load_timeout')
                );
                if (accountSwitched) {
                  ok = true;
                  if (logs.some((l: string) => l.includes('切换账号: switched_load_timeout'))) {
                    pushLog(`⚠️ 新账号进城超时，但登录已提交，继续切换配置`);
                  }
                  break;
                }
                pushLog(`⚠️ 切号第 ${attempt} 次失败`);
              }
              if (isStopped()) { pushLog(`⏹️ 切号被中止`); break; }
              if (ok) {
                await api.config.switchProfile(currentAccountId, nextProfile);
                // 载入新 profile 的功能开关（保留全局字段）
                let merged: any = null;
                try {
                  const nextCfg = await api.config.getRokConfig(currentAccountId, nextProfile);
                  const hf = nextCfg.success ? (nextCfg.config?.homeFeatures ?? {}) : {};
                  const hasHF = nextCfg.success && !!nextCfg.config?.homeFeatures;
                  pushLog(`  🔍 载入 ${nextProfile} homeFeatures: hasHF=${hasHF}, autoRallyFort=${(hf as any).autoRallyFort}, autoAttackBarbarian=${(hf as any).autoAttackBarbarian}, joinRallyEnabled=${(hf as any).joinRallyEnabled}`);
                  setActiveConfigName(nextProfile);
                  activeConfigNameRef.current = nextProfile;
                  merged = buildFeaturesForProfile(hf);
                  // switchProfileIds 顺序保持不变；UI 通过对比 activeConfigName 判定激活态
                  featuresRef.current = merged as any;
                  setFeatures(merged as any);
                  pushLog(`  🔍 已应用: autoRallyFort=${(merged as any).autoRallyFort}, autoAttackBarbarian=${(merged as any).autoAttackBarbarian}, joinRallyEnabled=${(merged as any).joinRallyEnabled}`);
                } catch (e: any) {
                  pushLog(`  ⚠️ 载入 ${nextProfile} features 失败: ${e?.message || e}`);
                }
                resetAllCooldowns();
                roundActionsDone.clear();  // 新账号从零开始累计
                // 双角色新一轮：重置本轮访问状态（join 未尝试、rally 未尝试）
                fortVisitState = createFortVisitState(nextProfile, resolveFortVisitMode(), monotonicNow());
                fortVisitNextRetryAt = 0;
                warnFortTeamConflict();
                scheduleSwitchTimer();  // 按新账号的时长重排定时器
                scheduleFortModeFallback();  // 重置寨子模式兜底计时
                if (forced) {
                  // 组合采集到时切 C 完成：停用账号调度，只按 C 配置继续挂机
                  // （切号模式设置保留，下次重新打开调度即恢复 A/B 组合轮换）
                  forcedSwitchTarget = null;
                  pendingAccountSwitch = false;  // 清孤儿 flag：调度已停用没人消费，别让 worker 卡死在等锁上
                  const mergedOff = { ...featuresRef.current, autoSwitchAccount: false } as any;
                  featuresRef.current = mergedOff;
                  setFeatures(mergedOff);
                  if (validIds.includes(nextProfile)) {
                    switchTargetIdx = nextSwitchTargetIdx(validIds, nextProfile);
                  }
                  // 卸载期间 React 状态更新是 no-op，必须在此直接落盘（localStorage + 后端 C 配置）
                  if (merged) {
                    void persistMergedFeatures(currentAccountId, nextProfile, mergedOff);
                  } else {
                    pushLog(`  ⚠️ 未载入 ${nextProfile} features，跳过落盘（避免用旧配置覆盖目标配置）`);
                  }
                  pushLog(`⏹️ 账号调度已停用，按 ${nextProfile} 配置继续挂机`);
                } else {
                  // 环向推进：下次目标 = 新 active 在 validIds 中的下一格
                  switchTargetIdx = nextSwitchTargetIdx(validIds, nextProfile);
                  // 同理：切号发生在用户离开首页期间时，靠这里落盘，重挂载才不会回退到旧配置
                  if (merged) void persistMergedFeatures(currentAccountId, nextProfile, merged);
                }
                pushLog(`✅ 切号完成，已激活 ${nextProfile}`);
              } else {
                if (forced) {
                  pushLog(`❌ 切号到 "${nextProfile}" 失败，降级为停止运行`);
                  forcedSwitchTarget = null;
                  pendingAccountSwitch = false;
                  void finalizeLoopStop();
                } else {
                  pushLog(`❌ 切号 ${nextProfile} 失败，跳过`);
                  // 失败不改状态，下次仍尝试同一 target
                }
              }
            }
          } catch (e: any) {
            pushLog(`❌ 切号异常: ${e?.message || e}`);
          } finally { releaseLock(); }
        }
      })();

      // 攻打城寨独立循环 — 每 10min
      const rallyLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.autoRallyFort && featuresRef.current.rallyFortLevel > 0 && !featuresRef.current.autoWorldChat) {
            // 双角色：先进后开。join 还没跑完时让出锁并每秒轮询，避免 rally 抢先或进入 60s CD；
            // 超过 FORT_VISIT_WAIT_MS 仍无 join 则直接开自己的集结（best-effort）。
            if (resolveFortVisitMode() === 'dual') {
              const now = monotonicNow();
              fortVisitState = syncFortVisitState(fortVisitState, activeConfigNameRef.current, 'dual', now);
              if (shouldWaitForJoin(fortVisitState, now)) {
                await sleep(1);
                continue;
              }
              if (!fortVisitState.joinAttempted && !fortVisitState.joinWaitExpired) {
                fortVisitState = expireJoinWait(fortVisitState);
                pushLog(`[寨子双角色] 等待加入集结超时，直接开自己的集结`);
              }
            }
            if (isStopped()) break;
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            let cd = 600; // 默认 CD，实际根据结果确定
            let rallySucceeded = false;
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'rally-fort', { accountId: currentAccountId, avatarProfile: activeConfigNameRef.current, level: featuresRef.current.rallyFortLevel, team: featuresRef.current.rallyFortTeam, downgrade: featuresRef.current.rallyFortDowngrade, teamPage: featuresRef.current.rallyFortTeamPage, usePotion: featuresRef.current.rallyFortUsePotion, fallbackTeam: featuresRef.current.rallyFortFallbackTeam, fallbackTeamNum: featuresRef.current.rallyFortFallbackTeamNum, fallbackTroopType: featuresRef.current.rallyFortFallbackTroopType, troopType: featuresRef.current.rallyFortTroopType, marauder: featuresRef.current.rallyFortMarauder, autoTreatment: featuresRef.current.rallyFortAutoTreatment });
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);

                if (runResult.task?.status === 'stopped') {
                  loopStopped = true;
                  pushLog(`⏹️ ${createResult.task.actionId} 已被停止`);
                  return;
                }

                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                // 有头像预检兜底，CD 固定 1 分钟；仅体力不足保留 75 分钟等恢复（抖动在循环尾部统一加）
                const isSuccess = logs.some((l: string) => l.includes('→ success'));
                const isStamina = logs.some((l: string) => l.includes('→ stamina_insufficient'));
                const isTeamBusy = logs.some((l: string) => l.includes('→ team_busy'));
                cd = isStamina ? 4500 : 60;
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  const cdLabel = isStamina ? '75分钟' : '1分钟';
                  rallySucceeded = isSuccess;
                  pushLog(`${isSuccess ? '✅' : isStamina ? '🔋' : isTeamBusy ? '⏳' : '⚠️'} 城寨 Lv.${featuresRef.current.rallyFortLevel} 队伍${featuresRef.current.rallyFortTeam} ${isSuccess ? '集结成功' : isStamina ? '行动力不足' : isTeamBusy ? '队伍仍在外，跳过' : '未找到城寨'}，CD ${cdLabel}`);
                  markRoundDone('rally-fort', isSuccess);
                }
              }
            } catch {} finally { releaseLock(); }
            if (isStopped()) break;
            const cdJitter = cd * (0.85 + Math.random() * 0.3);
            // 双角色：开失败留在本号重试，记录下次重试时间点，兜底定时器在此前不强制切号
            if (resolveFortVisitMode() === 'dual') {
              fortVisitNextRetryAt = rallySucceeded ? 0 : Date.now() + cdJitter * 1000;
            }
            pushLog(`🏰 城寨完成，${cdJitter.toFixed(0)} 秒后下一轮`);
            const startWait = monotonicNow();
            const waitSeq = cooldownResetSeq;
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < cdJitter * 1000) {
              await sleep(1);
            }
          } else {
            // 未开启城寨功能，短周期唤醒便于切号/开关变化后快速响应
            const waitSeq = cooldownResetSeq;
            const startIdle = monotonicNow();
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startIdle) < 60000) {
              await sleep(1);
            }
          }
        }
      })();

      // 自动打野独立循环 — 固定间隔（attackBarbarianIntervalMinutes）重复执行
      const attackBarbarianLoop = (async () => {
        let first = true;
        let ranCount = 0;
        let countSeq = cooldownResetSeq;
        while (!isStopped()) {
          if (first) { first = false; await sleep(3); }
          // 切号后重置循环次数计数，并解除打野耗尽标记（让新账号重新开始打野）
          if (cooldownResetSeq !== countSeq) { countSeq = cooldownResetSeq; ranCount = 0; barbarianExhausted = false; }
          if (offlineActive) { await sleep(30); continue; }
          const enabled = featuresRef.current.autoAttackBarbarian && featuresRef.current.attackBarbarianLevelMin > 0 && !featuresRef.current.autoWorldChat && !isFeatureLocked('attackBarbarian') && !barbarianExhausted;
          if (enabled && !isStopped()) {
            // 抬抢占旗：让其它普通循环在 acquireLock 处让路，打野优先拿锁
            barbarianPreempt = true;
            let ran = false;
            let teamStillOut = false; // 头像预检命中：队伍未回城，本轮跳过且不消耗轮次
            try {
              if (!await acquireLockForBarbarian()) {
                // 没拿到锁，短等后重试（不进入长 CD）
                const waitSeq = cooldownResetSeq;
                while (!isStopped() && cooldownResetSeq === waitSeq) { await sleep(1); }
                continue;
              }
            } finally {
              // 拿到锁后保持抬旗直到本次跑完（防止执行期间被插队）；没拿到则落旗
              if (!deviceBusy) barbarianPreempt = false;
            }
            if (offlineActive) { releaseLock(); barbarianPreempt = false; await sleep(30); continue; }
            await ensureGameRunning();
            try {
              // 第二轮起任务开始前先收取上一轮治疗好的伤兵（在打野锁内执行，避免抢设备）
              if (ranCount >= 1) {
                try {
                  const cResult = await createTask(currentAccountId, 'com.rok.automation', 'collect-wounded', {});
                  if (cResult.success) await api.tasks.run(cResult.task.id);
                } catch {}
              }
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'attack-barbarian', { accountId: currentAccountId, avatarProfile: activeConfigNameRef.current, levelMin: featuresRef.current.attackBarbarianLevelMin, levelMax: featuresRef.current.attackBarbarianLevelMax, count: featuresRef.current.attackBarbarianCount, team: featuresRef.current.attackBarbarianTeam, teamPage: featuresRef.current.attackBarbarianTeamPage, usePotion: featuresRef.current.attackBarbarianUsePotion, fortressEnabled: featuresRef.current.attackBarbarianFortressEnabled, mode: featuresRef.current.attackBarbarianMode, visionUncertainLevel: featuresRef.current.attackBarbarianVisionUncertainLevel });
              if (createResult.success) {
                ran = true;
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);

                if (runResult.task?.status === 'stopped') {
                  loopStopped = true;
                  pushLog(`⏹️ ${createResult.task.actionId} 已被停止`);
                  return;
                }

                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                const isSuccess = logs.some((l: string) => l.includes(': success'));
                const isStamina = logs.some((l: string) => l.includes(': stamina_insufficient'));
                const isTeamOut = logs.some((l: string) => l.includes(': team_still_out'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else if (isTeamOut) {
                  teamStillOut = true;
                  pushLog(`⚔️ 打野队伍仍在城外，本轮跳过（不消耗轮次），60 秒后重检`);
                  markRoundDone('attack-barbarian', false);
                } else {
                  pushLog(`${isSuccess ? '✅' : isStamina ? '🔋' : '⚠️'} 打野 Lv.${featuresRef.current.attackBarbarianLevelMin}~${featuresRef.current.attackBarbarianLevelMax} ×${featuresRef.current.attackBarbarianCount} 队伍${featuresRef.current.attackBarbarianTeam} ${isSuccess ? '完成' : isStamina ? '行动力不足' : '未完成'}`);
                  markRoundDone('attack-barbarian', isSuccess);
                }
              }
            } catch {} finally { releaseLock(); barbarianPreempt = false; }

            // 跑完按配置间隔等待（带 ±15% 抖动）；切号或停止时立即唤醒
            if (ran) {
              if (teamStillOut) {
                // 队伍未回城：不 ranCount++，短等待后重检（队伍回来后正常跑并计轮）
                const startWait = monotonicNow();
                const waitSeq = cooldownResetSeq;
                while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < 60000) {
                  await sleep(1);
                }
                continue;
              }
              ranCount++;
              const loopLimit = Math.max(0, Math.floor(Number(featuresRef.current.attackBarbarianLoopCount) || 0));
              if (loopLimit > 0 && ranCount >= loopLimit) {
                // 置位耗尽标记并回落 idle（不再 return 杀死整个循环）：
                // 让 expected 把打野从本轮期待集合剔除，避免 per-round 永久卡死，
                // 同时保留循环存活，切号到其他账号时由 countSeq 重置计数、可再次打野。
                barbarianExhausted = true;
                pushLog(`⚔️ 打野已完成 ${ranCount}/${loopLimit} 轮，本轮不再执行（切号到其他账号会重新开始计数）`);
                continue;
              }
              const intervalMinutes = Math.max(1, Number(featuresRef.current.attackBarbarianIntervalMinutes) || 10);
              const cd = intervalMinutes * 60 * (0.85 + Math.random() * 0.3);
              pushLog(`⚔️ 打野完成 ${loopLimit > 0 ? ranCount + '/' + loopLimit : ''}，${cd.toFixed(0)} 秒后下一轮`);
              const startWait = monotonicNow();
              const waitSeq = cooldownResetSeq;
              while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < cd * 1000) {
                await sleep(1);
              }
              continue;
            }
          }
          // 未开启：短周期唤醒，便于切号/开关变化后快速响应
          const waitSeq = cooldownResetSeq;
          const startIdle = monotonicNow();
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startIdle) < 60000) {
            await sleep(1);
          }
        }
      })();

      // 加入集结独立循环 — 每 5min
      (async () => {
        let first = true;
        // 每个方案（账号）首次执行 join-rally 时设置一次游戏内「按距离」排序；
        // 以 [3/6] 实际发出的设置日志为准记入集合，任务没走到该步则下次重试
        const sortAppliedProfiles = new Set<string>();
        while (!isStopped()) {
          if (first) { first = false; await sleep(15); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.joinRallyEnabled && !isFeatureLocked('joinRally') && !featuresRef.current.autoWorldChat) {
            // 双角色：本轮只加入一次。join 完成后即使 rally 还在重试（可能等 75 分钟），
            // 也不再重复加入；切号会重建 visit 状态并打断此等待。
            if (resolveFortVisitMode() === 'dual') {
              const now = monotonicNow();
              fortVisitState = syncFortVisitState(fortVisitState, activeConfigNameRef.current, 'dual', now);
              if (fortVisitState.joinAttempted) {
                await sleep(1);
                continue;
              }
            }
            if (isStopped()) break;
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            const profileKey = activeConfigNameRef.current || '';
            const firstRun = !sortAppliedProfiles.has(profileKey);
            let cd = 300; // 默认 CD 5 分钟
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'join-rally', {
                team: featuresRef.current.joinRallyTeam,
                teamPage: featuresRef.current.joinRallyTeamPage,
                targetFort: featuresRef.current.joinRallyTargetFort,
                targetLohar: featuresRef.current.joinRallyTargetLohar,
                maxDistance: featuresRef.current.joinRallyMaxDistance,
                firstRun,
                usePotion: featuresRef.current.joinRallyUsePotion,
                useDefaultTeam: featuresRef.current.joinRallyUseDefaultTeam,
                autoTreatment: featuresRef.current.joinRallyAutoTreatment,
              });
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);

                if (runResult.task?.status === 'stopped') {
                  loopStopped = true;
                  pushLog(`⏹️ ${createResult.task.actionId} 已被停止`);
                  return;
                }

                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                // 根据结果确定 CD：
                //   未勾系统编队：成功 8 分钟，失败 2 分钟
                //   勾选系统编队：成功不 CD（立即下一轮），失败 1 分钟
                const useDefaultTeam = featuresRef.current.joinRallyUseDefaultTeam;
                const isSuccess = logs.some((l: string) => l.includes('→ success'));
                const isNoIdle = logs.some((l: string) => l.includes('→ no_idle_teams'));
                const isDistanceExceed = logs.some((l: string) => l.includes('→ distance_exceed'));
                if (isSuccess) {
                  cd = useDefaultTeam ? 0 : 480; // 系统编队不 CD；否则 8 分钟
                } else {
                  cd = useDefaultTeam ? 60 : 120; // 系统编队 1 分钟；否则 2 分钟
                }
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  const cdLabel = isSuccess ? (useDefaultTeam ? '无' : '8分钟') : (useDefaultTeam ? '1分钟' : '2分钟');
                  const targetLabel = (featuresRef.current.joinRallyTargetFort && featuresRef.current.joinRallyTargetLohar) ? '城寨/洛哈' : featuresRef.current.joinRallyTargetFort ? '城寨' : '洛哈';
                  pushLog(`${isSuccess ? '✅' : isNoIdle ? '⏸️' : isDistanceExceed ? '📍' : '⚠️'} 加入${targetLabel}集结 队伍${featuresRef.current.joinRallyTeam} ${isSuccess ? '成功' : isNoIdle ? '无空闲队伍' : isDistanceExceed ? '超出距离' : '无可用集结'}，CD ${cdLabel}`);
                  markRoundDone('join-rally', isSuccess);
                }
                // 该方案已实际执行过排序设置 → 记入集合，后续轮次与切回本方案时不再设置
                if (logs.some((l: string) => l.includes('设置按距离排序'))) {
                  sortAppliedProfiles.add(profileKey);
                }
              }
            } catch {} finally { releaseLock(); }
            if (isStopped()) break;
            // 双角色本轮只 join 一次：系统编队成功后原本 0 CD 会立即再抢锁，
            // 既可能重复加入，也会和随后要开集结的 rally 循环抢锁；给 60s 让路（切号会打断）
            if (cd <= 0 && resolveFortVisitMode() === 'dual') cd = 60;
            if (cd <= 0) {
              // 系统编队成功后不 CD，立即下一轮
              continue;
            }
            const cdJitter = cd * (0.85 + Math.random() * 0.3);
            pushLog(`🤝 加入集结完成，${cdJitter.toFixed(0)} 秒后下一轮`);
            const startWait = monotonicNow();
            const waitSeq = cooldownResetSeq;
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < cdJitter * 1000) {
              await sleep(1);
            }
          } else {
            // 短周期唤醒，便于切号/开关变化后快速响应
            const waitSeq = cooldownResetSeq;
            const startIdle = monotonicNow();
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startIdle) < 60000) {
              await sleep(1);
            }
          }
        }
      })();

      // 迷雾探索独立循环
      const exploreLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(8); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.autoExplore && !featuresRef.current.autoWorldChat) {
            if (!buildingOptions.includes('斥候营地')) {
              pushLog(`⚠️ 未标记斥候营地位置，跳过迷雾探索`);
              markRoundDone('explore');
            } else {
              if (!await acquireLock()) continue;
              if (offlineActive) { releaseLock(); await sleep(30); continue; }
              await ensureGameRunning();
              try {
                const createResult = await createTask(currentAccountId, 'com.rok.automation', 'explore', {});
                if (createResult.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const runResult = await api.tasks.run(createResult.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const logs = runResult.task?.logs ?? [];
                  const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                  if (hasExpiredLog) {
                    pushLog(`⛔ 许可证已到期，停止运行`);
                    loopStopped = true;
                    setExpiredMessage('激活码已到期，请重新激活');
                    refreshStatus();
                  } else {
                    pushLog(`🗺️ 迷雾探索 完成`);
                    markRoundDone('explore');
                  }
                }
              } catch {} finally { releaseLock(); }
            }
          }
          const exploreInterval = 45 + Math.random() * 15;
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < exploreInterval * 1000) {
            await sleep(1);
          }
        }
      })();

      // 山洞探索独立循环
      const caveLoop = (async () => {
        let first = true;
        // 循环开始前重置山洞探索状态
        try {
          await createTask(currentAccountId, 'com.rok.automation', 'reset-cave-explore')
            .then(r => { if (r.success) return api.tasks.run(r.task.id); });
        } catch {}
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.autoCaveExplore && !featuresRef.current.autoWorldChat) {
            if (!buildingOptions.includes('斥候营地')) {
              pushLog(`⚠️ 未标记斥候营地位置，跳过山洞探索`);
              markRoundDone('cave');
            } else {
              if (!await acquireLock()) continue;
              if (offlineActive) { releaseLock(); await sleep(30); continue; }
              await ensureGameRunning();
              try {
                const createResult = await createTask(currentAccountId, 'com.rok.automation', 'cave-explore');
                if (createResult.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const runResult = await api.tasks.run(createResult.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const logs = runResult.task?.logs ?? [];
                  const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                  if (hasExpiredLog) {
                    pushLog(`⛔ 许可证已到期，停止运行`);
                    loopStopped = true;
                    setExpiredMessage('激活码已到期，请重新激活');
                    refreshStatus();
                  } else {
                    pushLog(`🏔️ 山洞探索 完成`);
                    markRoundDone('cave');
                  }
                }
              } catch {} finally { releaseLock(); }
            }
          }
          const caveInterval = 120 * (0.85 + Math.random() * 0.3);
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < caveInterval * 1000) {
            await sleep(1);
          }
        }
      })();

      const shareGemLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }

          if (featuresRef.current.gemGatherEnabled && featuresRef.current.shareGemEnabled && !isFeatureLocked('shareGem') && !featuresRef.current.autoWorldChat) {
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            try {
              const shareFeatures = featuresRef.current;
              const comboGemActive = isComboGemActive(shareFeatures, isFeatureLocked('autoSwitchAccount'));
              const memShared = getSharedGemCoords(currentAccountId);
              if (memShared.length > 0) pushLog(`💎 携带已分享坐标 ${memShared.length} 个`);
              const stopCond = shareFeatures.shareGemStopCondition === 'spiral'
                ? 'count5'
                : (shareFeatures.shareGemStopCondition ?? 'count5');
              const targetCount = stopCond === 'count10' ? 10
                : stopCond === 'count15' ? 15
                : stopCond === 'count100' ? 100
                : 5;
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'share-gem', {
                accountId: currentAccountId,
                poolAccountId: comboGemActive ? COMBO_GEM_POOL_ACCOUNT_ID : currentAccountId,
                startX: shareFeatures.gemGatherHomeX ?? 0,
                startY: shareFeatures.gemGatherHomeY ?? 0,
                recordedCoords: memShared,
                searchWeights: { spiral: 100, reverseSpiral: 0, randomWalk: 0, snake: 0 },
                targetCount,
              });
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs = runResult.task?.logs ?? [];
                const addedShared = recordSharedGemCoordsFromLogs(currentAccountId, logs);
                if (addedShared > 0) pushLog(`💎 分享记忆新增 ${addedShared} 个（共 ${getSharedGemCoords(currentAccountId).length}）`);
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  pushLog(`💎 分享宝石矿 完成`);
                  markRoundDone('share-gem');
                }
              }
            } catch {} finally { releaseLock(); }
          }

          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          const shareGemCd = 60_000 + Math.floor(Math.random() * 60_000); // 60~120s
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < shareGemCd) {
            await sleep(1);
          }
        }
      })();

      // 丝绸之路独占循环 — 开关开启即连续轮询，唯一停止条件是用户停止/切号。
      // 8s 节奏由 action 内部等待决定，这里只留 1s 缓冲，不叠加额外 CD。
      const silkRoadLoop = (async () => {
        // "队伍已在前往出发点"的时间窗：出征后 90s 内视为在途，不重复出征；
        // 时间窗自愈（切号/出征失败后不会永久卡在 wait）。
        let goingToStartUntil = 0;
        while (!isStopped()) {
          const f = featuresRef.current;
          if (!f.silkRoadEnabled || f.autoWorldChat) { await sleep(5); continue; }
          if (offlineActive) { await sleep(30); continue; }

          if (!await acquireLock()) continue;
          if (offlineActive) { releaseLock(); await sleep(30); continue; }
          await ensureGameRunning();
          try {
            const going = monotonicNow() < goingToStartUntil;
            const createResult = await createTask(currentAccountId, 'com.rok.automation', 'silk-road-check', {
              startX: f.silkRoadStartX ?? 0,
              startY: f.silkRoadStartY ?? 0,
              goingToStart: going,
            });
            if (createResult.success) {
              runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const runResult = await api.tasks.run(createResult.task.id);
              runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const logs = runResult.task?.logs ?? [];
              const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
              if (hasExpiredLog) {
                pushLog(`⛔ 许可证已到期，停止运行`);
                loopStopped = true;
                setExpiredMessage('激活码已到期，请重新激活');
                refreshStatus();
              } else {
                const line = logs.find((l: string) => l.includes('[SILK-ROAD]'));
                const m = line?.match(/activity=(open|closed) marched=(true|false)/);
                if (m) {
                  if (m[1] === 'open') goingToStartUntil = 0;            // 跟车成功，在途状态作废
                  else if (m[2] === 'true') goingToStartUntil = monotonicNow() + 90_000;
                }
              }
            }
          } catch {} finally { releaseLock(); }

          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < 1000) {
            await sleep(1);
          }
        }
      })();

      // 攻击检测独立循环 — 5s 一次，不抢锁；命中后抬旗抢占其它循环，再执行开盾
      const attackLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(5); continue; }
          if (offlineActive) { await sleep(30); continue; }
          const f = featuresRef.current;
          // 攻击检测（总闸）或受攻击召回任一开启时都需要跑检测循环
          if (!f.attackDetectEnabled && !f.recallTroopsEnabled) { await sleep(5); continue; }

          // [1] 纯检测：不抢锁，直接跑 check-attack
          let attacked = false;
          try {
            const cr = await createTask(currentAccountId, 'com.rok.automation', 'check-attack');
            if (cr.success) {
              const rr = await api.tasks.run(cr.task.id);
              const logs = rr.task?.logs ?? [];
              attacked = logs.some((l: string) => l.includes('[CHECK-ATTACK] attacked=true'));
            }
          } catch {}

          if (!attacked) { await sleep(5); continue; }

          pushLog(`⚠️ 检测到被攻击`);

          // 召回队伍：召回成功即写入采集暂停期（优先级低于开盾，见下）
          const runRecall = async () => {
            pushLog(`⚔️ 检测到被攻击，召回所有队伍`);
            attackPreempt = true;
            try {
              if (!await acquireLockForAttack()) return false;
              try {
                await ensureGameRunning();
                const crR = await createTask(currentAccountId, 'com.rok.automation', 'recall-all-troops');
                if (crR.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, crR.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const rrR = await api.tasks.run(crR.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== crR.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  const logsR = rrR.task?.logs ?? [];
                  const hasExpiredLogR = logsR.some((l: string) => l.includes('许可证已过期'));
                  if (hasExpiredLogR) {
                    pushLog(`⛔ 许可证已到期，停止运行`);
                    loopStopped = true;
                    setExpiredMessage('激活码已到期，请重新激活');
                    refreshStatus();
                  } else {
                    const recallDone = logsR.some((l: string) =>
                      l.includes('召回所有队伍: recalled') || l.includes('召回所有队伍: no_teams'));
                    if (recallDone) {
                      setGatherPause(f.attackRecallPauseMinutes, currentAccountId);
                      pushLog(`⏸️ 采集暂停 ${f.attackRecallPauseMinutes} 分钟`);
                    }
                  }
                }
              } finally {
                releaseLock();
              }
            } catch (e: any) {
              pushLog(`⚠️ 召回队伍失败: ${e.message || e}`);
            } finally {
              attackPreempt = false;
            }
            return true;
          };

          // 未启用自动开盾：只召回，间隔加长避免刷屏
          if (!f.autoShieldEnabled) {
            if (f.recallTroopsEnabled) await runRecall();
            await sleep(30);
            continue;
          }

          // 两者都勾选时优先开盾，开盾完成后再召回
          attackPreempt = true;
          let shieldDone = false;
          try {
            if (!await acquireLockForAttack()) break;
            try {
              await ensureGameRunning();
              const cr2 = await createTask(currentAccountId, 'com.rok.automation', 'auto-shield');
              if (cr2.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, cr2.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const rr2 = await api.tasks.run(cr2.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== cr2.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs2 = rr2.task?.logs ?? [];
                const hasExpiredLog = logs2.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  shieldDone = true;
                  pushLog(`🛡️ 自动开盾 完成`);
                }
              }
            } catch (e: any) {
              pushLog(`⚠️ 自动开盾失败: ${e.message || e}`);
            } finally {
              releaseLock();
            }
          } finally {
            attackPreempt = false;
          }

          // 开盾后仍执行召回（若开启），再进入 2h 静默
          if (f.recallTroopsEnabled) {
            const recalled = await runRecall();
            if (!recalled) break;
          }

          if (shieldDone) {
            // 2h 静默期可被切号打断：新账号可能也被打，应立即重新检测
            const shieldStartWait = monotonicNow();
            const shieldWaitSeq = cooldownResetSeq;
            while (!isStopped() && cooldownResetSeq === shieldWaitSeq && (monotonicNow() - shieldStartWait) < 2 * 60 * 60 * 1000) {
              await sleep(1);
            }
            continue;
          }

          // 开盾后拉长间隔避免连触发
          await sleep(30);
        }
      })();

      // 生产装备材料独立循环（每 2~4 小时随机）
      const produceMaterialLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (!featuresRef.current.produceMaterialEnabled || featuresRef.current.autoWorldChat) {
            await sleep(30);
            continue;
          }
          if (!buildingOptions.includes('铁匠铺')) {
            pushLog(`⚠️ 未标记铁匠铺位置，跳过生产装备材料`);
            markRoundDone('produce-material');
          } else {
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'produce-equip-material', { material: featuresRef.current.produceMaterialType });
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs = runResult.task?.logs ?? [];
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  pushLog(`⚒️ 生产装备材料 完成`);
                  markRoundDone('produce-material');
                }
              }
            } catch {} finally { releaseLock(); }
          }
          // 已尝试执行本轮，等 2~4 小时随机再触发下一次
          const intervalSec = (2 + Math.random() * 2) * 3600;
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < intervalSec * 1000) {
            await sleep(1);
          }
        }
      })();

      // 领取联盟领土收益独立循环 —— 每 4 小时执行一次
      const allianceTerritoryLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (!featuresRef.current.claimAllianceTerritoryEnabled || featuresRef.current.autoWorldChat) {
            await sleep(30);
            continue;
          }
          if (!await acquireLock()) continue;
          if (offlineActive) { releaseLock(); await sleep(30); continue; }
          await ensureGameRunning();
          try {
            const createResult = await createTask(currentAccountId, 'com.rok.automation', 'claim-alliance-territory');
            if (createResult.success) {
              runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const runResult = await api.tasks.run(createResult.task.id);
              runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const logs = runResult.task?.logs ?? [];
              const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
              if (hasExpiredLog) {
                pushLog(`⛔ 许可证已到期，停止运行`);
                loopStopped = true;
                setExpiredMessage('激活码已到期，请重新激活');
                refreshStatus();
              } else {
                pushLog(`🚩 领取联盟领土收益 完成`);
                markRoundDone('alliance-territory');
              }
            }
          } catch {} finally { releaseLock(); }
          // 已尝试执行本轮，等 4 小时（±15% 抖动）再触发下一次
          const intervalSec = 4 * 3600 * (0.85 + Math.random() * 0.3);
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < intervalSec * 1000) {
            await sleep(1);
          }
        }
      })();

      // 领取酒馆宝箱独立循环 — 开到宝箱 5-6 分钟后再查，一个没开到 2 小时后再查
      const tavernChestLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (featuresRef.current.claimTavernChestEnabled && !featuresRef.current.autoWorldChat) {
            if (!buildingOptions.includes('酒馆')) {
              pushLog(`⚠️ 未标记酒馆位置，跳过领取酒馆宝箱`);
              markRoundDone('tavern-chest');
              const startIdle0 = monotonicNow();
              const waitSeq0 = cooldownResetSeq;
              while (!isStopped() && cooldownResetSeq === waitSeq0 && (monotonicNow() - startIdle0) < 3600_000) {
                await sleep(1000);
              }
              continue;
            }
            if (isStopped()) break;
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            let cd = 120; // 其它失败：2 分钟短 CD
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'claim-tavern-chest', {});
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);

                if (runResult.task?.status === 'stopped') {
                  loopStopped = true;
                  pushLog(`⏹️ claim-tavern-chest 已被停止`);
                  return;
                }

                const logs = runResult.task?.logs ?? [];
                if (logs.some((l: string) => l.includes('许可证已过期'))) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  const isSuccess = logs.some((l: string) => l.includes('领取酒馆宝箱 → success'));
                  const isNoChest = logs.some((l: string) => l.includes('领取酒馆宝箱 → no_chest'));
                  if (isSuccess) {
                    cd = 330;      // 5.5 分钟，抖动后 ≈5-6 分钟
                  } else if (isNoChest) {
                    cd = 7200;     // 白银宝箱领完，2 小时后再查
                  }
                  const label = isSuccess ? '开到宝箱' : isNoChest ? '暂无宝箱' : '未成功';
                  pushLog(`🍺 领取酒馆宝箱 ${label}，CD ${isSuccess ? '5.5分钟' : isNoChest ? '2小时' : '2分钟'}`);
                  markRoundDone('tavern-chest', isSuccess);
                }
              }
            } catch {} finally { releaseLock(); }
            if (isStopped()) break;
            const cdJitter = cd * (0.85 + Math.random() * 0.3);
            pushLog(`🍺 酒馆宝箱完成，${cdJitter.toFixed(0)} 秒后下一轮`);
            const startWait = monotonicNow();
            const waitSeq = cooldownResetSeq;
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < cdJitter * 1000) {
              await sleep(1);
            }
          } else {
            // 未开启：短周期唤醒，便于切号/开关变化后快速响应
            const waitSeq = cooldownResetSeq;
            const startIdle = monotonicNow();
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startIdle) < 60000) {
              await sleep(1);
            }
          }
        }
      })();

      // 驿站购买独立循环 — 每 1 小时
      const stationBuyLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          const f = featuresRef.current;
          const anyRow = f.stationBuyRow1 || f.stationBuyRow2 || f.stationBuyRow3 || f.stationBuyRow4;
          if (f.stationBuyEnabled && anyRow && !f.autoWorldChat) {
            if (isStopped()) break;
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            try {
              const createResult = await createTask(currentAccountId, 'com.rok.automation', 'buy-station-goods', {
                rows: { row1: f.stationBuyRow1, row2: f.stationBuyRow2, row3: f.stationBuyRow3, row4: f.stationBuyRow4 },
              });
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);

                if (runResult.task?.status === 'stopped') {
                  loopStopped = true;
                  pushLog(`⏹️ buy-station-goods 已被停止`);
                  return;
                }

                const logs = runResult.task?.logs ?? [];
                if (logs.some((l: string) => l.includes('许可证已过期'))) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  const isSuccess = logs.some((l: string) => l.includes('驿站购买 → success'));
                  pushLog(`🛒 驿站购买 ${isSuccess ? '完成' : '未完成'}`);
                  markRoundDone('station-buy', isSuccess);
                }
              }
            } catch {} finally { releaseLock(); }
            if (isStopped()) break;
            const cd = 3600 * (0.85 + Math.random() * 0.3);
            pushLog(`🛒 驿站购买本轮结束，${cd.toFixed(0)} 秒后下一轮`);
            const startWait = monotonicNow();
            const waitSeq = cooldownResetSeq;
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < cd * 1000) {
              await sleep(1);
            }
          } else {
            // 未开启或未勾选任何排：短周期唤醒，便于切号/开关变化后快速响应
            const waitSeq = cooldownResetSeq;
            const startIdle = monotonicNow();
            while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startIdle) < 60000) {
              await sleep(1);
            }
          }
        }
      })();

      // 联盟科技捐献独立循环 —— 每 4 小时执行一次
      const allianceTechLoop = (async () => {
        let first = true;
        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }
          if (!featuresRef.current.donateAllianceTechEnabled || featuresRef.current.autoWorldChat) {
            await sleep(30); continue;
          }
          if (isAllianceTechBlockedToday()) {
            // 启动当天还没跨过 0 点，跳过；进入下一个 4 小时等待后再判定
            await sleep(30); continue;
          }
          if (!await acquireLock()) continue;
          if (offlineActive) { releaseLock(); await sleep(30); continue; }
          await ensureGameRunning();
          try {
            const createResult = await createTask(currentAccountId, 'com.rok.automation', 'donate-alliance-tech');
            if (createResult.success) {
              runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const runResult = await api.tasks.run(createResult.task.id);
              runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const logs = runResult.task?.logs ?? [];
              const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
              if (hasExpiredLog) {
                pushLog(`⛔ 许可证已到期，停止运行`);
                loopStopped = true;
                setExpiredMessage('激活码已到期，请重新激活');
                refreshStatus();
              } else {
                pushLog(`🔬 联盟科技捐献 完成`);
                markRoundDone('alliance-tech');
              }
            }
          } catch {} finally { releaseLock(); }

          const intervalSec = 4 * 3600 * (0.85 + Math.random() * 0.3); // 3.4~4.6 小时
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < intervalSec * 1000) {
            await sleep(1);
          }
        }
      })();

      // 联盟资源援助独立循环 —— 开启即执行，运完（哨兵日志出现）自动关闭开关
      const resourceAidLoop = (async () => {
        while (!isStopped()) {
          if (offlineActive) { await sleep(30); continue; }
          if (!featuresRef.current.resourceAidEnabled || featuresRef.current.autoWorldChat) {
            await sleep(30); continue;
          }
          if (!await acquireLock()) continue;
          if (offlineActive) { releaseLock(); await sleep(30); continue; }
          await ensureGameRunning();
          try {
            const createResult = await createTask(currentAccountId, 'com.rok.automation', 'aid-alliance-resources');
            if (createResult.success) {
              runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const runResult = await api.tasks.run(createResult.task.id);
              runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
              setRunningTaskIds([...runningTaskIdsRef.current]);
              const logs = runResult.task?.logs ?? [];
              const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
              if (hasExpiredLog) {
                pushLog(`⛔ 许可证已到期，停止运行`);
                loopStopped = true;
                setExpiredMessage('激活码已到期，请重新激活');
                refreshStatus();
              } else {
                // 完成哨兵：正常运完打出「=== 资源援助完成 ===」；无可运资源时打出「没有需要运输的资源」，
                // 两者都视为本任务完成，运完即停（CD 等效无限大）
                const done = logs.some((l: string) => l.includes('=== 资源援助完成 ===')) ||
                  logs.some((l: string) => l.includes('没有需要运输的资源'));
                if (done) {
                  pushLog(`🤝 资源援助 完成，自动关闭开关`);
                  setFeatures((prev: typeof features) => ({ ...prev, resourceAidEnabled: false }));
                  markRoundDone('resource-aid');
                }
              }
            }
          } catch {} finally { releaseLock(); }
          if (isStopped()) break;
          // 无论是否完成都让出宏任务再回门控：完成分支 setFeatures 是裸 useState setter，
          // featuresRef.current 要等渲染后才刷新（约 479 行）；若同步回到门控会读到
          // resourceAidEnabled 仍为 true，确定性冗余重跑一次（资源未运完时会双重运输）。
          // sleep(30) 期间 React 完成调度渲染，门控复查即见到开关已关，走 idle 分支。
          await sleep(30);
        }
      })();

      // ── 诊断：per-round 模式下检测"等待中的 action 集合"长时间无变化 ──
      // 用于暴露"配置开着但运行时被门控挡住"导致 per-round 永久停滞这类问题
      // （本仓库已犯 donateAfterMidnight、打野 finite loopCount 两例）。只打日志提醒，
      // 不强切号——强切会掩盖真实原因、且可能造成用户意料外的行为。
      const stallDiagLoop = (async () => {
        let lastMissingKey = '';          // 上一次"缺失集合"的稳定 key（排序后拼接）
        let lastChangeAt = monotonicNow(); // 该集合最后一次发生变化的时间
        let warnedFor = '';               // 已告警过的集合，避免重复刷屏
        while (!isStopped()) {
          await sleep(60 * 1000);
          if (isStopped()) break;
          const feat = featuresRef.current;
          if (!feat.autoSwitchAccount || isFeatureLocked('autoSwitchAccount') || feat.switchMode !== 'per-round') continue;
          const expected = computeExpectedActions();
          const missing = [...expected].filter(s => !roundActionsDone.has(s));
          // 本轮已集齐（即将切号）或本轮无期待动作（喊话模式等）→ 重置诊断状态
          if (expected.size === 0 || missing.length === 0) {
            lastMissingKey = '';
            lastChangeAt = monotonicNow();
            warnedFor = '';
            continue;
          }
          const key = missing.slice().sort().join(',');
          if (key !== lastMissingKey) {
            lastMissingKey = key;
            lastChangeAt = monotonicNow();
            warnedFor = '';
            continue;
          }
          const stuckSec = Math.floor((monotonicNow() - lastChangeAt) / 1000);
          // 同一批缺失集合持续超过 15 分钟无任何完成动作，点名告警一次，之后静默
          if (stuckSec >= 15 * 60 && warnedFor !== key) {
            warnedFor = key;
            pushLog(`⚠️ 诊断：per-round 已连续等待 [${missing.join(',')}] 约 ${Math.floor(stuckSec / 60)} 分钟无变化。这通常是某功能"配置开着但运行时被门控挡住"（如勾了"0点之后捐献"当天永不出手），请检查对应 action 的门控条件`);
          }
        }
      })();

      // 下线监控独立循环 — 每 30s 检查一次，边沿触发 kill / launch
      const offlineLoop = (async () => {
        while (!isStopped()) {
          const f = featuresRef.current;
          const now = new Date();
          const minuteOfDay = now.getHours() * 60 + now.getMinutes();
          const nightStartMinute = NIGHT_START_MINUTE + nightStartOffsetMinutes;
          const nightEndMinute = NIGHT_END_MINUTE + nightEndOffsetMinutes;
          const inNightWindow = f.nightMode && minuteOfDay >= nightStartMinute && minuteOfDay < nightEndMinute;
          const inGemRest = moduleGemRestActive;
          const shouldOffline = inNightWindow || inGemRest;

          if (shouldOffline && !lastOfflineState) {
            pushLog(`🌙 进入下线状态（${inNightWindow ? '夜间' : '宝石休息'}）`);
            if (await acquireLock()) {
              offlineActive = true;
              lastOfflineState = true;
              try {
                const r = await createTask(currentAccountId, 'com.rok.automation', 'kill-game');
                if (r.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, r.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  await api.tasks.run(r.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== r.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                }
              } catch {} finally { releaseLock(); }
            }
          } else if (!shouldOffline && lastOfflineState) {
            pushLog(`☀️ 恢复上线状态`);
            if (await acquireLock()) {
              try {
                const r = await createTask(currentAccountId, 'com.rok.automation', 'launch-game');
                if (r.success) {
                  runningTaskIdsRef.current = [...runningTaskIdsRef.current, r.task.id];
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                  await api.tasks.run(r.task.id);
                  runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== r.task.id);
                  setRunningTaskIds([...runningTaskIdsRef.current]);
                }
              } catch {} finally { releaseLock(); }
              offlineActive = false;
              lastOfflineState = false;
              // 游戏重启后界面已变化，强制主循环重新检查底部菜单栏
              bottomBarChecked = false;
              // 上线等价于重新点开始运行：通知各子循环重置状态、从头开始
              relaunchRequested = true;
            }
          }

          // 等 30s 再检查（中途循环停止可立即退出）
          const startWait = monotonicNow();
          while (!isStopped() && (monotonicNow() - startWait) < 30000) {
            await sleep(1);
          }
        }
      })();

      // 宝石采集独立循环（普通+专注共用 active/rest 轮替）
      // 注意：初始数/已采数一律经 gemStatusStore 读写，不持闭包基准——
      // 切号重置会把 initialCount 清空，读 store 才能在新账号上重新 readCount。
      (async () => {
        let first = true;

        const readCount = async (): Promise<number | null> => {
          try {
            const res = await createTask(currentAccountId, 'com.rok.automation', 'read-gem-count');
            if (!res.success) { console.error('[readCount] create failed', res); return null; }
            const run = await api.tasks.run(res.task.id);
            const logs = run.task?.logs ?? [];
            const line = logs.find((l: string) => /\[GEM-COUNT\]\s+\d+/.test(l));
            if (!line) return null;
            const m = line.match(/\[GEM-COUNT\]\s+(\d+)/);
            return m ? parseInt(m[1], 10) : null;
          } catch (e) { console.error('[readCount] error:', e); return null; }
        };

        while (!isStopped()) {
          if (first) { first = false; await sleep(10); continue; }
          if (offlineActive) { await sleep(30); continue; }

          // 本轮的 profile 键：循环跨切号长驻，必须每轮新鲜取（与 featuresRef.current 同理）
          const gemProfile = activeConfigNameRef.current;

          // ── 上线重置（launch-game 后等价于重新开始运行）──
          // 只中断当前 active/rest 阶段从头开始，保留已采集计数与初始基准
          if (relaunchRequested) {
            relaunchRequested = false;
            moduleGemRestActive = false;
            setGemStatus(gemProfile, { restCountdown: '' });
            pushLog(`🔄 游戏重新上线，宝石采集从头开始`);
            continue;
          }

          const f = featuresRef.current;
          if (!f.gemGatherEnabled || isFeatureLocked('gemGather') || f.gemGatherTeams.length === 0 || f.autoWorldChat) {
            await sleep(30); continue;
          }
          // 受攻击召回后的暂停期：拦截新的采集轮次
          if (isGatherPaused(currentAccountId)) { await sleep(30); continue; }
          // 勾了「分享宝石矿(小号用)」时，本卡片只走 shareGemLoop，不执行采集
          if (f.shareGemEnabled && !isFeatureLocked('shareGem')) {
            await sleep(30); continue;
          }

          // ── 读取初始宝石数（首次进入或被切号 reset 后）──
          if (getGemStatus(gemProfile).initialCount === null) {
            const count = await readCount();
            if (count !== null) {
              setGemStatus(gemProfile, { initialCount: count, collectedCount: 0 });
            }
          }

          const activeHours = Number(f.gemGatherActiveHours) || 3;
          const restHours = Number(f.gemGatherRestHours) || 1;
          const mode = f.gemGatherMode;
          const p = Math.min(1, Math.max(0, Number(f.gemGatherMixRatio) || 0));
          // 混合模式：首轮驻扎概率 min(1, 2p)；驻扎后 -0.2(1-p)、普通后 +0.4p；clamp [0, 1]
          let focusRatio = mode === 'focus' ? 1 : mode === 'normal' ? 0 : Math.min(1, 2 * p);

          // ── active 阶段 ──
          const activeEnd = monotonicNow() + activeHours * 3600 * 1000;
          setGemStatus(gemProfile, { restCountdown: '' });
          const startLabel = mode === 'mixed'
            ? `混合采集开始，首轮驻扎`
            : `${mode === 'focus' ? '驻扎' : '普通'}采集开始`;
          pushLog(`💎 ${startLabel}，持续 ${activeHours}h`);

          while (!isStopped() && !relaunchRequested && monotonicNow() < activeEnd) {
            if (offlineActive) { await sleep(30); continue; }
            // 每轮重新读 features，防止切号后仍按旧账号配置执行
            const fNow = featuresRef.current;
            if (!fNow.gemGatherEnabled || isFeatureLocked('gemGather') || fNow.gemGatherTeams.length === 0 || fNow.autoWorldChat) {
              break; // 回外层，由 1762 guard 决定 sleep 或退出
            }
            if (fNow.shareGemEnabled && !isFeatureLocked('shareGem')) {
              break; // 切到分享账号，让 shareGemLoop 接管
            }
            if (!await acquireLock()) continue;
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            await ensureGameRunning();
            const useShared = fNow.gemGatherSharedOnly && !isFeatureLocked('gemGather');
            const isFocus = !useShared && Math.random() < focusRatio;
            const actionId = useShared ? 'gather-shared-gem' : (isFocus ? 'gem-gather-focus' : 'gem-gather');
            const intervalSec = useShared ? 60 : (isFocus ? 60 : 300);
            // 更新下一轮概率（仅混合模式，非分享模式时）：驻扎 -0.2(1-p)、普通 +0.4p，clamp [0, 1]
            if (!useShared && mode === 'mixed') {
              focusRatio = Math.min(1, Math.max(0, focusRatio + (isFocus ? -0.2 * (1 - p) : 0.4 * p)));
              pushLog(`💎 下一轮驻扎概率 ${Math.round(focusRatio * 100)}%`);
            }
            try {
              // 采集前先读一次宝石数，更新已采集计数
              const current = await readCount();
              const initialCount = getGemStatus(gemProfile).initialCount;
              if (current !== null && initialCount !== null) {
                setGemStatus(gemProfile, { collectedCount: Math.max(0, current - initialCount) });
                pushLog(`💎 已采集: ${getGemStatus(gemProfile).collectedCount} 颗`);
              }

              pushLog(`💎 [DEBUG] maxDistance=${fNow.gemGatherMaxDistance}`);
              const memCoords = getFreshGemCoords(currentAccountId);
              if (memCoords.length > 0) pushLog(`💎 携带跨轮记忆坐标 ${memCoords.length} 个`);
              const comboGemActive = isComboGemActive(fNow, isFeatureLocked('autoSwitchAccount'));
              const gemParams = useShared
                ? { teams: fNow.gemGatherTeams, teamPage: fNow.gemGatherTeamPage, homeX: fNow.gemGatherHomeX, homeY: fNow.gemGatherHomeY, accountId: currentAccountId, avatarProfile: activeConfigNameRef.current,
                    poolAccountId: comboGemActive ? COMBO_GEM_POOL_ACCOUNT_ID : currentAccountId }
                : { teams: fNow.gemGatherTeams, teamPage: fNow.gemGatherTeamPage, searchWeights: fNow.gemSearchWeights, maxDistance: fNow.gemGatherMaxDistance, extraSwipePauseSec: fNow.gemGatherExtraSwipePauseSec ?? 0, collectedCoords: memCoords, humanSwipe: fNow.gemGatherHumanSwipe ?? true };
              const createResult = await createTask(currentAccountId, 'com.rok.automation', actionId, gemParams);
              if (createResult.success) {
                runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const runResult = await api.tasks.run(createResult.task.id);
                runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
                setRunningTaskIds([...runningTaskIdsRef.current]);
                const logs = runResult.task?.logs ?? [];
                if (!useShared) {
                  const added = recordGemCoordsFromLogs(currentAccountId, logs);
                  if (added > 0) pushLog(`💎 记忆新增 ${added} 个坐标（共 ${getFreshGemCoords(currentAccountId).length}）`);
                }
                const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
                if (hasExpiredLog) {
                  pushLog(`⛔ 许可证已到期，停止运行`);
                  loopStopped = true;
                  setExpiredMessage('激活码已到期，请重新激活');
                  refreshStatus();
                } else {
                  if (useShared) {
                    const isEmpty = logs.some((l: string) => l.includes('采集分享矿:') && l.includes('→ empty'));
                    pushLog(isEmpty ? `💎 分享矿池空，本轮跳过` : `💎 采集分享矿完成`);
                    // 从日志解析 pool 数量，供 combo-gem 切号判断
                    let poolSize: number | undefined;
                    for (const l of logs as string[]) {
                      const m = l.match(/采集分享矿:.*pool=(\d+)/);
                      if (m) { poolSize = parseInt(m[1], 10); break; }
                    }
                    markRoundDone('gem', false, { poolSize });
                  } else {
                    pushLog(`💎 宝石采集(${isFocus ? '驻扎' : '普通'})完成`);
                    markRoundDone('gem');
                  }
                }
              }
            } catch {} finally { releaseLock(); }

            if (isStopped()) break;
            if (monotonicNow() >= activeEnd) break;
            const wait = intervalSec * (0.85 + Math.random() * 0.3);
            const startWait = monotonicNow();
            while (!isStopped() && (monotonicNow() - startWait) < wait * 1000 && monotonicNow() < activeEnd) {
              await sleep(1);
            }
          }
          if (isStopped()) break;
          // 上线重置请求：跳过 rest，回到外层 while 顶部重置状态、重新开始采集
          if (relaunchRequested) continue;

          // ── rest 阶段（普通+专注共用，触发下线）──
          const restDurationMs = restHours * 3600 * 1000;
          const restEnd = monotonicNow() + restDurationMs;
          const restEndWall = Date.now() + restDurationMs;
          moduleGemRestActive = true;
          pushLog(`💤 宝石采集休息 ${restHours}h，${new Date(restEndWall).toLocaleTimeString()} 恢复`);
          while (!isStopped() && !relaunchRequested && monotonicNow() < restEnd) {
            const remaining = Math.max(0, restEnd - monotonicNow());
            const h = Math.floor(remaining / 3600000);
            const m = Math.floor((remaining % 3600000) / 60000);
            const s = Math.floor((remaining % 60000) / 1000);
            setGemStatus(gemProfile, { restCountdown: `${h}h ${m}m ${s}s` });
            await sleep(1);
          }
          setGemStatus(gemProfile, { restCountdown: '' });
          moduleGemRestActive = false;
        }
      })();

      // 山洞探索 — 独立模式，与其他 action 互斥
      // 主循环"有活"判定：必须每轮通过 featuresRef.current 读取，切号后按新账号配置重评估。
      // 注意：无活时必须"空转跳过"而不是退出 while —— 退出会让主循环彻底死掉，
      // 之后轮换回有活的账号时 markRoundDone('main') 再也不会触发，per-round 永久卡在等待 [main]。
      const hasMainWork = (): boolean =>
        featuresRef.current.autoWorldChat || featuresRef.current.upgradeBuildings || featuresRef.current.autoResearch || featuresRef.current.trainTroops;
      if (!hasMainWork()) {
        pushLog(`ℹ️ 未启用建筑/科技/训练，主循环待命（切号到有活账号后自动开工）`);
      }
      while (!isStopped()) {
        if (!hasMainWork()) { await sleep(30); continue; }
        round++;
        pushLog(`🔄 第${round}轮`);
        saveLoopState(currentAccountId);


        const handleLicenseExpired = () => {
          pushLog(`⛔ 许可证已到期，停止运行`);
          loopStopped = true;
          setExpiredMessage('激活码已到期，请重新激活');
          refreshStatus();
        };

        const runTask = async (actionId: string, config?: Record<string, any>): Promise<string[]> => {
          if (isStopped()) return [];
          try {
            const createResult = await createTask(currentAccountId, 'com.rok.automation', actionId, config);
            if (createResult.success) {
              runningTaskIdsRef.current = [...runningTaskIdsRef.current, createResult.task.id];
              setRunningTaskIds([...runningTaskIdsRef.current]);

              // 执行期间每 2s 轮询该任务日志，按已显示行数做游标增量追加，
              // 让首页底部面板实时滚动（POST /run 会阻塞到任务结束才返回全部日志）。
              const taskId = createResult.task.id;
              let displayedLogCount = 0;
              const pollLogs = async () => {
                try {
                  const res = await api.tasks.get(taskId);
                  const allLogs = res.task?.logs ?? [];
                  if (allLogs.length > displayedLogCount) {
                    appendLogLines(allLogs.slice(displayedLogCount));
                    displayedLogCount = allLogs.length;
                  }
                } catch { /* 单次轮询失败忽略，下轮继续 */ }
              };
              const logPollTimer = setInterval(pollLogs, 2000);

              let runResult;
              try {
                runResult = await api.tasks.run(taskId);
              } finally {
                clearInterval(logPollTimer);
              }
              // 任务结束：最后再拉一次补齐轮询间隔内漏掉的日志。
              await pollLogs();

              runningTaskIdsRef.current = runningTaskIdsRef.current.filter(id => id !== createResult.task.id);
              setRunningTaskIds([...runningTaskIdsRef.current]);

              // 任务在排队等锁期间被停止
              if (runResult.task?.status === 'stopped') {
                loopStopped = true;
                pushLog(`⏹️ ${createResult.task.actionId} 已被停止`);
                return runResult.task?.logs ?? [];
              }

              const logs = runResult.task?.logs ?? [];

              const hasExpiredLog = logs.some((l: string) => l.includes('许可证已过期'));
              const hasExpiredError = runResult.task?.error && /license.*expir|许可证.*过/i.test(runResult.task.error);
              if (hasExpiredLog || hasExpiredError) {
                handleLicenseExpired();
                return logs;
              }

              pushLog(`✅ ${createResult.task.actionId} 完成`);
              saveLoopState(currentAccountId);
              return logs;
            }
          } catch (e: any) {
            const isLicenseExpired =
              e?.data?.error === 'LICENSE_EXPIRED' ||
              e?.status === 403 ||
              (e?.message && /license.*expir|许可证.*过/i.test(e.message));
            if (isLicenseExpired) {
              handleLicenseExpired();
              return [];
            }
            pushLog(`❌ 执行失败: ${e}`);
          }
          return [];
        };

        const parseOcrResult = (logs: string[]): { build1: number | null; build2: number | null; train_bingying: number | null; train_majiu: number | null; train_bachang: number | null; train_gongcheng: number | null; research: number | null; build1Building: string | null; build2Building: string | null } => {
          const line = logs.find((l: string) => l.includes('[OCR-RESULT]'));
          const empty = { build1: null, build2: null, train_bingying: null, train_majiu: null, train_bachang: null, train_gongcheng: null, research: null, build1Building: null, build2Building: null };
          if (!line) return empty;
          const match = line.match(/build1=(-?\d+|null)\s+build2=(-?\d+|null)\s+train_bingying=(-?\d+|null)\s+train_majiu=(-?\d+|null)\s+train_bachang=(-?\d+|null)\s+train_gongcheng=(-?\d+|null)\s+research=(-?\d+|null)\s+build1Building=(\S+)\s+build2Building=(\S+)/);
          if (!match) return empty;
          const parse = (s: string) => s === 'null' ? null : parseInt(s, 10);
          const parseName = (s: string) => s === 'null' ? null : s;
          return { build1: parse(match[1]), build2: parse(match[2]), train_bingying: parse(match[3]), train_majiu: parse(match[4]), train_bachang: parse(match[5]), train_gongcheng: parse(match[6]), research: parse(match[7]), build1Building: parseName(match[8]), build2Building: parseName(match[9]) };
        };

        if (offlineActive) { await sleep(30); continue; }

        if (!bottomBarChecked) {
          if (await acquireLock()) {
            if (offlineActive) { releaseLock(); await sleep(30); continue; }
            try { await runTask('ensure-bottom-bar'); bottomBarChecked = true; }
            finally { releaseLock(); }
          }
        }

        // 喊话模式：与其他任务互斥，只执行世界喊话
        if (featuresRef.current.autoWorldChat) {
          const messages = (featuresRef.current.worldChatMessages || []).filter((m: string) => m.trim());
          if (messages.length === 0) {
            pushLog(`⚠️ 未填写喊话内容，跳过`);
            loopStopped = true;
            break;
          }

          while (!isStopped() && featuresRef.current.autoWorldChat) {
            // 一轮：依次发送所有消息，每条间隔 15s
            for (let i = 0; i < messages.length && !isStopped(); i++) {
              // 第一条不等，后续等 15s
              if (i > 0) {
                pushLog(`📢 下一条消息 15 秒后`);
                await sleep(15);
              }

              if (isStopped()) break;

              if (await acquireLock()) {
                try { if (!offlineActive) await runTask('send-world-chat', { message: messages[i], isFirst: i === 0 && true }); }
                finally { releaseLock(); }
              }
            }

            if (isStopped()) break;

            // 一轮结束，等 CD
            const cd = featuresRef.current.worldChatInterval || 300;
            const cdJitter = cd * (0.85 + Math.random() * 0.3);
            pushLog(`📢 一轮喊话完成，${cdJitter.toFixed(0)} 秒后开始下一轮`);

            await sleep(cdJitter);
          }
          if (isStopped()) break;
          continue;
        }

        let latestTimers: ReturnType<typeof parseOcrResult>;
        let dispatchedAny = false;

        // 获取设备锁，执行 OCR + 派发
        if (isStopped()) break;
        if (!await acquireLock()) {
          if (isStopped()) break;
          continue;
        }
        if (offlineActive) { releaseLock(); await sleep(30); continue; }
        try {
        // Step 1: OCR 队列倒计时
        const ocrLogs = await runTask('read-queue-overview');
        const timers = parseOcrResult(ocrLogs);

        if (isStopped()) break;

        // Step 2: 执行到期/就绪的 action
        const hasUpgrade = featuresRef.current.upgradeBuildings &&
          featuresRef.current.selectedBuildings.some((b: string, i: number) => b && !loopCompletedBuildings[i]);
        const hasResearch = featuresRef.current.autoResearch &&
          featuresRef.current.selectedTechs.some((t: string, i: number) => t && !loopCompletedTechs[i]);
        const hasTrain = featuresRef.current.trainTroops &&
          (Object.values(featuresRef.current.trainTasks as Record<string, number>) as number[]).some((v: number) => v > 0);

        if (hasUpgrade && (timers.build1 === null || timers.build1! <= 0 || timers.build2 === null || timers.build2! <= 0)) {
          const targetBuildings = featuresRef.current.selectedBuildings
            .filter((b: string, i: number) => b && !loopCompletedBuildings[i]);
          if (targetBuildings.length > 0) {
            const logs = await runTask('upgrade-buildings', { targetBuildings });
            dispatchedAny = true;
            let changed = false;
            const successCounts: Record<string, number> = {};
            for (const l of logs) {
              const m = l.match(/✅ (.+?) 升级成功/);
              if (m) successCounts[m[1]] = (successCounts[m[1]] || 0) + 1;
            }
            featuresRef.current.selectedBuildings.forEach((b: string, i: number) => {
              if (b && !loopCompletedBuildings[i] && (successCounts[b] || 0) > 0) {
                successCounts[b]--;
                loopCompletedBuildings[i] = true;
                changed = true;
              }
            });
            if (changed) setFeatures((prev: typeof features) => ({ ...prev, completedBuildings: [...loopCompletedBuildings] }));
          }
        }

        if (isStopped()) break;

        // 学院空闲却不派研究时说明原因。这里曾是完全静默的分支：hasResearch 为假时
        // 整块逻辑被跳过，日志只剩 research=null，看起来像「空闲却不干活」。
        // 按原因去重，避免每轮刷屏；原因变化或恢复研究时会重新提示。
        if (timers.research === null || timers.research! <= 0) {
          if (hasResearch) {
            researchSkipReason = null;
          } else {
            const f = featuresRef.current;
            const reason = !f.autoResearch
              ? '当前身份未开启「自动研究科技」'
              : (f.selectedTechs as string[]).every((t: string) => !t)
                ? '未选择要研究的科技'
                : '所选科技本次运行已全部完成';
            if (researchSkipReason !== reason) {
              researchSkipReason = reason;
              pushLog(`ℹ️ 学院空闲，但${reason}，跳过研究`);
            }
          }
        }

        if (hasResearch && (timers.research === null || timers.research! <= 0)) {
          if (!buildingOptions.includes('学院')) {
            pushLog(`⚠️ 未标记学院位置，跳过研究科技`);
          } else if (timers.build1Building === '学院' || timers.build2Building === '学院') {
            pushLog(`🏗️ 学院正在升级中，跳过研究科技`);
          } else {
            const techs = featuresRef.current.selectedTechs.filter((t: string, i: number) => t && !loopCompletedTechs[i]);
            if (techs.length > 0) {
              const logs = await runTask('research-tech-queue', { targetTechs: techs, researchBuilding: '学院' });
              dispatchedAny = true;
              let changed = false;
              const techSuccessCounts: Record<string, number> = {};
              for (const l of logs) {
                const m = l.match(/✅ (.+?) 研究成功/);
                if (m) techSuccessCounts[m[1]] = (techSuccessCounts[m[1]] || 0) + 1;
              }
              featuresRef.current.selectedTechs.forEach((t: string, i: number) => {
                if (t && !loopCompletedTechs[i] && (techSuccessCounts[t] || 0) > 0) {
                  techSuccessCounts[t]--;
                  loopCompletedTechs[i] = true;
                  changed = true;
                }
              });
              if (changed) setFeatures((prev: typeof features) => ({ ...prev, completedTechs: [...loopCompletedTechs] }));
            }
          }
        }

        if (isStopped()) break;

        if (hasTrain) {
          const trainTimerMap: Record<string, number | null> = {
            '兵营': timers.train_bingying,
            '马厩': timers.train_majiu,
            '靶场': timers.train_bachang,
            '攻城武器厂': timers.train_gongcheng,
          };
          const tasks = featuresRef.current.trainTasks as Record<string, number>;
          const promoteFlags = featuresRef.current.trainPromote as Record<string, boolean>;
          const upgradingBuildings = new Set([timers.build1Building, timers.build2Building].filter(Boolean));
          const trainQueue = ['兵营', '马厩', '靶场', '攻城武器厂']
            .filter(b => {
              if ((tasks[b] ?? 0) <= 0) return false;
              if (trainTimerMap[b] !== null && trainTimerMap[b]! > 0) return false;
              if (upgradingBuildings.has(b)) {
                pushLog(`🏗️ ${b}正在升级中，跳过训练`);
                return false;
              }
              return true;
            })
            .map(b => ({ building: b, tier: tasks[b], promote: !!promoteFlags[b] }));
          if (trainQueue.length > 0) { await runTask('train-troops', { trainQueue }); dispatchedAny = true; }
        }

        if (isStopped()) break;

        // Step 3: 有派发任务时才重新 OCR，获取最新倒计时
        if (dispatchedAny) {
          const reOcrLogs = await runTask('read-queue-overview');
          latestTimers = parseOcrResult(reOcrLogs);
        } else {
          latestTimers = timers;
        }

        } finally { releaseLock(); }

        if (isStopped()) break;

        // Step 4: 计算下次唤醒时间（基于最新 OCR 结果）
        // 建筑/科技队列提前唤醒 (*0.6)，训练队列用原始值
        const buildResearchTimers = [latestTimers.build1, latestTimers.build2, latestTimers.research].filter((t): t is number => t !== null && t > 0);
        const trainTimers = [latestTimers.train_bingying, latestTimers.train_majiu, latestTimers.train_bachang, latestTimers.train_gongcheng].filter((t): t is number => t !== null && t > 0);
        const adjustedTimers = [...buildResearchTimers.map(t => t * 0.6), ...trainTimers];
        const minTimer = adjustedTimers.length > 0 ? Math.min(...adjustedTimers) : null;

        let nextWake: number;
        if (minTimer !== null) {
          if (minTimer < 120) {
            nextWake = Math.max(minTimer, 15); // < 2min 直接用倒计时，不加系数不抖动
          } else {
            nextWake = Math.min(minTimer, 1800); // 上限 30 分钟（已含系数）
            nextWake += Math.random() * 30; // 随机抖动 0 ~ 30s
          }
        } else {
          nextWake = 1800; // 无活跃队列，30 分钟后再查
          nextWake += Math.random() * 30;
        }
        nextWake = Math.max(60, nextWake); // 最少等 60 秒

        pushLog(`⏳ 下次检查 ${nextWake.toFixed(0)} 秒后 (build1=${latestTimers.build1}s build2=${latestTimers.build2}s train=${latestTimers.train_bingying}/${latestTimers.train_majiu}/${latestTimers.train_bachang}/${latestTimers.train_gongcheng}s research=${latestTimers.research}s)`);

        // ==== 一轮结束，per-round 模式记账 ====
        if (featuresRef.current.autoSwitchAccount && !isFeatureLocked('autoSwitchAccount') && featuresRef.current.switchMode === 'per-round') {
          markRoundDone('main');
        }

        // 等待期间
        const startWait = monotonicNow();
        const waitSeq = cooldownResetSeq;
        while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < nextWake * 1000) {
          await sleep(1);
        }
      }
      await Promise.all([helpLoop, collectLoop, gatherLoop, rallyLoop, attackBarbarianLoop, exploreLoop, caveLoop, produceMaterialLoop, allianceTerritoryLoop, tavernChestLoop, stationBuyLoop, allianceTechLoop, resourceAidLoop, offlineLoop, attackLoop, accountSwitchLoop, shareGemLoop, silkRoadLoop, stallDiagLoop]);
      if (isCurrentLoopGeneration(myGen, loopGen)) {
        loopRunning = false;
        setLoopRunningState(false);
        clearLoopState();
        runningTaskIdsRef.current = [];
        setRunningTaskIds([]);
        pushLog(`⏹️ 循环已停止`);
      }
    })();
  };
  const handleStartAll = async (source: 'local' | 'remote' = 'local') => {
    if (operationLockRef.current) return;
    operationLockRef.current = true;
    setOperationState('starting');
    try {
      await startAllImpl(source);
    } finally {
      setOperationState('idle');
      operationLockRef.current = false;
    }
  };

  const stopImpl = async () => {
    loopStopped = true;
    const stopGeneration = ++loopGen;
    loopRunning = false;
    setLoopRunningState(false);

    const ownerAccountId = runningOwnerAccountId;
    if (!ownerAccountId) {
      setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ❌ 停止失败: 运行账号缺失，请重试或重启应用恢复会话`]);
      return;
    }

    try {
      const result = await api.tasks.stopByAccount(ownerAccountId);
      if (!result.success) throw new Error('后端未能停止账号任务');
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : String(error);
      setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ❌ 停止失败: ${message}`]);
      return;
    }

    try {
      await persistSession({ running: false, accountId: null });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : String(error);
      setIntentLoaded(false);
      setIntentLoadError(message || '无法保存运行状态');
      setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ❌ 保存停止状态失败: ${message}`]);
      return;
    }

    const shouldKillOfflineGame = offlineActive;
    clearLoopState();
    runningTaskIdsRef.current = [];
    setRunningTaskIds([]);
    setGemInitialCount(null);
    setGemCollectedCount(0);
    setGemRestCountdown('');
    setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ⏹️ 已停止所有任务`]);

    // Preserve offline semantics without keeping the stop operation lock while the task runs.
    if (shouldKillOfflineGame) {
      killInFlight = true;
      void (async () => {
        try {
          if (!isCurrentLoopGeneration(stopGeneration, loopGen) || loopRunning) return;
          const result = await api.tasks.create(ownerAccountId, 'com.rok.automation', 'kill-game');
          if (!result.success) return;
          if (!isCurrentLoopGeneration(stopGeneration, loopGen) || loopRunning) {
            await api.tasks.stop(result.task.id).catch(() => {});
            return;
          }
          await api.tasks.run(result.task.id);
        } catch (error) {
          const message = error instanceof Error && error.message ? error.message : String(error);
          setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ⚠️ 关闭游戏失败: ${message}`]);
        } finally {
          killInFlight = false;
        }
      })();
    }
  };

  const handleStop = async () => {
    if (operationLockRef.current) return;
    operationLockRef.current = true;
    setOperationState('stopping');
    try {
      await stopImpl();
    } finally {
      setOperationState('idle');
      operationLockRef.current = false;
    }
  };

  startHandlerRef.current = handleStartAll;
  stopHandlerRef.current = handleStop;

  // Local clicks and remote commands share the latest wrappers and synchronous lock.
  // 手机端下发 start_loop/stop_loop 时通过 ref 调用最新的 handler，避免 stale closure；
  // start 带 'remote' 让 handleStartAll 走远程分支（launch-game + starting-state 通知手机）。
  useEffect(() => {
    const eventSource = new EventSource(`${LOCAL_API_BASE}/api/remote-control/stream`);
    eventSource.onmessage = event => {
      try {
        const data = JSON.parse(event.data);
        if (data.action === 'start_loop') {
          void startHandlerRef.current('remote');
        } else if (data.action === 'stop_loop') {
          void stopHandlerRef.current();
        }
      } catch { /* Ignore connected and heartbeat frames. */ }
    };
    return () => eventSource.close();
  }, []);

  const runningControlView = deriveRunningControlView({
    deviceConnected,
    intentLoaded,
    intentError: intentLoadError !== null,
    operationState,
    runningIntent,
  });
  // 同步日志到 /api/logs/append，供 Mobile 页 SSE + 手机远程可见
  useEffect(() => {
    if (logs.length < lastPostedLogIndexRef.current) {
      // logs 被截断（clearLoopState 之类）→ 重置游标
      lastPostedLogIndexRef.current = logs.length;
      return;
    }
    if (logs.length === lastPostedLogIndexRef.current) return;
    const newEntries = logs.slice(lastPostedLogIndexRef.current);
    lastPostedLogIndexRef.current = logs.length;
    pendingLogBatchRef.current.push(...newEntries);
    scheduleLogFlush();
  }, [logs]);

  // 循环状态变化时上报到后端（→ RemoteContextService → push 到手机）
  useEffect(() => {
    fetch(`${LOCAL_API_BASE}/api/remote-control/loop-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ running: loopRunningState }),
    }).catch(() => { /* best effort */ });
  }, [loopRunningState]);
  // ↑↑↑ 搬入结束，不含 renderRunningControl、早返回与 JSX ↑↑↑

  return {
    DEFAULT_FEATURES,
    accountScheduleExpanded,
    activeConfigName,
    buildingOptions,
    comboTimeLeft,
    configNames,
    currentAccountId,
    deviceConnected,
    deviceLoading,
    economicTechs,
    features,
    gemCollectedCount,
    gemInitialCount,
    gemRestCountdown,
    handleConfigSwitch,
    handleConnectDevice,
    handleOpenRemoteControl,
    handleSavePassword,
    handleStartAll,
    handleStop,
    isFeatureLocked,
    loadRunningIntent,
    logContainerRef,
    logs,
    militaryTechs,
    normalizeIntervals,
    passwordError,
    passwordInput,
    passwordModal,
    passwordSaving,
    profileAccountNames,
    profileStarredIndexes,
    remoteCodeModal,
    remoteInfo,
    remoteInfoError,
    remoteInfoLoading,
    runningControlView,
    runningIntent,
    setAccountScheduleExpanded,
    setFeatures,
    setPasswordError,
    setPasswordInput,
    setPasswordModal,
    setRemoteCodeModal,
    setShowExtraGatherSlots,
    setShowGemAdvanced,
    showExtraGatherSlots,
    showGemAdvanced,
    toSwitchMeta,
  };
}
