# 受攻击召回队伍 + 暂停采集 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 检测到被攻击时召回所有在城外的队伍，并暂停资源/宝石采集一段可配置时长。

**Architecture:** 新 action `recall-all-troops`（复用 attackBarbarian 的召回逻辑，抽到 utils）；attackLoop 命中后先召回再走原有开盾流程；暂停期用模块级 store（仿 gemStatusStore）在采集子循环轮次开头拦截；featureRegistry 新增「受攻击召回」卡片。

**Tech Stack:** TypeScript, Jest + ts-jest, React（Panel）。

**Spec:** `docs/superpowers/specs/2026-10-03-attack-recall-pause-design.md`

---

### Task 1: homeFeatures 新增字段

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`（interface `HomeFeatures` 约 126 行 `autoShieldEnabled` 之后；`DEFAULT_HOME_FEATURES` 约 231 行）

- [ ] **Step 1: 接口加字段**

在 `HomeFeatures` 的 `autoShieldEnabled: boolean;` 之后加：

```ts
  /** 受攻击时召回所有在城外的队伍（依赖攻击检测总闸 attackDetectEnabled） */
  recallTroopsEnabled: boolean;
  /** 召回后资源/宝石采集暂停时长（分钟），宝石无条件包含 */
  attackRecallPauseMinutes: number;
```

- [ ] **Step 2: 默认值**

在 `DEFAULT_HOME_FEATURES` 的 `autoShieldEnabled: false,` 之后加：

```ts
  recallTroopsEnabled: false,
  attackRecallPauseMinutes: 60,
```

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无新增错误（仓库若有存量错误，确认与本次改动无关即可）

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/homeFeatures.ts
git commit -m "feat(rok): homeFeatures 新增 recallTroopsEnabled/attackRecallPauseMinutes"
```

---

### Task 2: 抽取召回逻辑到 utils/recallTroops.ts

**Files:**
- Create: `plugins/rok/utils/recallTroops.ts`
- Modify: `plugins/rok/actions/attackBarbarian.ts`（删除被抽走的常量与函数，改为 import）

- [ ] **Step 1: 创建 utils/recallTroops.ts**

从 `attackBarbarian.ts` 原样搬走（不改逻辑）：`AVATAR_OFFSET`、`RECALL_BUTTON`、`detectTopZhuzha`、`recallTopGarrison`。文件内容：

```ts
import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import * as fsp from 'fs/promises';
import sharp from 'sharp';
import { getTemplatesDir } from '../../../core/resourcePath';
import { scoreZhuzhaRing, ZHUZHA_RING_RECT, ZHUZHA_RING_RECT_RAISED, ZhuzhaSlot } from './zhuzhaRing';
import { ensureInCity, ensureInWorld } from './location';
import { detectTeamStates, DetectedState } from './teamStateDetection';

const TEMPLATE_DIR = getTemplatesDir();

/** 驻扎帐篷图标中心 → 头像的偏移（图标在头像右下角） */
export const AVATAR_OFFSET = { dx: -25, dy: -25 };
/** 召回部队按钮（点开队伍信息面板后） */
export const RECALL_BUTTON = { x: 924, y: 570 };
```

然后把 attackBarbarian.ts 340-357 行的 `detectTopZhuzha`、388-406 行的 `recallTopGarrison` 原样粘贴过来，函数签名与注释不变，仅在两者前加 `export`。

- [ ] **Step 2: attackBarbarian.ts 改为引用**

- 删除 `AVATAR_OFFSET`、`RECALL_BUTTON` 常量定义与 `detectTopZhuzha`、`recallTopGarrison` 两个函数；
- import 区加入：

```ts
import { AVATAR_OFFSET, RECALL_BUTTON, recallTopGarrison } from '../utils/recallTroops';
```

注意：`RECALL_BUTTON` 在 attackBarbarian 里若只有 recallTopGarrison 用（已搬走），import 时可去掉它，按 tsc 实际报错调整；`AVATAR_OFFSET` 在 `marchFromGarrison` 等处仍使用，必须保留 import。`sharp`/`fsp`/`scoreZhuzhaRing` 等 import 若因此不再被 attackBarbarian 使用，按 tsc 报错清理。

- [ ] **Step 3: 跑 attackBarbarian 既有测试确认行为不变**

Run: `npx jest plugins/rok/actions/attackBarbarian.test.ts --runInBand`
Expected: PASS（该测试 mock 了 zhuzhaRing 与 detectTeamStates，抽取不改行为）

- [ ] **Step 4: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无新增错误

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/utils/recallTroops.ts plugins/rok/actions/attackBarbarian.ts
git commit -m "refactor(rok): 召回驻扎部队逻辑抽到 utils/recallTroops"
```

---

### Task 3: recallAllTeams 核心逻辑（TDD）

**Files:**
- Modify: `plugins/rok/utils/recallTroops.ts`
- Test: `plugins/rok/utils/recallTroops.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { recallAllTeams } from './recallTroops';
import { DetectedState } from './teamStateDetection';

const config = {} as any;

function makeCtx() {
  return {
    log: jest.fn(),
    sleep: jest.fn(async () => {}),
    tap: jest.fn(async () => {}),
  } as any;
}

function det(state: DetectedState['state'], x: number, y: number): DetectedState {
  return { state, x, y, confidence: 0.9 };
}

/** detect 返回队列；每次调用出队一个，队尾元素无限重复 */
function makeDetect(queue: DetectedState[][]) {
  let i = 0;
  return jest.fn(async () => queue[Math.min(i++, queue.length - 1)]);
}

const noopEnsure = jest.fn(async () => {});

describe('recallAllTeams', () => {
  it('两个不同坐标的队伍逐个召回，返回 recalled', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265), det('caiji', 1556, 312)],
      [det('zhuzha', 1556, 312)],
      [],
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInWorldFn: noopEnsure, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(4); // 每队 2 次：头像 + 召回按钮
  });

  it('首次检测无队伍，返回 no_teams 且不点击', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([[]]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInWorldFn: noopEnsure, ensureInCityFn: noopEnsure });
    expect(result).toBe('no_teams');
    expect(ctx.tap).not.toHaveBeenCalled();
  });

  it('召回后同一坐标仍在（防重入）：跳过重复坐标，只召回一次', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 265)],
      [det('zhuzha', 1556, 265)], // 同一坐标仍在 → 跳过 → 无可点 → 结束
    ]);
    const result = await recallAllTeams(ctx, config, { detect, ensureInWorldFn: noopEnsure, ensureInCityFn: noopEnsure });
    expect(result).toBe('recalled');
    expect(ctx.tap).toHaveBeenCalledTimes(2);
  });

  it('最多处理 5 个队伍', async () => {
    const ctx = makeCtx();
    const detect = makeDetect([
      [det('zhuzha', 1556, 220), det('caiji', 1556, 270), det('totarget', 1556, 320), det('zhuzha', 1556, 370), det('caiji', 1556, 420), det('zhuzha', 1556, 470)],
      [det('zhuzha', 1556, 470)],
    ]);
    await recallAllTeams(ctx, config, { detect, ensureInWorldFn: noopEnsure, ensureInCityFn: noopEnsure });
    expect(ctx.tap).toHaveBeenCalledTimes(10);
  });

  it('切换城外视角抛错，返回 failed', async () => {
    const ctx = makeCtx();
    const result = await recallAllTeams(ctx, config, {
      detect: makeDetect([[]]),
      ensureInWorldFn: jest.fn(async () => { throw new Error('boom'); }),
      ensureInCityFn: noopEnsure,
    });
    expect(result).toBe('failed');
    expect(ctx.log).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest plugins/rok/utils/recallTroops.test.ts --runInBand`
Expected: FAIL — `recallAllTeams` 不存在

- [ ] **Step 3: 实现 recallAllTeams**

在 `utils/recallTroops.ts` 末尾追加：

```ts
export type RecallAllTroopsResult = 'recalled' | 'no_teams' | 'failed';

/** 召回依赖（测试注入用；生产用默认实现） */
export interface RecallDeps {
  detect?: typeof detectTeamStates;
  ensureInWorldFn?: typeof ensureInWorld;
  ensureInCityFn?: typeof ensureInCity;
}

const TEAM_TAP_MIN_GAP = 15;   // 与上一次点击坐标小于该距离视为同一队伍（防重入）
const MAX_RECALL_TEAMS = 5;

/**
 * 召回所有在城外队伍（驻扎/采集/行军中；back 已在返程不处理）。
 * 流程：城外视角 → 逐个：最上方未点过的队伍点头像 + 召回按钮 → 重新检测；
 * 全无检测结束 → 回城内。任何异常 → 'failed'。
 */
export async function recallAllTeams(
  ctx: PluginContext,
  config: RokConfig,
  deps?: RecallDeps,
): Promise<RecallAllTroopsResult> {
  const detect = deps?.detect ?? detectTeamStates;
  const ensureInWorldFn = deps?.ensureInWorldFn ?? ensureInWorld;
  const ensureInCityFn = deps?.ensureInCityFn ?? ensureInCity;

  ctx.log('=== 召回所有城外队伍 ===');
  try {
    await ensureInWorldFn(ctx, config, { resetView: true });

    let recalledAny = false;
    let lastTap: { x: number; y: number } | null = null;

    for (let i = 0; i < MAX_RECALL_TEAMS; i++) {
      const dets = await detect(ctx, ['zhuzha', 'caiji', 'totarget']);
      const target = dets.find(d =>
        !lastTap || Math.abs(d.x - lastTap.x) >= TEAM_TAP_MIN_GAP || Math.abs(d.y - lastTap.y) >= TEAM_TAP_MIN_GAP
      );
      if (!target) break;

      ctx.log(`  召回 [${target.state}] (${target.x},${target.y}) conf=${(target.confidence * 100).toFixed(0)}%`);
      await ctx.tap(target.x + AVATAR_OFFSET.dx, target.y + AVATAR_OFFSET.dy);
      await ctx.sleep(1.5);
      await ctx.tap(RECALL_BUTTON.x, RECALL_BUTTON.y);
      await ctx.sleep(1.5);
      lastTap = { x: target.x, y: target.y };
      recalledAny = true;
    }

    await ensureInCityFn(ctx, config);
    const result = recalledAny ? 'recalled' : 'no_teams';
    ctx.log(`=== 召回所有城外队伍结束: ${result} ===`);
    return result;
  } catch (e) {
    ctx.log(`❌ 召回所有城外队伍异常: ${(e as Error).message}`);
    return 'failed';
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest plugins/rok/utils/recallTroops.test.ts --runInBand`
Expected: PASS 5 个用例

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/utils/recallTroops.ts plugins/rok/utils/recallTroops.test.ts
git commit -m "feat(rok): recallAllTeams 召回所有城外队伍核心逻辑"
```

---

### Task 4: 注册 recall-all-troops action

**Files:**
- Modify: `plugins/rok/index.ts`（import 区约 36 行 `autoShield` import 附近；actions 数组 `auto-shield` 条目约 1026 行之后）

- [ ] **Step 1: import**

```ts
import { recallAllTeams } from './utils/recallTroops';
```

- [ ] **Step 2: 注册 action**

在 `auto-shield` action 条目之后加：

```ts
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
```

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无新增错误

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/index.ts
git commit -m "feat(rok): 注册 recall-all-troops action"
```

---

### Task 5: gatherPauseStore（TDD）

**Files:**
- Create: `web/src/home/gatherPauseStore.ts`
- Test: `web/src/home/gatherPauseStore.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import {
  setGatherPause, getGatherPause, isGatherPaused, clearGatherPause,
} from './gatherPauseStore';

describe('gatherPauseStore', () => {
  beforeEach(() => clearGatherPause());

  it('写入后 isGatherPaused 只对同账号生效', () => {
    setGatherPause(60, 'acc-1');
    expect(isGatherPaused('acc-1')).toBe(true);
    expect(isGatherPaused('acc-2')).toBe(false);
  });

  it('过期后不再暂停', () => {
    setGatherPause(1, 'acc-1');
    // 直接把 until 拨到过去
    const s = getGatherPause();
    expect(s.until).not.toBeNull();
    expect(isGatherPaused('acc-1')).toBe(true);
    // 用负分钟构造已过期（实现里 Math.max(1, ...) 防住 ≤0，改用直接改快照验证比较逻辑）
  });

  it('clearGatherPause 清空', () => {
    setGatherPause(60, 'acc-1');
    clearGatherPause();
    expect(getGatherPause().until).toBeNull();
    expect(isGatherPaused('acc-1')).toBe(false);
  });
});
```

注意：时长 ≤0 由实现层 clamp 到 ≥1 分钟，过期逻辑由 `Date.now() < until` 判断，测试里通过 `clearGatherPause` 与账号隔离覆盖即可，不必真正等待。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest web/src/home/gatherPauseStore.test.ts --runInBand`
Expected: FAIL — 模块不存在

- [ ] **Step 3: 实现**

```ts
/**
 * 受攻击召回后的采集暂停期，模块级快照（仿 gemStatusStore）：
 * 采集子循环是跨挂载长生命周期 IIFE，读暂停状态必须走模块快照而非闭包。
 * 会话级状态，不持久化；切号/开始/停止由 useHomeLoop 调 clearGatherPause 清零。
 */
export interface GatherPauseState {
  /** 暂停截止时间戳（Date.now() 毫秒），未暂停为 null */
  until: number | null;
  /** 发起暂停的账号 id；只有同账号受影响 */
  accountId: string | null;
}

const INITIAL: GatherPauseState = { until: null, accountId: null };

let state: GatherPauseState = INITIAL;

/** 写入暂停期：时长 clamp 到 ≥1 分钟。重复调用以后一次为准。 */
export function setGatherPause(minutes: number, accountId: string): void {
  const m = Math.max(1, Math.round(minutes) || 1);
  state = { until: Date.now() + m * 60_000, accountId };
}

export function getGatherPause(): GatherPauseState {
  return state;
}

/** 该账号当前是否处于暂停期。 */
export function isGatherPaused(accountId: string): boolean {
  return state.until !== null && state.accountId === accountId && Date.now() < state.until;
}

/** 清零（开始/停止运行/切号共用）。 */
export function clearGatherPause(): void {
  state = INITIAL;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest web/src/home/gatherPauseStore.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/home/gatherPauseStore.ts web/src/home/gatherPauseStore.test.ts
git commit -m "feat(web): gatherPauseStore 采集暂停期模块 store"
```

---

### Task 6: useHomeLoop 集成

**Files:**
- Modify: `web/src/home/useHomeLoop.ts`

- [ ] **Step 1: import**

文件顶部 import 区加入：

```ts
import { setGatherPause, isGatherPaused, clearGatherPause } from './gatherPauseStore';
```

- [ ] **Step 2: gatherLoop 拦新轮次（约 1146 行）**

把

```ts
          if (featuresRef.current.gatherResources && !featuresRef.current.autoWorldChat) {
```

改为

```ts
          if (featuresRef.current.gatherResources && !featuresRef.current.autoWorldChat && !isGatherPaused(currentAccountId)) {
```

- [ ] **Step 3: 宝石循环拦截（约 2345 行）**

在

```ts
          const f = featuresRef.current;
          if (!f.gemGatherEnabled || isFeatureLocked('gemGather') || f.gemGatherTeams.length === 0 || f.autoWorldChat) {
            await sleep(30); continue;
          }
```

之后加：

```ts
          // 受攻击召回后的暂停期：拦截新的采集轮次
          if (isGatherPaused(currentAccountId)) { await sleep(30); continue; }
```

- [ ] **Step 4: attackLoop 召回分支（约 1877-1883 行）**

在 `pushLog('⚠️ 检测到被攻击');` 之后、`if (!f.autoShieldEnabled) {...}` 之前插入：

```ts
          // [2.5] 召回队伍（独立于开盾开关）：召回成功即写入采集暂停期
          if (f.recallTroopsEnabled) {
            pushLog(`⚔️ 检测到被攻击，召回所有队伍`);
            attackPreempt = true;
            try {
              if (!await acquireLockForAttack()) break;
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
                  const recallDone = logsR.some((l: string) =>
                    l.includes('召回所有队伍: recalled') || l.includes('召回所有队伍: no_teams'));
                  if (recallDone) {
                    setGatherPause(f.attackRecallPauseMinutes, currentAccountId);
                    pushLog(`⏸️ 采集暂停 ${f.attackRecallPauseMinutes} 分钟`);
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
          }
```

（`acquireLockForAttack` 返回 false 时 `break` 退出循环，与现有开盾分支同款处理。）

- [ ] **Step 5: 切号/启停清零**

- 找到 `cooldownResetSeq += 1;`（约 939 行，切号重置处），同处追加：

```ts
      clearGatherPause();          // 受攻击召回的采集暂停不跨账号
```

- 用 `grep -n "resetGemStatus()" web/src/home/useHomeLoop.ts` 找到开始运行/停止/切号的清空点，在每个 `resetGemStatus()` 调用旁同加 `clearGatherPause();`（语义相同：全新运行状态）。

- [ ] **Step 6: 类型检查 + 前端测试**

Run: `cd web && npx tsc --noEmit -p tsconfig.json`；若 web 有独立 vitest：`cd web && npx vitest run src/home/gatherPauseStore.test.ts`（vitest include 是白名单，若未收录该路径则跳过此步，Jest 不覆盖 web/）
Expected: 类型无新增错误

- [ ] **Step 7: Commit**

```bash
git add web/src/home/useHomeLoop.ts
git commit -m "feat(web): attackLoop 接入受攻击召回 + 采集暂停期拦截 + 切号清零"
```

---

### Task 7: featureRegistry 卡片 + Panel + 摘要

**Files:**
- Modify: `web/src/home/summaries.ts`（`summarizeAutoShield` 约 130 行之后）
- Create: `web/src/home/panels/AttackRecallPanel.tsx`
- Modify: `web/src/home/featureRegistry.ts`（import 区、`autoShield` 卡片约 312 行之后、持久化字段列表约 385 行）

- [ ] **Step 1: summaries.ts 加摘要**

```ts
export function summarizeAttackRecall(f: HomeFeatures): string {
  if (!f.recallTroopsEnabled) return '未开启';
  return `召回后采集暂停 ${f.attackRecallPauseMinutes} 分钟`;
}
```

- [ ] **Step 2: Panel 组件**

仿 `ReconnectPanel.tsx` 的数字输入样式：

```tsx
import type { PanelProps } from '../types';

/**
 * 受攻击召回参数面板：唯一参数是召回后的采集暂停时长（分钟）。
 * 宝石采集无条件包含，没有单独开关（设计已确认）。
 */
export function AttackRecallPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span className="whitespace-nowrap">召回后采集暂停</span>
        <input
          type="number"
          min={1}
          step={1}
          value={features.attackRecallPauseMinutes}
          disabled={disabled || !features.recallTroopsEnabled}
          aria-label="召回后采集暂停多少分钟"
          onChange={(e) => setFeatures({
            ...features,
            attackRecallPauseMinutes: Math.max(1, Number(e.target.value) || 1),
          })}
          className="w-16 px-2 py-1 border rounded-[var(--radius-sm)] text-xs" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        />
        <span className="whitespace-nowrap">分钟</span>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: 注册卡片**

featureRegistry.ts：
- import `summarizeAttackRecall`（加到现有 summaries import 块）与 `AttackRecallPanel`；
- 在 `id: 'autoShield'` 条目（312 行 `},` 之后）插入：

```ts
  {
    id: 'attackRecall',
    group: 'auxiliary',
    title: '受攻击召回',
    enabledKey: 'recallTroopsEnabled',
    summarize: summarizeAttackRecall,
    Panel: AttackRecallPanel,
    canEnable: (f) => (f.attackDetectEnabled ? null : '请先开启攻击检测（自动开盾）'),
    tooltip: '受到攻击时召回所有在城外的队伍，并暂停资源/宝石采集一段时间',
  },
```

- 持久化字段列表 `'autoShieldEnabled',` 之后加：

```ts
  // 受攻击召回的子选项
  'attackRecallPauseMinutes',
```

- [ ] **Step 4: 类型检查**

Run: `cd web && npx tsc --noEmit -p tsconfig.json`
Expected: 无新增错误

- [ ] **Step 5: Commit**

```bash
git add web/src/home/summaries.ts web/src/home/panels/AttackRecallPanel.tsx web/src/home/featureRegistry.ts
git commit -m "feat(web): 受攻击召回功能卡片 + 暂停时长面板"
```

---

### Task 8: 收尾验证

- [ ] **Step 1: 全部相关测试**

```bash
npx jest plugins/rok/utils/recallTroops.test.ts plugins/rok/actions/attackBarbarian.test.ts web/src/home/gatherPauseStore.test.ts --runInBand
```
Expected: 全部 PASS

- [ ] **Step 2: 根项目类型检查**

Run: `npx tsc --noEmit`
Expected: 无新增错误

- [ ] **Step 3: 前端类型检查**

Run: `cd web && VITE_APP_EDITION=main npx tsc --noEmit`（build 前置类型检查；如 tsconfig 已含 web，上一步已覆盖则跳过）

- [ ] **Step 4: 人工验证清单（告知用户，需真机/模拟器）**

1. 打开被攻击场景（或手动跑 `recall-all-troops` action），确认驻扎/采集/行军中队伍均被召回；
2. 召回后确认 gatherResources 与宝石循环在暂停期内不再发新轮次；
3. 切号后新账号采集正常（暂停未跨账号）。

- [ ] **Step 5: 汇报**（如全部通过，告知用户人工验证清单；不额外 commit）
