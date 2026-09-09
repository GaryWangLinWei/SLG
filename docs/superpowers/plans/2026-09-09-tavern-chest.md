# 领取酒馆宝箱 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增首页辅助开关"领取酒馆宝箱"：进酒馆开宝箱，开到宝箱 5-6 分钟后再查，一个都开不到降频 2 小时。

**Architecture:** 薄 action（模板匹配+点击循环）+ 标准前端接线（homeFeatures 字段 → featureRegistry 注册（含 canEnable 启用校验）→ useHomeLoop 独立子循环按结果日志自适应 CD）。

**Tech Stack:** TypeScript, Jest + ts-jest, Koa/PluginContext（现有 ADB 自动化栈）。

**Spec:** `docs/superpowers/specs/2026-09-09-tavern-chest-design.md`

## Global Constraints

- 游戏坐标按 1600×900 设计；模板路径必须经 `getTemplatesDir()`（`core/resourcePath.ts`），不得 `__dirname` 拼路径
- 结果日志约定 `领取酒馆宝箱 → <result>`，前端靠日志字符串匹配定 CD
- 结果枚举（与 spec 一致）：`'success' | 'no_chest' | 'no_tavern_entry' | 'no_tavern_config'`
- 新布尔功能字段必须登记进 `featureRegistry.ts` 的 `NON_CARD_BOOLEAN_KEYS`，否则 `featureRegistry.test.ts` 红
- 长循环使用 `acquireLock()`/`releaseLock()`、`featuresRef.current`、`cooldownResetSeq` 等现有可取消封装；不得直接读闭包 `features`
- 验证命令：`npx tsc --noEmit`；`npx jest web/src/home/featureRegistry.test.ts --runInBand`；不要跑全量测试

---

### Task 1: homeFeatures 字段 + featureRegistry 注册（含 canEnable）

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`（`HomeFeatures` 接口约 L98 附近布尔字段区；`DEFAULT_HOME_FEATURES` 约 L187）
- Modify: `web/src/home/featureRegistry.ts`（auxiliary 分组约 L70/L275 附近；`NON_CARD_BOOLEAN_KEYS` 约 L317）
- Test: `web/src/home/featureRegistry.test.ts`

**Interfaces:**
- Produces: `HomeFeatures.claimTavernChestEnabled: boolean`（默认 `false`）；registry 条目 id `tavernChest`；`canEnable` 校验 `'酒馆'` 已标记
- 后续 Task 3 消费：`featuresRef.current.claimTavernChestEnabled`

- [ ] **Step 1: 先加字段（不加 NON_CARD_BOOLEAN_KEYS），跑红**

在 `plugins/rok/homeFeatures.ts` 的 `HomeFeatures` 接口布尔字段区（`claimAllianceTerritoryEnabled` 旁边）加：

```ts
  /** 领取酒馆宝箱：进入酒馆开启宝箱，按宝箱余量自适应频率 */
  claimTavernChestEnabled: boolean;
```

在 `DEFAULT_HOME_FEATURES`（`claimAllianceTerritoryEnabled: false` 旁）加：

```ts
  claimTavernChestEnabled: false,
```

Run: `npx jest web/src/home/featureRegistry.test.ts --runInBand`
Expected: FAIL —— 报 `claimTavernChestEnabled` 未登记进 `NON_CARD_BOOLEAN_KEYS`（该测试强制校验所有布尔字段）

- [ ] **Step 2: 登记 NON_CARD_BOOLEAN_KEYS 与 registry 条目**

`web/src/home/featureRegistry.ts` 的 `NON_CARD_BOOLEAN_KEYS` 数组里加 `'claimTavernChestEnabled'`。在 auxiliary（辅助开关）分组的条目区（迷雾探索/山洞探索等同组，约 L258-280）加：

```ts
  {
    id: 'tavernChest',
    group: 'auxiliary',
    title: '领取酒馆宝箱',
    enabledKey: 'claimTavernChestEnabled',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
    // 与迷雾探索一致：启用开关时校验，未标记酒馆则拒绝并提示
    canEnable: (_f, options) =>
      options.buildingOptions.includes('酒馆') ? null : '请在坐标配置页标记酒馆位置',
  },
```

（`summarizeNoConfig` / `suppressedByWorldChat` 均为该文件既有导出/局部量，照迷雾探索条目引用方式使用。）

- [ ] **Step 3: 加 canEnable 用例**

在 `web/src/home/featureRegistry.test.ts` 中迷雾探索 `canEnable` 用例旁边补两条：

```ts
it('tavernChest：未标记酒馆时拒绝开启并提示', () => {
  expect(blockedReason(defOf('tavernChest'), f(), opts([]), false))
    .toBe('请在坐标配置页标记酒馆位置');
});

it('tavernChest：已标记酒馆时放行', () => {
  expect(blockedReason(defOf('tavernChest'), f(), opts(['酒馆']), false)).toBeNull();
});
```

（`blockedReason` / `defOf` / `f` / `opts` 为该测试文件既有 helper，照现有 canEnable 用例的调用方式；若 helper 名不同，以文件内现有迷雾探索用例为准。）

- [ ] **Step 4: 跑测试转绿**

Run: `npx jest web/src/home/featureRegistry.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/homeFeatures.ts web/src/home/featureRegistry.ts web/src/home/featureRegistry.test.ts
git commit -m "feat(web): 新增领取酒馆宝箱功能开关（启用时校验酒馆坐标）"
```

---

### Task 2: claimTavernChest action + 注册

**Files:**
- Create: `plugins/rok/actions/claimTavernChest.ts`
- Modify: `plugins/rok/index.ts`（import 区约 L9；actions 数组内 `claim-alliance-territory` 条目后）

**Interfaces:**
- Consumes: `ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG)`（`buildingPositions: Record<string, {x,y}>`）；`ensureInCity(ctx, config)`、`ensureBottomBarState(ctx, 'collapsed')`（`plugins/rok/utils/location.ts`）；模板 `templates/jiuguan/{pop_jiuguan_btn,btn_open,btn_sure}.png`（已存在）
- Produces: `claimTavernChest(ctx, config): Promise<TavernChestResult>`；日志含 `领取酒馆宝箱 → success|no_chest|no_tavern_entry|no_tavern_config`（Task 3 前端匹配这两条：`→ success`、`→ no_chest`）

- [ ] **Step 1: 写 action**

```ts
import * as path from 'path';
import { PluginContext } from '../../../core/plugin';
import { getTemplatesDir } from '../../../core/resourcePath';
import { ensureInCity, ensureBottomBarState } from '../utils/location';
import { RokConfig } from '../index';

const RETURN_BUTTON = { x: 58, y: 50 }; // 酒馆进不去时的返回坐标（用户指定）
const TEMPLATE_THRESHOLD = 0.7;
const MAX_CHEST_ROUNDS = 30;  // 防异常界面死循环
const MAX_SURE_CLICKS = 3;    // 确认弹窗上限（平常 1 次，开出统帅 2 次）

export type TavernChestResult =
  | 'success'
  | 'no_chest'
  | 'no_tavern_entry'
  | 'no_tavern_config';

const TEMPLATES = {
  tavernEntry: path.join(getTemplatesDir(), 'jiuguan', 'pop_jiuguan_btn.png'),
  openBtn: path.join(getTemplatesDir(), 'jiuguan', 'btn_open.png'),
  sureBtn: path.join(getTemplatesDir(), 'jiuguan', 'btn_sure.png'),
};

export async function claimTavernChest(ctx: PluginContext, config: RokConfig): Promise<TavernChestResult> {
  ctx.log('=== 领取酒馆宝箱 ===');

  // [1/6] 确保城内、定位酒馆
  await ensureInCity(ctx, config);
  const tavern = config.buildingPositions['酒馆'];
  if (!tavern) {
    ctx.log('未标记酒馆位置');
    ctx.log('领取酒馆宝箱 → no_tavern_config');
    return 'no_tavern_config';
  }
  ctx.log(`  [1/6] 点击酒馆 (${tavern.x}, ${tavern.y})`);

  await ensureBottomBarState(ctx, 'expanded');
  let opened = 0;
  try {
    await ctx.tap(tavern.x, tavern.y);
    await ctx.sleep(1.5);

    // [2/6] 进入酒馆界面
    const entry = await ctx.findImageWithLocation(TEMPLATES.tavernEntry, TEMPLATE_THRESHOLD);
    if (!entry.found) {
      ctx.log('未找到酒馆入口按钮');
      await ctx.tap(RETURN_BUTTON.x, RETURN_BUTTON.y);
      await ctx.sleep(1.2);
      ctx.log('领取酒馆宝箱 → no_tavern_entry');
      return 'no_tavern_entry';
    }
    ctx.log(`  [2/6] 进入酒馆 (${entry.x}, ${entry.y})`);
    await ctx.tap(entry.x, entry.y);
    await ctx.sleep(2);

    // [3/6]-[6/6] 循环开宝箱
    for (let round = 1; round <= MAX_CHEST_ROUNDS; round++) {
      // [3/6] 找开启宝箱按钮
      const open = await ctx.findImageWithLocation(TEMPLATES.openBtn, TEMPLATE_THRESHOLD);
      if (!open.found) {
        if (opened > 0) break; // 本轮已开到宝箱，正常收尾
        ctx.log('未找到开启宝箱按钮');
        ctx.log('领取酒馆宝箱 → no_chest');
        return 'no_chest';
      }
      ctx.log(`  [4/6] 第 ${round} 次开启宝箱 (${open.x}, ${open.y})，等待 5s`);
      await ctx.tap(open.x, open.y);
      await ctx.sleep(5);
      opened++;

      // [5/6] 确认弹窗：平常 1 次，开出统帅 2 次，循环点到没有为止
      for (let i = 0; i < MAX_SURE_CLICKS; i++) {
        const sure = await ctx.findImageWithLocation(TEMPLATES.sureBtn, TEMPLATE_THRESHOLD);
        if (!sure.found) break;
        ctx.log(`  [5/6] 点击确认 (${sure.x}, ${sure.y})`);
        await ctx.tap(sure.x, sure.y);
        await ctx.sleep(1.5);
      }
    }

    ctx.log(`  [6/6] 共开启 ${opened} 个宝箱`);
    ctx.log('领取酒馆宝箱 → success');
    return 'success';
  } finally {
    await ensureBottomBarState(ctx, 'collapsed');
  }
}
```

- [ ] **Step 2: 注册 action**

`plugins/rok/index.ts` 顶部加：

```ts
import { claimTavernChest } from './actions/claimTavernChest';
```

actions 数组中 `claim-alliance-territory` 条目后加：

```ts
    {
      id: 'claim-tavern-chest',
      name: '领取酒馆宝箱',
      description: '进入酒馆开启宝箱，白银领完后自动降频',
      run: async (ctx) => {
        if (await ensureNoPopupBlocking(ctx, 'claim-tavern-chest')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const result = await claimTavernChest(ctx, config);
        if (result !== 'success') {
          ctx.log(`领取酒馆宝箱 → ${result}`); // success 已在 action 内打出，避免重复
        }
      }
    },
```

注意：若采用此写法，action 内不要再打重复的 `领取酒馆宝箱 → …` 行——把 Step 1 中三处 `ctx.log('领取酒馆宝箱 → …')` 删掉，统一由注册层打印（`no_tavern_config` 分支同样只 `return 'no_tavern_config'`）。二者取其一，保证每轮日志里恰好一条 `领取酒馆宝箱 → <result>`。**推荐：注册层统一打印**（与 produce-equip-material 的 `生产装备材料: ${result}` 模式一致），action 内只打分步日志。

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: PASS（若 `RokConfig` 导入产生循环依赖告警，改为 `import type { RokConfig } from '../index'`）

- [ ] **Step 4: Commit**

```bash
git add plugins/rok/actions/claimTavernChest.ts plugins/rok/index.ts
git commit -m "feat(rok): 新增领取酒馆宝箱 action（claim-tavern-chest）"
```

---

### Task 3: 前端子循环（自适应 CD）

**Files:**
- Modify: `web/src/home/useHomeLoop.ts`
- Modify: `web/src/home/summaries.ts`（若 `summarizeNoConfig` 需要登记则同步，参照 `claimAllianceTerritoryEnabled` 在该文件的处理）

**Interfaces:**
- Consumes: Task 1 的 `featuresRef.current.claimTavernChestEnabled`；Task 2 的日志行 `领取酒馆宝箱 → success` / `领取酒馆宝箱 → no_chest`
- Produces: `tavernChestLoop` 子循环；`hasAnyFeature` 与 `computeExpectedActions` 已包含本功能（切号 per-round 模式依赖）

- [ ] **Step 1: hasAnyFeature 加入字段**

在 `useHomeLoop.ts:787-806` 的 `hasAnyFeature` 大表达式中，`features.claimAllianceTerritoryEnabled ||` 旁加：

```ts
      features.claimTavernChestEnabled ||
```

- [ ] **Step 2: computeExpectedActions 加入分支**

在约 L964 处 `if (f.claimAllianceTerritoryEnabled) exp.add('alliance-territory');` 旁加：

```ts
      if (f.claimTavernChestEnabled) exp.add('tavern-chest');
```

- [ ] **Step 3: 新增 tavernChestLoop 子循环**

在 `allianceTerritoryLoop`（约 L1904-1946）定义之后加（整体结构照抄该循环：首跑跳过、offline 检查、抢锁、过期处理、CD 等待响应 `cooldownResetSeq`）：

```ts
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
```

（`buildingOptions`、`markRoundDone`、`monotonicNow`、`cooldownResetSeq`、`loopStopped`、`setExpiredMessage`、`refreshStatus` 均为该 IIFE 所在 `startAllImpl` 作用域的既有量——与迷雾探索/联盟领土循环引用方式一致；若名称有出入以相邻循环代码为准。）

- [ ] **Step 4: 把 tavernChestLoop 加入循环启动集合**

grep `allianceTerritoryLoop` 找到它的启动处（`Promise.all([...])` 或顺序 await 列表），在同一位置加入 `tavernChestLoop`。新循环不启动 = 功能永远不跑，此步不可漏。

- [ ] **Step 5: summaries.ts 同步**

打开 `web/src/home/summaries.ts`（约 L126 注释提到无参数功能集合）：若该文件存在按功能枚举的摘要映射或测试白名单，把 `claimTavernChestEnabled`/`tavernChest` 加入，保持与 `claimAllianceTerritoryEnabled` 同样的处理。随后：

Run: `npx jest web/src/home --runInBand`
Expected: PASS（`summaries.test.ts`、`featureRegistry.test.ts` 均绿）

- [ ] **Step 6: 类型检查**

Run: `cd web && npx tsc --noEmit -p tsconfig.json`（或 `npm run build` 的类型检查部分）
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add web/src/home/useHomeLoop.ts web/src/home/summaries.ts
git commit -m "feat(web): 酒馆宝箱子循环，开到宝箱5-6分钟/无宝箱2小时自适应CD"
```

---

### Task 4: 收尾验证

**Files:** 无新改动（只验证）

- [ ] **Step 1: 全部回归**

```bash
npx tsc --noEmit
npx jest web/src/home/featureRegistry.test.ts web/src/home/summaries.test.ts --runInBand
npx jest plugins/rok --runInBand --silent
```

Expected: 全部 PASS

- [ ] **Step 2: 实机验证（需用户配合，模拟器在线）**

1. 配置页确认酒馆坐标已标记；首页启用"领取酒馆宝箱"（未标记时应被 `canEnable` 拦截并提示）
2. 启动后观察首轮任务日志：`=== 领取酒馆宝箱 ===` → 进入酒馆 → `第 N 次开启宝箱` → `共开启 N 个宝箱` → `领取酒馆宝箱 → success`
3. 白银领完后下一轮应出现 `未找到开启宝箱按钮` → `领取酒馆宝箱 → no_chest`，且前端日志显示 CD 2小时
4. `npx jest` 不必跑全量（部分测试吃 temp/ 真实截图，耗时长）

- [ ] **Step 3: 若实机通过且用户满意，收尾提交**

```bash
git status --short   # 确认无遗漏文件（templates/jiuguan/ 三个模板需 git add，属新功能资源）
git add plugins/rok/templates/jiuguan/
git commit -m "chore(rok): 添加酒馆宝箱模板图"
```

---

## Self-Review 记录

- Spec 覆盖：流程 6 步 → Task 2；结果枚举/CD 表 → Task 2+3；canEnable 启用校验 → Task 1；hasAnyFeature/computeExpectedActions → Task 3；模板资源 → Task 4 Step 3。无缺口。
- 无占位符；所有代码块可直接落盘。
- 类型一致性：`TavernChestResult` 四值与注册层/前端匹配串一致（`→ success`、`→ no_chest`）；registry id `tavernChest` 与 `exp.add('tavern-chest')`、`markRoundDone('tavern-chest')` 对应（markRoundDone 的 key 用 kebab-case，与 'alliance-territory' 一致）。
