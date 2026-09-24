# 自动打野双模式设计（搜索面板 / YOLO 视野识别）

日期：2026-09-24
状态：已与用户确认设计方向，待实施

## 背景与目标

当前自动打野（`plugins/rok/actions/attackBarbarian.ts`）每次攻击都走游戏内搜索面板：开面板 → OCR 读级/设级 → 点搜索 → 等 2.5s → 找攻击按钮，单次开销 5~8 秒，且搜不到时白搜。

已训练好的 `barbarian.onnx`（yolov8n，输入 1280，单类别，mAP50≈0.995）可直接识别屏幕上的野蛮人斧头标记。目标：提供**两种打野方式**供用户选择——

- `search`（现状，默认）：搜索面板模式，精确控级，代码不动
- `vision`：YOLO 直接在屏幕上找斧头，点击即行军，等级靠徽章识别尽力过滤

## 关键前提（已验证的事实）

1. **点击斧头直接行军攻击**，没有目标信息弹窗，点击前无法从游戏 UI 获得等级 → 等级只能靠斧头下方的数字徽章
2. **徽章数字高度 6~16px**（随地图缩放/透视变化），游戏字体风格化、对比度低
3. **tesseract OCR 不可用**：实机数据上直接 OCR 成功率 30~40%，且失败模式是空串（多轮预处理实验均失败）
4. **固定缩放下专用模板匹配可用**：HSV 提取白徽章 + 暗像素数字组件 + 字形模板匹配，实机小样本上提取 17/21、识别测试 6/8，错误为相邻等级（23→21、25→23），无跨档错乱；跨缩放混合数据下为 0/40（尺度混乱是致命的，实机缩放固定是前提）
5. `detectBarbariansWithScreenshot()` 已存在于 `PluginContext`（含 UI 区域过滤），可直接复用
6. 选队/行军/体力/驻扎等待/召回/治疗后半段链路与目标获取方式无关，可整体复用

## 总体结构

`attackBarbarian` 入口签名不变，`AttackBarbarianParams` 新增 `mode`：

```ts
mode?: 'search' | 'vision'   // 缺省 'search'
```

新增/改动单元：

| 单元 | 类型 | 职责 |
|---|---|---|
| `plugins/rok/utils/barbarianVision.ts` | 新增 | 徽章读级（BadgeLevelReader）+ vision 模式的候选收集与扫描循环 |
| `plugins/rok/actions/attackBarbarian.ts` | 修改 | 主流程按 mode 分支；vision 分支复用后半段链路 |
| `plugins/rok/homeFeatures.ts` | 修改 | 新增 3 个配置项（见 §5） |
| `web/src/pages/Home.tsx` | 修改 | 打野卡片的方式切换与次级选项 UI |
| `plugins/rok/index.ts` | 修改 | 配置透传、computeExpectedActions 核对 |
| `plugins/rok/templates/digits_barbarian/` | 新增 | 徽章数字模板 digit_0.png ~ digit_9.png |

## vision 模式主流程

```
ensureInWorld
→ [扫描循环, 最多 visionMaxSweeps 轮]:
    截图 → ctx.detectBarbariansWithScreenshot(0.5)
    → 对每个检测框: BadgeLevelReader.readLevel() 三档分类:
        命中允许等级范围   → 加入候选队列(按置信度降序)
        确定不在范围       → 丢弃
        读不出/低置信度    → 按 visionUncertainLevel 配置: attack(默认,进队列) | skip
    → 依次消费候选队列: 点击斧头(直接行军) → 攻击计数+1
        → 等待驻扎(waitForTopZhuzha 复用) → 驻扎位发起下次(marchFromGarrison 复用)
        → 计数达到 count → 跳出
    → 候选用尽且还需继续 → 平移地图一屏 → 下一轮
→ 扫描完毕次数仍不足 → 回退 search 模式跑完剩余次数(复用现有 searchWithinRange 全套)
→ 末次召回 + 治疗收尾(现有逻辑)
```

- 点击即行军、不可反悔，误打成本 = 一次体力；靠点击前的徽章过滤压低误打概率
- 每次攻击后仍执行现有的队伍计数 OCR 预检（无空闲队伍则停）

## 徽章等级识别模块（BadgeLevelReader）

接口：

```ts
class BadgeLevelReader {
  readLevel(screenshot: Buffer, axeBox: {x,y,w,h}): { level: number; confidence: number } | null
}
```

实现要点（全部已在 spike 中验证）：

1. 从 `axeBox` 推导徽章搜索窗：`y ∈ [box底部-20%h, box底部+55%h]`、`x ∈ box±2px`
2. HSV 白徽章：`S<90 & V>150` 最大连通块（形态学开运算去噪），宽 20~55px、高 10~32px 之外返回 null
3. 徽章内暗数字：`V<130` 连通块，面积≥10、高≥8；组件数 1~2 之外返回 null（数字粘连的投影切分留待后续迭代，先不做）
4. 数字识别：组件高度归一化到 18px 后与模板做归一化互相关（`DigitTemplateMatcher` 同款算法），每数字取最优，综合置信度 = 各位分数的调和平均，<0.5 返回 null
5. 模板来源：`templates/digits_barbarian/digit_N.png`（从实机截图人工确认制作）；运行时把（徽章图，读值）落到 `temp/barbarian_levels/` 供人工审核后扩充模板库

## 地图扫描策略

- 平移步长：每次滑动约半屏（`swipe` 固定坐标），方向蛇形：右 → 下 → 左 → 下
- 每次平移后等 1.5s 画面稳定
- `visionMaxSweeps` 默认 4；配置 0 表示不平移，扫不到立即回退 search

## 配置与前端

`homeFeatures.ts` 新增（全部进 RokConfig，老配置缺字段时回落默认值）：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `attackMode` | `'search' \| 'vision'` | `'search'` | 打野方式 |
| `visionMaxSweeps` | number | 4 | vision 模式地图扫描轮数，0=不扫 |
| `visionUncertainLevel` | `'attack' \| 'skip'` | `'attack'` | 徽章读不出时的行为 |

前端：打野卡片增加"打野方式"切换（搜索面板 / 视野识别），选视野识别时显示两个次级选项。勾选框样式遵循现有 sr-only peer 规范（amber-500 选中色）。

## 错误处理与降级

- BadgeLevelReader 任何异常 → 返回 null（按 uncertain 配置处理），不影响点击流程
- vision 模式整轮检测异常（模型加载失败等）→ 记日志后自动回退 search 模式，不打断挂机
- `detectBarbariansWithScreenshot` 模型未加载时返回空数组，同样触发回退

## 测试

- `barbarianVision.test.ts`：徽章提取（用 `D:/YOLO/work/level_rt` 实机截图裁剪做 fixture，mock 图片读取）、数字分类、三档分类逻辑、配置解析
- `attackBarbarian` 现有测试保持全绿；新增 vision 分支的编排测试（mock ctx 检测返回，验证回退与计数逻辑）
- search 模式行为零变更，现有用例即回归保障

## 明确不做（YAGNI）

- 不做数字粘连的投影切分（先靠返回 null 兜底）
- 不做徽章模板的自动入库（先人工审核，跑通后再自动化）
- 不做视野模式下的最低/最高等级硬过滤之外的等级策略
- 不改 search 模式的任何现有行为
