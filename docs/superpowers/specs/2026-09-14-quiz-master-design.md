# 国士无双自动答题 设计文档

日期:2026-09-14
状态:已与用户逐节确认

## 背景与目标

万国觉醒活动「国士无双」为选择题答题。当前用户手动流程:截图 → 发豆包 → 得到答案 → 回游戏点选项。本功能将此流程自动化:用户在前端点一次按钮,脚本完成一题的识别、作答与反馈记录。

### 约束

- 作答限时:复试 15 题(17s/14s/12s),终试 15 题(15s/12s/10s)。整条链路必须 ≤10 秒(最紧情况)。
- VLM 选定豆包(火山引擎方舟 API,doubao-vision 系列),用户手动验证过识别质量,国内直连。
- 单发模式:用户点一次按钮只答一题,下一题再次点击。无监视循环。

## 整体流程

```text
独立 action: quizMaster (用户点击「国士无双答题」按钮触发,单发一题)
│
├─ 1. 截屏 + OCR:识题干文本、选项文本及其坐标框
├─ 2. 题库查询:题干模糊匹配内存中的云端题库缓存
├─ 3. VLM 兜底:未命中 → 豆包 vision API,返回答案选项原文
├─ 4. 点击执行:按 OCR 定位的选项框中心点击
└─ 5. 反馈判定:识别对/错画面 → 答对则上报云端题库 → 结束
```

任何一环失败(OCR 不到、AI 超时、匹配不上)→ 该题放弃不点,截图存 `temp/debug/quiz/`,action 结束。绝不乱点。

## 模块划分

| 单元 | 位置 | 职责 |
|---|---|---|
| `quizMaster` action | `plugins/rok/actions/quizMaster.ts` | 单题流程编排、点击、超时控制;在 `plugins/rok/index.ts` 暴露 |
| 答题界面 OCR | `plugins/rok/vision/quizOcr.ts` | 题干+选项文本及坐标提取 |
| 豆包客户端 | `core/llm/DoubaoClient.ts` | 通用 VLM 调用封装(可复用) |
| 反馈判定 | `plugins/rok/vision/quizFeedback.ts` | 对/错画面模板匹配 |
| 题库服务 | `core/quiz/QuestionBank.ts` + server-auth 接口 | 拉取缓存、模糊查询、上报 |

## 详细设计

### 截屏与 OCR

- 用 `PluginContext` 现有截屏能力取全屏 PNG(1600×900)。
- 对固定区域跑 tesseract(`core/ocr/OcrService.ts`):题干区(屏幕上半)、选项区(下半)。
- 输出结构:

```ts
interface QuizScreen {
  question: string;
  options: { text: string; x: number; y: number; w: number; h: number }[];
}
```

- 选项坐标来自 OCR 词框(bbox),点击取框中心。

### 题库查询

- 条目:`{ question, answer, source, updatedAt }`。
- 归一化(去空格/标点)+ 编辑距离模糊匹配,阈值内即命中。
- action 启动时从云端全量拉取一次缓存到内存,答题过程只读内存。

### 豆包调用

- 发全屏截图 + prompt:提供 OCR 出的题干与选项文本,要求「只返回正确选项的原文,不要解释」。图片用于补充 OCR 漏识内容。
- 超时 8 秒,重试一次;仍超时则放弃该题并留 debug 截图。

### 点击执行

- 答案文本与 OCR 选项框模糊匹配(容忍标点差异)→ 点命中框中心。
- 匹配不上 → 不点,截图留 debug。

### 反馈判定

- 点击后等约 1~2 秒截屏。
- **像素颜色检测**(2026-09-14 用户截图确认):答错选项整框变红 + 叉,正确选项整框变绿 + 勾(2×2 选项布局)。检查被点选项框区域的平均色:绿色系 → 答对,红色系 → 答错,均不是 → 判定不出。无需模板匹配样图。
- 「答对」→ 上报 `{question, answer(选项原文), source: 'ai'|'bank'}`;「答错」→ 不上报但读取变绿的正确选项,一并入库(source 标记 `revealed`,错题也是题库养分);判定不出 → 不上报,截图留 debug。
- 开发样图:`temp/debug/quiz/sample-practice-feedback.png`。正式活动界面布局与习题演练如有差异,用正式活动截图再校准 OCR 区域。

### 云端题库(server-auth 新增)

- 表 `quiz_questions`:`id, question(归一化文本), answer, source, updated_at`;question 唯一索引。
- 接口:
  - `GET /api/quiz/questions` — 全量拉取;
  - `POST /api/quiz/questions` — 上报,已存在则更新 answer(同题多解以最新答对的为准)。
- 鉴权沿用 server-auth 现有设备凭证体系。
- 本地不做持久化文件,每次 action 启动拉取。

### 配置

- 新增 `doubaoApiKey`(用户自填,本地配置)。未配置时题库命中仍可用,未命中则放弃该题。
- `homeFeatures.ts` 不动:答题是独立按钮,不进挂机子循环。

## 前端入口

- `Home.tsx` 加「国士无双答题」卡片/按钮。
- 点击 → `POST /api/tasks` 创建 `quizMaster` 任务,复用现有任务体系(日志实时可见、同账号互斥)。
- 日志逐环节输出:OCR 题干、题库命中/AI 调用、点击选项、对/错判定。

## 失败处理与时间预算(最紧 10 秒)

| 环节 | 预算 | 失败动作 |
|---|---|---|
| 截屏+OCR | ~2s | 留 debug 截图,结束 |
| 题库查询 | <0.1s | 忽略,走 AI |
| 豆包调用(含重试) | ≤8s | 放弃该题,留 debug |
| 定位+点击 | ~0.5s | 匹配不上 → 不点,留 debug |
| 反馈判定 | ~2.5s | 判定不出 → 不上报 |

- 题库命中总耗时 ~3s;走 AI ~11s,可能压线。若实测慢:缩短 prompt、截图 JPEG 压缩(质量 80)提速。
- 不主动检测界面倒计时,靠总预算控制。

## 测试

- `quizOcr.test.ts`:真实答题截图验证题干/选项提取。
- `QuestionBank.test.ts`:模糊匹配、上报合并逻辑(mock HTTP)。
- 反馈判定:颜色检测用例(基于 `temp/debug/quiz/sample-practice-feedback.png`)。
- 豆包客户端:手动验证,不写自动化测试。

## 待办依赖

- [ ] 用户开通火山引擎方舟「在线推理」并取得普通 API key(coding plan 的 key 不适用,它只覆盖编码模型端点)。
