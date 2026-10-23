# 联盟资源援助功能实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 首页"联盟功能"分组新增"资源援助"卡片，开启后自动向目标坐标盟友运输设定次数的食物/木材/石料/金币，运完自动停止。

**Architecture:** 后端新增 action `aidAllianceResources`（复用 `locateByCoord` 坐标定位、`ensureInWorld` 城外视角、AddTeamBtn 模板匹配空闲检测、`btn_yunshu.png` 运输按钮匹配），由 `useHomeLoop` 的独立子循环调度（模式仿 `allianceTechLoop`），检测到完成哨兵日志后自动取消勾选。

**Tech Stack:** TypeScript / sharp 模板匹配 / React 前端面板与 featureRegistry。

**Spec:** `docs/superpowers/specs/2026-10-23-alliance-resource-aid-design.md`（执行流程 1–8 步以该文档为准）

## Global Constraints

- 游戏坐标按 1600×900 设计（CLAUDE.md）。
- 模板路径必须经 `getTemplatesDir()`（`core/resourcePath.ts`），不得 `__dirname` 拼路径。
- `captureRegion` 产生的临时截图必须自删（参照 `helpTeammates.ts` 的 finally 清理）。
- 长等待必须可取消：等待用 `ctx.sleep`（内部轮询 stopRequested），禁止裸 setTimeout；10s 轮询间隔也走 `ctx.sleep(10)`。
- 阈值沿用现有 action：模板匹配 0.7（参照 `donateAllianceTech.ts`），AddTeamBtn diff < 0.3 判有空闲队伍（参照 `gatherResources.ts:267-283`）。
- 前端循环体内读配置必须用 `featuresRef.current`，不得读闭包 `features`（CLAUDE.md）。
- 类型检查：根目录 `npx tsc --noEmit`；前端 `cd web && npm run build`。不要跑根 `npm run lint`（已失效）。
- 测试命令：`npx jest <file> --runInBand`，只跑改动相关测试。

## Review Focus

1. **次数全 0 或坐标 (0,0) 时开启**：应被前端 `canEnable` 拦截；若绕过（旧配置直接为 true），action 应空跑即退、不得点击任何 UI。→ Task 2 的 `nextResourceKey` 测试钉住"全 0 返回 null"。
2. **运输按钮匹配不到 ≠ 一定是资源不足**（面板动画未播完/弹窗遮挡）：须先等待重试一次再判资源不足，避免误清次数。→ Task 2 实现重试逻辑，Task 4 真机清单核对。
3. **运输成功后面板是否自动关闭未知**：下一步直接点屏幕中心 (800,450)，若面板未关闭会点进面板内部。→ Task 4 真机核对；若实测不自动关闭，在运输成功分支补点 `CLOSE_AID_BUTTON`（这是需求方明示的实现期可调项）。
4. **旧版本配置缺 resourceAid 字段**：经 ConfigService 默认合并后应为 false/全 0，功能不激活。→ Task 1 默认值测试钉住。
5. **世界喊话开启时**：卡片应禁用、子循环应跳过（沿用 `suppressedByWorldChat` 与 `!autoWorldChat` 守卫）。→ Task 3 实现，Task 4 真机核对。

---

### Task 1: homeFeatures 新增资源援助字段

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`
- Test: `plugins/rok/homeFeatures.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `HomeFeatures` 新增字段（Task 2 后端读取、Task 3 前端读写共用）：
  - `resourceAidEnabled: boolean`（默认 `false`）
  - `resourceAidX: number`（默认 `0`）
  - `resourceAidY: number`（默认 `0`）
  - `resourceAidCounts: { food: number; wood: number; stone: number; gold: number }`（默认全 `0`）

- [ ] **Step 1: 在 `plugins/rok/homeFeatures.test.ts` 写失败测试**

新增一个用例（沿用该文件现有 describe/it 风格）：断言 `DEFAULT_HOME_FEATURES.resourceAidEnabled === false`、`resourceAidX === 0`、`resourceAidY === 0`、`resourceAidCounts` 四个键均为 `0`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/homeFeatures.test.ts --runInBand`
Expected: FAIL，`resourceAidEnabled` 为 undefined。

- [ ] **Step 3: 在 `homeFeatures.ts` 补字段与默认值**

在 `HomeFeatures` 接口与 `DEFAULT_HOME_FEATURES` 中各加四行，字段带中文注释说明用途（参照相邻字段的注释风格，如 `/** 驿站购买-购买第一排资源 */`）。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/homeFeatures.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/homeFeatures.ts plugins/rok/homeFeatures.test.ts
git commit -m "feat(aid): homeFeatures 新增资源援助字段与默认值"
```

---

### Task 2: 后端 action aidAllianceResources + 注册

**Files:**
- Create: `plugins/rok/actions/aidAllianceResources.ts`
- Create: `plugins/rok/actions/aidAllianceResources.test.ts`
- Modify: `plugins/rok/index.ts`（action 注册表，紧邻 `id: 'donate-alliance-tech'` 条目，约 713 行）

**Interfaces:**
- Consumes: Task 1 的 `homeFeatures.resourceAidCounts/X/Y`（经 `config.homeFeatures`）；`utils/locateCoord.ts` 的 `locateByCoord(ctx, x, y)`；`utils/location.ts` 的 `ensureInWorld(ctx, config, { resetView: false })`；模板 `plugins/rok/templates/AddTeamBtn.png` 与 `plugins/rok/templates/btn_yunshu.png`（已存在）。
- Produces（Task 3 依赖）：
  - action id `'aid-alliance-resources'`（注册到 `plugins/rok/index.ts`）
  - 完成哨兵日志行 `'=== 资源援助完成 ==='`
  - 导出纯函数与常量：
    ```ts
    export type ResourceKey = 'food' | 'wood' | 'stone' | 'gold';
    export type ResourceCounts = Record<ResourceKey, number>;
    export const RESOURCE_ORDER: ResourceKey[]; // ['food', 'wood', 'stone', 'gold']
    export const RESOURCE_LABEL: Record<ResourceKey, string>; // { food: '食物', wood: '木材', stone: '石料', gold: '金币' }
    export const RESOURCE_SLIDER_Y: Record<ResourceKey, number>; // { food: 280, wood: 389, stone: 495, gold: 607 }
    export const SLIDER_X_START = 743;
    export const SLIDER_X_END = 1206;
    export const AID_BUTTON = { x: 297, y: 544 };      // 资源援助按钮
    export const CLOSE_AID_BUTTON = { x: 1368, y: 103 }; // 关闭援助面板
    export const CITY_TAP = { x: 800, y: 450 };          // 屏幕中心，点开目标城市
    export const QUEUE_ADD_BUTTON = { x: 1517, y: 130 }; // AddTeamBtn 中心
    export function nextResourceKey(counts: ResourceCounts): ResourceKey | null;
    export function summarizeRemaining(counts: ResourceCounts): string; // "食物2 木材0 石料1 金币0"
    export async function hasIdleTeam(ctx: PluginContext): Promise<boolean>;
    export async function aidAllianceResources(ctx: PluginContext, target: { x: number; y: number }, counts: ResourceCounts): Promise<ResourceCounts>;
    ```

- [ ] **Step 1: 写纯函数的失败测试**（`aidAllianceResources.test.ts`）

```ts
import { nextResourceKey, summarizeRemaining, RESOURCE_ORDER } from './aidAllianceResources';

describe('nextResourceKey', () => {
  it('按固定顺序返回第一个有剩余的资源', () => {
    expect(nextResourceKey({ food: 0, wood: 2, stone: 1, gold: 3 })).toBe(RESOURCE_ORDER[1]);
  });
  it('全部为 0 返回 null', () => {
    expect(nextResourceKey({ food: 0, wood: 0, stone: 0, gold: 0 })).toBeNull();
  });
});

describe('summarizeRemaining', () => {
  it('按顺序拼接各资源剩余次数', () => {
    expect(summarizeRemaining({ food: 2, wood: 0, stone: 1, gold: 3 })).toBe('食物2 木材0 石料1 金币0');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/actions/aidAllianceResources.test.ts --runInBand`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现纯函数与坐标常量**（签名见上方 Interfaces，常量值按 Global Constraints 逐字取自 spec）

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/actions/aidAllianceResources.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: 实现 `hasIdleTeam(ctx)`**

照搬 `gatherResources.ts:267-283` 的检测：`sharp(AddTeamBtn模板).metadata()` 取尺寸 → `ctx.captureRegion(QUEUE_ADD_BUTTON.x - w/2, QUEUE_ADD_BUTTON.y - h/2, w, h)` → `ctx.compareImages(region, template)` → diff < 0.3 返回 true → finally 里 `fs.unlink` 临时截图。模板路径 `path.join(getTemplatesDir(), 'AddTeamBtn.png')`。

- [ ] **Step 6: 实现 `aidAllianceResources(ctx, target, counts)` 主流程**

```
remaining = { ...counts }
若 nextResourceKey(remaining) 为 null：log('没有需要运输的资源') 后直接返回 remaining
定位已执行标志 located = false
while ((key = nextResourceKey(remaining)) !== null):
  // 步骤1：等空闲队伍，每 10s 一次（ctx.sleep(10) 可取消）
  while (!(await hasIdleTeam(ctx))):
    log('没有空闲队伍，10s 后重试')
    await ctx.sleep(10)
  // 步骤2-3：仅首次切城外视角（不重置）+ 坐标定位
  if (!located):
    await ensureInWorld(ctx, config, { resetView: false })
    await locateByCoord(ctx, target.x, target.y)
    located = true
  // 步骤4-5：点屏幕中心弹城市菜单 → 点资源援助按钮
  await ctx.tap(CITY_TAP.x, CITY_TAP.y);  await ctx.sleep(1)
  await ctx.tap(AID_BUTTON.x, AID_BUTTON.y);  await ctx.sleep(1)
  // 步骤6：拖滑动条（普通分段 swipe 即可）
  await ctx.swipe(SLIDER_X_START, RESOURCE_SLIDER_Y[key], SLIDER_X_END, RESOURCE_SLIDER_Y[key], 600)
  await ctx.sleep(0.5)
  // 步骤7：匹配运输按钮，匹配不到先等 1.5s 重试一次（Review Focus 第 2 条）
  btn = await ctx.findImageWithLocation(BTN_YUNSHU_TEMPLATE, 0.7)
  if (!btn.found):
    await ctx.sleep(1.5)
    btn = await ctx.findImageWithLocation(BTN_YUNSHU_TEMPLATE, 0.7)
  // 步骤8
  if (btn.found):
    await ctx.tap(btn.x, btn.y)
    remaining[key]--
    log(`${RESOURCE_LABEL[key]} 运输成功，剩余 ${remaining[key]} 次`)
    await ctx.sleep(2)   // 等出征动画
  else:
    await ctx.tap(CLOSE_AID_BUTTON.x, CLOSE_AID_BUTTON.y)
    remaining[key] = 0
    log(`${RESOURCE_LABEL[key]} 资源不足，剩余次数清零`)
    await ctx.sleep(1)
log('=== 资源援助完成 ===')
return remaining
```

`config` 在函数开头用 `ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG)` 获取（`ensureInWorld` 需要）。`ctx.tap`/`ctx.sleep` 内部已轮询 stopRequested，停止会抛出，无需额外捕获。

- [ ] **Step 7: 在 `plugins/rok/index.ts` 注册 action**

import 并在 `'donate-alliance-tech'` 条目后新增：

```ts
{
  id: 'aid-alliance-resources',
  name: '联盟资源援助',
  description: '向目标坐标盟友运输食物/木材/石料/金币，次数由首页配置',
  run: async (ctx) => {
    if (await ensureNoPopupBlocking(ctx, 'aid-alliance-resources')) return;
    const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
    const hf = config.homeFeatures ?? DEFAULT_HOME_FEATURES;
    const remaining = await aidAllianceResources(ctx, { x: hf.resourceAidX, y: hf.resourceAidY }, hf.resourceAidCounts);
    ctx.log(`剩余次数: ${summarizeRemaining(remaining)}`);
  }
},
```

- [ ] **Step 8: 类型检查 + 测试**

Run: `npx tsc --noEmit`（Expected: 无错误）和 `npx jest plugins/rok/actions/aidAllianceResources.test.ts --runInBand`（Expected: PASS）

- [ ] **Step 9: Commit**

```bash
git add plugins/rok/actions/aidAllianceResources.ts plugins/rok/actions/aidAllianceResources.test.ts plugins/rok/index.ts
git commit -m "feat(aid): 联盟资源援助 action 与注册"
```

---

### Task 3: 前端卡片、参数面板与首页调度

**Files:**
- Create: `web/src/home/panels/ResourceAidPanel.tsx`
- Modify: `web/src/home/summaries.ts`
- Modify: `web/src/home/featureRegistry.ts`（`donateTech` 条目后，约 273 行）
- Modify: `web/src/home/useHomeLoop.ts`（三处：约 846 行 hasAnyFeature、约 1011 行 expected rounds、约 2233 行 allianceTechLoop 附近新增子循环）

**Interfaces:**
- Consumes: Task 1 的 `resourceAidEnabled/X/Y/Counts` 字段；Task 2 的 action id `'aid-alliance-resources'` 与完成哨兵 `'=== 资源援助完成 ==='`。
- Produces: featureRegistry 中 `id: 'resourceAid'` 的卡片；`useHomeLoop` 的 resource-aid 子循环。

- [ ] **Step 1: `summaries.ts` 新增 `summarizeResourceAid`**

未配置（坐标 0,0 或四项次数全 0）返回 `'未配置'`；否则返回 `` `(${f.resourceAidX},${f.resourceAidY}) 食${food} 木${wood} 石${stone} 金${gold}` ``。参考同文件 `summarizeDonateTech` 的写法与导出方式。

- [ ] **Step 2: 新建 `ResourceAidPanel.tsx`**

面板骨架参照 `DonateAlliancePanel.tsx`（`PanelProps` + `opacity-50 pointer-events-none` 未启用置灰），数字输入框样式参照 `SilkRoadPanel.tsx` 的 X/Y 输入。内容：目标坐标 X、Y 两个数字输入；食物/木材/石料/金币四行次数输入（min=0 整数）。全部经 `setFeatures({ ...features, ... })` 写回。

- [ ] **Step 3: `featureRegistry.ts` 注册卡片**

import `ResourceAidPanel` 与 `summarizeResourceAid`，在 `donateTech` 条目后新增：

```ts
{
  id: 'resourceAid',
  group: 'alliance',
  title: '资源援助',
  enabledKey: 'resourceAidEnabled',
  summarize: summarizeResourceAid,
  Panel: ResourceAidPanel,
  disabledWhen: suppressedByWorldChat,
  canEnable: (f) =>
    f.resourceAidX > 0 && f.resourceAidY > 0 &&
    (f.resourceAidCounts.food > 0 || f.resourceAidCounts.wood > 0 || f.resourceAidCounts.stone > 0 || f.resourceAidCounts.gold > 0)
      ? null
      : '请先在参数里填写目标坐标和至少一项运输次数',
},
```

- [ ] **Step 4: `useHomeLoop.ts` 三处集成（逐处仿照 `donateAllianceTechEnabled` 的既有写法）**

1. `hasAnyFeature` 布尔链（约 846 行）追加 `features.resourceAidEnabled ||`。
2. expected rounds（约 1011 行）追加 `if (f.resourceAidEnabled) exp.add('resource-aid');`。
3. 新增独立子循环（复制 `allianceTechLoop` 结构，约 2233 行旁）：
   - 循环条件：`featuresRef.current.resourceAidEnabled && !featuresRef.current.autoWorldChat`，否则 `sleep(30)` 继续；不设 first-skip（开启即执行）。
   - `acquireLock()` → `ensureGameRunning()` → `createTask(currentAccountId, 'com.rok.automation', 'aid-alliance-resources')` → `api.tasks.run(...)`，与 allianceTechLoop 相同的许可证过期处理。
   - 运行结束后检查返回日志中是否含 `'=== 资源援助完成 ==='`：含 → `pushLog('🤝 资源援助 完成，自动关闭开关')`、`setFeatures((prev) => ({ ...prev, resourceAidEnabled: false }))`（运完即停，CD 等效无限大）、`markRoundDone('resource-aid')`；不含 → `sleep(30)` 后重试。
   - 哨兵未出现但任务日志含 `'没有需要运输的资源'` 时同样视为完成（取消勾选）。

- [ ] **Step 5: 确认持久化兼容**

检查 features 的加载/保存路径（`loadFeatures` 与写回服务端 config 处）是否整体对象读写、无字段白名单；若有白名单需补新字段。旧配置缺字段时经默认合并得到 false/0，不得报错。

- [ ] **Step 6: 前端类型检查**

Run: `cd web && npm run build`
Expected: 构建通过（含 tsc）。

- [ ] **Step 7: Commit**

```bash
git add web/src/home/panels/ResourceAidPanel.tsx web/src/home/summaries.ts web/src/home/featureRegistry.ts web/src/home/useHomeLoop.ts
git commit -m "feat(aid): 资源援助前端卡片、参数面板与首页调度"
```

---

### Task 4: 真机验证（手动，需用户配合）

**Files:** 无代码改动；发现问题按 Task 2/3 回修。

- [ ] **Step 1: 完整一轮运输**

连接模拟器，填目标坐标与次数（如食物 2、金币 1），开启功能并运行。核对：等空闲队伍轮询 → 定位 → 援助面板 → 滑动条 → 运输按钮 → 次数递减日志 → 运完自动取消勾选。

- [ ] **Step 2: 核对 UI 坐标与模板**

重点核对援助按钮 (297,544)、关闭 (1368,103)、四条滑动条 y 值（280/389/495/607）、`btn_yunshu.png` 匹配率。偏了就改常量重跑。

- [ ] **Step 3: 资源不足分支**

把某资源库存耗尽再跑，确认该资源次数清零、其余资源继续运输。

- [ ] **Step 4: 守卫行为**

开启世界喊话后卡片应禁用、子循环不派任务；坐标/次数为 0 时开启应被 `canEnable` 拦截。

- [ ] **Step 5: Commit（如有回修）**

```bash
git add -A plugins/rok web/src
git commit -m "fix(aid): 真机验证回修"
```
