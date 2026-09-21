# 收取真香瓜（限时活动）功能设计

日期：2026-09-21
状态：已确认

## 目标

限时活动"收取真香瓜"：城内视角下按 4 个视角扫描并点击收取真香瓜，单次执行型 action，由首页子循环每 30 分钟周期调用。同时把首页"热门活动"分组改名为"限时活动"。

## 功能形态

- 分组改名：`web/src/home/featureRegistry.ts` 中 `hotActivity` 组 title 由 `'热门活动'` 改为 `'限时活动'`（组 id 不变）
- 配置字段仅 `collectMelonEnabled: boolean`（默认 false），卡片无其他参数
- 新子循环：开关开启时每 30 分钟执行一次 action（30min ± 15% 抖动，与现有循环 CD 风格一致）；复用 deviceBusy 锁（拿锁跑、finally 释放）；`autoWorldChat` 开启时让路；不参与 `computeExpectedActions` / 不调用 `markRoundDone`（非切号轮次型功能）；加入 `hasAnyFeature` 与 `Promise.all` 子循环列表

## action：`collect-melon`（单次执行）

`plugins/rok/actions/collectMelon.ts` 的 `collectMelon(ctx, config): Promise<{ found: boolean }>`：

1. `resetCityView(ctx, config)`（`plugins/rok/utils/location.ts`）重置城内视角
2. 用 `ctx.findAllImages([nangua1, nangua2 模板路径], 0.7, undefined, [0.7, 0.8, 0.9, 1, 1.1])` 多尺度匹配两张模板；模板位于 `plugins/rok/templates/event/zhengxianggua/`（nangua1.png、nangua2.png），经 `getTemplatesDir()` 拼接。先核对 `findAllImages` 实际签名（templatePaths、threshold、searchRegion、scales 顺序）后按实使用
3. 命中任意一个（任一模板任一尺度，尺度范围 [0.7, 0.8, 0.9, 1, 1.1]）→ 点击该结果中心 → 等 2s → 返回 `{ found: true }`
4. 未命中 → 依次滑动切换视角，每次滑动后等 2s 再执行步骤 2 的匹配：
   - 视角 2：(1237, 423) → (909, 429)
   - 视角 3：(711, 216) → (1190, 694)
   - 视角 4：(330, 543) → (711, 216)
5. 4 个视角都没找到 → 返回 `{ found: false }`，日志说明

滑动用 `ctx.swipe`（普通分段滑动，城内短距离）；匹配始终对当前画面全屏执行。

## 日志契约

action 结束前输出一行 `[MELON] found=true|false`，供子循环日志展示（本轮暂不解析该行做状态机，仅人读；格式固定便于未来扩展）。

## 错误处理

- action 开始时检查两个模板文件存在，任一缺失记日志直接返回 `{ found: false }`，不抛异常
- 所有等待走 `ctx.sleep`（可取消封装），保证用户停止即时响应

## 测试

- 匹配/点击/滑动依赖真机图像，不做自动化测试
- `npx tsc --noEmit` + web 侧 `vitest run src/home` 回归兜底；featureRegistry 既有测试覆盖卡片注册
