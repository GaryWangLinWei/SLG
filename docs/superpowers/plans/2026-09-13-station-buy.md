# 驿站购买 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增首页"驿站购买"功能：自动进驿站按排勾选购买 wood/food 商品，免费刷新后买第二轮，独立循环每 1 小时执行。

**Architecture:** 薄 action（区域多模板匹配+点击循环）+ 标准前端接线（homeFeatures 字段 → featureRegistry city 组卡片带 Panel → useHomeLoop 独立子循环固定 1h CD）。

**Tech Stack:** TypeScript, React, Jest/Vitest（web）、ts-node（本地服务）。

**Spec:** `docs/superpowers/specs/2026-09-13-station-buy-design.md`

## Global Constraints

- 模板路径必须经 `getTemplatesDir()`（`core/resourcePath.ts`），不得 `__dirname` 拼路径
- 模板目录 `plugins/rok/templates/yizhan/`（icon_sealing.png / wood.png / food.png / btn_freerefresh.png 已存在、未跟踪，Task 4 统一提交）
- 结果日志约定 `驿站购买 → <result>`，由注册层统一打印，每轮恰好一条
- 结果枚举：`'success' | 'no_station_entry' | 'no_rows_selected'`
- 新布尔功能字段必须通过 `featureRegistry.test.ts` 完备性校验（面板子勾选字段登记进 `NON_CARD_BOOLEAN_KEYS`；web 测试用 vitest 跑：`cd web && npx vitest run src/home/featureRegistry.test.ts`）
- 子循环读配置一律 `featuresRef.current`，不得读闭包快照
- 验证命令：`npx tsc --noEmit`；不要跑全量 jest（部分测试吃 temp/ 真实截图）

---

### Task 1: homeFeatures 字段 + featureRegistry 卡片 + StationBuyPanel

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`（接口约 L99 附近；`DEFAULT_HOME_FEATURES` 约 L190）
- Modify: `web/src/home/featureRegistry.ts`（`NON_CARD_BOOLEAN_KEYS` 约 L328-355；FEATURES 数组 city 组）
- Create: `web/src/home/panels/StationBuyPanel.tsx`
- Test: `web/src/home/featureRegistry.test.ts`

**Interfaces:**
- Produces: `HomeFeatures.stationBuyEnabled: boolean`（默认 false）与 `stationBuyRow1/2/3/4: boolean`（默认 true）；registry 条目 id `stationBuy`、group `city`、Panel 挂载
- 后续 Task 3 消费：`featuresRef.current.stationBuyEnabled` 与 `stationBuyRow1..4`

- [ ] **Step 1: 加字段（先不登记 NON_CARD_BOOLEAN_KEYS），跑红**

`plugins/rok/homeFeatures.ts` 的 `HomeFeatures` 接口（`claimTavernChestEnabled` 旁）加：

```ts
  /** 驿站购买：自动进驿站购买货架 wood/food 商品 */
  stationBuyEnabled: boolean;
  /** 驿站购买-购买第一排资源 */
  stationBuyRow1: boolean;
  /** 驿站购买-购买第二排加速 */
  stationBuyRow2: boolean;
  /** 驿站购买-购买第三排增益 */
  stationBuyRow3: boolean;
  /** 驿站购买-购买第四排道具 */
  stationBuyRow4: boolean;
```

`DEFAULT_HOME_FEATURES`（`claimTavernChestEnabled: false` 旁）加：

```ts
  stationBuyEnabled: false,
  stationBuyRow1: true,
  stationBuyRow2: true,
  stationBuyRow3: true,
  stationBuyRow4: true,
```

Run: `cd web && npx vitest run src/home/featureRegistry.test.ts`
Expected: FAIL —— 报 `stationBuyRow1..4` 未分类（完备性测试强制）

- [ ] **Step 2: 登记 NON_CARD_BOOLEAN_KEYS + registry 条目**

`web/src/home/featureRegistry.ts` 的 `NON_CARD_BOOLEAN_KEYS` 数组加：

```ts
  'stationBuyRow1',
  'stationBuyRow2',
  'stationBuyRow3',
  'stationBuyRow4',
```

FEATURES 数组 city 分组（升级建筑/科技研究等条目旁）加（`summarize`/面板摘要的挂法照抄同文件中带 Panel 的 gemGather 条目的字段结构，enabledKey/isOn 等字段名以该条目为准）：

```ts
  {
    id: 'stationBuy',
    group: 'city',
    title: '驿站购买',
    enabledKey: 'stationBuyEnabled',
    summarize: summarizeNoConfig,
    Panel: StationBuyPanel,
  },
```

文件顶部 import 区加 `import { StationBuyPanel } from './panels/StationBuyPanel';`（若 gemGather 等条目用了 Panel 之外的摘要/挂载字段——如 `panelKey`——以实际条目写法为准同步，保持与现有 Panel 卡片完全一致）。

- [ ] **Step 3: 创建 StationBuyPanel**

`web/src/home/panels/StationBuyPanel.tsx`（勾选框样式遵循 GemGatherPanel 的 `sr-only peer` + amber-500 自绘方框规范；`PanelProps` 来自 `../types`）：

```tsx
/**
 * 驿站购买面板：4 个排勾选框。
 * 勾选框样式遵循仓库规范：sr-only peer 隐藏 input + 自绘方框（选中 amber-500），
 * 外层 label 随主开关禁用（disabled 态给 label 而非 input）。
 */
import { PanelProps } from '../types';

const ROWS: Array<{ key: 'stationBuyRow1' | 'stationBuyRow2' | 'stationBuyRow3' | 'stationBuyRow4'; label: string }> = [
  { key: 'stationBuyRow1', label: '购买第一排资源' },
  { key: 'stationBuyRow2', label: '购买第二排加速' },
  { key: 'stationBuyRow3', label: '购买第三排增益' },
  { key: 'stationBuyRow4', label: '购买第四排道具' },
];

export function StationBuyPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-2">
      {ROWS.map(({ key, label }) => (
        <label key={key} className={`flex items-center gap-2 ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            className="sr-only peer"
            checked={features[key]}
            disabled={disabled}
            onChange={(e) => setFeatures({ ...features, [key]: e.target.checked })}
          />
          <span className="w-4 h-4 rounded border flex items-center justify-center peer-checked:bg-amber-500 peer-checked:border-amber-500 peer-checked:text-white bg-white border-[var(--border-strong)]">
            <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 8.5l3.5 3.5L13 5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="text-sm">{label}</span>
        </label>
      ))}
    </div>
  );
}
```

（若 `PanelProps` 在 `../types` 里的字段名与上面不符——如没有 `disabled`——以 `GemGatherPanel.tsx` 实际使用的 props 为准调整，勾选框视觉规范不变。）

- [ ] **Step 4: 跑测试转绿**

Run: `cd web && npx vitest run src/home/featureRegistry.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/homeFeatures.ts web/src/home/featureRegistry.ts web/src/home/panels/StationBuyPanel.tsx
git commit -m "feat(web): 驿站购买功能开关与四排勾选面板"
```

---

### Task 2: buyStationGoods action + 注册

**Files:**
- Create: `plugins/rok/actions/buyStationGoods.ts`
- Modify: `plugins/rok/index.ts`（import 区约 L9；actions 数组 `claim-tavern-chest` 条目后）

**Interfaces:**
- Consumes: `resetCityView(ctx, config)`（`plugins/rok/utils/location.ts`）；`ctx.findAllImagesMultiTemplate(paths: string[], threshold: number, scales: number[])`（返回 `Array<{ x: number; y: number; confidence: number }>`，用法见 `plugins/rok/actions/collectResources.ts:50-72`）；`ctx.swipeHuman(x1,y1,x2,y2,ms,opts)`（用法见 `plugins/rok/actions/gatherGem.ts:478-481`）
- Produces: `buyStationGoods(ctx, config, rows): Promise<BuyStationGoodsResult>`；日志行 `驿站购买 → success|no_station_entry|no_rows_selected`（Task 3 前端匹配 `→ success`）

- [ ] **Step 1: 写 action**

```ts
import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { resetCityView } from '../utils/location';
import type { RokConfig } from '../index';

const RETURN_BUTTON = { x: 1362, y: 109 }; // 驿站界面返回按钮
const SHELF_REGION = { x1: 433, y1: 234, x2: 1378, y2: 801 }; // 货架识别区域
const TEMPLATE_THRESHOLD = 0.8;
const SWIPE_SETTLE_SEC = 1.5; // 排间滑动后列表稳定等待

export interface StationBuyRows {
  row1: boolean;
  row2: boolean;
  row3: boolean;
  row4: boolean;
}

export type BuyStationGoodsResult =
  | 'success'
  | 'no_station_entry'
  | 'no_rows_selected';

const TEMPLATES = {
  stationEntry: path.join(getTemplatesDir(), 'yizhan', 'icon_sealing.png'),
  freeRefresh: path.join(getTemplatesDir(), 'yizhan', 'btn_freerefresh.png'),
  goods: [
    path.join(getTemplatesDir(), 'yizhan', 'wood.png'),
    path.join(getTemplatesDir(), 'yizhan', 'food.png'),
  ],
};

/** 在货架区域内循环购买 wood/food，直到一轮无命中；返回本排购买数 */
async function buyRow(ctx: PluginContext): Promise<number> {
  let bought = 0;
  while (true) {
    const matches = await ctx.findAllImagesMultiTemplate(TEMPLATES.goods, TEMPLATE_THRESHOLD, [1.0]);
    const inRegion = matches.filter(m =>
      m.x >= SHELF_REGION.x1 && m.x <= SHELF_REGION.x2 &&
      m.y >= SHELF_REGION.y1 && m.y <= SHELF_REGION.y2
    );
    if (inRegion.length === 0) break;
    // 置信度最高者优先点击
    const best = inRegion.reduce((a, b) => a.confidence > b.confidence ? a : b);
    ctx.log(`    购买货架商品 (${Math.round(best.x)}, ${Math.round(best.y)}) conf=${(best.confidence * 100).toFixed(1)}%`);
    await ctx.tap(Math.round(best.x), Math.round(best.y));
    bought++;
    await ctx.sleep(1.2);
  }
  return bought;
}

/** 排间拟人滑动：向上滑动露出下一排 */
async function swipeToNextRow(ctx: PluginContext): Promise<void> {
  await ctx.swipeHuman(910, 631, 911, 320, 500, { mode: 'fling' });
  await ctx.sleep(SWIPE_SETTLE_SEC);
}

export async function buyStationGoods(
  ctx: PluginContext,
  config: RokConfig,
  rows: StationBuyRows
): Promise<BuyStationGoodsResult> {
  ctx.log('=== 驿站购买 ===');

  if (!rows.row1 && !rows.row2 && !rows.row3 && !rows.row4) {
    ctx.log('未勾选任何排，跳过');
    return 'no_rows_selected';
  }

  // [1/6] 重置城内视角
  await resetCityView(ctx, config);

  // [2/6] 识别驿站入口
  const entry = await ctx.findImageWithLocation(TEMPLATES.stationEntry, 0.7);
  if (!entry.found) {
    ctx.log('未找到驿站入口按钮，直接结束');
    return 'no_station_entry';
  }
  ctx.log(`  [2/6] 进入驿站 (${entry.x}, ${entry.y})`);
  await ctx.tap(entry.x, entry.y);
  await ctx.sleep(2);

  const rowFlags = [rows.row1, rows.row2, rows.row3, rows.row4];

  // 一轮完整购买（4 排）：勾选的排执行买排，未勾选的排只滑动保持位置对齐
  const buyAllRows = async (pass: number): Promise<void> => {
    ctx.log(`  [4/6] 第 ${pass} 轮购买`);
    for (let i = 0; i < 4; i++) {
      if (rowFlags[i]) {
        const bought = await buyRow(ctx);
        ctx.log(`    第 ${i + 1} 排（${['资源', '加速', '增益', '道具'][i]}）购买 ${bought} 件`);
      }
      if (i < 3) await swipeToNextRow(ctx);
    }
  };

  await buyAllRows(1);

  // [5/6] 免费刷新后买第二轮
  const refresh = await ctx.findImageWithLocation(TEMPLATES.freeRefresh, 0.7);
  if (!refresh.found) {
    ctx.log('  [5/6] 未找到免费刷新按钮，结束');
    await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
    await ctx.sleep(1.2);
    return 'success';
  }
  ctx.log(`  [5/6] 点击免费刷新 (${refresh.x}, ${refresh.y})`);
  await ctx.tap(refresh.x, refresh.y);
  await ctx.sleep(2);

  await buyAllRows(2);

  // [6/6] 返回结束
  ctx.log('  [6/6] 两轮购买完成，退出驿站');
  await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
  await ctx.sleep(1.2);
  return 'success';
}
```

- [ ] **Step 2: 注册 action**

`plugins/rok/index.ts` 顶部加：

```ts
import { buyStationGoods, StationBuyRows } from './actions/buyStationGoods';
```

actions 数组 `claim-tavern-chest` 条目后加：

```ts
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
```

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: PASS（若 `RokConfig` 导入告警循环依赖，改 `import type`）

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/actions/buyStationGoods.ts plugins/rok/index.ts
git commit -m "feat(rok): 新增驿站购买 action（buy-station-goods）"
```

---

### Task 3: 前端子循环（1 小时固定 CD）

**Files:**
- Modify: `web/src/home/useHomeLoop.ts`

**Interfaces:**
- Consumes: Task 1 的 `featuresRef.current.stationBuyEnabled / stationBuyRow1..4`；Task 2 的日志行 `驿站购买 → success`
- Produces: `stationBuyLoop` 子循环；`hasAnyFeature` 与 `computeExpectedActions` 已包含本功能

- [ ] **Step 1: hasAnyFeature 加入字段**

在 `useHomeLoop.ts:787-807` 的 `hasAnyFeature` 大表达式中，`features.claimTavernChestEnabled ||` 旁加：

```ts
      features.stationBuyEnabled ||
```

- [ ] **Step 2: computeExpectedActions 加入分支**

在 `if (f.claimTavernChestEnabled) exp.add('tavern-chest');` 旁加：

```ts
      if (f.stationBuyEnabled) exp.add('station-buy');
```

- [ ] **Step 3: 新增 stationBuyLoop 子循环**

在 `tavernChestLoop` 定义之后加（整体结构照抄该循环）：

```ts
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
            pushLog(`🛒 驿站购买完成，${cd.toFixed(0)} 秒后下一轮`);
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
```

（引用的 `buildingOptions` 之外的作用域量——`markRoundDone`、`monotonicNow`、`cooldownResetSeq`、`loopStopped`、`setExpiredMessage`、`refreshStatus`——均为 startAllImpl 既有量；CD 固定 1 小时，不按结果分级，与 spec 一致。）

- [ ] **Step 4: 加入循环启动集合**

grep `tavernChestLoop` 找到 `Promise.all([...])` 启动列表，加入 `stationBuyLoop`。不启动 = 功能永远不跑，此步不可漏。

- [ ] **Step 5: 类型检查与回归**

Run: `cd web && npx tsc --noEmit && npx vitest run src/home`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add web/src/home/useHomeLoop.ts
git commit -m "feat(web): 驿站购买子循环，每1小时执行"
```

---

### Task 4: 收尾验证与模板提交

**Files:** 无新改动（验证 + 模板入库）

- [ ] **Step 1: 全部回归**

```bash
npx tsc --noEmit
cd web && npx vitest run src/home
```

Expected: 全部 PASS

- [ ] **Step 2: 实机验证（需用户配合）**

1. 首页 city 组出现「驿站购买」卡片，展开面板 4 个勾选框默认全勾
2. 启动后观察日志：进驿站 → 各排购买件数 → 免费刷新 → 第二轮 → `驿站购买 → success` → 1 小时 CD
3. 只勾第 1 排 → 第 2/3/4 排只滑动不买；四排全不勾 → 循环跳过

- [ ] **Step 3: 提交模板**

```bash
git add plugins/rok/templates/yizhan/
git commit -m "chore(rok): 添加驿站购买模板图"
```

---

## Self-Review 记录

- Spec 覆盖：action 流程 6 步 → Task 2；前端卡片/面板/4 勾选 → Task 1；1h 独立循环/空勾跳过/hasAnyFeature/expected → Task 3；模板入库/实机验证 → Task 4。无缺口。
- 类型一致性：`StationBuyRows` 字段与前端 rows 传参一致；`exp.add('station-buy')` 与 `markRoundDone('station-buy')` 一致；日志匹配串 `驿站购买 → success` 与注册层打印一致。
- 无占位符；registry 条目的 summarize/Panel 挂载字段名指示以现有 gemGather Panel 条目为准（防字段名漂移）。
