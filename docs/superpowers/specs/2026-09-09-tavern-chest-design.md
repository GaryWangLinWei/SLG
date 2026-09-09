# 领取酒馆宝箱 设计

日期：2026-09-09
状态：已与用户确认的设计，待实施

## 背景与目标

新增首页"辅助开关"功能：领取酒馆宝箱。酒馆中白银宝箱 CD 5 分钟且有次数限制，黄金宝箱 CD 1 天。目标是自动进入酒馆开启宝箱，并按宝箱余量自适应执行频率：还有宝箱可开时 5-6 分钟一查，一个都开不到时降频到 2 小时一查，减少无效进出。

## 流程（action 层）

新 action：`plugins/rok/actions/claimTavernChest.ts`，导出 `claimTavernChest(ctx, config): Promise<TavernChestResult>`，结果类型：

```ts
type TavernChestResult =
  | 'success'          // 本轮开到 ≥1 个宝箱
  | 'no_chest'         // 进入酒馆但没有可开启的宝箱
  | 'no_tavern_entry'  // 进不去酒馆（pop_jiuguan_btn 识别不到）
  | 'no_tavern_config' // 配置页未标记酒馆坐标
```

步骤：

1. `ensureInCity` + 重置城内视角；读 `config.buildingPositions` 中的酒馆坐标，缺失 → 直接返回 `no_tavern_config`。点击酒馆坐标。
2. 模板匹配 `templates/jiuguan/pop_jiuguan_btn.png`（阈值 0.7）→ 点击进入酒馆界面；找不到 → 点 (58, 50) 返回，返回 `no_tavern_entry`。
3. 模板匹配 `templates/jiuguan/btn_open.png`：找不到时——本轮尚未开到任何宝箱 → 返回 `no_chest`；已开到 ≥1 个 → 返回 `success`（正常收尾）。
4. 点击开启按钮，等待 5s。
5. 循环"找 `btn_sure.png` → 点击"直到找不到（上限 3 次，防卡死）：平常 1 次确认弹窗，开出统帅时 2 次。
6. 记"已开宝箱 ≥1"，回到步骤 3。总轮数上限 30（防异常界面死循环）。

日志约定：关键步骤 `[n/6]` 分步日志；结束打 `领取酒馆宝箱 → <result>`（与现有 `→` 结果约定一致）。

注册进 `plugins/rok/index.ts`：id `claim-tavern-chest`，name `领取酒馆宝箱`；run 前置 `ensureNoPopupBlocking(ctx, 'claim-tavern-chest')`，finally 恢复底栏状态（`ensureBottomBarState(ctx, 'collapsed')`）。

## 前端接线（5 处，参照领取联盟领土收益 / 迷雾探索）

1. `plugins/rok/homeFeatures.ts`：接口加 `claimTavernChestEnabled: boolean`，默认 `false`；登记进 `featureRegistry.ts` 的 `NON_CARD_BOOLEAN_KEYS`（否则 `featureRegistry.test.ts` 报红）。
2. `web/src/home/featureRegistry.ts`：辅助开关组（`auxiliary`，compact 布局），无参数面板。**启用时校验**（与迷雾探索一致）：`canEnable: (_f, options) => options.buildingOptions.includes('酒馆') ? null : '请在坐标配置页标记酒馆位置'`。
3. `web/src/home/useHomeLoop.ts`：
   - `hasAnyFeature` 大表达式加入 `features.claimTavernChestEnabled ||`；
   - `computeExpectedActions` 加 `if (f.claimTavernChestEnabled) exp.add('tavern-chest');`；
   - 新增 `tavernChestLoop` 独立子循环：首跑跳过 → 检查 `featuresRef.current.claimTavernChestEnabled && !autoWorldChat` → 未标记酒馆时 `pushLog('⚠️ 未标记酒馆位置，跳过领取酒馆宝箱')` + `markRoundDone` 短等（同迷雾探索模式）→ 抢锁 → `ensureGameRunning` → 创建并运行任务。
4. `web/src/home/summaries.ts`：`summarizeNoConfig` 接入（无参数功能）。

## CD 策略（前端循环内，按结果日志判定）

| 结果 | CD |
|---|---|
| `success`（开到宝箱） | 300-360s（5-6 分钟）±15% 抖动 |
| `no_chest`（一个没开到） | 7200s（2 小时）±15% 抖动 |
| `no_tavern_entry` 等其它失败 | 120s 短 CD 重试 |
| 未标记酒馆（前端本地判定） | 3600s（1 小时）后重查，配置好后自然恢复 |

判定方式与 rallyLoop 一致：匹配任务日志中的 `→ success` / `→ no_chest` 字符串。

## 不做的事（YAGNI）

- 不做黄金/白银宝箱区分（模板 `btn_open.png` 不区分，界面只有一个开启入口）
- 不做 PRO 锁定、不做参数配置面板
- 运行时不弹前端提示（提示只在启用开关时通过 `canEnable` 出现）

## 测试

- `featureRegistry.test.ts`：先加字段跑红（NON_CARD_BOOLEAN_KEYS 缺失即报），后补齐转绿；补一条 `canEnable` 用例（未标记酒馆 → 返回提示文案）。
- action 主流程为模板匹配+点击的薄封装，按仓库惯例不 mock ctx 做主流程测试；`npx tsc --noEmit` + `npx jest web/src/home/featureRegistry.test.ts` 作为回归门。
- 实机验证：标记酒馆坐标 → 开启开关 → 观察首轮日志（进酒馆、开宝箱次数、`→ success`）；白银领完后下一轮应打 `→ no_chest` 且 CD 变 2 小时。
