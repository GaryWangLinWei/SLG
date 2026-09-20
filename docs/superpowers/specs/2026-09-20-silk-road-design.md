# 丝绸之路（跟牛车）功能设计

日期：2026-09-20
状态：已确认

## 目标

新增"丝绸之路"首页功能：轮询世界地图上的丝绸之路活动开启标记。活动开启时跟随牛车；未开启时保证队伍停驻在用户配置的出发点附近。功能启动后独占运行，唯一停止条件是用户停止/切号。

## 功能形态

- 独立功能开关 `silkRoadEnabled`，配置字段仅 `silkRoadStartX` / `silkRoadStartY`（出发点坐标，默认 0,0）
- 架构：action `silkRoadCheck` 执行单轮检测，`Home.tsx` 子循环连续调用（方案 A）。复用现有 deviceBusy 锁机制，功能独占运行，不被其他功能插队
- 不自带队伍选择配置：出征时点击屏幕中心，按游戏默认选中的队伍出征

## 单轮流程（action 内部）

1. `ensureInWorld` 回城外视角
2. 模板匹配 `plugins/rok/templates/icon_niuche.png`（世界地图上的活动开启标记；模板路径经 `core/resourcePath.ts` 获取）
3. **识别到（活动开启）**：
   - 点击 (672,81) 定位牛车
   - 点击屏幕中心，跟随牛车
   - 等 8s，回步骤 1
   - 清空"前往出发点" flag（跟车意味着位置已变，之前的出征作废）
4. **识别不到（活动未开启）**：
   - OCR 读左上角当前坐标区（复用分享宝石矿的实现：截图 (330,9,208,36)、放大 3 倍、X/Y 标签锚定 + 冒号数字组兜底提取）。该逻辑抽成 `utils/` 下的可复用函数，`shareGem.ts` 改为调用同一实现
   - OCR 解析失败 → 视为距离超限，进入下面 ≥5 分支
   - 当前坐标距出发点 < 5 → 等 8s，回步骤 1
   - 距离 ≥ 5：
     - 队伍已在前往出发点途中（flag 为真）→ 等 8s，回步骤 1
     - 否则：`locateByCoord` 坐标搜索出发点 → 点击屏幕中心 → 默认队伍出征 → 置"前往中" flag，回步骤 1

### "前往中" flag

- 单轮 action 之外的状态，由 Home 子循环持有、作参数传入 action（类似 `recordedCoords` 的传递方式）
- 执行过一次出征后置真；之后距离仍超限只等待，不重复出征
- 跟车成功时清空；功能启动/切号时重置

## 首页接入

### 分组调整（`web/src/home/featureRegistry.ts`）

- `FeatureGroupId` 增加 `'hotActivity'`
- 分组定义插在 `alliance`（联盟功能）之后、`auxiliary`（辅助开关）之前：
  `{ id: 'hotActivity', title: '热门活动', layout: 'grid', icon: 'Sparkles' }`
- "丝绸之路"作为该分组第一个卡片注册；后续限时活动功能归入此分组

### 卡片

- 新面板 `web/src/home/panels/SilkRoadPanel.tsx`：仅出发点 X/Y 两个数字输入框
- 勾选框沿用现有规范（sr-only peer + 自绘方框、amber-500 选中色）

## 接入清单（按 adding-new-feature-checklist）

1. `plugins/rok/homeFeatures.ts`：`silkRoadEnabled`、`silkRoadStartX/Y` + 默认值
2. `plugins/rok/index.ts`：注册 `silkRoadCheck` action，参数含出发点坐标与前往 flag
3. `web/src/pages/Home.tsx`：新子循环（连续调用 action，循环内经 `featuresRef.current` 读配置）；切号/启动时重置前往 flag
4. `hasAnyFeature` / `computeExpectedActions` 等门卫加入 `silkRoadEnabled`
5. 前端：featureRegistry 分组、SilkRoadPanel、types/summaries 同步
6. 模板 `icon_niuche.png`（用户提供）提交至 `plugins/rok/templates/`

## 错误处理

- 模板匹配/截图异常：记日志，等 8s 重试，不中断子循环
- OCR 失败：按设计视为距离超限
- 所有等待走可取消封装（`ctx.sleep`），保证用户停止即时响应

## 测试

- 纯逻辑抽函数做 Jest 单测：距离判定（<5 / ≥5 / OCR 失败→超距离）、前往 flag 的置位/清空规则；ctx mock 方式参照 `shareGem.test.ts`
- 图像识别路径依赖真机，不做自动化测试
