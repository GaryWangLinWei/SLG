# 驿站购买 设计

日期：2026-09-13
状态：已与用户确认的设计，待实施

## 背景与目标

新增首页"驿站购买"功能：自动进入驿站购买货架上的木材/粮食商品，支持按排勾选，配合免费刷新按钮每轮最多购买两遍。独立循环每 1 小时执行一次（±15% 抖动）。

## 流程（action 层）

新 action：`plugins/rok/actions/buyStationGoods.ts`，注册 id `buy-station-goods`，name `驿站购买`。

参数：`rows: { row1: boolean; row2: boolean; row3: boolean; row4: boolean }`（前端 4 个勾选框）。

结果类型：

```ts
type BuyStationGoodsResult =
  | 'success'            // 正常完成（两轮购买，或第一轮后无免费刷新按钮）
  | 'no_station_entry'   // icon_sealing.png 识别不到，未进驿站
  | 'no_rows_selected';  // 前端一个排都没勾选（理论上前端已拦，action 兜底）
```

步骤：

1. **重置城内视角**：`resetCityView(ctx, config)`。
2. **进驿站**：匹配 `templates/yizhan/icon_sealing.png`（阈值 0.7，单 scale）→ 点击进入驿站界面；匹配不到 → 直接结束，返回 `no_station_entry`（不点返回）。
3. **买排** `buyRow()`：在区域 `(433, 234)-(1378, 801)` 内用 `findAllImagesMultiTemplate`（`yizhan/wood.png` + `yizhan/food.png`，阈值 0.8，参照 collectResources 的多模板循环写法）循环"匹配 → 点击（点击即买，无二次确认弹窗）→ 等 1.2s"，直到一轮无命中。
4. **排间滑动**：`ctx.swipeHuman(910, 631, 911, 320, 500, { mode: 'fling' })`，滑动后等 1.5s 让列表稳定。
5. **主流程**：对 row1→row4 依次处理——勾选的排执行买排；未勾选的排**只滑动不买**（保持滚动位置对齐）；每排处理完（除最后一排 row4）执行排间滑动。
6. **免费刷新**：四排处理完 → 匹配 `templates/yizhan/btn_freerefresh.png`（阈值 0.7，单 scale）：
   - 识别不到 → 点 (1362, 109) 返回按钮，结束，返回 `success`；
   - 识别到 → 点击，等列表刷新后回到步骤 3 执行第二轮（列表回顶部，从第 1 排重新开始，勾选逻辑同上）。
7. **第二轮结束** → 点 (1362, 109) 返回按钮，结束，返回 `success`。

日志约定：分步日志 `[n/6]`；结束由注册层统一打印 `驿站购买 → <result>`（每轮恰好一条）。

注册进 `plugins/rok/index.ts`：run 前置 `ensureNoPopupBlocking(ctx, 'buy-station-goods')`，参数从 params 取 rows。

## 前端接线

1. `plugins/rok/homeFeatures.ts`：
   - `stationBuyEnabled: boolean`（默认 `false`）
   - `stationBuyRow1..Row4: boolean`（默认 `true`，开箱即用）
   - 4 个子勾选字段登记进 `featureRegistry.ts` 的 `NON_CARD_BOOLEAN_KEYS`
2. `web/src/home/featureRegistry.ts`：`city` 组卡片「驿站购买」，`enabledKey: 'stationBuyEnabled'`，带 Panel（无 `canEnable`——驿站走模板识别，不依赖建筑坐标标记）；无 PRO 锁定。
3. `web/src/home/panels/StationBuyPanel.tsx`：4 个勾选框「购买第一排资源 / 购买第二排加速 / 购买第三排增益 / 购买第四排道具」，勾选框样式遵循既有规范：`sr-only peer` 隐藏 input + 自绘方框（选中 `bg-amber-500 border-amber-500 text-white` + lucide `Check`），外层 label 随主开关禁用（参照 GemGatherPanel 的拟人滑动勾选框写法）。
4. `web/src/home/useHomeLoop.ts`：
   - `hasAnyFeature` 加入 `features.stationBuyEnabled`；
   - `computeExpectedActions` 加 `if (f.stationBuyEnabled) exp.add('station-buy');`；
   - 新增 `stationBuyLoop` 独立子循环（结构照抄 tavernChestLoop）：首跑跳过 → `featuresRef.current.stationBuyEnabled && !autoWorldChat` 守卫 → **4 个排勾选全 false 时跳过本轮**（不占锁不启动游戏，短周期唤醒）→ 抢锁 → `ensureGameRunning` → 创建并运行 `buy-station-goods`（params 传 rows）→ 许可证过期处理 → `markRoundDone('station-buy', isSuccess)` → CD 等待响应 `cooldownResetSeq`/`isStopped()`；
   - CD：固定 3600s（1 小时）±15% 抖动；`no_station_entry` 等失败也是同一 CD（驿站随时在，下一小时再试即可）；
   - 加入 `Promise.all` 启动集合。
5. `web/src/home/summaries.ts`：若有功能枚举/白名单则同步（参照 tavernChest 的处理）。

## 不做的事（YAGNI）

- 不做商品类型区分（只认 wood/food 两个模板，其它货架商品不买）
- 不做购买次数上限/花费统计
- 不做 PRO 锁定、无 `canEnable` 校验
- 免费刷新只刷一次（两轮），不做多轮刷新

## 测试

- `featureRegistry.test.ts`：新增布尔字段后先跑红（NON_CARD_BOOLEAN_KEYS 缺失即报），补齐转绿。
- `npx tsc --noEmit` 回归门。
- 实机验证：勾选开关 → 观察两轮购买日志（进驿站、各排点击数、刷新、返回）；四排全不勾 → 循环跳过。
