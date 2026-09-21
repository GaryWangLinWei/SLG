# 收取真香瓜 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 限时活动"收取真香瓜"：城内 4 视角多尺度模板扫描并点击收取，首页卡片开关 + 30 分钟周期子循环；"热门活动"分组改名"限时活动"。

**Architecture:** action `collect-melon` 单次执行（resetCityView → findAllImagesMultiTemplate 扫描 → 命中点击 / 滑动切视角重试 ×4），`useHomeLoop.ts` 新增子循环每 30min±15% 调用。卡片挂既有 `hotActivity` 分组（title 改"限时活动"）。

**Tech Stack:** TypeScript、Koa 插件 action、React + Vite、Jest + ts-jest（仅回归）、vitest。

**Spec:** `docs/superpowers/specs/2026-09-21-collect-melon-design.md`

**签名事实（已核对）：**
- `ctx.findAllImagesMultiTemplate(templatePaths: string[], threshold = 0.85, scales?: number[], ...)` → `Array<{x, y, confidence}>`（core/plugin/PluginContext.ts:193）——spec 中写的 `findAllImages` 单模板版本不支持多模板，按此多模板版本实现（spec 已授权"按实际签名使用"）
- `ctx.swipe(x1, y1, x2, y2, duration = 500, useBezier?..., singleShot?)`（core/plugin/PluginContext.ts:233）
- `resetCityView(ctx, config)`（plugins/rok/utils/location.ts:126）
- `getTemplatesDir()`（core/resourcePath.ts:13）

**模板已确认存在：** `plugins/rok/templates/event/zhengxianggua/nangua1.png`、`nangua2.png`（未跟踪，Task 4 提交）。

---

### Task 1: collectMelon action + 注册

**Files:**
- Create: `plugins/rok/actions/collectMelon.ts`
- Modify: `plugins/rok/index.ts`（import + actions 数组注册，放在 `silk-road-check` 条目之后）

- [ ] **Step 1: 创建 `plugins/rok/actions/collectMelon.ts`**

```ts
import * as fs from 'fs/promises';
import { PluginContext } from '../../../core/plugin';
import { RokConfig } from '../index';
import { resetCityView } from '../utils/location';
import { getTemplatesDir } from '../../../core/resourcePath';
import * as path from 'path';

const MELON_TEMPLATES = ['nangua1.png', 'nangua2.png'].map(name =>
  path.join(getTemplatesDir(), 'event', 'zhengxianggua', name)
);
const MATCH_THRESHOLD = 0.7;
const MATCH_SCALES = [0.7, 0.8, 0.9, 1, 1.1];
// 滑动切视角的 3 组轨迹（1600×900），配合初始视角共扫描 4 个视角
const VIEW_SWIPES: Array<[number, number, number, number]> = [
  [1237, 423, 909, 429],
  [711, 216, 1190, 694],
  [330, 543, 711, 216],
];
const ACTION_WAIT_SECONDS = 2;

export interface CollectMelonOutcome {
  found: boolean;
}

/**
 * 收取真香瓜（限时活动，单次执行）：
 * 重置城内视角后，在初始视角 + 3 次滑动共 4 个视角下多尺度匹配
 * nangua1/nangua2 模板，命中任意一个点击其中心即结束；全未命中返回 found=false。
 */
export async function collectMelon(ctx: PluginContext, config: RokConfig): Promise<CollectMelonOutcome> {
  for (const tpl of MELON_TEMPLATES) {
    try {
      await fs.access(tpl);
    } catch {
      ctx.log(`[真香瓜] 模板缺失: ${tpl}，跳过执行`);
      return { found: false };
    }
  }

  ctx.log('[真香瓜] 重置城内视角，开始扫描');
  await resetCityView(ctx, config);

  for (let view = 0; view <= VIEW_SWIPES.length; view++) {
    const hits = await ctx.findAllImagesMultiTemplate(MELON_TEMPLATES, MATCH_THRESHOLD, MATCH_SCALES);
    if (hits.length > 0) {
      const best = hits.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      ctx.log(`[真香瓜] 视角 ${view + 1} 命中 (${best.x}, ${best.y})，置信度 ${best.confidence.toFixed(3)}，点击收取`);
      await ctx.tap(best.x, best.y);
      await ctx.sleep(ACTION_WAIT_SECONDS);
      return { found: true };
    }
    if (view < VIEW_SWIPES.length) {
      const [x1, y1, x2, y2] = VIEW_SWIPES[view];
      ctx.log(`[真香瓜] 视角 ${view + 1} 未命中，滑动 (${x1},${y1})→(${x2},${y2}) 切换视角`);
      await ctx.swipe(x1, y1, x2, y2, 500);
      await ctx.sleep(ACTION_WAIT_SECONDS);
    }
  }

  ctx.log('[真香瓜] 4 个视角均未找到真香瓜');
  return { found: false };
}
```

- [ ] **Step 2: `plugins/rok/index.ts` 注册**

import 区（`import { runSilkRoadCheck } from './actions/silkRoad';` 旁）加：

```ts
import { collectMelon } from './actions/collectMelon';
```

actions 数组 `silk-road-check` 条目之后插入：

```ts
{
  id: 'collect-melon',
  name: '收取真香瓜',
  description: '城内 4 视角扫描真香瓜并点击收取（限时活动）',
  run: async (ctx) => {
    const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
    const outcome = await collectMelon(ctx, config);
    // 前端子循环/日志按此行解析结果，格式勿改
    ctx.log(`[MELON] found=${outcome.found}`);
  }
},
```

- [ ] **Step 3: 验证**

```
npx tsc --noEmit
npx jest plugins/rok/actions/silkRoad.test.ts plugins/rok/actions/shareGem.test.ts --runInBand
```
Expected: tsc 无错误，测试全 PASS（本 action 无纯逻辑可单测，回归兜底）

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/actions/collectMelon.ts plugins/rok/index.ts
git commit -m "feat(rok): 收取真香瓜 action(collect-melon)"
```

---

### Task 2: homeFeatures 配置字段

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`（HomeFeatures 接口 + DEFAULT_HOME_FEATURES）

- [ ] **Step 1: 接口加字段**（`silkRoadStartY: number;` 之后）

```ts
  /** 收取真香瓜：城内 4 视角扫描点击收取（限时活动） */
  collectMelonEnabled: boolean;
```

- [ ] **Step 2: 默认值**（`silkRoadStartY: 0,` 之后）

```ts
  collectMelonEnabled: false,
```

- [ ] **Step 3: 验证**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/homeFeatures.ts
git commit -m "feat(rok): 收取真香瓜配置字段"
```

---

### Task 3: 前端卡片（分组改名 + 真香瓜卡片）

**Files:**
- Modify: `web/src/home/featureRegistry.ts`
- Modify: `web/src/home/summaries.ts`

- [ ] **Step 1: 分组改名**

`FEATURE_GROUPS` 中：

```ts
  { id: 'hotActivity', title: '限时活动', layout: 'grid', icon: 'Sparkles' },
```

（仅 title 变化，id/icon 不动。）

- [ ] **Step 2: `summaries.ts` 追加**

```ts
export function summarizeMelon(f: HomeFeatures): string {
  return '每 30 分钟';
}
```

- [ ] **Step 3: `featureRegistry.ts` 加卡片**

`FEATURES` 数组中 `silkRoad` 条目（group: 'hotActivity'）之后追加：

```ts
  {
    id: 'collectMelon',
    group: 'hotActivity',
    title: '收取真香瓜',
    enabledKey: 'collectMelonEnabled',
    summarize: summarizeMelon,
    tooltip: '城内 4 视角扫描真香瓜，每 30 分钟执行一次',
    Panel: undefined,
  },
```

注意：先看现有无 Panel 的卡片条目怎么写（如 autoReconnect 之外的开关型条目是否省略 Panel 字段或有可选类型），按实际类型要求写（能省略 `Panel` 就省略，不能省略才写 `Panel: undefined`）。顶部把 `summarizeMelon` 并入 `./summaries` import。

- [ ] **Step 4: 验证**

```
cd web; npx vitest run src/home/featureRegistry.test.ts src/home/summaries.test.ts
cd web; npx tsc --noEmit
```
Expected: 全 PASS / 无错误

- [ ] **Step 5: Commit**

```bash
git add web/src/home/featureRegistry.ts web/src/home/summaries.ts
git commit -m "feat(web): 热门活动改名限时活动,新增收取真香瓜卡片"
```

---

### Task 4: useHomeLoop 子循环 + hasAnyFeature + 模板提交

**Files:**
- Modify: `web/src/home/useHomeLoop.ts`
- Commit: `plugins/rok/templates/event/zhengxianggua/`（nangua1.png、nangua2.png）

- [ ] **Step 1: `hasAnyFeature`（silkRoad 行旁）加**

```ts
      features.collectMelonEnabled ||
```

- [ ] **Step 2: 新增 melonLoop**

在 silkRoadLoop IIFE 结束 `})();` 之后插入（复用同作用域 acquireLock/releaseLock/createTask/offlineActive/pushLog/isStopped/sleep/ensureGameRunning 等标识符，与 silkRoadLoop 同闭包）：

```ts
      // 收取真香瓜循环 — 限时活动，开关开启时每 30 分钟扫描收取一次。
      const melonLoop = (async () => {
        while (!isStopped()) {
          const f = featuresRef.current;
          if (!f.collectMelonEnabled || f.autoWorldChat) { await sleep(5); continue; }
          if (offlineActive) { await sleep(30); continue; }

          if (!await acquireLock()) continue;
          if (offlineActive) { releaseLock(); await sleep(30); continue; }
          try {
            await ensureGameRunning();
            const createResult = await createTask(currentAccountId, 'com.rok.automation', 'collect-melon', {});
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
              } else if (logs.some((l: string) => l.includes('[MELON] found=true'))) {
                pushLog(`🍈 真香瓜收取成功`);
              }
            }
          } catch {} finally { releaseLock(); }

          // 30 分钟 ± 15% 抖动
          const startWait = monotonicNow();
          const waitSeq = cooldownResetSeq;
          const melonCd = 30 * 60_000 * (0.85 + Math.random() * 0.3);
          while (!isStopped() && cooldownResetSeq === waitSeq && (monotonicNow() - startWait) < melonCd) {
            await sleep(1);
          }
        }
      })();
```

注意：对照 silkRoadLoop 实际写法校正细节（`createTask` 参数形态、`loopStopped`/`setExpiredMessage`/`refreshStatus` 用法、CD 等待模式）。`collect-melon` 无参数，createTask config 传 `{}`（看 createTask 签名是否可省略，可省略则不传）。

- [ ] **Step 3: Promise.all 加入 melonLoop**（silkRoadLoop 之后，以实际列表为准）

- [ ] **Step 4: 明确不做**

不加 `computeExpectedActions`、不 `markRoundDone`、不在其他循环加守卫（理由同丝绸之路：非切号轮次型，独占靠锁竞争）。

- [ ] **Step 5: 验证**

```
npx tsc --noEmit
cd web; npx vitest run src/home
```
Expected: 无错误 / 全 PASS

- [ ] **Step 6: Commit**

```bash
git add web/src/home/useHomeLoop.ts
git commit -m "feat(web): 收取真香瓜首页子循环接入"
```

- [ ] **Step 7: 提交模板**

```bash
git add plugins/rok/templates/event/zhengxianggua/nangua1.png plugins/rok/templates/event/zhengxianggua/nangua2.png
git commit -m "chore(rok): 真香瓜模板"
```

---

### Task 5: 全量验证

- [ ] `npx tsc --noEmit` → 无错误
- [ ] `npx jest plugins/rok/actions --runInBand -t ""` 之外的精确回归：`npx jest plugins/rok/actions/silkRoad.test.ts plugins/rok/actions/shareGem.test.ts --runInBand` → 全 PASS
- [ ] `cd web && VITE_APP_EDITION=main npm run build` → 构建成功
- [ ] `git status --short` 确认无遗漏文件（`btn_return.png` 仍应保持未跟踪）

---

## Self-Review 结论

- **Spec 覆盖**：改名（Task 3 Step 1）、多尺度 [0.7,0.8,0.9,1,1.1]（Task 1）、4 视角滑动轨迹（Task 1 VIEW_SWIPES）、resetCityView（Task 1）、模板缺失兜底（Task 1）、30min±15% 子循环（Task 4）、[MELON] 日志契约（Task 1/4）——全覆盖。签名偏差（findAllImages→findAllImagesMultiTemplate）在 header 声明且 spec 已授权。
- **占位符**：无 TBD/TODO；代码步骤均含完整代码，两处"对照实际签名校正"是显式核对指令而非占位。
- **类型一致性**：`CollectMelonOutcome.found`、`collectMelonEnabled`、`summarizeMelon`、action id `collect-melon`、日志 `[MELON] found=...` 在各任务间一致。
