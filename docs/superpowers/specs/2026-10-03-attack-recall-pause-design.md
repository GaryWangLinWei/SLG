# 受攻击召回队伍 + 暂停采集 设计

日期：2026-10-03
状态：已确认

## 背景与目标

现有「自动开盾」依赖 `attackLoop`（`web/src/home/useHomeLoop.ts`）每 5s 检测一次 `check-attack`，命中后抬旗抢占锁执行 `auto-shield`。本次新增两个能力：

1. 检测到受攻击时，召回所有在城外的队伍；
2. 召回后暂停 `gatherResources` 与宝石采集一段可配置时长（宝石无条件包含）。

关键决策（已与用户确认）：

- 召回是**独立开关**，不依赖 `autoShieldEnabled`；两者都依赖攻击检测总闸 `attackDetectEnabled`。
- 召回对象为**所有在城外队伍**（驻扎/采集/行军中；`back` 已在返程不处理）。
- 暂停时长**可配置**；只拦新轮次，不中断已在跑的流程。
- **切号后暂停清零**（新账号未必被打，正常采集）。
- 卡片只需要 开关 + 时长，不需要"是否含宝石"选项（默认包含）。
- 暂停机制采用模块级 store（方案 A），不持久化、不进后端。

## 1. 配置与开关（homeFeatures）

`plugins/rok/homeFeatures.ts` 新增 2 个字段：

```ts
recallTroopsEnabled: boolean;      // 默认 false：受攻击时召回所有城外队伍
attackRecallPauseMinutes: number;  // 默认 60：召回后采集暂停时长（分钟）
```

同步检查项（按 adding-new-feature 清单）：

- `HomeFeatures` 接口 + `DEFAULT_ROK_CONFIG` 默认值；
- `web/src/home/featureRegistry.ts` 新增 `attackRecall` 卡片：auxiliary 组、`autoShield` 之后、`autoReconnect` 之前；`enabledKey: 'recallTroopsEnabled'`；Panel 仅一个暂停时长输入；`canEnable` 要求攻击检测已开（未开时提示先开自动开盾/攻击检测）；
- `attackRecallPauseMinutes` 加入需持久化的字段列表；
- 老配置缺字段时的兼容（默认值兜底，与现有 merge 行为一致）。

## 2. 新 action：`recall-all-troops`

新建 `plugins/rok/actions/recallAllTroops.ts` 与 `plugins/rok/utils/recallTroops.ts`：

- 把 `attackBarbarian.ts` 里的 `recallTopGarrison` + 相关检测逻辑抽到 `utils/recallTroops.ts`，attackBarbarian 原处改为引用，行为不变。
- 新流程：
  1. `ensureInWorld` 切城外视角；
  2. 循环：`detectTeamStates(ctx, ['zhuzha','caiji','totarget'])` 全屏检测 → 取最上方一个 → 点头像（AVATAR_OFFSET）→ 点召回按钮 → sleep 后重新检测；
  3. 一轮最多处理 5 个队伍；全无检测或连续 2 轮无变化则结束；
  4. 回城内，返回 `'recalled' | 'no_teams' | 'failed'`。
- 防重入：点击后同一坐标仍出现检测时跳过该槽位继续下一个，避免死循环。
- `plugins/rok/index.ts` 注册 `recall-all-troops` action。

**风险点**：采集中的队伍点头像弹出的面板是否与驻扎面板同构、召回按钮位置是否一致——实现时先用真实截图验证一次；不一致则补模板分支。

## 3. attackLoop 集成（useHomeLoop.ts）

检测到攻击后、开盾之前插入召回分支：

```text
检测到攻击 → f.recallTroopsEnabled?
  → 是：抬旗抢占 acquireLock → run('recall-all-troops') → 释放
       → 返回 'recalled' 或 'no_teams' 时写入暂停期（'failed' 不暂停，避免误伤）
  → 否：跳过
→ 原有 autoShieldEnabled 开盾流程不变
```

切号清零：接入现有 `cooldownResetSeq` 机制；暂停 store 记录 accountId，切号后旧账号的暂停不作用于新账号。

## 4. 暂停 store：`web/src/home/gatherPauseStore.ts`

仿 `gemStatusStore.ts` 的模块快照模式（循环是跨挂载长生命周期 IIFE，必须走模块快照而非闭包）：

```ts
setGatherPause(minutes: number, accountId: string): void
getGatherPause(): { until: number | null; accountId: string | null }
clearGatherPause(): void   // 开始/停止运行时清
```

接入点（每轮开头检查，只拦新轮次）：

- **资源采集**：`useHomeLoop.ts` gatherResources 分支（约 1146 行），暂停期内跳过本轮；
- **宝石采集**：宝石独立循环 feature 检查处（约 2345 行），暂停期内 sleep(30) continue。

## 5. UI 与日志

- 新卡片「受攻击召回」：开关 + 暂停时长；
- attackLoop 日志：`⚔️ 检测到被攻击，召回所有队伍`、`⏸️ 采集暂停 X 分钟`；恢复无需提示（轮次自然恢复）。

## 6. 测试

- `recallAllTroops.test.ts`：mock `detectTeamStates`，覆盖多队伍逐个召回、无队伍、同一坐标反复出现的防死循环、`failed` 路径；
- `gatherPauseStore.test.ts`：写入/过期/切号清零；
- useHomeLoop 集成部分以人工验证为主（与现有子循环一致）。

## 变更文件清单

| 文件 | 变更 |
|---|---|
| `plugins/rok/homeFeatures.ts` | 新增 2 字段 + 默认值 |
| `plugins/rok/utils/recallTroops.ts` | 新：从 attackBarbarian 抽出召回/检测逻辑 |
| `plugins/rok/actions/attackBarbarian.ts` | 改为引用 utils，行为不变 |
| `plugins/rok/actions/recallAllTroops.ts` | 新：召回所有城外队伍 action |
| `plugins/rok/index.ts` | 注册 action |
| `web/src/home/gatherPauseStore.ts` (+test) | 新：暂停期模块 store |
| `web/src/home/useHomeLoop.ts` | attackLoop 召回分支 + 采集循环暂停检查 + 切号清零 |
| `web/src/home/featureRegistry.ts` | 新卡片 + 持久化字段 |
