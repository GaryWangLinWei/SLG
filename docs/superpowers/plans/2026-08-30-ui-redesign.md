# 首页 UI 重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把首页从「20 个功能纵向平铺、参数全部内联」的 4372 行单文件，改成「功能卡片网格 + 参数居中弹窗」的响应式界面，视觉上转为克制中性风格，同时把 UI 从调度逻辑中拆出来。

**Architecture:** 引入一张**功能注册表**（`featureRegistry.ts`）作为唯一事实来源，每个功能一条记录声明分组、标题、开关字段、摘要函数与参数面板组件。UI 层由通用组件（`FeatureCard` / `FeatureGrid` / `ParamModal` / `CompactToggleRow`）驱动注册表渲染，各功能的参数 JSX 从 `Home.tsx` 原样搬进 `panels/` 下独立文件。约 2800 行调度逻辑**逻辑零改动**整体搬进 `useHomeLoop.ts`。

**Tech Stack:** React 18 + TypeScript + Tailwind CSS 3 + Vite 4 + Vitest 2 + lucide-react（本计划新增）

**设计文档:** `docs/superpowers/specs/2026-08-30-ui-redesign-design.md`

---

## 给实施者的必读背景

你可能对这个仓库零了解，先读这一节。

### 这是什么项目

《万国觉醒》（ROK）手游自动化助手。Electron 桌面应用，内嵌一个 React 前端（`web/`）和一个 Koa 后端（`server/`），后端通过 ADB 控制 Android 模拟器，用模板匹配 / YOLO / OCR 识别画面。

### 首页在干什么

`web/src/pages/Home.tsx`（4372 行）是整个产品的主界面，职责有两块：

1. **配置** —— 约 20 个自动化功能的开关和参数（采集宝石、打野、攻打城寨、升级建筑……）
2. **调度** —— 用户点「开始运行」后，前端起若干个长生命周期的 async 子循环，各自按节奏调后端 action，并用一把设备锁（`deviceBusy`）串行化。

本次重构**只动第 1 块**。第 2 块整体搬家、逻辑一行不改。

### 三个必须原样保住的行为（历史踩坑）

1. **子循环内读配置一律走 `featuresRef.current`，绝不读闭包快照 `features`。**
   子循环是长生命周期 IIFE，闭包里的 `features` 永远是启动那一刻的值。切号后 `setFeatures` 更新了 state 和 ref，但闭包变量不变——读闭包会导致新账号沿用旧账号配置，或者守卫条件永远不满足造成死循环。
2. **PRO 功能锁定**：`PRO_FEATURES = ['gemGather', 'autoSwitchAccount', 'joinRally', 'shareGem', 'attackBarbarian']`，非 pro 授权时这些功能不可开启并显示 PRO 角标。
3. **切号时加载 profile 配置**：切换配置方案会载入该方案的功能开关并合并进当前 features，同时保留全局字段。

### 常用命令

```bash
# 后端（Koa API，:3000）
npm run server

# 前端（Vite，:5173，/api 代理到 :3000）
cd web && npm run dev

# 前端类型检查 + 构建。VITE_APP_EDITION 必须给，否则 vite.config.ts 直接 throw
cd web && VITE_APP_EDITION=main npm run build

# 前端单元测试（vitest）—— 只覆盖 vitest.config.ts include 列出的 7 个文件
cd web && npx vitest run
cd web && npx vitest run src/home/summaries.test.ts

# web/src/utils/ 下的 5 个测试走的是**根 jest**，不是 vitest。只跑 vitest 会漏掉 56 个用例
npx jest web/src/utils --runInBand

# Windows 上清理残留 node 进程
# PowerShell: Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force
```

**前端测试分属两个 runner，别只跑一半。** 项目里 12 个 web 侧测试文件是这样分的：

| Runner | 覆盖 | 用例数 |
|---|---|---|
| vitest（`web/` 下） | `web/vitest.config.ts` 的 `include` **显式列表** | 93 |
| 根 jest | `jest.config.js` 的 `roots` 含 `web/src/utils`，`testMatch: **/*.test.ts` | 56 |

也就是说 `web/src/utils/runningControlView.test.ts` 之类**不在 vitest 白名单里、但并非孤儿**——它由根 jest 跑。反过来，`web/src/home/` 下的测试不在 jest 的 roots 里，只有 vitest 跑。

真实总数是 **149**。本计划各任务里的 `npx vitest run` 只验证前 93 个；改动涉及 `web/src/utils/` 时必须另外跑 `npx jest web/src/utils`。**不要**跑根目录的全量 `npm test`——它含 ONNX / 图像识别测试，会处理 `temp/` 里的真实截图，很慢。

注意：根目录的 `npm run lint` 指向已不存在的 `src/**/*.ts`，**不是**有效的 lint 命令，不要用它来声称 lint 通过。

### 绝对不要用 `git add -A`

**这个仓库在本次重构期间有并行开发。** 工作区里随时可能存在别人未提交的改动（已实际出现过：`server-auth/` 下 338 行激活码后台的半成品工作）。`git add -A` 会把这些一起卷进本分支的提交，污染他人工作、也让本分支的历史失去意义。

本计划的全部改动都在 `web/` 之下，所以一律用：

```bash
git add web/
```

或者列出确切文件路径。提交前先 `git status --short` 看一眼，确认暂存区里只有你这个任务该改的文件。如果发现 `web/` 之外有你没动过的改动，**不要管它们，也不要 stash**，那是别人的工作。

### 反证实验的恢复方式：先看工作区脏不脏

计划里多处要求做「反证实验」——临时把实现改坏，确认测试真的会红，再恢复。这是为了证明一条绿色测试**有能力**发现问题，而不只是当前碰巧通过。

恢复时注意：

- 如果那个文件相对 HEAD **是干净的**（例如评审者在已提交的代码上做实验），用 `git checkout -- <file>` 恢复，然后确认 `git diff --stat -- web/` 为空。
- 如果那个文件**是脏的**（例如实施者的改动还没提交），**绝对不要**用 `git checkout --` —— 它会把未提交的工作一起抹掉。改用编辑器单点回改那一处，然后用 `grep` 确认改回来了、跑全量测试和 `tsc` 确认复原。

判断方法：做实验前先 `git status --short` 看一眼那个文件在不在列表里。

### 新建 web 侧测试文件必须登记白名单

`web/vitest.config.ts` 的 `test.include` 是一份显式文件清单，不是 glob：

```ts
include: ['src/edition.test.ts', 'src/pages/HomeHelpIcons.test.ts', 'viteConfig.test.ts'],
```

新建的 `*.test.ts` **不会**被自动发现。漏登记有两种表现，都容易骗过人：跑单文件时报 `No test files found, exiting with code 1`；跑全量时该文件被静默跳过——测试总数不变，看起来像全绿。

本计划中 Task 4、Task 6、Task 19 都新建测试文件，必须同步往这一行追加。**Task 19 还要把被删除的 `src/pages/HomeHelpIcons.test.ts` 从白名单移除**，否则 vitest 会因找不到文件而报错。

### 目标文件结构

```
web/src/home/
  useHomeLoop.ts            ← 调度逻辑（约 2800 行，原样搬入）
  featureRegistry.ts        ← 功能注册表 + 分组定义 + 类型
  featureRegistry.test.ts   ← 完备性测试
  summaries.ts              ← 每个功能的摘要纯函数
  summaries.test.ts
  components/
    RunControlBar.tsx
    AccountScheduleBar.tsx
    FeatureGrid.tsx
    FeatureCard.tsx
    CompactToggleRow.tsx
    ParamModal.tsx
    LogPanel.tsx
  panels/
    GemGatherPanel.tsx      GatherResourcesPanel.tsx   CollectResourcesPanel.tsx
    BarbarianPanel.tsx      RallyFortPanel.tsx         JoinRallyPanel.tsx
    TrainTroopsPanel.tsx    UpgradeBuildingsPanel.tsx  ResearchPanel.tsx
    ProduceMaterialPanel.tsx DonateAlliancePanel.tsx   WorldChatPanel.tsx
    ReconnectPanel.tsx      AccountSchedulePanel.tsx
web/src/styles/tokens.css   ← 颜色 / 圆角 / 间距 CSS 变量
web/src/pages/Home.tsx      ← 只留容器与装配，目标 200 行内
```

### 阶段总览与安全检查点

| 阶段 | 内容 | 检查点 |
|---|---|---|
| 0 | 清理死代码、接通 `/tasks` 导航 | 应用可正常启动 |
| 1 | 设计 token + 装 lucide-react | 视觉未变 |
| 2 | 注册表 + 摘要纯函数（真 TDD） | 新测试通过，UI 未接线 |
| 3 | 通用组件外壳 | 组件已存在但未使用 |
| 4 | 抽 `useHomeLoop`（纯搬家） | **关键检查点：应用行为与重构前完全一致** |
| 5 | 13 个参数面板搬家 | 每搬一个都能构建 |
| 6 | 组装新 Home.tsx | 新 UI 可用 |
| 7 | 视觉收敛 + 完整验证 | 全部验收清单通过 |

阶段 4 结束时应用必须和重构前**行为完全一致**。如果那时发现异常，先修好再进阶段 5——不要把调度问题和 UI 问题混在一起排查。

---

## 阶段 0：清理

### Task 1: 删除死代码，接通 /tasks 导航，移除 /plugins

`Dashboard.tsx` 和 `Device.tsx` 没有被任何文件引用。`/plugins` 页面按设计文档删除；`/tasks` 从「只能靠日志区小链接进入」改为导航栏正式入口。

**Files:**
- Delete: `web/src/pages/Dashboard.tsx`
- Delete: `web/src/pages/Device.tsx`
- Delete: `web/src/pages/Plugins.tsx`
- Modify: `web/src/App.tsx`（第 5 行 import、第 485 行路由、第 187 行附近导航链接）

- [ ] **Step 1: 确认三个文件确实没有被引用**

```bash
cd /d/SLG && grep -rn "Dashboard\|pages/Device\|PluginsPage" web/src electron server --include=*.ts --include=*.tsx
```

预期输出：只有 `web/src/App.tsx` 里的 `PluginsPage` import 与路由两处，以及 `web/src/pages/Plugins.tsx` 自身的 `export function PluginsPage`。**不应该**出现 `Dashboard` 或 `pages/Device` 的任何命中。

如果出现了别的命中，停下来报告，不要继续删。

- [ ] **Step 2: 删除三个文件**

```bash
cd /d/SLG && git rm web/src/pages/Dashboard.tsx web/src/pages/Device.tsx web/src/pages/Plugins.tsx
```

- [ ] **Step 3: 从 App.tsx 移除 PluginsPage 的 import 和路由**

删除 `web/src/App.tsx` 第 5 行：

```tsx
import { PluginsPage } from './pages/Plugins';
```

删除 `<Routes>` 内的这一行：

```tsx
                    <Route path="/plugins" element={<PluginsPage />} />
```

- [ ] **Step 4: 在导航栏加入「任务日志」入口**

在 `web/src/App.tsx` 中，紧跟在「坐标配置」链接之后（第 187 行之后）插入：

```tsx
        <Link to="/tasks" className={linkClass('/tasks')} style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>任务日志</Link>
```

- [ ] **Step 5: 类型检查 + 构建**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功，无 TypeScript 错误。若报 `Cannot find module './pages/Plugins'`，说明 Step 3 的 import 没删干净。

- [ ] **Step 6: 跑现有前端测试**

```bash
cd /d/SLG/web && npx vitest run
```

预期：全部通过（此时 `Home.tsx` 还没动，`HomeHelpIcons.test.ts` 仍应通过）。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "chore(web): 删除死代码 Dashboard/Device/Plugins，导航栏接入任务日志"
```

---

## 阶段 1：设计 token 与图标库

### Task 2: 建立 CSS 变量 token 层

克制中性风格的颜色/圆角集中定义为 CSS 变量，后续组件只引用变量。这样将来加深色主题只需新增一套变量值。

**Files:**
- Create: `web/src/styles/tokens.css`
- Modify: `web/src/index.css`（顶部加 import）

- [ ] **Step 1: 创建 token 文件**

```css
/* web/src/styles/tokens.css
 * 克制中性风格的设计 token。
 * 组件一律引用变量，不要在组件里写死颜色——将来加深色主题只需在此新增一套变量值。
 */
:root {
  /* 背景层级：页面 → 卡片 → 输入框 */
  --bg-page: #fafafa;
  --bg-surface: #ffffff;
  --bg-subtle: #f4f4f5;

  /* 边框 */
  --border-default: #e4e4e7;
  --border-strong: #d4d4d8;

  /* 文字层级 */
  --text-primary: #18181b;
  --text-secondary: #71717a;
  --text-muted: #a1a1aa;
  --text-disabled: #c4c4c8;

  /* 强调色：仅用于「运行中」状态点与开关开启态 */
  --accent: #16a34a;
  --accent-soft: rgba(22, 163, 74, 0.15);

  /* 主按钮：近黑色，不用渐变 */
  --action: #18181b;
  --action-hover: #27272a;
  --action-text: #ffffff;

  /* 危险 / 警示 */
  --danger: #dc2626;
  --warning: #d97706;
  --warning-bg: #fffbeb;
  --warning-border: #fcd34d;

  /* 独占模式区（自动喊话）用的区分色 */
  --exclusive-bg: #fdf4ff;
  --exclusive-border: #e9d5ff;

  /* 日志区（深色） */
  --log-bg: #1e293b;
  --log-text: #94a3b8;

  /* 圆角统一 8px；仅开关/状态点用全圆 */
  --radius: 8px;
  --radius-sm: 6px;
  --radius-full: 9999px;

  /* 间距 */
  --gap-card: 10px;
  --gap-section: 20px;
}
```

- [ ] **Step 2: 在 index.css 顶部引入**

在 `web/src/index.css` 最开头（`@tailwind base;` 之前）加一行：

```css
@import './styles/tokens.css';
```

同时把 `body` 规则改为使用 token：

```css
body {
  margin: 0;
  padding: 0;
  background: var(--bg-page);
  color: var(--text-primary);
}
```

- [ ] **Step 3: 构建验证变量已生效**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。`@import` 必须在文件最顶部，否则 PostCSS 会警告 `@import must precede all other statements`——若出现该警告，说明位置放错了。

- [ ] **Step 4: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(web): 新增克制中性风格的 CSS 变量 token 层"
```

---

### Task 3: 安装 lucide-react

**Files:**
- Modify: `web/package.json`

- [ ] **Step 1: 安装**

```bash
cd /d/SLG/web && npm install lucide-react
```

- [ ] **Step 2: 确认按需引入可用**

```bash
cd /d/SLG/web && node -e "console.log(require('./package.json').dependencies['lucide-react'])"
```

预期：打印出版本号（形如 `^0.x.x`）。

- [ ] **Step 3: Commit**

```bash
cd /d/SLG && git add web/package.json web/package-lock.json && git commit -m "chore(web): 引入 lucide-react 图标库"
```

---

## 阶段 2：摘要函数与功能注册表（真 TDD）

这一阶段全是纯函数，用严格 TDD：先写测试、跑到失败、再实现、跑到通过、提交。

**摘要规则**（来自设计文档）：只取 2-3 项「今天怎么跑」最有区分度的字段（模式 / 队伍 / 节奏）。像最大采集距离、搜索权重、滑动等待这类调完就忘的字段**不上摘要**。摘要只负责「扫一眼确认没配错」。

### Task 4: 采集类与军事类摘要函数

**Files:**
- Create: `web/src/home/summaries.ts`
- Test: `web/src/home/summaries.test.ts`

- [ ] **Step 1: 写失败的测试**

创建 `web/src/home/summaries.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FEATURES, type HomeFeatures } from '../../../plugins/rok/homeFeatures';
import {
  summarizeGemGather,
  summarizeGatherResources,
  summarizeCollectResources,
  summarizeBarbarian,
  summarizeRallyFort,
  summarizeJoinRally,
} from './summaries';

/** 用默认配置做基底，只覆盖关心的字段，避免每个用例手写 80 个字段 */
const f = (overrides: Partial<HomeFeatures> = {}): HomeFeatures => ({
  ...DEFAULT_HOME_FEATURES,
  ...overrides,
});

describe('summarizeGemGather', () => {
  it('默认配置显示模式、队伍、活跃/休息节奏', () => {
    expect(summarizeGemGather(f())).toBe('普通 · 队伍1 · 3h/1h');
  });

  it('多队伍按逗号连接', () => {
    expect(summarizeGemGather(f({ gemGatherMode: 'mixed', gemGatherTeams: [2, 3, 4] })))
      .toBe('混合 · 队伍2,3,4 · 3h/1h');
  });

  it('专注模式与自定义节奏', () => {
    expect(summarizeGemGather(f({ gemGatherMode: 'focus', gemGatherActiveHours: 4, gemGatherRestHours: 2 })))
      .toBe('专注 · 队伍1 · 4h/2h');
  });

  it('没有选队伍时给出提示而不是空串', () => {
    expect(summarizeGemGather(f({ gemGatherTeams: [] }))).toBe('普通 · 未选队伍 · 3h/1h');
  });

  it('分享宝石矿模式下不采集，摘要改为说明该模式', () => {
    expect(summarizeGemGather(f({ shareGemEnabled: true }))).toBe('分享宝石矿（小号用）');
  });
});

describe('summarizeGatherResources', () => {
  it('默认 4 项资源，显示前两项加总数', () => {
    expect(summarizeGatherResources(f())).toBe('农田L5 · 伐木场L4 · 等 4 项');
  });

  it('只有两项时不加总数后缀', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '农田', level: 5 }, { type: '石矿', level: 3 }],
    }))).toBe('农田L5 · 石矿L3');
  });

  it('空 type 的槽位不计入', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '金矿', level: 2 }, { type: '', level: 1 }, { type: '', level: 1 }],
    }))).toBe('金矿L2');
  });

  it('全部未选时给出提示', () => {
    expect(summarizeGatherResources(f({
      gatherTasks: [{ type: '', level: 1 }],
    }))).toBe('未选资源类型');
  });
});

describe('summarizeCollectResources', () => {
  it('显示间隔分钟', () => {
    expect(summarizeCollectResources(f({ collectResourcesIntervalMinutes: 30 }))).toBe('每 30 分钟');
  });

  it('默认间隔为 240 分钟', () => {
    expect(summarizeCollectResources(f())).toBe('每 240 分钟');
  });
});

describe('summarizeBarbarian', () => {
  it('默认为 ±2 等级模式', () => {
    expect(summarizeBarbarian(f())).toBe('L5±2 · 5次 · 队伍1');
  });

  it('固定等级模式不带后缀', () => {
    expect(summarizeBarbarian(f({ attackBarbarianLevelMode: 'fixed' }))).toBe('L5 · 5次 · 队伍1');
  });

  it('±1 模式与自定义次数、队伍', () => {
    expect(summarizeBarbarian(f({
      attackBarbarianLevelMode: 'plusMinus1',
      attackBarbarianLevel: 4,
      attackBarbarianCount: 20,
      attackBarbarianTeam: 3,
    }))).toBe('L4±1 · 20次 · 队伍3');
  });
});

describe('summarizeRallyFort', () => {
  it('等级为 0 表示不限等级', () => {
    expect(summarizeRallyFort(f())).toBe('等级不限 · 队伍1');
  });

  it('指定等级时显示等级', () => {
    expect(summarizeRallyFort(f({ rallyFortLevel: 4, rallyFortTeam: 2 }))).toBe('L4 · 队伍2');
  });

  it('开启备用队伍时追加备用队编号', () => {
    expect(summarizeRallyFort(f({
      rallyFortLevel: 4,
      rallyFortFallbackTeam: true,
      rallyFortFallbackTeamNum: 5,
    }))).toBe('L4 · 队伍1 · 含备用队5');
  });
});

describe('summarizeJoinRally', () => {
  it('默认两个目标都开', () => {
    expect(summarizeJoinRally(f())).toBe('城寨+洛哈尔 · 距离50 · 队伍1');
  });

  it('只开城寨', () => {
    expect(summarizeJoinRally(f({ joinRallyTargetLohar: false })))
      .toBe('城寨 · 距离50 · 队伍1');
  });

  it('两个目标都关时给出提示', () => {
    expect(summarizeJoinRally(f({ joinRallyTargetFort: false, joinRallyTargetLohar: false })))
      .toBe('未选集结目标');
  });

  it('使用默认队伍时不显示队伍编号', () => {
    expect(summarizeJoinRally(f({ joinRallyUseDefaultTeam: true })))
      .toBe('城寨+洛哈尔 · 距离50 · 默认队伍');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /d/SLG/web && npx vitest run src/home/summaries.test.ts
```

预期：失败，报 `Failed to resolve import "./summaries"`。

- [ ] **Step 3: 实现这 6 个函数**

创建 `web/src/home/summaries.ts`：

```ts
import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';

/**
 * 功能卡片上的只读摘要。
 *
 * 规则：只放 2-3 项「今天怎么跑」最有区分度的字段（模式 / 队伍 / 节奏）。
 * 最大采集距离、搜索权重、滑动等待这类调一次就忘的参数不要放进摘要——
 * 摘要的职责是让用户扫一眼确认没配错，不是复述全部配置。
 */

const GEM_MODE_LABEL: Record<HomeFeatures['gemGatherMode'], string> = {
  normal: '普通',
  focus: '专注',
  mixed: '混合',
};

export function summarizeGemGather(f: HomeFeatures): string {
  // 分享宝石矿（小号用）与采集互斥：开启时本功能只分享不采集，摘要直接说明模式
  if (f.shareGemEnabled) return '分享宝石矿（小号用）';
  const teams = f.gemGatherTeams.length > 0 ? `队伍${f.gemGatherTeams.join(',')}` : '未选队伍';
  return `${GEM_MODE_LABEL[f.gemGatherMode]} · ${teams} · ${f.gemGatherActiveHours}h/${f.gemGatherRestHours}h`;
}

export function summarizeGatherResources(f: HomeFeatures): string {
  const active = f.gatherTasks.filter(t => t.type);
  if (active.length === 0) return '未选资源类型';
  const head = active.slice(0, 2).map(t => `${t.type}L${t.level}`).join(' · ');
  return active.length > 2 ? `${head} · 等 ${active.length} 项` : head;
}

export function summarizeCollectResources(f: HomeFeatures): string {
  return `每 ${f.collectResourcesIntervalMinutes} 分钟`;
}

const BARBARIAN_LEVEL_SUFFIX: Record<HomeFeatures['attackBarbarianLevelMode'], string> = {
  fixed: '',
  plusMinus1: '±1',
  plusMinus2: '±2',
};

export function summarizeBarbarian(f: HomeFeatures): string {
  const level = `L${f.attackBarbarianLevel}${BARBARIAN_LEVEL_SUFFIX[f.attackBarbarianLevelMode]}`;
  return `${level} · ${f.attackBarbarianCount}次 · 队伍${f.attackBarbarianTeam}`;
}

export function summarizeRallyFort(f: HomeFeatures): string {
  const level = f.rallyFortLevel > 0 ? `L${f.rallyFortLevel}` : '等级不限';
  const base = `${level} · 队伍${f.rallyFortTeam}`;
  return f.rallyFortFallbackTeam ? `${base} · 含备用队${f.rallyFortFallbackTeamNum}` : base;
}

export function summarizeJoinRally(f: HomeFeatures): string {
  const targets = [
    f.joinRallyTargetFort ? '城寨' : '',
    f.joinRallyTargetLohar ? '洛哈尔' : '',
  ].filter(Boolean).join('+');
  if (!targets) return '未选集结目标';
  const team = f.joinRallyUseDefaultTeam ? '默认队伍' : `队伍${f.joinRallyTeam}`;
  return `${targets} · 距离${f.joinRallyMaxDistance} · ${team}`;
}
```

- [ ] **Step 4: 跑测试确认通过**

```bash
cd /d/SLG/web && npx vitest run src/home/summaries.test.ts
```

预期：21 个用例全部 PASS。

如果 `summarizeGatherResources` 的默认用例失败，先确认 `DEFAULT_HOME_FEATURES.gatherTasks` 的实际内容——它是 7 个槽位，前 4 个有 type（农田L5 / 伐木场L4 / 石矿L3 / 金矿L2），后 3 个 type 为空串。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/src/home/summaries.ts web/src/home/summaries.test.ts && git commit -m "feat(home): 新增采集与军事类功能的卡片摘要函数"
```

---

### Task 5: 建设类、联盟类、辅助类摘要函数

**Files:**
- Modify: `web/src/home/summaries.ts`（追加）
- Modify: `web/src/home/summaries.test.ts`（追加）

- [ ] **Step 1: 追加失败的测试**

在 `web/src/home/summaries.test.ts` 的 import 语句中补上新函数：

```ts
import {
  summarizeGemGather,
  summarizeGatherResources,
  summarizeCollectResources,
  summarizeBarbarian,
  summarizeRallyFort,
  summarizeJoinRally,
  summarizeTrainTroops,
  summarizeUpgradeBuildings,
  summarizeResearch,
  summarizeProduceMaterial,
  summarizeDonateTech,
  summarizeWorldChat,
  summarizeReconnect,
  summarizeAutoShield,
  summarizeNoConfig,
} from './summaries';
```

然后在文件末尾追加：

```ts
describe('summarizeTrainTroops', () => {
  it('默认全部为 0，视为未选', () => {
    expect(summarizeTrainTroops(f())).toBe('未选训练建筑');
  });

  it('只列出数量大于 0 的建筑', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 0, '靶场': 2, '攻城武器厂': 0 },
    }))).toBe('兵营/靶场');
  });

  it('开启晋升的建筑数量追加在后面', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 1, '靶场': 0, '攻城武器厂': 0 },
      trainPromote: { '兵营': true, '马厩': false, '靶场': true, '攻城武器厂': false },
    }))).toBe('兵营/马厩 · 1 项晋升');
  });
});

describe('summarizeUpgradeBuildings', () => {
  it('默认 5 个空槽位视为未选', () => {
    expect(summarizeUpgradeBuildings(f())).toBe('未选建筑');
  });

  it('统计非空槽位数量', () => {
    expect(summarizeUpgradeBuildings(f({
      selectedBuildings: ['市政厅', '兵营', '', '', ''],
    }))).toBe('已选 2 个建筑');
  });
});

describe('summarizeResearch', () => {
  it('默认未选科技', () => {
    expect(summarizeResearch(f())).toBe('未选科技');
  });

  it('统计非空槽位数量', () => {
    expect(summarizeResearch(f({
      selectedTechs: ['农业', '', '锻造', '', ''],
    }))).toBe('已选 2 项科技');
  });
});

describe('summarizeProduceMaterial', () => {
  it('翻译材料类型', () => {
    expect(summarizeProduceMaterial(f())).toBe('皮革');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'iron' }))).toBe('铁');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'ebony' }))).toBe('黑檀');
    expect(summarizeProduceMaterial(f({ produceMaterialType: 'bone' }))).toBe('骨');
  });
});

describe('summarizeDonateTech', () => {
  it('默认随时捐献', () => {
    expect(summarizeDonateTech(f())).toBe('随时捐献');
  });

  it('开启后只在 0 点之后捐献', () => {
    expect(summarizeDonateTech(f({ donateAfterMidnight: true }))).toBe('0 点之后捐献');
  });
});

describe('summarizeWorldChat', () => {
  it('默认三条空消息', () => {
    expect(summarizeWorldChat(f())).toBe('未填消息 · 每 300 秒');
  });

  it('只统计非空白消息', () => {
    expect(summarizeWorldChat(f({
      worldChatMessages: ['来我们联盟', '   ', '招人'],
      worldChatInterval: 600,
    }))).toBe('2 条消息 · 每 600 秒');
  });
});

describe('summarizeReconnect', () => {
  it('0 分钟表示不重连', () => {
    expect(summarizeReconnect(f({ autoReconnectIntervalMinutes: 0 }))).toBe('不重连');
  });

  it('默认 5 分钟后重连', () => {
    expect(summarizeReconnect(f())).toBe('断线 5 分钟后重连');
  });
});

describe('无参数功能的固定摘要', () => {
  it('自动开盾说明触发条件', () => {
    expect(summarizeAutoShield(f())).toBe('受攻击时自动开盾');
  });

  it('其余无参数功能统一显示无需配置', () => {
    expect(summarizeNoConfig(f())).toBe('无需配置');
  });
});

describe('stale config 降级（不抛异常）', () => {
  // 这些字段来自磁盘配置。对象展开只能补「缺失」的键，救不了「键存在但值为 null」。
  // 而摘要函数在卡片渲染路径上同步调用，一个 TypeError 会让整个首页白屏，
  // 所以这里的契约是：坏数据降级成「未选」文案，绝不抛异常。
  const nullAs = <K extends keyof HomeFeatures>(key: K) =>
    ({ [key]: null } as unknown as Partial<HomeFeatures>);

  it('trainTasks 为 null 时按未选处理', () => {
    expect(summarizeTrainTroops(f(nullAs('trainTasks')))).toBe('未选训练建筑');
  });

  it('trainPromote 为 null 时不影响已选建筑的统计', () => {
    expect(summarizeTrainTroops(f({
      trainTasks: { '兵营': 3, '马厩': 0, '靶场': 0, '攻城武器厂': 0 },
      ...nullAs('trainPromote'),
    }))).toBe('兵营');
  });

  it('selectedBuildings 为 null 时按未选处理', () => {
    expect(summarizeUpgradeBuildings(f(nullAs('selectedBuildings')))).toBe('未选建筑');
  });

  it('selectedTechs 为 null 时按未选处理', () => {
    expect(summarizeResearch(f(nullAs('selectedTechs')))).toBe('未选科技');
  });

  it('worldChatMessages 为 null 时按未填处理', () => {
    expect(summarizeWorldChat(f(nullAs('worldChatMessages')))).toBe('未填消息 · 每 300 秒');
  });
});
```

这一组降级测试**必须先跑到失败**（失败原因应是 `TypeError: Cannot read properties of null`），再加 `?? []` / `?? {}` 守卫让它们变绿。如果你写完实现才跑测试，就无法证明这个 bug 真实存在。

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /d/SLG/web && npx vitest run src/home/summaries.test.ts
```

预期：失败，报 `summarizeTrainTroops is not a function`（或 import 解析错误）。

- [ ] **Step 3: 追加实现**

在 `web/src/home/summaries.ts` 末尾追加：

```ts
export function summarizeTrainTroops(f: HomeFeatures): string {
  // 这些字段来自磁盘配置，可能是「键存在但值为 null」——对象展开补不了默认值，
  // 而本函数在卡片渲染路径上同步调用，抛异常会让整个首页白屏。故一律降级。
  const promote = f.trainPromote ?? {};
  const active = Object.entries(f.trainTasks ?? {})
    .filter(([, count]) => count > 0)
    .map(([name]) => name);
  if (active.length === 0) return '未选训练建筑';
  const promoted = active.filter(name => promote[name]).length;
  const head = active.join('/');
  return promoted > 0 ? `${head} · ${promoted} 项晋升` : head;
}

export function summarizeUpgradeBuildings(f: HomeFeatures): string {
  const n = (f.selectedBuildings ?? []).filter(Boolean).length;
  return n > 0 ? `已选 ${n} 个建筑` : '未选建筑';
}

export function summarizeResearch(f: HomeFeatures): string {
  const n = (f.selectedTechs ?? []).filter(Boolean).length;
  return n > 0 ? `已选 ${n} 项科技` : '未选科技';
}

const MATERIAL_LABEL: Record<HomeFeatures['produceMaterialType'], string> = {
  leather: '皮革',
  iron: '铁',
  ebony: '黑檀',
  bone: '骨',
};

export function summarizeProduceMaterial(f: HomeFeatures): string {
  return MATERIAL_LABEL[f.produceMaterialType];
}

export function summarizeDonateTech(f: HomeFeatures): string {
  return f.donateAfterMidnight ? '0 点之后捐献' : '随时捐献';
}

export function summarizeWorldChat(f: HomeFeatures): string {
  const n = (f.worldChatMessages ?? []).filter(m => m.trim()).length;
  const every = `每 ${f.worldChatInterval} 秒`;
  return n > 0 ? `${n} 条消息 · ${every}` : `未填消息 · ${every}`;
}

export function summarizeReconnect(f: HomeFeatures): string {
  // 断线重连没有布尔开关，间隔为 0 即表示关闭
  return f.autoReconnectIntervalMinutes <= 0
    ? '不重连'
    : `断线 ${f.autoReconnectIntervalMinutes} 分钟后重连`;
}

export function summarizeAutoShield(_f: HomeFeatures): string {
  return '受攻击时自动开盾';
}

/** 帮助盟友、领取领土收益、迷雾探索、山洞探索：确实没有任何参数 */
export function summarizeNoConfig(_f: HomeFeatures): string {
  return '无需配置';
}
```

- [ ] **Step 4: 跑测试确认全部通过**

```bash
cd /d/SLG/web && npx vitest run src/home/summaries.test.ts
```

预期：全部 PASS（Task 4 的 21 个 + 本任务新增的用例）。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/src/home/summaries.ts web/src/home/summaries.test.ts && git commit -m "feat(home): 补齐建设、联盟、辅助类功能的卡片摘要函数"
```

---

### Task 6: 功能注册表与完备性测试

这是本次重构最重要的结构产出。注册表是「首页有哪些功能」的唯一事实来源。

**关于 `Panel` 字段**：本任务先不填。阶段 5 每搬完一个参数面板，就由那个任务给对应条目补上 `Panel:` 一行。

**Files:**
- Create: `web/src/home/featureRegistry.ts`
- Test: `web/src/home/featureRegistry.test.ts`

- [ ] **Step 1: 写失败的测试**

创建 `web/src/home/featureRegistry.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_FEATURES } from '../../../plugins/rok/homeFeatures';
import {
  FEATURE_GROUPS,
  FEATURES,
  NON_CARD_BOOLEAN_KEYS,
  PRO_FEATURE_IDS,
} from './featureRegistry';

describe('功能注册表完备性', () => {
  it('每个功能 id 唯一', () => {
    const ids = FEATURES.map(d => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每个功能的 enabledKey 唯一（null 除外）', () => {
    const keys = FEATURES.map(d => d.enabledKey).filter((k): k is string => k !== null);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每个 enabledKey 在 HomeFeatures 中确实是布尔字段', () => {
    for (const def of FEATURES) {
      if (def.enabledKey === null) continue;
      expect(typeof (DEFAULT_HOME_FEATURES as Record<string, unknown>)[def.enabledKey])
        .toBe('boolean');
    }
  });

  it('每个功能归属的分组都已定义', () => {
    const groupIds = new Set(FEATURE_GROUPS.map(g => g.id));
    for (const def of FEATURES) {
      expect(groupIds.has(def.group)).toBe(true);
    }
  });

  it('每个分组至少有一个功能', () => {
    for (const group of FEATURE_GROUPS) {
      expect(FEATURES.some(d => d.group === group.id)).toBe(true);
    }
  });

  it('每个功能都有摘要函数，且对默认配置返回非空字符串', () => {
    for (const def of FEATURES) {
      const text = def.summarize(DEFAULT_HOME_FEATURES);
      expect(typeof text, `${def.id} 的 summarize 必须返回字符串`).toBe('string');
      expect(text.length, `${def.id} 的摘要不能为空`).toBeGreaterThan(0);
    }
  });

  /**
   * 这条是整个注册表最有价值的测试。
   *
   * HomeFeatures 里每个布尔字段，要么是某个功能卡片的主开关，要么必须显式登记在
   * NON_CARD_BOOLEAN_KEYS 里（子选项 / 运行控制条 / 账号调度）。
   * 以后有人往 HomeFeatures 加了新开关但忘了在首页接上，这条测试会直接报红。
   */
  it('HomeFeatures 的每个布尔字段都已被分类', () => {
    const booleanKeys = Object.entries(DEFAULT_HOME_FEATURES)
      .filter(([, v]) => typeof v === 'boolean')
      .map(([k]) => k);

    const cardKeys = new Set(FEATURES.map(d => d.enabledKey).filter(Boolean));
    const declared = new Set<string>([...cardKeys, ...NON_CARD_BOOLEAN_KEYS] as string[]);

    const unclassified = booleanKeys.filter(k => !declared.has(k));
    expect(
      unclassified,
      `以下布尔字段既不是卡片开关也没登记为非卡片字段：${unclassified.join(', ')}。` +
      '请在 featureRegistry.ts 里给它加一条 FEATURES 记录，或登记进 NON_CARD_BOOLEAN_KEYS。',
    ).toEqual([]);
  });

  it('NON_CARD_BOOLEAN_KEYS 里不能出现已经是卡片开关的字段', () => {
    const cardKeys = new Set(FEATURES.map(d => d.enabledKey).filter(Boolean));
    const overlap = NON_CARD_BOOLEAN_KEYS.filter(k => cardKeys.has(k));
    expect(overlap).toEqual([]);
  });

  it('NON_CARD_BOOLEAN_KEYS 里不能有 HomeFeatures 中不存在的字段', () => {
    const stale = NON_CARD_BOOLEAN_KEYS.filter(
      k => typeof (DEFAULT_HOME_FEATURES as Record<string, unknown>)[k] !== 'boolean',
    );
    expect(stale).toEqual([]);
  });
});

describe('PRO 功能', () => {
  it('标记 proOnly 的功能与 PRO_FEATURE_IDS 一致', () => {
    const flagged = FEATURES.filter(d => d.proOnly).map(d => d.id).sort();
    expect(flagged).toEqual(['attackBarbarian', 'gemGather', 'joinRally']);
  });

  it('PRO_FEATURE_IDS 保留了不属于卡片的 PRO 项', () => {
    // autoSwitchAccount 是账号调度条，shareGem 是宝石面板里的子选项，
    // 两者都受 PRO 限制但不是功能卡片，必须保留在这个列表里
    expect(PRO_FEATURE_IDS).toContain('autoSwitchAccount');
    expect(PRO_FEATURE_IDS).toContain('shareGem');
  });
});
```

- [ ] **Step 2: 把新测试文件登记进 vitest 白名单**

`web/vitest.config.ts` 的 `test.include` 是显式文件清单，不登记的话新测试会被静默跳过。往数组里追加一项：

```ts
    include: ['src/edition.test.ts', 'src/pages/HomeHelpIcons.test.ts', 'src/home/summaries.test.ts', 'src/home/featureRegistry.test.ts', 'viteConfig.test.ts'],
```

- [ ] **Step 3: 跑测试确认失败**

```bash
cd /d/SLG/web && npx vitest run src/home/featureRegistry.test.ts
```

预期：失败，报 `Failed to resolve import "./featureRegistry"`。若报 `No test files found`，说明 Step 2 的白名单没加对。

- [ ] **Step 4: 实现注册表**

创建 `web/src/home/featureRegistry.ts`：

```ts
import type { ComponentType } from 'react';
import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';
import {
  summarizeGemGather,
  summarizeGatherResources,
  summarizeCollectResources,
  summarizeBarbarian,
  summarizeRallyFort,
  summarizeJoinRally,
  summarizeTrainTroops,
  summarizeUpgradeBuildings,
  summarizeResearch,
  summarizeProduceMaterial,
  summarizeDonateTech,
  summarizeWorldChat,
  summarizeReconnect,
  summarizeAutoShield,
  summarizeNoConfig,
} from './summaries';

/** HomeFeatures 中所有布尔字段的键名，编译期约束 enabledKey 不会写错 */
export type BooleanFeatureKey = {
  [K in keyof HomeFeatures]: HomeFeatures[K] extends boolean ? K : never;
}[keyof HomeFeatures];

export type FeatureGroupId =
  | 'gather'
  | 'military'
  | 'city'
  | 'alliance'
  | 'auxiliary'
  | 'exclusive';

export interface FeatureGroup {
  id: FeatureGroupId;
  title: string;
  /**
   * grid      —— 卡片网格（响应式 1/2/3/4 列）
   * compact   —— 紧凑开关区，一排胶囊
   * exclusive —— 独占模式，单独一区并做视觉区分
   */
  layout: 'grid' | 'compact' | 'exclusive';
  /** lucide-react 图标名，由 FeatureGrid 渲染分组标题时使用 */
  icon: string;
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  { id: 'gather', title: '资源采集', layout: 'grid', icon: 'Gem' },
  { id: 'military', title: '军事行动', layout: 'grid', icon: 'Swords' },
  { id: 'city', title: '城内建设', layout: 'grid', icon: 'Hammer' },
  { id: 'alliance', title: '联盟功能', layout: 'grid', icon: 'Users' },
  { id: 'auxiliary', title: '辅助开关', layout: 'compact', icon: 'Settings2' },
  { id: 'exclusive', title: '独占模式', layout: 'exclusive', icon: 'Megaphone' },
];

/** 参数面板统一的 props。面板内部照旧用 setFeatures 即时写回，不引入草稿态。 */
export interface PanelProps {
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** 被独占模式（自动喊话）压制时为 true，面板内控件应整体禁用 */
  disabled: boolean;
  /**
   * 面板内**子选项**的 PRO 判定，例如宝石面板里的 shareGem。
   * 卡片级的 PRO 锁定由 FeatureCard 统一处理，不走这里。
   */
  isLocked: (featureId: string) => boolean;
}

export interface FeatureDef {
  id: string;
  group: FeatureGroupId;
  title: string;
  /**
   * 该功能的主开关字段。
   * 断线重连没有布尔开关（间隔为 0 即关闭），故为 null。
   */
  enabledKey: BooleanFeatureKey | null;
  /**
   * 自定义开关写入逻辑。默认按 enabledKey 写一个字段；
   * 自动开盾需要同时写 attackDetectEnabled 和 autoShieldEnabled，故覆盖。
   */
  setEnabled?: (f: HomeFeatures, on: boolean) => HomeFeatures;
  /** 卡片上的只读摘要 */
  summarize: (f: HomeFeatures) => string;
  /** 参数弹窗内容；无参数功能不填 */
  Panel?: ComponentType<PanelProps>;
  /** 何时禁用本功能的开关。从原 Home.tsx 该功能 JSX 的 disabled 表达式迁移而来 */
  disabledWhen?: (f: HomeFeatures) => boolean;
  proOnly?: boolean;
  /** 鼠标悬停提示，沿用原 JSX 的 title 文案 */
  tooltip?: string;
}

/** 被自动喊话压制的功能：原 JSX 里写的是 disabled={features.autoWorldChat} */
const suppressedByWorldChat = (f: HomeFeatures) => f.autoWorldChat;

export const FEATURES: FeatureDef[] = [
  // ── 资源采集 ──
  {
    id: 'gemGather',
    group: 'gather',
    title: '智能采集宝石',
    enabledKey: 'gemGatherEnabled',
    summarize: summarizeGemGather,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },
  {
    id: 'gatherResources',
    group: 'gather',
    title: '城外资源采集',
    enabledKey: 'gatherResources',
    summarize: summarizeGatherResources,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'collectResources',
    group: 'gather',
    title: '自动收集资源',
    enabledKey: 'collectResources',
    summarize: summarizeCollectResources,
    disabledWhen: suppressedByWorldChat,
  },

  // ── 军事行动 ──
  {
    id: 'attackBarbarian',
    group: 'military',
    title: '自动打野',
    enabledKey: 'autoAttackBarbarian',
    summarize: summarizeBarbarian,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },
  {
    id: 'rallyFort',
    group: 'military',
    title: '自动攻打城寨',
    enabledKey: 'autoRallyFort',
    summarize: summarizeRallyFort,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'joinRally',
    group: 'military',
    title: '加入集结',
    enabledKey: 'joinRallyEnabled',
    summarize: summarizeJoinRally,
    disabledWhen: suppressedByWorldChat,
    proOnly: true,
  },

  // ── 城内建设 ──
  {
    id: 'trainTroops',
    group: 'city',
    title: '自动训练兵种',
    enabledKey: 'trainTroops',
    summarize: summarizeTrainTroops,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'upgradeBuildings',
    group: 'city',
    title: '自动升级建筑',
    enabledKey: 'upgradeBuildings',
    summarize: summarizeUpgradeBuildings,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'autoResearch',
    group: 'city',
    title: '自动研究科技',
    enabledKey: 'autoResearch',
    summarize: summarizeResearch,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'produceMaterial',
    group: 'city',
    title: '生产装备材料',
    enabledKey: 'produceMaterialEnabled',
    summarize: summarizeProduceMaterial,
    disabledWhen: suppressedByWorldChat,
  },

  // ── 联盟功能 ──
  // 帮助盟友与领取领土收益虽然没有参数，仍做成同尺寸卡片，
  // 以保持联盟分组完整。这是对「无参数功能走紧凑区」规则的有意破例。
  {
    id: 'helpTeammates',
    group: 'alliance',
    title: '自动帮助盟友',
    enabledKey: 'helpTeammates',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'claimTerritory',
    group: 'alliance',
    title: '领取联盟领土收益',
    enabledKey: 'claimAllianceTerritoryEnabled',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'donateTech',
    group: 'alliance',
    title: '联盟科技捐献',
    enabledKey: 'donateAllianceTechEnabled',
    summarize: summarizeDonateTech,
    disabledWhen: suppressedByWorldChat,
  },

  // ── 辅助开关（紧凑区）──
  {
    id: 'autoExplore',
    group: 'auxiliary',
    title: '迷雾探索',
    enabledKey: 'autoExplore',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'autoCaveExplore',
    group: 'auxiliary',
    title: '山洞探索',
    enabledKey: 'autoCaveExplore',
    summarize: summarizeNoConfig,
    disabledWhen: suppressedByWorldChat,
  },
  {
    id: 'autoShield',
    group: 'auxiliary',
    title: '自动开盾',
    enabledKey: 'attackDetectEnabled',
    // 原 JSX 的开关同时写两个字段，这里必须保持一致
    setEnabled: (f, on) => ({ ...f, attackDetectEnabled: on, autoShieldEnabled: on }),
    summarize: summarizeAutoShield,
    tooltip: '受到攻击自动开盾，如果正在执行任务，会等任务结束后开盾',
  },
  {
    id: 'autoReconnect',
    group: 'auxiliary',
    title: '断线重连',
    enabledKey: null,
    summarize: summarizeReconnect,
  },

  // ── 独占模式 ──
  {
    id: 'worldChat',
    group: 'exclusive',
    title: '自动喊话',
    enabledKey: 'autoWorldChat',
    summarize: summarizeWorldChat,
    tooltip: '开启后其他所有功能暂停',
  },
];

/**
 * HomeFeatures 里不作为功能卡片主开关的布尔字段。
 * 分三类：某个功能的子选项、运行控制条上的开关、账号调度。
 * 新增布尔字段时必须在此登记或加进 FEATURES，否则 featureRegistry.test.ts 报红。
 */
export const NON_CARD_BOOLEAN_KEYS: BooleanFeatureKey[] = [
  // 自动攻打城寨的子选项
  'rallyFortDowngrade',
  'rallyFortUsePotion',
  'rallyFortMarauder',
  'rallyFortFallbackTeam',
  // 自动打野的子选项
  'attackBarbarianUsePotion',
  'attackBarbarianFortressEnabled',
  // 智能采集宝石的子选项
  'shareGemEnabled',
  'gemGatherSharedOnly',
  // 加入集结的子选项
  'joinRallyTargetFort',
  'joinRallyTargetLohar',
  'joinRallyUsePotion',
  'joinRallyUseDefaultTeam',
  // 联盟科技捐献的子选项
  'donateAfterMidnight',
  // 自动开盾由 attackDetectEnabled 统一驱动，这个字段跟着一起写
  'autoShieldEnabled',
  // 运行控制条上的开关，不是功能卡片
  'nightMode',
  // 账号调度条，不是功能卡片
  'autoSwitchAccount',
];

/**
 * 受 PRO 授权限制的能力 id。
 * 与原 Home.tsx 中的 PRO_FEATURES 保持完全一致——
 * 其中 autoSwitchAccount 是账号调度条，shareGem 是宝石面板里的子选项，
 * 两者都不是功能卡片，但同样受限，所以必须留在这里。
 */
export const PRO_FEATURE_IDS = [
  'gemGather',
  'autoSwitchAccount',
  'joinRally',
  'shareGem',
  'attackBarbarian',
];

/**
 * 判断某能力是否因非 PRO 授权而锁定。
 * 命名上刻意区别于 useHomeLoop 返回的 isFeatureLocked(featureId)——
 * 后者已经闭合了 isPro 上下文，组件一律用后者，这个是给 useHomeLoop 内部调的。
 */
export function isProLocked(featureId: string, isPro: boolean): boolean {
  return !isPro && PRO_FEATURE_IDS.includes(featureId);
}

/** 按分组取功能，供 FeatureGrid 渲染 */
export function featuresOfGroup(groupId: FeatureGroupId): FeatureDef[] {
  return FEATURES.filter(d => d.group === groupId);
}

/** 应用某个功能的开关。有 setEnabled 就用它，否则按 enabledKey 写单字段。 */
export function applyToggle(def: FeatureDef, f: HomeFeatures, on: boolean): HomeFeatures {
  if (def.setEnabled) return def.setEnabled(f, on);
  if (def.enabledKey === null) return f;
  return { ...f, [def.enabledKey]: on };
}

/** 读取某个功能当前是否开启。断线重连按间隔是否大于 0 判断。 */
export function isFeatureOn(def: FeatureDef, f: HomeFeatures): boolean {
  if (def.enabledKey === null) return f.autoReconnectIntervalMinutes > 0;
  return Boolean(f[def.enabledKey]);
}
```

- [ ] **Step 5: 跑测试确认通过**

```bash
cd /d/SLG/web && npx vitest run src/home/featureRegistry.test.ts
```

预期：全部 PASS。

如果「每个布尔字段都已被分类」这条失败，输出会列出未分类的字段名。逐个判断它是新功能（加进 `FEATURES`）还是某个功能的子选项（加进 `NON_CARD_BOOLEAN_KEYS`）。**不要**为了让测试变绿就把新功能塞进 `NON_CARD_BOOLEAN_KEYS`。

- [ ] **Step 6: 类型检查**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。若报 `Type '"xxx"' is not assignable to type 'BooleanFeatureKey'`，说明某个 `enabledKey` 或 `NON_CARD_BOOLEAN_KEYS` 里的字段名拼错了，或该字段在 `HomeFeatures` 里不是布尔类型。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/src/home/featureRegistry.ts web/src/home/featureRegistry.test.ts web/vitest.config.ts && git commit -m "feat(home): 新增功能注册表与布尔字段完备性测试"
```

---

## 阶段 3：通用组件外壳

> **注意：Task 7-9 已执行完毕，实施后按代码质量评审做了 6 处修正（commit `bab5c3c`）。下面的代码块是实施前的版本，与仓库现状有以下差异——以仓库代码为准：**
>
> 1. **`FeatureGroup.icon` 的类型从 `string` 收成了联合类型** `GroupIconName = 'Gem' | 'Swords' | 'Hammer' | 'Users' | 'Settings2' | 'Megaphone'`（在 `featureRegistry.ts` 导出，注册表仍不 import React）。`FeatureGrid` 的 `GROUP_ICONS` 相应改为 `Record<GroupIconName, LucideIcon>`，双向穷尽：注册表拼错、或联合类型加了名字而 map 没加，都在 `tsc` 阶段报错。**因此 `GroupTitle` 里的 `{Icon && …}` 守卫被删除**，改为直接 `<Icon …/>` —— 那个守卫正是把「图标名拼错」这个 bug 转成「静默不渲染」的东西。
> 2. **`ParamModal` 的 Escape 监听改为只在弹窗打开时挂载**：effect 内 `if (!def) return;`，依赖 `[def, onClose]`。原写法让 window keydown 从首页首次渲染起一直挂着，页面后续加入多个弹窗后，按 Esc 会让互相看不见的多个 window 级监听同时触发。
> 3. **`ParamModal` 补了无障碍属性与初始焦点**：内层面板 div 加 `role="dialog"` / `aria-modal="true"` / `aria-label={def.title}`，打开时用 `useRef` + effect 把焦点移到关闭按钮（否则 Tab 会走到弹窗背后的页面上）。刻意不做焦点陷阱，也不给遮罩加 `role`/`tabIndex`。
> 4. **`Toggle` 加了可见的键盘焦点环**：input 加 `peer`，轨道 span 加 `peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]`。原来 input 是 `sr-only` 且自绘 span 不响应 focus，键盘 Tab 过 18 个开关毫无反馈。
> 5. **`FeatureGrid` 抽出了文件内 `CardGrid` helper**，消除 `grid` 与 `exclusive` 两个分支重复的卡片网格。三个 `{group.layout === '…' && …}` 并列写法保持不变。**`cols` 必须是字面量字符串**——Tailwind 只生成源码里字面出现的类名，动态拼接会导致构建成功、类型通过、测试全绿，但响应式列数静默失效。
> 6. **`ProBadge` 去掉了 export**（只在 `FeatureCard.tsx` 内部使用）；`FeatureGrid` 里读 `features.autoWorldChat` 处加了注释，标明这是唯一一处通用渲染器知道具体功能字段名的知情特例。
>
> 评审建议抽共享 `GearButton` 被驳回：两个容器的齿轮 `disabled` 取值刻意不同（`FeatureCard` 用 `locked || disabledWhen`，`CompactToggleRow` 只用 `locked`，因为喊话模式下仍应能开面板读改参数），这个差异连同注释摆在各自调用点上更清楚。

**关于测试**：项目里没有安装 `@testing-library/react`，前端只有纯逻辑的 vitest 测试。本阶段的组件是纯展示层，**不为它们写单元测试**——引入一整套渲染测试基建不属于本次范围（YAGNI），它们的正确性由阶段 7 的手动验收清单保证。每个任务仍必须通过 `npm run build` 的类型检查。

不要为了凑 TDD 形式写没有断言价值的测试。

### Task 7: 开关、PRO 角标、功能卡片

**Files:**
- Create: `web/src/home/components/Toggle.tsx`
- Create: `web/src/home/components/FeatureCard.tsx`

- [ ] **Step 1: 创建 Toggle 组件**

沿用原 `Home.tsx` 里的开关结构（`sr-only` 的真 input + 两层绝对定位 span），只把颜色换成 token。保留真 input 是为了键盘可达性和 label 点击。

```tsx
// web/src/home/components/Toggle.tsx

interface ToggleProps {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  /** 无障碍标签，通常传功能名 */
  label: string;
}

export function Toggle({ on, disabled = false, onChange, label }: ToggleProps) {
  return (
    <label
      className={`relative w-[30px] h-[17px] flex-shrink-0 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={on}
        disabled={disabled}
        aria-label={label}
        onChange={e => onChange(e.target.checked)}
      />
      <span
        className="absolute inset-0 rounded-[var(--radius-full)] transition-colors"
        style={{ background: on ? 'var(--accent)' : 'var(--border-default)' }}
      />
      <span
        className={`absolute top-[2px] left-[2px] w-[13px] h-[13px] rounded-[var(--radius-full)] bg-white shadow-sm transition-transform ${on ? 'translate-x-[13px]' : ''}`}
      />
    </label>
  );
}
```

- [ ] **Step 2: 创建 FeatureCard 组件**

```tsx
// web/src/home/components/FeatureCard.tsx
import { Settings2 } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import { applyToggle, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { Toggle } from './Toggle';

/**
 * 功能卡片：固定高度 72px，内容锁成「标题行 + 恰好一行摘要」。
 * 高度由模板决定而不由内容决定——参数一律进弹窗，卡片上不放任何编辑控件。
 * 摘要超长单行截断，完整内容走 title 属性（hover 可见）。
 */
interface FeatureCardProps {
  def: FeatureDef;
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** PRO 锁定 */
  locked: boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

export function ProBadge() {
  return (
    <span
      className="absolute -top-1.5 right-2 z-10 flex items-center gap-1 rounded-[var(--radius-full)] px-2 py-0.5 text-[11px] font-bold"
      style={{
        background: 'var(--warning)',
        color: '#fff',
      }}
      title="升级到 Pro 解锁"
    >
      PRO
    </span>
  );
}

export function FeatureCard({ def, features, setFeatures, locked, onOpenPanel }: FeatureCardProps) {
  const on = isFeatureOn(def, features);
  const disabled = locked || Boolean(def.disabledWhen?.(features));
  const summary = def.summarize(features);

  return (
    <div
      title={def.tooltip}
      className="relative box-border flex h-[72px] flex-col justify-between rounded-[var(--radius)] border px-3.5 py-3 transition-colors"
      style={{
        background: 'var(--bg-surface)',
        borderColor: on ? 'var(--border-strong)' : 'var(--border-default)',
      }}
    >
      {locked && <ProBadge />}

      <div className="flex items-center justify-between gap-2">
        <span
          className="truncate text-sm font-semibold"
          style={{ color: on ? 'var(--text-primary)' : 'var(--text-muted)' }}
        >
          {def.title}
        </span>
        <span className="flex flex-shrink-0 items-center gap-2">
          {def.Panel && (
            <button
              type="button"
              title="参数设置"
              aria-label={`${def.title} 参数设置`}
              disabled={disabled}
              onClick={() => onOpenPanel(def)}
              className="transition-colors disabled:cursor-not-allowed"
              style={{ color: disabled ? 'var(--text-disabled)' : 'var(--text-muted)' }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          )}
          {def.enabledKey !== null && (
            <Toggle
              on={on}
              disabled={disabled}
              label={def.title}
              onChange={next => setFeatures(applyToggle(def, features, next))}
            />
          )}
        </span>
      </div>

      <div
        className="truncate text-xs"
        title={summary}
        style={{ color: on ? 'var(--text-secondary)' : 'var(--text-disabled)' }}
      >
        {summary}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: 类型检查**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。此时组件还没被任何页面使用，只验证类型和 import 路径。

若报 `Cannot find module '../../../../plugins/rok/homeFeatures'`，数一下相对层级：`web/src/home/components/` 到仓库根是四层。

- [ ] **Step 4: Commit**

```bash
cd /d/SLG && git add web/src/home/components && git commit -m "feat(home): 新增 Toggle 与固定高度的 FeatureCard 组件"
```

---

### Task 8: 紧凑开关行与参数弹窗

**Files:**
- Create: `web/src/home/components/CompactToggleRow.tsx`
- Create: `web/src/home/components/ParamModal.tsx`

- [ ] **Step 1: 创建 CompactToggleRow**

辅助开关不做卡片，做成一排胶囊。断线重连没有布尔开关，只显示齿轮。

```tsx
// web/src/home/components/CompactToggleRow.tsx
import { Settings2 } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import { applyToggle, isFeatureOn, type FeatureDef } from '../featureRegistry';
import { Toggle } from './Toggle';

/**
 * 辅助开关的紧凑胶囊。
 * 这些功能是「设一次就忘」的辅助项，给它们和智能采集宝石同等的视觉面积
 * 会误导注意力，所以不做卡片。
 */
interface CompactToggleRowProps {
  defs: FeatureDef[];
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

export function CompactToggleRow({
  defs,
  features,
  setFeatures,
  isLocked,
  onOpenPanel,
}: CompactToggleRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {defs.map(def => {
        const on = isFeatureOn(def, features);
        const locked = isLocked(def.id);
        const disabled = locked || Boolean(def.disabledWhen?.(features));
        const summary = def.summarize(features);

        return (
          <div
            key={def.id}
            title={def.tooltip ? `${def.tooltip}\n${summary}` : summary}
            className="flex items-center gap-2 rounded-[var(--radius-full)] border px-3 py-1.5"
            style={{
              background: 'var(--bg-surface)',
              borderColor: on ? 'var(--border-strong)' : 'var(--border-default)',
            }}
          >
            <span
              className="text-xs font-medium"
              style={{ color: on ? 'var(--text-primary)' : 'var(--text-muted)' }}
            >
              {def.title}
            </span>
            {/*
              断线重连（enabledKey 为 null）刻意**不渲染开关**，只给齿轮 ——
              它的开关状态由弹窗里的间隔值表达（填 0 即不重连）。
              注意：注册表里它现在有 setEnabled（写默认间隔 / 归零），那是防御性的，
              避免 applyToggle 静默无操作；但 UI 上不要给它加开关，否则关掉再开会把
              用户填的间隔重置成默认值，看起来像吞掉了输入。
            */}
            {def.enabledKey !== null && (
              <Toggle
                on={on}
                disabled={disabled}
                label={def.title}
                onChange={next => setFeatures(applyToggle(def, features, next))}
              />
            )}
            {def.Panel && (
              <button
                type="button"
                title="参数设置"
                aria-label={`${def.title} 参数设置`}
                disabled={locked}
                onClick={() => onOpenPanel(def)}
                className="transition-colors disabled:cursor-not-allowed"
                style={{ color: locked ? 'var(--text-disabled)' : 'var(--text-muted)' }}
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: 创建 ParamModal**

```tsx
// web/src/home/components/ParamModal.tsx
import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import { isFeatureOn, type FeatureDef } from '../featureRegistry';

/**
 * 参数居中弹窗。宽 672px，超高时内部滚动。
 *
 * 参数即时生效——面板内部直接调 setFeatures，不引入草稿态。
 * 理由：草稿态要为 20 个功能各写一份合并逻辑，且会和切号时的 profile
 * 配置加载相互干扰。所以底部只有「完成」，没有「取消」。
 */
interface ParamModalProps {
  def: FeatureDef | null;
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** 透传给面板，供其内部子选项做 PRO 判定 */
  isLocked: (featureId: string) => boolean;
  onClose: () => void;
}

export function ParamModal({ def, features, setFeatures, isLocked, onClose }: ParamModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!def || !def.Panel) return null;

  const Panel = def.Panel;
  const on = isFeatureOn(def, features);
  const disabled = Boolean(def.disabledWhen?.(features));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-[672px] flex-col rounded-[var(--radius)] shadow-xl"
        style={{ background: 'var(--bg-surface)' }}
        onClick={e => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {def.title}
            </span>
            <span className="text-xs" style={{ color: on ? 'var(--accent)' : 'var(--text-muted)' }}>
              {on ? '已开启' : '未开启'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <Panel features={features} setFeatures={setFeatures} disabled={disabled} isLocked={isLocked} />
        </div>

        <div
          className="flex justify-end border-t px-5 py-3"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-[var(--radius-sm)] px-5 py-1.5 text-sm font-medium"
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: 类型检查**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。

- [ ] **Step 4: Commit**

```bash
cd /d/SLG && git add web/src/home/components && git commit -m "feat(home): 新增辅助开关紧凑区与参数居中弹窗"
```

---

### Task 9: 功能网格

**Files:**
- Create: `web/src/home/components/FeatureGrid.tsx`

- [ ] **Step 1: 创建 FeatureGrid**

按注册表的分组定义渲染，三种 layout 各自的排布方式都在这里决定。响应式列数：窄屏 1 列 / ≥900px 2 列 / ≥1200px 3 列 / ≥1600px 4 列。

Tailwind 默认断点没有 900/1200/1600，用任意值断点 `min-[900px]:` 这种写法（Tailwind 3 支持）。

```tsx
// web/src/home/components/FeatureGrid.tsx
import { Gem, Swords, Hammer, Users, Settings2, Megaphone, type LucideIcon } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import {
  FEATURE_GROUPS,
  featuresOfGroup,
  type FeatureDef,
  type FeatureGroup,
} from '../featureRegistry';
import { FeatureCard } from './FeatureCard';
import { CompactToggleRow } from './CompactToggleRow';

/** 分组标题图标。注册表里存图标名，映射集中在这里，避免注册表依赖 React 组件 */
const GROUP_ICONS: Record<string, LucideIcon> = {
  Gem,
  Swords,
  Hammer,
  Users,
  Settings2,
  Megaphone,
};

interface FeatureGridProps {
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

function GroupTitle({ group }: { group: FeatureGroup }) {
  const Icon = GROUP_ICONS[group.icon];
  return (
    <div
      className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
      style={{ color: 'var(--text-muted)' }}
    >
      {Icon && <Icon className="h-3.5 w-3.5" />}
      {group.title}
    </div>
  );
}

export function FeatureGrid({ features, setFeatures, isLocked, onOpenPanel }: FeatureGridProps) {
  return (
    <div className="flex flex-col gap-5">
      {FEATURE_GROUPS.map(group => {
        const defs = featuresOfGroup(group.id);
        if (defs.length === 0) return null;

        return (
          <section key={group.id}>
            <GroupTitle group={group} />

            {group.layout === 'compact' && (
              <CompactToggleRow
                defs={defs}
                features={features}
                setFeatures={setFeatures}
                isLocked={isLocked}
                onOpenPanel={onOpenPanel}
              />
            )}

            {group.layout === 'grid' && (
              <div className="grid grid-cols-1 gap-[var(--gap-card)] min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1600px]:grid-cols-4">
                {defs.map(def => (
                  <FeatureCard
                    key={def.id}
                    def={def}
                    features={features}
                    setFeatures={setFeatures}
                    locked={isLocked(def.id)}
                    onOpenPanel={onOpenPanel}
                  />
                ))}
              </div>
            )}

            {group.layout === 'exclusive' && (
              <div
                className="rounded-[var(--radius)] border p-2"
                style={{
                  background: 'var(--exclusive-bg)',
                  borderColor: 'var(--exclusive-border)',
                }}
              >
                <div className="grid grid-cols-1 gap-[var(--gap-card)] min-[900px]:grid-cols-2">
                  {defs.map(def => (
                    <FeatureCard
                      key={def.id}
                      def={def}
                      features={features}
                      setFeatures={setFeatures}
                      locked={isLocked(def.id)}
                      onOpenPanel={onOpenPanel}
                    />
                  ))}
                </div>
                {features.autoWorldChat && (
                  <p className="mt-2 px-1 text-xs" style={{ color: 'var(--warning)' }}>
                    喊话模式已开启，其他功能已暂停
                  </p>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: 类型检查**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。若某个 lucide 图标名报 `has no exported member`，去 https://lucide.dev/icons 查正确名字并同步改 `featureRegistry.ts` 里 `FEATURE_GROUPS` 的 `icon` 值和这里的 `GROUP_ICONS` 映射。

- [ ] **Step 3: Commit**

```bash
cd /d/SLG && git add web/src/home/components/FeatureGrid.tsx && git commit -m "feat(home): 新增响应式功能网格，按注册表分组渲染"
```

---

## 阶段 4：抽出 useHomeLoop（纯搬家，逻辑零改动）

**这是全计划风险最高的一步，也是最关键的检查点。**

原则：**调度逻辑一行都不改。** 只是把它从 `Home.tsx` 搬进 `useHomeLoop.ts`，让 `Home.tsx` 通过 hook 消费。搬完之后应用行为必须与重构前完全一致——此时 UI 还是旧的。

不要顺手「优化」搬过去的代码。不要改变量名。不要合并 effect。不要修你觉得有问题的地方。发现疑似 bug 就记下来，报告给用户，不要在这个任务里动手。

### Task 10: 抽出共享的队伍页常量

`TEAM_PAGE_OPTIONS` 既被调度逻辑用，也会被阶段 5 的多个参数面板用，先单独抽出来避免循环依赖。

**Files:**
- Create: `web/src/home/teamPage.ts`
- Modify: `web/src/pages/Home.tsx`（删除原定义，改为 import）

- [ ] **Step 1: 创建 teamPage.ts**

内容从 `Home.tsx` 第 143-148 行原样搬来：

```ts
// web/src/home/teamPage.ts
import type { TeamPageChoice } from '../../../plugins/rok/homeFeatures';

/** 游戏内队伍页签的三种颜色 */
export const TEAM_PAGE_OPTIONS: Array<{ value: TeamPageChoice; label: string }> = [
  { value: 'gather', label: '蓝' },
  { value: 'attack', label: '红' },
  { value: 'other', label: '黄' },
];

export const isTeamPageChoice = (value: unknown): value is TeamPageChoice =>
  value === 'gather' || value === 'attack' || value === 'other';
```

- [ ] **Step 2: 在 Home.tsx 里删掉原定义，改为 import**

删除 `Home.tsx` 中这两段（第 143-148 行）：

```ts
const TEAM_PAGE_OPTIONS: Array<{ value: TeamPageChoice; label: string }> = [
  { value: 'gather', label: '蓝' },
  { value: 'attack', label: '红' },
  { value: 'other', label: '黄' },
];
const isTeamPageChoice = (value: unknown): value is TeamPageChoice => value === 'gather' || value === 'attack' || value === 'other';
```

在 import 区加上：

```ts
import { TEAM_PAGE_OPTIONS, isTeamPageChoice } from '../home/teamPage';
```

- [ ] **Step 3: 构建**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。若报 `'TeamPageChoice' is declared but its value is never read`，说明 `Home.tsx` 里已不再直接用这个类型，把它从第 6 行的 import 列表里去掉。

- [ ] **Step 4: 跑测试并 commit**

```bash
cd /d/SLG/web && npx vitest run
cd /d/SLG && git add web/ && git commit -m "refactor(home): 抽出共享的队伍页常量"
```

---

### Task 11: 把调度逻辑搬进 useHomeLoop

**Files:**
- Create: `web/src/home/useHomeLoop.ts`
- Modify: `web/src/pages/Home.tsx`

**搬迁边界**（用可 grep 的锚点描述，因为行号会随编辑漂移）：

| 搬 | 不搬（留在 Home.tsx） |
|---|---|
| 第 1-198 行的全部模块级 import / 常量 / 辅助函数（`IS_ELECTRON`、`LOCAL_API_BASE`、`MAX_SWITCH_SLOTS`、宝石坐标记忆 Map、`NIGHT_*` 常量、`pushLog`、`appendLogLines`、`saveLoopState`、`clearLoopState`、`clearCompleted`、`migrateGemMode`、`randomBiasedOffset`、`formatMinuteOfDay`、`monotonicNow` 等） | `function TechSelect`（第 199-269 行，纯 UI 组件） |
| `HomePage` 函数体内从 `const { currentAccountId } = useAccount();` 开始的**全部** state / ref / effect / handler / 子循环 | `const renderRunningControl = () => {...}`（返回 JSX） |
| 包括 `const runningControlView = deriveRunningControlView({...})` | `if (!currentAccountId) return (...)` 早期返回 |
| 包括 `renderRunningControl` 之后的两个 useEffect（同步日志到 `/api/logs/append`、上报循环状态到 `/api/remote-control/loop-state`） | 末尾的 `return ( ... )` 整段 JSX |

- [ ] **Step 1: 建立 useHomeLoop.ts 骨架并搬入模块级代码**

创建 `web/src/home/useHomeLoop.ts`。先把 `Home.tsx` 第 1-198 行的模块级内容整段剪切进来（`import { useState, ... } from 'react'` 里去掉 `Fragment`，它只被 JSX 用）。

相对路径要改：`Home.tsx` 在 `web/src/pages/`，`useHomeLoop.ts` 在 `web/src/home/`，同为第三层，所以 `../api/client`、`../contexts/*`、`../utils/*`、`../../../plugins/rok/homeFeatures` 这些路径**都不用改**。

文件开头加：

```ts
/**
 * 首页的全部调度逻辑：设备连接、任务创建、各功能子循环、切号、日志。
 *
 * 本文件是从 Home.tsx 整体搬迁而来，逻辑未做任何改动。改动它时注意两条铁律：
 *
 * 1. 子循环内读配置一律走 featuresRef.current，绝不读闭包快照 features。
 *    子循环是长生命周期 IIFE，闭包里的 features 永远是启动那一刻的值；
 *    切号后 setFeatures 更新了 state 和 ref，闭包变量不变，会导致新账号
 *    沿用旧配置，或守卫条件永不满足造成死循环。
 * 2. 同一账号只能同时执行一个后端任务，取消靠 stopRequested / abort。
 *    新增长循环必须继续使用 PluginContext 提供的可取消封装。
 */
```

- [ ] **Step 2: 搬入 HomePage 函数体**

在 `useHomeLoop.ts` 里写：

```ts
export function useHomeLoop() {
  // ↓↓↓ 从 Home.tsx 的 HomePage 函数体原样搬入 ↓↓↓
  // （从 const { currentAccountId } = useAccount(); 开始）

  // ↑↑↑ 搬入结束，不含 renderRunningControl 与 JSX ↑↑↑

  return {
    // Step 4 会用 tsc 报错逐个补齐这里
  };
}
```

把 `HomePage` 函数体内除「搬迁边界」表右列之外的所有语句剪切进来，**保持原有顺序**。React hook 的调用顺序不能变。

- [ ] **Step 3: 让 Home.tsx 消费 hook**

`Home.tsx` 改成：

```tsx
import { useHomeLoop } from '../home/useHomeLoop';

// TechSelect 保持原样留在本文件

export function HomePage() {
  const {
    // Step 4 会用 tsc 报错逐个补齐这里
  } = useHomeLoop();

  const renderRunningControl = () => { /* 原样保留 */ };

  if (!currentAccountId) { /* 原样保留 */ }

  return ( /* 原样保留全部 JSX */ );
}
```

- [ ] **Step 4: 用 tsc 报错驱动补齐返回值（关键步骤）**

不要靠肉眼找 JSX 用到了哪些变量——用编译器找。反复执行：

```bash
cd /d/SLG/web && npx tsc --noEmit
```

每一条 `Cannot find name 'xxx'` 都表示 JSX 或 `renderRunningControl` 需要 `xxx`：

1. 把 `xxx` 加进 `useHomeLoop` 的 `return { ... }`
2. 把 `xxx` 加进 `Home.tsx` 里 `useHomeLoop()` 的解构

重复直到 `npx tsc --noEmit` 零错误。

预期最终返回值里会包含（不完全列举，以编译器为准）：`currentAccountId`、`features`、`setFeatures`、`logs`、`logContainerRef`、`deviceConnected`、`deviceLoading`、`handleConnectDevice`、`handleStartAll`、`handleStop`、`loadRunningIntent`、`runningControlView`、`operationState`、`isFeatureLocked`、`activeConfigName`、`accountScheduleExpanded`、`setAccountScheduleExpanded`、`handleOpenRemoteControl`、`remoteCodeModal`、`setRemoteCodeModal`、`remoteInfo`、`remoteInfoLoading`、`remoteInfoError`、`passwordModal`、`setPasswordModal`、`passwordInput`、`setPasswordInput`、`passwordError`、`passwordSaving`、`handleSavePassword`、以及账号调度相关的一整组。

如果某个名字是模块级常量（比如 `MAX_SWITCH_SLOTS`、`TEAM_PAGE_OPTIONS`），不要塞进返回值——从 `useHomeLoop.ts` 里 `export` 它，然后在 `Home.tsx` 里 import。

- [ ] **Step 5: 构建 + 跑全部前端测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功；测试全部通过。

注意 `HomeHelpIcons.test.ts` 此时**仍应通过**——它断言的两个 `aria-label` 还在 `Home.tsx` 的 JSX 里（JSX 这一步没动）。如果它失败了，说明你不小心把 JSX 也搬走了。

- [ ] **Step 6: 关键检查点——手动验证行为完全一致**

启动前后端，逐条确认。**这一步不能跳过。**

```bash
# 终端 1
cd /d/SLG && npm run server
# 终端 2
cd /d/SLG/web && npm run dev
```

浏览器打开 http://localhost:5173，确认：

1. 页面正常渲染，控制台无 React 报错（尤其不能有 `Rendered more hooks than during the previous render`——那说明搬迁时改变了 hook 顺序）
2. 点「连接设备」能连上模拟器
3. 勾几个功能 → 点「开始运行」→ 日志区开始滚动输出，行为与重构前一致
4. 点「停止运行」能正常停下
5. 切换配置方案，功能开关随之变化
6. 账号调度区能展开/折叠，方案队列显示正常

任何一条不符就**停下来修**，不要进入阶段 5。UI 问题和调度问题混在一起会极难排查。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "refactor(home): 调度逻辑整体抽入 useHomeLoop，逻辑零改动"
```

---

## 阶段 5：参数面板搬家（复制，不剪切）

**重要：本阶段一律「复制」而不是「剪切」。** 旧 `Home.tsx` 的 JSX 保持原样不动，所以每一次提交后应用都是完整可用的。到阶段 6 会一次性删掉整段旧 JSX，重复只存在于本阶段内部的几次提交之间。

### ⚠ 关于「构建通过」到底证明了什么

**阶段 3 与阶段 5 新建的组件和面板，目前完全不在生产产物里。** 它们从入口图（`main.tsx → App.tsx → Home.tsx`）不可达，Rollup 会把整棵子树摇掉。已实测：`dist/assets/*.js` 里 `grep` `FeatureCard` / `FeatureGrid` / `ParamModal` / `GemGatherPanel` / `Toggle` / `CompactToggleRow` / `lucide` **全部为 0 命中**，而 `✓ 57 modules transformed` 这个数字从阶段 3 起就没变过。

所以要分清：

- ✅ `npx tsc --noEmit` **确实**检查了这些文件的类型——这部分覆盖是真的
- ❌ 打包步骤**从未包含它们**，因此运行时模块解析、循环依赖、lucide 集成**都未被验证**
- ✅ `featureRegistry.test.ts` import 了 `featureRegistry.ts`，而后者（Task 12 起）值导入各面板 `.tsx`，所以 **vitest 在 node 环境下确实求值了面板模块**——这是目前唯一的运行时加载覆盖

**Task 18 才是真正的打包集成点。** 那一刻 `Home.tsx` 首次 import 新组件，产物会突然纳入 lucide 与全部面板；任何运行时循环依赖、模块副作用问题都在那时才暴露。Task 18 的验证要额外留意产物体积与模块数的跳变（预期两者都会显著增长——如果没增长，说明接线没生效）。

### Task 12 评审确立的约定（Task 13-16 沿用，不要重新发明）

阶段 5 的第一个任务过完双 review 后确立了以下约定。后续面板任务照此执行：

**1. `PanelProps` 从 `../types` 导入，不要从 `../featureRegistry` 导入。**
`featureRegistry.ts` 值导入各个面板，面板若再从注册表导入类型就构成循环依赖。Task 12 起 `PanelProps` 住在 `web/src/home/types.ts`，依赖图因此是 DAG，不再依赖「必须写 `import type`」这个隐含约定。面板文件里不应出现任何对 `../featureRegistry` 的引用。

**2. 只解构实际用到的 prop。** `noUnusedLocals` 会拦下未使用的解构。不要为了「统一」而解构四个再 `void` 掉——签名只有一行，**哪个面板拿了 `isLocked` 本身就是有用信息**（说明它有 PRO 子选项）。各面板签名不一致是正常的。

**3. 失去上下文的控件必须补显式标签。**
判据：**某个控件原本唯一的标签就是它旁边那行的标题，那么进面板后必须补一个显式标签。** 原因是 `FeatureCard` 现在拥有标题，而卡片标题（如「自动收集资源」）说明不了那个 `15` 是「间隔分钟数」还是别的什么——`分钟` 后缀给了单位但没给指代对象。

这一条要在写每个面板时判断，**不要留给 Task 20**：Task 20 是视觉/token 收敛，不会可靠地发现一个「缺失的语义标签」。

反面例子：宝石面板和城外采集面板的控件大多自带行内标签（派遣队伍、运行节奏等），不需要补。

**4. 选项列表提到模块作用域，不要内联在 JSX 里**（如 `RESOURCE_TYPES` / `RESOURCE_LEVELS`），避免每次渲染重新分配，也让它们读起来是数据而非标记。

**5. 不加 barrel 文件，不抽 `PanelBody` 共享包裹。**
注册表是面板的唯一消费方且需要各自的具名引用，barrel 只会让每加一个面板要改两个文件。`<div className="flex flex-col gap-3">` 这行包裹重复 13 次也比抽成组件便宜；也**不要**把它提到 `ParamModal` 的滚动容器上——flex column 叠 `overflow-y-auto` 会引入 flex item 最小高度裁切那类 bug，还会让面板布局依赖宿主。

**6. `disabled` 与 `isLocked` 是两个独立维度。**
`disabled` = 独占模式（自动喊话）正在压制此功能，参数应只读展示；`isLocked(id)` = 该**子选项**受 PRO 限制。卡片级 PRO 锁定由 `FeatureCard` 处理，面板里不要再判一遍功能自身的 PRO 状态。

Task 12 同时把 `FeatureCard` 的齿轮从 `locked || disabledWhen` 改成只受 `locked` 门控，与 `CompactToggleRow` 一致——否则喊话模式下卡片功能的面板根本打不开，`disabled` 对 12 个面板永远是 false 的死 prop，也比原版「可见但部分禁用」更严格。

**已知遗留（不在阶段 5 处理）**：PRO 锁定的功能在两种宿主下都打不开面板（`locked` 挡住齿轮），所以基础版用户看不到自己将要配置什么。若产品想要「可看不可改」的引导视图，做法是两个齿轮都不禁用、把门控完全交给面板内的 `isLocked`。记录于此以免在 Task 20 被当成新发现。

### 通用搬迁配方

每个面板都按同一套机械步骤做。定位靠**锚点注释**（形如 `{/* 智能采集宝石 */}`）而不是行号——阶段 4 已经删掉了 `Home.tsx` 上部约 2600 行，行号全部漂移了。任务里给出的行号是阶段 4 之前的原始值，仅供估算区块大小。

配方：

1. 在 `Home.tsx` 里用 `grep -n` 找到锚点注释，把从该锚点起、到下一个**同缩进层级**锚点注释之前的整段 JSX **复制**出来。
2. 创建面板文件，外壳固定为：

```tsx
import type { PanelProps } from '../featureRegistry';

export function XxxPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* 粘贴进来的参数 JSX */}
    </div>
  );
}
```

3. 对粘贴进来的 JSX 做这几处机械替换：
   - **删掉最外层的功能块容器、标题行和主开关 label** —— 标题、开关、PRO 角标现在都由 `FeatureCard` 提供，面板里只保留参数控件。
   - `disabled={features.autoWorldChat}` → `disabled={disabled}`（注册表的 `disabledWhen` 已经等价于 `f => f.autoWorldChat`）。
   - 删掉面板内针对**该功能自身**的 `isFeatureLocked(...)` 判定和 PRO 角标 —— 卡片级 PRO 锁定已由 `FeatureCard` 统一处理。唯一例外是宝石面板里针对**子选项** `shareGem` 的判定，那个要保留（见 Task 12 Step 2）。
   - `setFeatures({ ...features, xxx })` 调用**原样保留**，不要改成草稿态。
   - 用到的模块级常量改为 import（`TEAM_PAGE_OPTIONS` 从 `../teamPage`；`MIN_COLLECT_RESOURCES_INTERVAL_MINUTES` 等从 `../../../../plugins/rok/homeFeatures`）。
4. 在 `featureRegistry.ts` 顶部 import 该面板，并给对应条目补上 `Panel: XxxPanel,` 一行。
5. 构建：`cd /d/SLG/web && VITE_APP_EDITION=main npm run build`
6. 提交。

### Task 12: 资源采集三个面板

**Files:**
- Create: `web/src/home/panels/GemGatherPanel.tsx`
- Create: `web/src/home/panels/GatherResourcesPanel.tsx`
- Create: `web/src/home/panels/CollectResourcesPanel.tsx`
- Modify: `web/src/home/featureRegistry.ts`

- [ ] **Step 1: 定位三段源 JSX**

```bash
cd /d/SLG && grep -n "{/\* 智能采集宝石 \*/}\|{/\* 城外资源采集 \*/}\|{/\* 自动收集资源 \*/}\|{/\* 自动攻打城寨 \*/}\|{/\* 断线重连 \*/}" web/src/pages/Home.tsx
```

三段区块（行号为阶段 4 之前的原始值，仅供估算）：

| 面板 | 锚点 | 原始行号 | 规模 |
|---|---|---|---|
| GemGatherPanel | `{/* 智能采集宝石 */}` 到 `{/* 城外资源采集 */}` 之前 | 3066–3360 | ~295 行，最大 |
| GatherResourcesPanel | `{/* 城外资源采集 */}` 到 `{/* 自动攻打城寨 */}` 之前 | 3361–3444 | ~84 行 |
| CollectResourcesPanel | `{/* 自动收集资源 */}` 到 `{/* 断线重连 */}` 之前 | 4140–4168 | ~29 行 |

- [ ] **Step 2: 创建 GemGatherPanel**

按通用配方复制 `{/* 智能采集宝石 */}` 区块到 `web/src/home/panels/GemGatherPanel.tsx`。

这个面板特别注意：
- 内部原有的「── 基础配置 ──」与「── 高级策略（可折叠）──」两段分区**原样保留**，折叠状态用面板内部的 `useState` 管理（原来在 `Home.tsx` 里是哪个 state 控制的，就在面板里重建一个同名 `useState`）。
- 「分享宝石矿（小号用）」与「只采分享矿」是互斥的，勾一个自动取消另一个 —— 这段互斥逻辑必须原样保留。
- 「组合采集」区块里若引用了 `isComboGemActive`，从 `../../utils/comboGemMode` import。
- 面板里如果有 PRO 角标或 `isFeatureLocked('shareGem')` 判定，**保留** —— `shareGem` 是面板内的子选项，它的 PRO 限制不在卡片层。用 `PanelProps` 已有的 `isLocked` 字段来做这个判定（Task 6 已经把它加进接口、Task 8 的 `ParamModal` 已经在透传），不需要再改接口。

- [ ] **Step 3: 创建 GatherResourcesPanel**

复制 `{/* 城外资源采集 */}` 区块。注意内部有「队伍6-7 折叠区」，折叠 state 在面板内用 `useState` 重建。

- [ ] **Step 4: 创建 CollectResourcesPanel**

复制 `{/* 自动收集资源 */}` 区块。这一段原本是紧凑行，里面既有间隔数字输入框也有开关 —— **只保留数字输入框那部分**，开关由 `FeatureCard` 提供。

`MIN_COLLECT_RESOURCES_INTERVAL_MINUTES` 从 `../../../../plugins/rok/homeFeatures` import。

- [ ] **Step 5: 在注册表挂上三个面板**

`featureRegistry.ts` 顶部加 import：

```ts
import { GemGatherPanel } from './panels/GemGatherPanel';
import { GatherResourcesPanel } from './panels/GatherResourcesPanel';
import { CollectResourcesPanel } from './panels/CollectResourcesPanel';
```

给三个条目各加一行 `Panel:`：`gemGather` 加 `Panel: GemGatherPanel,`，`gatherResources` 加 `Panel: GatherResourcesPanel,`，`collectResources` 加 `Panel: CollectResourcesPanel,`。

- [ ] **Step 6: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过（旧 UI 未动，所以 `HomeHelpIcons.test.ts` 仍通过）。

**注意：本任务是第一次给注册表挂上 `Panel`，所以是阶段 3 那批组件里三段代码第一次真正可达的时刻。** 在此之前所有条目的 `Panel` 都是空的，`def.Panel &&` 恒为假，以下三处在运行时根本走不到，接线错误不会被构建或类型检查发现：

1. **齿轮按钮的渲染** —— `FeatureCard` 与 `CompactToggleRow` 里 `def.Panel &&` 守卫的那个 `Settings2` 按钮
2. **`CompactToggleRow` 里齿轮的 `disabled={locked}`** —— 刻意只用 `locked` 而非组合值（喊话模式下仍应能查看修改参数，只是不能启用功能），与 `FeatureCard` 的组合值不同
3. **整个 `ParamModal`** —— 打开、Esc 关闭、点遮罩关闭、点内部不误关、body 内部滚动

阶段 6 组装完新 UI 后才能在浏览器里验这些（现在首页还是旧 JSX，网格没接上）。所以这里只需在心里记住：**Task 18 完成后要专门验证这三处**，Task 21 的验收清单里已有对应条目。如果那时发现齿轮不出现，先查 `grep -cE "^\s*Panel:" web/src/home/featureRegistry.ts` 是否为预期数量。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 迁出资源采集三个功能的参数面板"
```

---

### Task 13: 军事行动三个面板

**Files:**
- Create: `web/src/home/panels/BarbarianPanel.tsx`
- Create: `web/src/home/panels/RallyFortPanel.tsx`
- Create: `web/src/home/panels/JoinRallyPanel.tsx`
- Modify: `web/src/home/featureRegistry.ts`

- [ ] **Step 1: 定位三段源 JSX**

```bash
cd /d/SLG && grep -n "{/\* 自动打野 \*/}\|{/\* 自动攻打城寨 \*/}\|{/\* 加入集结 \*/}\|{/\* 自动升级建筑 \*/}\|{/\* 自动训练兵种 \*/}" web/src/pages/Home.tsx
```

| 面板 | 锚点 | 原始行号 |
|---|---|---|
| RallyFortPanel | `{/* 自动攻打城寨 */}` 到 `{/* 加入集结 */}` 之前 | 3445–3588 |
| JoinRallyPanel | `{/* 加入集结 */}` 到 `{/* 自动升级建筑 */}` 之前 | 3589–3709 |
| BarbarianPanel | `{/* 自动打野 */}` 到 `{/* 自动训练兵种 */}` 之前 | 3799–3934 |

- [ ] **Step 2: 创建 RallyFortPanel**

按通用配方复制 `{/* 自动攻打城寨 */}` 区块到 `web/src/home/panels/RallyFortPanel.tsx`：外壳用 `PanelProps`，删掉最外层容器/标题/主开关，`disabled={features.autoWorldChat}` 改成 `disabled={disabled}`，`setFeatures` 调用原样保留。

内部要点：
- 「策略勾选：勾选框在前」那几个子选项（`rallyFortDowngrade` / `rallyFortUsePotion` / `rallyFortMarauder`）原样保留。
- 「备用队伍 sub-card」原样保留，含 `rallyFortFallbackTeam` / `rallyFortFallbackTeamNum` / `rallyFortFallbackTroopType`。
- `TEAM_PAGE_OPTIONS` 从 `../teamPage` import。

- [ ] **Step 3: 创建 JoinRallyPanel**

复制 `{/* 加入集结 */}` 区块。`joinRallyUseDefaultTeam` 勾选时队伍选择要置灰的联动逻辑原样保留。`TEAM_PAGE_OPTIONS` 从 `../teamPage` import。

- [ ] **Step 4: 创建 BarbarianPanel**

复制 `{/* 自动打野 */}` 区块。内部含野蛮人等级、次数、派遣队伍、队伍页、等级范围模式、循环间隔、循环次数、使用体力药水、已开启野蛮人城寨共 9 组控件，全部保留。`TEAM_PAGE_OPTIONS` 从 `../teamPage` import。

- [ ] **Step 5: 在注册表挂上三个面板**

```ts
import { BarbarianPanel } from './panels/BarbarianPanel';
import { RallyFortPanel } from './panels/RallyFortPanel';
import { JoinRallyPanel } from './panels/JoinRallyPanel';
```

给 `attackBarbarian` 加 `Panel: BarbarianPanel,`，`rallyFort` 加 `Panel: RallyFortPanel,`，`joinRally` 加 `Panel: JoinRallyPanel,`。

- [ ] **Step 6: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 迁出军事行动三个功能的参数面板"
```

---

### Task 14: 城内建设四个面板

**Files:**
- Create: `web/src/home/components/TechSelect.tsx`
- Create: `web/src/home/panels/TrainTroopsPanel.tsx`
- Create: `web/src/home/panels/UpgradeBuildingsPanel.tsx`
- Create: `web/src/home/panels/ResearchPanel.tsx`
- Create: `web/src/home/panels/ProduceMaterialPanel.tsx`
- Modify: `web/src/home/featureRegistry.ts`
- Modify: `web/src/pages/Home.tsx`（删除 `TechSelect` 定义，改为 import）

- [ ] **Step 1: 定位源 JSX**

```bash
cd /d/SLG && grep -n "{/\* 自动升级建筑 \*/}\|{/\* 自动研究科技 \*/}\|{/\* 自动打野 \*/}\|{/\* 自动训练兵种 \*/}\|{/\* 自动喊话 \*/}\|{/\* 生产装备材料 \*/}" web/src/pages/Home.tsx
```

| 面板 | 锚点 | 原始行号 |
|---|---|---|
| UpgradeBuildingsPanel | `{/* 自动升级建筑 */}` 到 `{/* 自动研究科技 */}` 之前 | 3710–3751 |
| ResearchPanel | `{/* 自动研究科技 */}` 到 `{/* 自动打野 */}` 之前 | 3752–3798 |
| TrainTroopsPanel | `{/* 自动训练兵种 */}` 到 `{/* 自动喊话 */}` 之前 | 3935–3995 |
| ProduceMaterialPanel | `{/* 生产装备材料 */}` 到该分组容器结束 | 4232–4265 |

- [ ] **Step 2: 把 TechSelect 搬成独立组件**

`TechSelect` 是 `Home.tsx` 第 199-269 行的模块级 UI 组件，被科技选择用。整段**剪切**到 `web/src/home/components/TechSelect.tsx`，加上 `export`：

```tsx
// web/src/home/components/TechSelect.tsx
// 从 Home.tsx 原样搬迁，逻辑未改。
export function TechSelect({ value, onChange, excludeValues, economicTechs, militaryTechs, completed }: {
  // ↓ 原有的 props 类型原样保留
}) {
  // ↓ 原有实现原样保留
}
```

在 `Home.tsx` 里删除原定义，加 import：

```tsx
import { TechSelect } from '../home/components/TechSelect';
```

这一步 `Home.tsx` 的旧 JSX 仍在用 `TechSelect`，所以 import 是必需的，不能只删不导。

- [ ] **Step 3: 创建 UpgradeBuildingsPanel**

按通用配方复制 `{/* 自动升级建筑 */}` 区块到 `web/src/home/panels/UpgradeBuildingsPanel.tsx`：外壳用 `PanelProps`，删掉最外层容器/标题/主开关，`disabled={features.autoWorldChat}` 改成 `disabled={disabled}`，`setFeatures` 调用原样保留。

内部是 5 个建筑下拉槽位（`selectedBuildings`），如果引用了 `clearCompleted` 这类模块级辅助函数，从 `../useHomeLoop` import（阶段 4 已把它们搬到那里，需要时补上 `export`）。

- [ ] **Step 4: 创建 ResearchPanel**

复制 `{/* 自动研究科技 */}` 区块。内部用到 `TechSelect`，从 `../components/TechSelect` import。5 个科技槽位（`selectedTechs`）与去重逻辑（`excludeValues`）原样保留。

- [ ] **Step 5: 创建 TrainTroopsPanel**

复制 `{/* 自动训练兵种 */}` 区块。四个建筑（兵营/马厩/靶场/攻城武器厂）各有数量输入与「优先晋升」勾选，对应 `trainTasks` 与 `trainPromote`，全部保留。

- [ ] **Step 6: 创建 ProduceMaterialPanel**

复制 `{/* 生产装备材料 */}` 区块。这段原本是紧凑行，**只保留材料类型选择部分**（`produceMaterialType`），开关由 `FeatureCard` 提供。

- [ ] **Step 7: 在注册表挂上四个面板**

```ts
import { TrainTroopsPanel } from './panels/TrainTroopsPanel';
import { UpgradeBuildingsPanel } from './panels/UpgradeBuildingsPanel';
import { ResearchPanel } from './panels/ResearchPanel';
import { ProduceMaterialPanel } from './panels/ProduceMaterialPanel';
```

给 `trainTroops`、`upgradeBuildings`、`autoResearch`、`produceMaterial` 四个条目各加一行 `Panel:`。

- [ ] **Step 8: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过。若报 `TechSelect is not defined`，说明 Step 2 在 `Home.tsx` 里漏了 import。

- [ ] **Step 9: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 迁出城内建设四个功能的参数面板，抽出 TechSelect 组件"
```

---

### Task 15: 联盟捐献、断线重连、自动喊话面板

**Files:**
- Create: `web/src/home/panels/DonateAlliancePanel.tsx`
- Create: `web/src/home/panels/ReconnectPanel.tsx`
- Create: `web/src/home/panels/WorldChatPanel.tsx`
- Modify: `web/src/home/featureRegistry.ts`

- [ ] **Step 1: 定位源 JSX**

```bash
cd /d/SLG && grep -n "{/\* 联盟科技捐献 \*/}\|{/\* 社交与辅助 \*/}\|{/\* 断线重连 \*/}\|{/\* 迷雾探索 \*/}\|{/\* 自动喊话 \*/}\|{/\* 联盟功能 \*/}" web/src/pages/Home.tsx
```

| 面板 | 锚点 | 原始行号 |
|---|---|---|
| DonateAlliancePanel | `{/* 联盟科技捐献 */}` 到 `{/* 社交与辅助 */}` 之前 | 4079–4114 |
| ReconnectPanel | `{/* 断线重连 */}` 到 `{/* 迷雾探索 */}` 之前 | 4169–4189 |
| WorldChatPanel | `{/* 自动喊话 */}` 到 `{/* 联盟功能 */}` 之前 | 3996–4044 |

- [ ] **Step 2: 创建 DonateAlliancePanel**

按通用配方复制 `{/* 联盟科技捐献 */}` 区块到 `web/src/home/panels/DonateAlliancePanel.tsx`：外壳用 `PanelProps`，删掉最外层容器/标题/主开关，`setFeatures` 调用原样保留。

面板里只剩「次级选项：0 点之后捐献」这一个勾选框（`donateAfterMidnight`）。按项目的勾选框样式规范渲染：`sr-only peer` 的真 input 加自绘方框，选中色固定用 `amber-500`，禁用态加在外层 `label` 而不是 `input` 上。

- [ ] **Step 3: 创建 ReconnectPanel**

复制 `{/* 断线重连 */}` 区块。这段原本是紧凑行，内容是一个数字输入框（`autoReconnectIntervalMinutes`）加「0表示不重连」说明文字，全部保留。

注意断线重连**没有布尔开关**，间隔为 0 即关闭 —— 面板里不要加开关。

- [ ] **Step 4: 创建 WorldChatPanel**

复制 `{/* 自动喊话 */}` 区块。内部是 3 条消息输入框（`worldChatMessages`）与间隔秒数（`worldChatInterval`）。

原 JSX 末尾那句「⚠ 喊话模式已开启，其他功能已暂停」的提示**不要**搬进面板 —— 它已经由 `FeatureGrid` 的 `exclusive` 分区渲染（见 Task 9），搬进来会重复显示。

- [ ] **Step 5: 在注册表挂上三个面板**

```ts
import { DonateAlliancePanel } from './panels/DonateAlliancePanel';
import { ReconnectPanel } from './panels/ReconnectPanel';
import { WorldChatPanel } from './panels/WorldChatPanel';
```

给 `donateTech`、`autoReconnect`、`worldChat` 三个条目各加一行 `Panel:`。

- [ ] **Step 6: 构建 + 测试 + 校验完备性**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过。

同时人工核对一遍：注册表里 18 个条目中，应当恰好有 13 个带 `Panel`，5 个不带（`helpTeammates`、`claimTerritory`、`autoExplore`、`autoCaveExplore`、`autoShield` —— 这 5 个确实没有任何参数）。

```bash
cd /d/SLG && grep -c "Panel: " web/src/home/featureRegistry.ts
```

预期输出：`13`。

- [ ] **Step 7: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 迁出联盟捐献、断线重连、自动喊话的参数面板"
```

---

### Task 16: 账号调度条与其参数面板

账号调度是设计文档里的痛点 D（新能力缺一等公民位置），拆成「置顶独立条」+「参数面板」两块。

**Files:**
- Create: `web/src/home/components/AccountScheduleBar.tsx`
- Create: `web/src/home/panels/AccountSchedulePanel.tsx`

- [ ] **Step 1: 定位源 JSX**

```bash
cd /d/SLG && grep -n "{/\* 账号调度独立层 \*/}\|{/\* Feature settings card \*/}" web/src/pages/Home.tsx
```

原始行号 2849–3046（约 198 行），内部含「头部」（2884）与「Profile 横向队列」（2938）两段。

- [ ] **Step 2: 创建 AccountScheduleBar**

复制整个 `{/* 账号调度独立层 */}` 区块到 `web/src/home/components/AccountScheduleBar.tsx`。它的 props 比普通面板多，因为要用到方案元数据和折叠状态：

```tsx
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import type { ProfileSwitchMeta } from '../../utils/accountSwitchPlan';

interface AccountScheduleBarProps {
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** PRO 锁定，传 isFeatureLocked('autoSwitchAccount') 的结果 */
  locked: boolean;
  expanded: boolean;
  setExpanded: (v: boolean) => void;
  profileMetas: ProfileSwitchMeta[];
  maxSwitchSlots: number;
  onOpenPanel: () => void;
}

export function AccountScheduleBar(props: AccountScheduleBarProps) {
  // ↓ 粘贴的 JSX
}
```

具体需要哪些 props，用编译器确定：先只写 `features` / `setFeatures` / `locked`，然后跑 `npx tsc --noEmit`，把每个 `Cannot find name 'xxx'` 报出来的标识符补进 props。

保留这些：PRO 角标与 `locked` 判定、折叠/展开按钮、切号模式选择（`switchMode` 四个值 `per-round` / `per-time` / `fort-mode` / `combo-gem`）、方案横向队列、每槽位的 `switchIntervalMinutes`、以及底部那句「💡 切号后自动加载对应方案的全部功能设置」提示（把 emoji 去掉，改成 lucide 的 `Info` 图标）。

`aria-label="账号调度说明"` 的帮助图标**必须保留** —— `HomeHelpIcons.test.ts` 会断言它，Task 21 会把该测试改为读这个新文件。

- [ ] **Step 3: 决定拆分粒度**

看完整段 JSX 后判断：如果「切号模式 + 每槽位间隔」这些参数超过 5 个控件，就把它们移进 `AccountSchedulePanel.tsx`（用 `PanelProps` 外壳），条上只留开关、模式名、方案队列摘要和一个齿轮；否则保持全部在条上，`AccountSchedulePanel.tsx` 不创建，并把它从本任务的 Files 列表里划掉。

按原 JSX 约 198 行的规模，**预期是需要拆的**。

- [ ] **Step 4: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 迁出账号调度条与其参数面板"
```

---

## 阶段 6：组装新首页

### Task 17: 运行控制条与日志区

**Files:**
- Create: `web/src/home/gemStatus.ts`
- Test: `web/src/home/gemStatus.test.ts`
- Modify: `web/vitest.config.ts`（白名单加一条）
- Create: `web/src/home/components/RunControlBar.tsx`
- Create: `web/src/home/components/LogPanel.tsx`

- [ ] **Step 0: 宝石运行状态格式化函数（TDD）**

**背景**：原 `Home.tsx` 的宝石功能块尾部有三行运行时状态读数 —— `💤 休息中 剩余 {gemRestCountdown}`、`初始数量 {gemInitialCount}`、`已采集数量 {gemCollectedCount}（每5分钟更新）`。它们由 `useHomeLoop` 的 state 驱动，不是配置参数。

设计文档把「运行态可视化」列为不做，但那指的是**不新增**；这三行是现存功能，Task 18 删除旧 JSX 时会一并删掉，属于功能回退而非范围收缩。摘要行接不了它们（`summarize(f)` 只看 `HomeFeatures`，看不到循环状态），卡片是固定 72px 的「标题+一行摘要」模板也塞不进去。

**已与用户确认：放进运行控制条**，做成一个紧凑读数。格式化逻辑抽成纯函数以便测试。

三个来源 state 的实际类型（`useHomeLoop.ts:288-290`）：`gemRestCountdown: string`（不休息时为空串）、`gemInitialCount: number | null`、`gemCollectedCount: number`。

先写测试 `web/src/home/gemStatus.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { formatGemStatus } from './gemStatus';

describe('formatGemStatus', () => {
  it('功能未开启时不显示', () => {
    expect(formatGemStatus({
      enabled: false, initialCount: 100, collectedCount: 12, restCountdown: '',
    })).toBeNull();
  });

  it('还没读到初始数量时不显示采集进度', () => {
    expect(formatGemStatus({
      enabled: true, initialCount: null, collectedCount: 0, restCountdown: '',
    })).toBeNull();
  });

  it('显示已采集与初始数量', () => {
    expect(formatGemStatus({
      enabled: true, initialCount: 100, collectedCount: 12, restCountdown: '',
    })).toBe('宝石 已采 12/100');
  });

  it('休息中时追加倒计时', () => {
    expect(formatGemStatus({
      enabled: true, initialCount: 100, collectedCount: 12, restCountdown: '3:20',
    })).toBe('宝石 已采 12/100 · 休息中 3:20');
  });

  it('未开启但正在休息倒计时时，只显示倒计时', () => {
    // 休息倒计时是循环层状态，可能在开关刚被关掉、循环还没收尾时仍有值
    expect(formatGemStatus({
      enabled: false, initialCount: null, collectedCount: 0, restCountdown: '3:20',
    })).toBe('休息中 3:20');
  });

  it('采集数为 0 也要显示，不能当成假值省略', () => {
    expect(formatGemStatus({
      enabled: true, initialCount: 80, collectedCount: 0, restCountdown: '',
    })).toBe('宝石 已采 0/80');
  });
});
```

把 `'src/home/gemStatus.test.ts'` 加进 `web/vitest.config.ts` 的 `include` 数组（它是显式清单，不加会被静默跳过）。跑一次确认失败（模块不存在），再实现：

```ts
// web/src/home/gemStatus.ts

/**
 * 运行控制条上的宝石采集状态读数。
 *
 * 这是原 Home.tsx 宝石功能块尾部三行状态的替代。它们是运行时状态而非配置，
 * 所以既不能进卡片摘要（summarize 只看 HomeFeatures），也不该占用固定高度的卡片。
 * 抽成纯函数是为了可测——控制条本身没有单元测试。
 */
export interface GemStatusInput {
  enabled: boolean;
  initialCount: number | null;
  collectedCount: number;
  /** 空串表示不在休息 */
  restCountdown: string;
}

export function formatGemStatus(input: GemStatusInput): string | null {
  const parts: string[] = [];
  if (input.enabled && input.initialCount !== null) {
    parts.push(`宝石 已采 ${input.collectedCount}/${input.initialCount}`);
  }
  if (input.restCountdown) {
    parts.push(`休息中 ${input.restCountdown}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
```

跑到全绿（6 个新用例）。

- [ ] **Step 1: 创建 RunControlBar**

这块替代原来的渐变状态横幅，并把 `Home.tsx` 里 `renderRunningControl` 的分支逻辑收进来。粘顶靠 `sticky top-0`。

**注意**：下面的代码块是设计阶段写的，需要按 Step 0 的结论补上宝石状态读数 —— props 增加一个 `gemStatus: string | null`，在「身份 {activeConfigName}」之后、按钮组之前渲染：

```tsx
        {gemStatus && (
          <>
            <span style={{ color: 'var(--border-strong)' }}>·</span>
            <span
              className="text-xs"
              style={{ color: 'var(--text-secondary)' }}
              title="已采集数量每 5 分钟更新"
            >
              {gemStatus}
            </span>
          </>
        )}
```

`Home.tsx`（Task 18）用 `formatGemStatus({ enabled: loop.features.gemGatherEnabled, initialCount: loop.gemInitialCount, collectedCount: loop.gemCollectedCount, restCountdown: loop.gemRestCountdown })` 算出这个值传进来。这四个名字都已在 `useHomeLoop` 的 48 个返回值里。


```tsx
// web/src/home/components/RunControlBar.tsx
import { Smartphone, Moon } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import type { RunningControlView } from '../../utils/runningControlView';

/**
 * 粘顶的运行控制条。
 * 状态用一个小色点表示，不用渐变横幅——绿色在全站只留给「运行中」状态点和开关开启态。
 */
interface RunControlBarProps {
  view: RunningControlView;
  deviceConnected: boolean;
  deviceLoading: boolean;
  activeConfigName: string;
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  onConnect: () => void;
  onRetry: () => void;
  onStart: () => void;
  onStop: () => void;
  onOpenRemoteControl: () => void;
}

const SECONDARY_BUTTON =
  'flex items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1.5 text-xs transition-colors';

export function RunControlBar({
  view,
  deviceConnected,
  deviceLoading,
  activeConfigName,
  features,
  setFeatures,
  onConnect,
  onRetry,
  onStart,
  onStop,
  onOpenRemoteControl,
}: RunControlBarProps) {
  const running = view.action === 'stop' || view.action === 'stopping';

  const renderAction = () => {
    const base = 'rounded-[var(--radius-sm)] px-5 py-1.5 text-sm font-medium transition-colors';
    switch (view.action) {
      case 'connect':
        return (
          <button type="button" onClick={onConnect} disabled={deviceLoading} className={`${base} disabled:opacity-50`}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}>
            {deviceLoading ? '连接中...' : '连接设备'}
          </button>
        );
      case 'retry':
        return (
          <button type="button" onClick={onRetry} className={base}
            style={{ background: 'var(--warning)', color: '#fff' }}>
            状态读取失败，点击重试
          </button>
        );
      case 'loading':
        return <button type="button" disabled className={`${base} cursor-not-allowed opacity-60`}
          style={{ background: 'var(--action)', color: 'var(--action-text)' }}>状态读取中...</button>;
      case 'starting':
        return <button type="button" disabled className={`${base} cursor-not-allowed opacity-60`}
          style={{ background: 'var(--action)', color: 'var(--action-text)' }}>启动中...</button>;
      case 'stopping':
        return <button type="button" disabled className={`${base} cursor-not-allowed opacity-60`}
          style={{ background: 'var(--danger)', color: '#fff' }}>停止中...</button>;
      case 'start':
        return (
          <button type="button" onClick={onStart} className={base}
            style={{ background: 'var(--action)', color: 'var(--action-text)' }}>
            开始运行
          </button>
        );
      case 'stop':
        return (
          <button type="button" onClick={onStop} className={base}
            style={{ background: 'var(--danger)', color: '#fff' }}>
            停止运行
          </button>
        );
      default: {
        const exhaustive: never = view.action;
        return exhaustive;
      }
    }
  };

  return (
    <div
      className="sticky top-0 z-30 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border px-4 py-3"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
    >
      <div className="flex items-center gap-2.5">
        <span
          className="h-2 w-2 rounded-[var(--radius-full)]"
          style={{
            background: running ? 'var(--accent)' : 'var(--text-muted)',
            boxShadow: running ? '0 0 0 3px var(--accent-soft)' : 'none',
          }}
        />
        <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {view.bannerText}
        </span>
        <span style={{ color: 'var(--border-strong)' }}>·</span>
        <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {deviceConnected ? '设备已连接' : '未连接设备'}
        </span>
        {activeConfigName && (
          <>
            <span style={{ color: 'var(--border-strong)' }}>·</span>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              身份 {activeConfigName}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        {deviceConnected && (
          <label
            className={SECONDARY_BUTTON}
            style={{
              background: 'var(--bg-surface)',
              borderColor: features.nightMode ? 'var(--border-strong)' : 'var(--border-default)',
              color: features.nightMode ? 'var(--text-primary)' : 'var(--text-secondary)',
              cursor: 'pointer',
            }}
            title="开启后每天 02:00 自动强制关闭游戏，05:00 自动启动游戏，模拟玩家睡觉时段下线，降低被检测风险"
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={features.nightMode}
              onChange={e => setFeatures({ ...features, nightMode: e.target.checked })}
            />
            <Moon className="h-3.5 w-3.5" />
            夜间下线 02-05 点
          </label>
        )}
        <button
          type="button"
          onClick={onOpenRemoteControl}
          className={SECONDARY_BUTTON}
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <Smartphone className="h-3.5 w-3.5" />
          远程控制
        </button>
        {renderAction()}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: 确认 RunningControlView 类型已导出**

```bash
cd /d/SLG && grep -n "export" web/src/utils/runningControlView.ts
```

如果只导出了 `deriveRunningControlView` 和 `OperationState`，而返回值类型是匿名的，就在 `web/src/utils/runningControlView.ts` 里给它命名并导出：

```ts
export interface RunningControlView {
  action: 'connect' | 'retry' | 'loading' | 'starting' | 'stopping' | 'start' | 'stop';
  bannerText: string;
}
```

并把 `deriveRunningControlView` 的返回类型标注为 `RunningControlView`。注意：**只加类型标注，不改函数体逻辑**，`runningControlView.test.ts` 必须继续通过。

- [ ] **Step 3: 创建 LogPanel**

保持常开、固定 320px 高（设计文档明确不做折叠/拖高）。

```tsx
// web/src/home/components/LogPanel.tsx
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { ScrollText } from 'lucide-react';

interface LogPanelProps {
  logs: string[];
  containerRef: RefObject<HTMLDivElement>;
}

export function LogPanel({ logs, containerRef }: LogPanelProps) {
  return (
    <div
      className="mt-5 rounded-[var(--radius)] border p-4"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <ScrollText className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            运行日志
          </span>
        </div>
        <Link to="/tasks" className="text-xs" style={{ color: 'var(--text-muted)' }}>
          调试
        </Link>
      </div>
      <div
        ref={containerRef}
        className="h-80 overflow-y-auto rounded-[var(--radius-sm)] p-4 font-mono text-sm"
        style={{ background: 'var(--log-bg)' }}
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm" style={{ color: 'var(--log-text)' }}>
              等待开始运行...
            </p>
          </div>
        ) : (
          logs.map((log, i) => (
            <div key={i} className="py-0.5" style={{ color: 'var(--log-text)' }}>
              {log}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过（含 `runningControlView.test.ts`）。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 新增粘顶运行控制条与日志区组件"
```

---

### Task 18: 用新 UI 替换 Home.tsx 的旧 JSX

这一步是 UI 切换的临界点：删掉整段旧 JSX，换成新骨架。旧的 20 个功能块 JSX 在阶段 5 已经复制到各面板文件，这里可以安全删除。

**Files:**
- Modify: `web/src/pages/Home.tsx`（整体重写为容器）

- [ ] **Step 1: 重写 Home.tsx**

`Home.tsx` 最终形态：

```tsx
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useHomeLoop, MAX_SWITCH_SLOTS } from '../home/useHomeLoop';
import { formatGemStatus } from '../home/gemStatus';
import { FEATURES, type FeatureDef } from '../home/featureRegistry';
import { RunControlBar } from '../home/components/RunControlBar';
import { AccountScheduleBar } from '../home/components/AccountScheduleBar';
import { FeatureGrid } from '../home/components/FeatureGrid';
import { ParamModal } from '../home/components/ParamModal';
import { LogPanel } from '../home/components/LogPanel';

export function HomePage() {
  const loop = useHomeLoop();
  const [openPanelId, setOpenPanelId] = useState<string | null>(null);

  const openDef: FeatureDef | null =
    FEATURES.find(d => d.id === openPanelId) ?? null;

  if (!loop.currentAccountId) {
    return (
      <div className="mx-auto max-w-4xl p-6 py-20 text-center">
        <p className="mb-4 text-xl" style={{ color: 'var(--text-secondary)' }}>请先创建配置</p>
        <p className="mb-6 text-sm" style={{ color: 'var(--text-muted)' }}>
          需要配置建筑坐标后才能开始运行
        </p>
        <Link
          to="/config"
          className="inline-block rounded-[var(--radius-sm)] px-6 py-2.5 text-sm font-medium"
          style={{ background: 'var(--action)', color: 'var(--action-text)' }}
        >
          新建配置
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-page)' }}>
      <div className="mx-auto max-w-[1400px] p-5">
        <RunControlBar
          view={loop.runningControlView}
          deviceConnected={loop.deviceConnected}
          deviceLoading={loop.deviceLoading}
          activeConfigName={loop.activeConfigName}
          gemStatus={formatGemStatus({
            enabled: loop.features.gemGatherEnabled,
            initialCount: loop.gemInitialCount,
            collectedCount: loop.gemCollectedCount,
            restCountdown: loop.gemRestCountdown,
          })}
          features={loop.features}
          setFeatures={loop.setFeatures}
          onConnect={loop.handleConnectDevice}
          onRetry={loop.loadRunningIntent}
          onStart={() => void loop.handleStartAll()}
          onStop={loop.handleStop}
          onOpenRemoteControl={loop.handleOpenRemoteControl}
        />

        <AccountScheduleBar
          features={loop.features}
          setFeatures={loop.setFeatures}
          locked={loop.isFeatureLocked('autoSwitchAccount')}
          expanded={loop.accountScheduleExpanded}
          setExpanded={loop.setAccountScheduleExpanded}
          maxSwitchSlots={MAX_SWITCH_SLOTS}
          onOpenPanel={() => setOpenPanelId('accountSchedule')}
        />

        <FeatureGrid
          features={loop.features}
          setFeatures={loop.setFeatures}
          isLocked={loop.isFeatureLocked}
          onOpenPanel={def => setOpenPanelId(def.id)}
        />

        <LogPanel logs={loop.logs} containerRef={loop.logContainerRef} />
      </div>

      <ParamModal
        def={openDef}
        features={loop.features}
        setFeatures={loop.setFeatures}
        isLocked={loop.isFeatureLocked}
        onClose={() => setOpenPanelId(null)}
      />

      {/* 远程访问识别码弹窗与访问密码弹窗：从旧 JSX 原样保留 */}
    </div>
  );
}
```

注意：
- `AccountScheduleBar` 实际需要的 props 以 Task 16 里编译器确定下来的为准，这里的调用要跟着对齐。
- 如果 Task 16 拆出了 `AccountSchedulePanel`，它不在 `FEATURES` 里，`openDef` 查不到。给它单开一条判断，或在 `Home.tsx` 里额外渲染一个 `ParamModal`——按实际情况选一种，不要两种混用。
- `MAX_SWITCH_SLOTS` 需要在 `useHomeLoop.ts` 里 `export`（阶段 4 把它搬过去了）。
- 组件一律用 `loop.isFeatureLocked(id)`（已闭合 `isPro` 上下文），不要用注册表里的 `isProLocked` —— 后者是给 `useHomeLoop` 内部调的。阶段 4 搬过去的 `isFeatureLocked` 实现可以改成直接调 `isProLocked(featureId, isPro)`，去掉原来那份重复的 `PRO_FEATURES` 数组。
- 文件末尾的「远程访问识别码弹窗」和「访问密码弹窗」两段（原 4290-4370 行）**原样保留**，它们不属于功能配置。

- [ ] **Step 2: 删除旧 JSX 残留**

确认 `Home.tsx` 里已经没有这些锚点了：

```bash
cd /d/SLG && grep -n "{/\* Feature settings card \*/}\|{/\* 智能采集宝石 \*/}\|{/\* 社交与辅助 \*/}\|{/\* 联盟功能 \*/}\|{/\* Status banner \*/}\|{/\* 账号调度独立层 \*/}" web/src/pages/Home.tsx
```

预期：无输出。有输出说明旧 JSX 没删干净。

- [ ] **Step 3: 确认文件规模**

```bash
cd /d/SLG && wc -l web/src/pages/Home.tsx
```

预期：200 行以内。若明显超出，看看是不是有该搬进组件的 JSX 留在这里了。

- [ ] **Step 4: 构建**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
```

预期：构建成功。

- [ ] **Step 5: 跑测试（预期 HomeHelpIcons 会失败）**

```bash
cd /d/SLG/web && npx vitest run
```

预期：`HomeHelpIcons.test.ts` **失败**——它读 `Home.tsx` 源码找 `aria-label="账号调度说明"` 和 `aria-label="组合采集说明"`，这两个帮助图标现在分别在 `AccountScheduleBar.tsx` 和 `GemGatherPanel.tsx` 里。这是预期的失败，下一个任务修它。

其余测试必须全部通过。

- [ ] **Step 6: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "feat(home): 首页切换到卡片网格 + 参数弹窗的新 UI"
```

---

### Task 19: 修正 HomeHelpIcons 测试的读取路径

**Files:**
- Modify: `web/src/pages/HomeHelpIcons.test.ts` → 移动到 `web/src/home/helpIcons.test.ts`
- Modify: `web/vitest.config.ts`（白名单换条目）

- [ ] **Step 1: 确认两个帮助图标的新位置**

```bash
cd /d/SLG && grep -rn "账号调度说明\|组合采集说明" web/src
```

预期：`账号调度说明` 在 `web/src/home/components/AccountScheduleBar.tsx`（若 Task 16 拆了面板，也可能在 `AccountSchedulePanel.tsx`）；`组合采集说明` 在 `web/src/home/panels/GemGatherPanel.tsx`。

以实际输出为准写进下一步。

- [ ] **Step 2: 重写测试**

删除 `web/src/pages/HomeHelpIcons.test.ts`，创建 `web/src/home/helpIcons.test.ts`：

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 这两个圆形帮助图标解释的是最容易被误用的两个设置，历史上有人重构时顺手删掉过。
 * 用源码断言把它们钉住。文件路径以 Step 1 的 grep 结果为准。
 */
const read = (relPath: string) => readFileSync(new URL(relPath, import.meta.url), 'utf8');

describe('Home help icons', () => {
  it.each([
    ['账号调度', './components/AccountScheduleBar.tsx', '账号调度说明'],
    ['组合采集', './panels/GemGatherPanel.tsx', '组合采集说明'],
  ])('keeps the round help icon beside %s', (_label, relPath, ariaLabel) => {
    expect(read(relPath)).toContain(`aria-label="${ariaLabel}"`);
  });
});
```

- [ ] **Step 3: 换掉 vitest 白名单里的条目**

`web/vitest.config.ts` 的 `test.include` 是显式文件清单。**删掉** `'src/pages/HomeHelpIcons.test.ts'`（文件已不存在，留着会让 vitest 报错），**加上** `'src/home/helpIcons.test.ts'`。

- [ ] **Step 4: 跑测试确认通过**

```bash
cd /d/SLG/web && npx vitest run
```

预期：全部通过，包括新的 `src/home/helpIcons.test.ts`。

若报 `ENOENT`，说明 Step 1 查到的路径和这里写的不一致，按实际路径改。若新测试没出现在结果里，说明 Step 3 的白名单没换对。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "test(home): 帮助图标断言改为读取拆分后的组件文件"
```

---

## 阶段 7：视觉收敛与验收

> **欠一次跨文件一致性审查。** 阶段 5 的 Tasks 13+14 本该有一次合并的代码质量评审，但那个 agent 在跑了约 6 小时后无声死亡，结论丢失。决定不重跑，而是并入本阶段：因为它当时只能看 6 个面板，而现在有 13 个面板 + `AccountScheduleBar`，且三批面板由三个不同 agent 写成，漂移只有放在一起看才有意义。
>
> Task 20 做视觉/token 收敛时**顺带审这六个问题**：
>
> 1. **跨文件一致性** —— 14 个文件的 import 顺序、解构行、包裹 div、模块级选项列表的声明与类型、`disabled` 的串法、注释风格、局部折叠 `useState` 的写法。逐条指出真实的不一致，并说明每条是要紧还是纯外观。
> 2. **`PanelProps` 六个字段** —— 是否该收成一个 context 对象？只有 2/13 个面板用 `options` 和 `syncLoopCompleted`，而 `ParamModal` 必须全部转发。
> 3. **`syncLoopCompleted` 的判别式** —— `'buildings' | 'techs'` 两个调用点都静态已知是哪个，两个独立回调是否更清楚？
> 4. **`PanelFeatures` 交叉类型** —— 它让 13 个面板的 `features` 都对外声明了两个对其中 11 个毫无意义的字段。有没有更好的建模？未来面板误写这两个字段的风险（写了不报错，但持久化时会被剥掉、重载即失）。
> 5. **`applyToggle` 的两处 `as T`** —— 有没有不让 `FeatureDef` 变泛型就能免掉断言的写法？（若没有，明说，两个带注释的断言好过扭曲的签名。）
6. **`clearCompleted` 独立成模块的粒度** —— 一个 11 行纯函数配一个文件，是否该改成小工具模块以便后续抽取加入？若是，指出还有什么会搬进去。


### Task 20: 清除 emoji，统一面板内部配色

阶段 5 搬过来的面板内部仍是旧配色（硬编码 emerald / slate、彩色 emoji 小方块、圆角混用）。这一步统一。

**Files:**
- Modify: `web/src/home/panels/*.tsx`（全部）
- Modify: `web/src/home/components/AccountScheduleBar.tsx`
- Modify: `web/src/App.tsx`
- Modify: `web/src/index.css`

- [ ] **Step 1: 列出所有 emoji 出现位置**

```bash
cd /d/SLG && grep -rn "[🎮💎⛏🏰📋📱🌙📦🔌🗺️🛡️⚙️📝🎉💡📊⚔🏕]" web/src --include=*.tsx
```

逐个处理，规则：
- 功能名/分组名前面当图标用的 → **直接删除**（卡片和分组标题的图标已由 lucide 提供，面板内部不需要再来一个）
- 提示文字里的 `💡` `⚠` → 换成 lucide 的 `Info` / `AlertTriangle`，尺寸 `h-3.5 w-3.5`
- 弹窗标题里的 `🎉` `📱` → 删除或换对应 lucide 图标（`PartyPopper` / `Smartphone`）
- 空状态里的 `📝` → 删除，只留文字

`web/src/pages/Mobile.tsx` 和 `web/src/pages/ControlPanel.tsx` 里的 emoji **不要动** —— 设计文档明确手机端本轮不改。

- [ ] **Step 2: 按映射表替换面板内部的硬编码颜色**

```bash
cd /d/SLG && grep -rn "emerald-\|slate-\|amber-\|bg-white" web/src/home --include=*.tsx | wc -l
```

映射规则：

| 原写法 | 换成 |
|---|---|
| `bg-white` 作为卡片/面板底 | `style={{ background: 'var(--bg-surface)' }}` |
| `bg-slate-50` / `bg-slate-100` 作为输入框底 | `var(--bg-subtle)` |
| `border-slate-200` / `border-slate-300` | `var(--border-default)` / `var(--border-strong)` |
| `text-slate-800` | `var(--text-primary)` |
| `text-slate-600` / `text-slate-500` | `var(--text-secondary)` |
| `text-slate-400` | `var(--text-muted)` |
| 开关/选中态的 `bg-emerald-500` | `var(--accent)` |
| 主按钮的 `bg-emerald-500` 及其渐变 | `var(--action)`，并**删掉渐变与彩色阴影** |
| `rounded-lg` / `rounded-xl` / `rounded-2xl` | `rounded-[var(--radius)]` |
| `rounded-full`（仅开关滑块、状态点保留） | `rounded-[var(--radius-full)]` |

**例外：勾选框选中色固定用 `amber-500`，不要换成 `--accent`。** 这是项目既有的样式规范（次级勾选框统一 `sr-only peer` + 自绘方框 + amber 选中色，禁用态加在外层 `label` 上），阶段 5 搬过来的勾选框保持原样。

- [ ] **Step 3: 去掉 index.css 里滑动条的渐变与彩色阴影**

`web/src/index.css` 的 `.slider-capsule` 规则里，把 `.fill` 的 `linear-gradient(90deg, #34d399 0%, #10b981 100%)` 改为 `var(--accent)`，并删掉 `box-shadow: 0 1px 4px rgba(16,185,129,0.4)`。thumb 的 `border-color: #10b981` 改为 `var(--accent)`，`box-shadow` 保留一层中性阴影或删掉。

- [ ] **Step 4: 构建 + 测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
```

预期：构建成功，测试全部通过。

- [ ] **Step 5: Commit**

```bash
cd /d/SLG && git add web/ && git commit -m "style(home): 清除 emoji，面板配色统一走 CSS 变量"
```

---

### Task 21: 完整验收

这一步不写代码，只验证。有任何一条不通过就修，修完重跑整条清单。

- [ ] **Step 1: 全量构建与测试**

```bash
cd /d/SLG/web && VITE_APP_EDITION=main npm run build
cd /d/SLG/web && npx vitest run
cd /d/SLG && npx jest web/src/utils --runInBand
cd /d/SLG && npx tsc --noEmit
```

四条都必须干净。预期 vitest **93** 通过、jest **56** 通过，合计 149。

**第三条不能省。** `web/src/utils/` 下的 5 个测试（`accountSwitchPlan` / `exclusiveOperation` / `loopGeneration` / `runningControlView` / `runningIntent`）不在 `vitest.config.ts` 的 include 列表里，它们由**根 jest** 跑（`jest.config.js` 的 `roots` 含 `web/src/utils`）。只跑 vitest 会漏掉 56 个用例，而其中 `runningControlView` 正是新的运行控制条依赖的模块。

注意：**不要**跑根目录的 `npm run lint`（指向不存在的 `src/**/*.ts`），也**不要**跑全量 `npm test`（含 ONNX / 图像识别测试，会处理 `temp/` 里的真实截图，很慢）。

- [ ] **Step 2: 启动应用**

```bash
# 终端 1
cd /d/SLG && npm run server
# 终端 2
cd /d/SLG/web && npm run dev
```

- [ ] **Step 3: 响应式验收**

浏览器窗口分别调到约 800 / 1000 / 1300 / 1700 宽，确认：

- [ ] 800 宽：功能网格 1 列，页面**没有横向滚动条**
- [ ] 1000 宽：2 列
- [ ] 1300 宽：3 列
- [ ] 1700 宽：4 列，内容区居中且不超过 1400px
- [ ] 每一档下，同一组内卡片高度完全一致，无被撑高的空白
- [ ] 摘要过长的卡片（智能采集宝石开混合模式多队伍）是单行截断，不换行不撑高

- [ ] **Step 4: 卡片与弹窗验收**

- [ ] 18 个功能卡片/胶囊全部显示，分组为：资源采集(3) / 军事行动(3) / 城内建设(4) / 联盟功能(3) / 辅助开关(4) / 独占模式(1)
- [ ] 13 个带齿轮的功能都能打开弹窗；5 个无参数功能（帮助盟友、领土收益、迷雾探索、山洞探索、自动开盾）没有齿轮
- [ ] 逐个打开这 13 个弹窗，改一个参数 → 关闭 → 卡片摘要**立即同步更新**
- [ ] 弹窗内容超高时是弹窗内部滚动，主页面不动
- [ ] 按 Esc 能关闭弹窗；点遮罩能关闭；点弹窗内部不会误关
- [ ] 关闭状态的卡片：标题、摘要、齿轮**全部**降灰（没有残留的彩色元素）
- [ ] 「智能采集宝石」弹窗里「高级策略」默认折叠，展开后参数完整（最大距离、滑动等待、4 项搜索权重、组合采集、分享矿、停止条件、大号坐标）
- [ ] 「分享宝石矿（小号用）」与「只采分享矿」互斥仍然生效
- [ ] 「断线重连」胶囊只有齿轮没有开关，弹窗里填 0 后摘要变成「不重连」

- [ ] **Step 5: 独占模式与 PRO 锁定验收**

- [ ] 开启「自动喊话」后，独占模式区出现「喊话模式已开启，其他功能已暂停」提示
- [ ] 开启「自动喊话」后，其他功能的开关和齿轮变为禁用态
- [ ] 用基础版授权登录，`gemGather` / `joinRally` / `attackBarbarian` 三张卡片显示 PRO 角标且无法开启
- [ ] 账号调度条在基础版下同样显示 PRO 角标且无法开启
- [ ] 宝石面板内的「分享宝石矿」子选项在基础版下仍受 PRO 限制

- [ ] **Step 6: 切号与配置持久化验收（最容易出问题的一环）**

- [ ] 切换配置方案 → 全部 18 个开关与摘要正确刷新为新方案的值
- [ ] 改几个参数 → 刷新浏览器 → 配置仍在（持久化没坏）
- [ ] 开启账号调度、配好方案队列 → 点开始运行 → 观察日志确认按方案轮换，且切号后新账号用的是**自己方案**的功能设置，不是上一个账号的
- [ ] 老配置兼容：找一个缺字段的旧 `~/.slg-automation/configs/{accountId}.json`（或手动删掉某个字段）→ 加载后该功能落到默认值而不是报错白屏

- [ ] **Step 7: 运行链路验收**

- [ ] 连接设备 → 开始运行 → 日志正常滚动
- [ ] 停止运行 → 能停下
- [ ] 运行中滚动页面，运行控制条**始终粘在顶部可见**
- [ ] 日志区常开、320px 高、有新日志自动滚到底
- [ ] **宝石运行状态读数**：开启宝石采集并运行后，控制条上出现「宝石 已采 N/M」；进入休息期后追加「休息中 M:SS」；关闭功能后读数消失。这是替代原 JSX 里那三行状态的，务必确认没丢
- [ ] 「调试」链接能进 `/tasks`；导航栏「任务日志」入口也能进
- [ ] 远程控制弹窗能打开，识别码和密码设置正常

- [ ] **Step 8: 检查文件规模**

```bash
cd /d/SLG && wc -l web/src/pages/Home.tsx web/src/home/useHomeLoop.ts web/src/home/featureRegistry.ts && find web/src/home -name "*.tsx" | wc -l
```

预期：`Home.tsx` 200 行内；`useHomeLoop.ts` 约 2800 行（调度逻辑本来的体量，本轮不拆）；面板与组件各自都是小文件。

- [ ] **Step 9: 汇报**

把以下内容报告给用户：

1. 上面每一条的实际结果（通过 / 失败 + 失败详情），**不要**把没验证的写成通过
2. 阶段 4 搬迁调度逻辑时发现的任何疑似 bug（当时按要求只记录不修）
3. `Task 16 Step 3` 关于账号调度是否拆出独立面板的实际判断结果
4. 视觉上你认为还需要用户拍板的地方

- [ ] **Step 10: 最终 commit（如有修补）**

```bash
cd /d/SLG && git add web/ && git commit -m "fix(home): 验收清单发现的问题修补"
```

若验收全过、无需修补，跳过这一步。

---

## 附：Task 14 发现的既有问题与一项 Task 18 必办

搬迁升级建筑 / 研究科技面板时发现的。前两项照抄现状、不修；第三项**必须在 Task 18 处理**，否则会静默丢功能。

**1. `excludeValues={[]}` 让跨槽位去重形同虚设。**
`Home.tsx` 的科技槽位给 `TechSelect` 传的是空数组，而 `TechSelect` 内部实现了 `isExcluded` 逻辑——也就是说「同一个科技不能在多个槽位重复选」这个能力写了但没接上。既有 bug，不是迁移引入。面板照抄 `[]`。

**2. 喊话模式不会置灰科技槽位。** `TechSelect` 没有 `disabled` prop，原 JSX 里科技槽位也从未被 `features.autoWorldChat` 禁用（只有建筑的 `<select>` 被禁用）。既有不一致，照抄。

**3.（Task 18 必办）五个功能的开启前校验会随旧 JSX 一起消失。**

> **枚举方法的教训。** 本节最初只列了四个，因为我是用 `grep '斥候营地\|学院\|铁匠铺'` 找的——这个模式按构造就找不到守着兵营/马厩/靶场/攻城武器厂的第五个。Task 18 的实施者严格实现了我给的四个、把发现的第五个报告出来而不是悄悄扩集合，才暴露了这个缺口。
>
> 正确的枚举方式是**按机制而非按内容搜**：`grep -n "alert(" ` 旧 `Home.tsx`，共 5 处，全部是开启前校验，没有第六个。以后找这类「散落在事件处理器里的守卫」，搜的应该是守卫的形式（`alert(`、`return;`、`if (e.target.checked`），不是我猜它会提到的名词。

原 JSX 在四个功能的主开关上带了「前置条件不满足就拒绝开启」的守卫，而开关现在归 `FeatureCard` 管，`FeatureCard` 没有任何开启前校验机制。**Task 18 删掉 `Home.tsx` 旧 JSX 时这四个守卫会静默消失。**

| 功能 | 守卫 | 缺失后的表现 |
|---|---|---|
| `autoResearch` 自动研究科技 | `!buildingOptions.includes('学院')` → alert 并拒绝 | 循环一直找不到学院 |
| `trainTroops` 自动训练兵种 | 兵营/马厩/靶场/攻城武器厂**四个全部**要标记，提示**只列缺失项**并用 `、` 连接 | 循环找不到对应建筑 |
| `autoExplore` 迷雾探索 | 未标记斥候营地位置 → `alert('请在坐标配置页标记斥候营地位置')` 并拒绝 | 循环跳过并打 `⚠️ 未标记斥候营地位置` 日志（`useHomeLoop.ts:1617`） |
| `autoCaveExplore` 山洞探索 | 同上 | 同上（`useHomeLoop.ts:1668`） |
| `produceMaterial` 生产装备材料 | 未标记铁匠铺位置 → alert 并拒绝 | 循环跳过并打日志（`useHomeLoop.ts:1862`） |

`trainTroops` 是五个里唯一**消息动态**的：只列出缺失的建筑，所以「只标了兵营」和「一个都没标」的文案不同。测试必须覆盖这一点，否则实现写成固定文案也能过。

注意探索类和生产类**功能上并未失守**——循环层自己会跳过并打日志。丢的是**开启那一刻的即时反馈**：用户勾了开关、看起来生效了，实际要等到运行后翻日志才知道没配前置条件。学院那个连日志兜底都没有。

这五个实例说明这不是孤例而是一个模式，所以钩子是必需的而非可选。给 `FeatureDef` 加：


```ts
  /** 开启前校验。返回字符串表示拒绝并展示该提示，返回 null 表示放行。 */
  canEnable?: (f: HomeFeatures, options: PanelOptions) => string | null;
```

由 `FeatureCard` / `CompactToggleRow` 在 `applyToggle` 之前调用，返回非 null 就弹提示并拒绝。

**四个校验读的是同一个东西**（已核实源码）：全部是 `buildingOptions.includes('X')`，而 `buildingOptions` 正是 `PanelOptions` 的字段。所以签名 `(f, options)` 完全够用，四条各写一行即可：

| 条目 | 判据 | 提示 |
|---|---|---|
| `autoResearch` | `!options.buildingOptions.includes('学院')` | `请在坐标配置页标记学院位置` |
| `autoExplore` | `!options.buildingOptions.includes('斥候营地')` | `请在坐标配置页标记斥候营地位置` |
| `autoCaveExplore` | 同上 | 同上 |
| `produceMaterial` | `!options.buildingOptions.includes('铁匠铺')` | `请在坐标配置页标记铁匠铺位置` |

**连带改动**：`FeatureCard` 和 `CompactToggleRow` 需要拿到 `options` 才能调 `canEnable`，所以 `FeatureGrid` 也要多一个 `options` prop 往下传。这是三个文件各加一个 prop。

把规则放在注册表（而不是让 `Home.tsx` 算好传结果）是因为「开启前置条件」属于功能元数据，注册表就是功能元数据的单一事实来源。提示的呈现沿用源码的 `alert()`，不要自己发明内联错误 UI。

> 更正：本节此前写着「斥候营地/铁匠铺的标记状态不在 `options` 里、来自 `buildingPositions`，建议改由 `Home.tsx` 算好只传结果」。那是错的——四个校验都只读 `buildingOptions`。


**4. `独立模式` 徽章无处安放。** `Home.tsx:1326` 那个 `features.autoWorldChat && <span>独立模式</span>` 紫色胶囊在 `web/src/home/` 下不存在——面板里没有（正确，它是状态不是控件），`FeatureCard` / `FeatureGrid` 里也没有。`FeatureGrid.tsx:132` 用文字表达了同样的状态（「喊话模式已开启，其他功能已暂停」），所以功能上不丢，但那个胶囊会在 Task 18 静默消失。Task 18 时做一个明确的保留或放弃决定，别让它默认消失。

搬迁时还确认了一件事：`completedBuildings` / `completedTechs` **不是 `HomeFeatures` 的字段**，只存在于 `useHomeLoop` 的局部 `DEFAULT_FEATURES`，且在持久化前被 `featuresToPersist` 刻意剥掉。这解释了之前两轮评审报过的 `setFeatures((prev: typeof DEFAULT_FEATURES) => …)` 那个「奇怪标注」——它不是笔误而是必需的。Task 14 因此在 `types.ts` 引入了 `PanelFeatures = HomeFeatures & { completedBuildings; completedTechs }`，并把四个组件的 props 与 `applyToggle` 一并对齐，顺带排掉了一个 Task 18 必炸的 `strictFunctionTypes` 变型不匹配。

---

## 附：Task 11 评审提出的待办（等运行时验证通过后再应用）

这三项来自阶段 4 的代码质量评审，**不是**既有问题，而是这次搬迁在接缝处**新引入**的风险。刻意推迟到用户完成模拟器手动验证之后再动手，避免在用户盯着控制台排查报错时改动同一批文件。

**1.（必做）把「单实例、无条件调用」这个不变量写进代码。**

这次搬迁保持行为，唯一依赖的是 `useHomeLoop()` 被无条件、恰好一次地在 `HomePage` 顶部调用（`Home.tsx:80`，在 `!currentAccountId` 早返回之前）。两个失败模式目前都没有防护：

- 把调用挪到早返回之后或塞进分支 → hook 顺序变化（React 会报错，但不总是明显）
- **更糟的一个**：第二个组件也调用 `useHomeLoop()`。这会正常编译、lint 干净，然后产生两份独立的 40+ 组件状态，共享**同一套**模块级 `let`（`loopRunning` / `loopGen` / `deviceBusy` / `logSetter`…）。`logSetter` 只有一个槽位，后挂载者会**静默抢走日志投递**。

**这个隐患是搬迁引入的**——代码住在 `HomePage` 内部时，无法靠 import 意外实例化两次；现在 hook 可以从任何地方 import。

另外已确认 **`web/` 下没有 ESLint**（无配置、`package.json` 无 lint 脚本），所以 `react-hooks/rules-of-hooks` 也没在拦条件调用。

要做的：在 `export function useHomeLoop()` 上方写明「全应用只允许一个存活实例，必须在 `HomePage` 顶部无条件调用一次、早返回之前；第二处调用会共享模块级 let，`logSetter` 只有一个槽位，后挂载者静默抢走日志」，并在 `Home.tsx` 的调用处镜像一句短版（那才是有人加守卫时真正会看的位置）。

**2.（必做）给两个 setter 的注释补上原因。**
`useHomeLoop.ts:45` 现在写的是「供 Home.tsx 的「清除已完成」按钮写回模块级进度（原先是同文件内直接赋值）」——说了是什么和替代了什么，没说**为什么必须是函数**。补一句：`——ESM import 绑定只读，跨模块不能直接赋值，必须走 setter`。否则不了解这一点的人会先花十分钟试 `loopCompletedBuildings = completed`。

**3.（建议做）加一个 dev-only 挂载计数器**，把上述不变量从「文档」变成「会报警」：模块级 `let mounted = 0`，hook 内 `useEffect(() => { mounted++; if (mounted > 1) console.error(…); return () => { mounted--; }; }, [])`。约 6 行，无生产行为变化。

**注意必须把递减放在 cleanup 里**：`web/src/main.tsx:7` 用 StrictMode 包了整个应用，只递增不递减的计数器会误报。

**4.（推迟，可能被 Task 18 消掉）`DEFAULT_FEATURES` 目前只为当类型用而跨模块传递。**
它在 `Home.tsx` 的唯一用途是 `setFeatures((prev: typeof DEFAULT_FEATURES) => …)`（`:1127`、`:1174`），也就是一个值穿过模块边界只为了让 `typeof` 能解析——在 48 个返回名里属于最难理解的一个。更好的形状是把它提到模块作用域并 `export`，配 `export type HomeFeatures = typeof DEFAULT_FEATURES`，`Home.tsx` 改成标注 `(prev: HomeFeatures)`。但 Task 18 可能会把这两个调用点一起删掉，所以先不动。

---

## 附：搬迁调度逻辑时发现、但刻意未改的既有问题

Task 11 的原则是「纯搬迁，逻辑一个字符都不改」——发现问题只记录不修，因为在搬迁中顺手修 bug 会让整次搬迁无法验证（分不清行为变化来自搬迁还是来自修复）。以下是实施时注意到的既有问题，**都还在代码里**，将来要处理时各自开独立的可评审改动：

**1. 模块级可变状态跨 mount 共享，且 `clearLoopState` 没有全部重置。**
`useHomeLoop.ts` 里有一批模块级 `let`（`moduleGemInitialCount`、`offlineActive`、`bottomBarChecked`、`relaunchRequested`、`switchTimerId` 等）。`clearLoopState` 重置了其中一部分，但**没有**重置 `pendingAccountSwitch`、`switchTargetIdx`、`cooldownResetSeq`、`deviceBusy`、`attackPreempt`、`barbarianPreempt`，以及两个 timer id。

这是本条里最值得警惕的一项：`deviceBusy` 是设备锁、`attackPreempt` / `barbarianPreempt` 是抢占旗。如果停止运行后它们残留为真，下一次启动可能出现「锁一直被占、所有子循环排队等不到」或「抢占旗常亮」的表现，而且症状是卡住而非报错。是否有意如此需要核实。

**2. `setFeatures((prev: typeof DEFAULT_FEATURES) => …)` 出现 6 次。**
这个内联类型标注指向组件体内一个局部对象字面量 `DEFAULT_FEATURES`，而不是真正的 `HomeFeatures` 类型。等于绕过了 `HomeFeatures` 的类型约束——往那个字面量里加/漏字段不会被类型系统拦住。已确认在搬迁前就是这样（`HEAD` 里可查）。

**3. `const _techOptions` 是死状态。** 被解构出来但从未读取，只有 `setTechOptions` 在用。

**4. `useCallback` 包裹不一致。** `handleConfigSwitch`、`toSwitchMeta`、`normalizeIntervals` 等都定义在组件体内、每次渲染重建，其中部分包了 `useCallback`、部分没包，没有明显规律。

**5. `useHomeLoop` 返回 48 个名字。** 数量偏多。本轮刻意不做分组或二次拆分（阶段 4 的原则就是只搬不改），将来若要拆调度 hook，这是自然的切入点。

## 附：执行期做过但**不采纳**的两个评审建议

Task 6 的代码质量评审提了两个可选建议，都被明确驳回，记在这里避免后续任务或评审重新提出：

**1. 给 `FeatureDef` 加 per-feature 图标字段 —— 不做。**
评审看到原 JSX 每个功能行都带 emoji（🛡️ 🔌 🗺️ 📦），推断阶段 3 的卡片会需要图标字段。这与设计文档已定的图标策略相反：**卡片内不放图标**，只有 6 个分组标题用线性图标，Task 20 会把这些 emoji 全部删除。理由见设计文档「图标策略」一节（中文标题本身是最强识别符，省下的空间让标题字号从 13.5 升到 14）。评审是从现存代码反推需求，反推错了。

**2. 把面板改成 `PANELS[def.id]` 查表、让注册表不依赖 React —— 暂不做。**
评审的论点有道理：阶段 5 会给注册表加 13 个 `.tsx` import，使 `featureRegistry.test.ts`（vitest `environment: 'node'`）间接加载 React 与 lucide 全量；且此后每次改面板都要动注册表文件。

不做的理由是成本时机不对：它波及 Task 8、12–16、18 共 8 个任务，还要额外引入一个 `hasPanel` 标记（`FeatureCard` 靠 `def.Panel` 是否存在来决定渲染不渲染齿轮）和一条「标记与 PANELS 条目一致」的同步测试。而收益目前是假设性的——JSX 只在渲染时执行，import 本身不会报错，最坏情况是测试变慢。

**如果阶段 5 出现实际问题**（测试显著变慢、或某个面板的 import 副作用弄坏了 node 环境测试），改造是机械的：把 13 行 `Panel:` 挪进 `web/src/home/panels/index.ts` 的一张 map，注册表改存 `hasPanel: true`，`ParamModal` 里用 `PANELS[def.id]` 取组件。届时再做。

---

## 附：本计划相对设计文档的两处补充

实施中新增了设计文档里没写的两个小东西，都是实现细节，不改变设计决策：

1. **`web/src/home/components/Toggle.tsx`** —— 开关被卡片和紧凑胶囊共用，抽成独立组件避免复制。
2. **`web/src/home/teamPage.ts`** —— `TEAM_PAGE_OPTIONS` 同时被调度逻辑和多个面板使用，单独成文件避免循环依赖。

另外 `PanelProps` 比设计文档多了一个 `isLocked` 字段，原因写在 Task 12 Step 2：宝石面板里的 `shareGem` 是受 PRO 限制的**子选项**，它的锁定判定不在卡片层。


---

## 附：Task 18 的字段覆盖核实（编排者亲自做的）

删掉 1470 行旧 JSX 后最该回答的问题是：**旧 UI 能写的配置字段，新 UI 是不是都还能写。** 这个用机械方法核实过了，不依赖任何 agent 的自报。

方法：从 `df1128e^:web/src/pages/Home.tsx` 提取所有 `setFeatures({ ...features|prev, X:` 的目标字段，与 `web/src/home/` 下面板/组件的同类写法、加上注册表的 `enabledKey` 和 `setEnabled` 路径，做集合比对。

结论：

- 旧 UI 可写的 **70** 个字段，新 UI **全部覆盖，零丢失**
- 新 UI 多出 `attackDetectEnabled`——自动开盾用 `setEnabled` 同时写 `attackDetectEnabled` 与 `autoShieldEnabled`，旧文件里的写法没被 grep 模式命中而已，不是新增能力

顺带印证了 Task 6 定下的 `setEnabled` 覆盖机制真的在承重：它是唯一「一个开关写两个字段」的特例，若当初被简化成写一个字段，这次比对就会显示 `autoShieldEnabled` 丢失。

**注意 `comm` 的坑**：两个输入都必须已排序，否则它会输出一堆假阳性并在末尾才提示 `input is not in sorted order`。第一次比对就是这么错的——追加构建的文件只在显示时排了序，没写回。

---

## 附：样式约定的一个静默陷阱（Task 20 发现）

本次重构的约定是「颜色走内联 `style={{}}`，布局走 Tailwind 类」。这个约定与**同一属性上的状态变体不兼容**：

**内联 `style` 的优先级高于所有 class，包括 `:hover`。** 如果一个元素的 `background` 是内联 `style` 设的，再给它加 `hover:bg-[…]`：

- 编译通过
- 构建通过
- `tsc` 通过
- 163 个测试全绿
- **hover 完全不生效**

Task 20 恢复下拉行 hover 时踩到这个：三个元素的基础色是内联 `style`，必须把 `background` / `color` 从 `style` 挪回 class（`bg-[var(--bg-surface)]` / `text-[var(--text-muted)]`），hover 才能赢。

**规则**：一个元素若需要 `hover:` / `focus:` / `peer-checked:` 等变体作用于某个属性，那个属性的基础值也必须用 class 表达，不能用内联 `style`。两者作用于**不同**属性时没有冲突——例如 `Toggle.tsx:22-25` 用内联 `style` 设 `background`、用 `peer-focus-visible:ring-*` 设 ring（本质是 `box-shadow`），这是安全的。

**已审计**：`web/src/home/**/*.tsx` 全库只有 6 处状态变体，无一处与内联 `style` 冲突。审计脚本的逻辑是「同一行里既有状态变体又有涉及 `background`/`color`/`borderColor` 的内联 `style`」。

**验证 hover 是否真的生效，不能靠构建通过**，要去产物 CSS 里确认规则存在：

```bash
grep -o 'hover\:bg-\[var(--bg-hover)\]:hover{[^}]*}' web/dist/assets/*.css
```

注意 Tailwind 用反斜杠转义选择器里的 `:[]()`，而 shell 会吃掉反斜杠——**用临时脚本文件而不是内联 `node -e`**，否则会得到假的 MISSING（我和实施 agent 各自都在这上面浪费了三次尝试）。

---

## 附：最终评审列出的后续项（按优先级）

阶段 7 的代码质量评审（Part A 视觉扫除 + Part B 跨 14 文件一致性审查）结论是 **APPROVED、无阻塞项**：零处三元反转、三条例外完好、语义映射正确、两处布局归一化属于扫除本身的职责范围。以下是它列出的后续项。

**前三项在交付前处理**，已完成，各一个提交：

- `e580708` **`ResearchPanel` 接 `disabled` + `TechSelect` 新增 `disabled` prop** —— 全部 13 个面板里唯一的功能性不对称。喊话模式压制时，升级建筑的队列置灰而研究科技照样可编辑，两者一个齿轮之隔、形态相同、行为相反。`TechSelect` 本身没有 `disabled` prop，所以是新增而非仅透传。实现上有个陷阱：`TechSelect` 内部持有开关状态，只 gate 渲染会让 `open` 保持 `true`、等 `disabled` 翻回来时静默重开，所以加了 `useEffect(..., [disabled])` 做 `setOpen(false)`。
- `e4e5a17` **`JoinRallyPanel` 城寨/洛哈补真实 `<input>`** —— 原为 `<label onClick>` + 自绘方框，键盘到不了、辅助技术读不到选中态。从旧 JSX 忠实照抄而来（既有问题非本次引入），但已是唯一异类。陷阱是**双触发**：label 内加 input 后必须同时删掉 label 的 `onClick`，否则一次点击切换两次、表现为「点了没反应」。
- `89a8d3b` **补 `focus-visible` 环** —— 彩色 `focus:border-emerald-500` 被正确当装饰删除但无替代物。**实际受影响的是 11 个控件而非评审点名的 4 个**（评审是采样）：另外七个在 `WorldChatPanel:34,48` 和 `GemGatherPanel:98,104,133,149,170`。统一用 `focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]`，选 `ring-2` 是因为这些控件本身有 1px `--border-default` 边框、而 `--border-strong` 是邻近灰，1px 环只像边框变粗；且 `AccountScheduleBar:209` 是 `bg-transparent` 无边框，1px 更易看漏。
- `483c693` **`UpgradeBuildingsPanel` 清除按钮补同样的禁用守卫** —— 修 `ResearchPanel` 时守住了它的按钮却留下姊妹面板同一按钮没守，等于把不对称换了个方向。

  关于其中 `e.preventDefault()` 与早返回的顺序：**它无关紧要，别当成承重的。** 实施时的理由是「`preventDefault` 防表单提交、禁用时也不该让副作用溢出」，但这个说法站不住——`disabled` 的按钮根本不派发 click 事件，所以处理器里两句都不会执行。`if (disabled) return` 是纵深防御而非活守卫。防御本身没错，只是不该被描述成有意义的排序。

- **`e4e5a17` 引入的新洞已在后续提交补上**：那两个新 input 只守了 `!features.joinRallyEnabled`，没守面板级 `disabled`；而外层包裹用的 `pointer-events-none` **不拦键盘**。修复前它们没有表单元素、键盘到不了，所以这个洞是随无障碍修复一起新可达的——喊话模式压制该功能时，Tab + Space 仍能切换字段。同面板 `:12`、`:94` 有同类既有洞，一并补齐（正确形态见同文件 `:39`：`disabled={disabled || !features.joinRallyEnabled}`）。

  **这条值得记住的教训**：`pointer-events-none` 只拦指针不拦键盘，所以它不能单独用来表达「禁用」。给一个原本键盘不可达的控件补上表单元素时，要同时检查所有压制路径是否都覆盖了键盘。

  **已全库量化，无需开后续任务**：`web/src` 下共 15 处 `pointer-events-none`，逐一核对后**没有第二处存在同样的洞**。`JoinRallyPanel` 的七个 `disabled` 表达式现已全部含 `disabled ||`（`:31`/`:40` 逐字相同的三元组，其余五个逐字相同的二元组）；`Config.tsx:499` 那处是地图坐标标记点（红点 + 名称气泡，纯装饰不可交互），不是禁用包裹。

  粗筛脚本有个坑值得记：用 `indexOf('>')` 找标签结束会被箭头函数 `e =>` 里的 `>` 提前截断，从而看不到后面的 `disabled`，产生假阳性。这类扫描的结论必须逐条人工确认再下判断。

**顺带纠正了两个数字**：`sr-only peer` 站点是 **16 个**（原有 14 而非先前记的 15）；差额来自三个「有 `sr-only` 无 `peer`」的输入（`AccountScheduleBar:135`、`GemGatherPanel:34`、`RunControlBar:203`），已列入下面第 11 项。


**推迟的后续项**（不影响正确性，各自独立开任务）：

4. **统一「自己功能关闭时是否置灰」的策略。** 现在有三种做法并存：包裹层自守（`BarbarianPanel:18`、`DonateAlliancePanel:12`、`JoinRallyPanel:10`）、逐控件守（`ProduceMaterialPanel:20`、`GemGatherPanel` 14 处）、完全不守（`RallyFort`、`GatherResources`、`TrainTroops`、`Research`、`UpgradeBuildings`、`CollectResources`、`Reconnect`）。用户会注意到有些面板在功能关闭时自己变灰、有些不变。

   评审建议**提到 `ParamModal`**——它在第 86 行已经算了 `disabled`，把 `!isOn` 折进去一次即可覆盖全部 13 个面板，同时删掉所有 per-panel 守卫（也顺带消掉下面第 9 项的死条件）。这是跨 13 面板的行为变更，所以单独做。

5. **`ProduceMaterialPanel:3` 本地重新声明了联合类型** `type MaterialType = 'leather' | 'iron' | 'ebony' | 'bone'`，而 `BarbarianPanel:5` / `RallyFortPanel:6` 正确地用 `HomeFeatures['...']` 派生。本地副本会在有人新增材料的那天静默分叉，而第 20 行的 `as MaterialType` 会把它藏住。改成 `HomeFeatures['produceMaterialType']`。

6. **`const TEAM_NUMBERS = [1,2,3,4,5]` 在三个文件里逐字重复**（`Barbarian:7`、`JoinRally:5`、`RallyFort:8`）。`TEAM_PAGE_OPTIONS` 已经抽到 `../teamPage` 了，这个同类常量没抽。挪到它旁边。（宝石的 `[1..7]` 是不同范围，可一并导出或保留内联。）

7. **禁用态滑块的填充色对比度不足。** `.is-disabled > .fill` 现在是 `--border-strong` `#d4d4d8`，坐在 `--border-default` `#e4e4e7` 的轨道上，约 1.06:1——能看出滑块被禁用，但**读不出它停在哪个值**。改成 `--text-muted` `#a1a1aa` 既明确是灰色又可读。

8. **`syncLoopCompleted` 的判别式拆成两个回调。** 现在是 `(kind: 'buildings' | 'techs', completed) => void`，两个调用点都静态已知自己是哪个，判别式没有收益，而在 techs 面板里写 `syncLoopCompleted('buildings', ...)` **类型检查照样通过**、静默写错进度记录。评审也提出更好的形状：第三个「有完成度」的功能出现时，应改为每个面板只拿到自己那一个的回调。

9. **给 `PanelFeatures` 的两个额外字段加归属说明。** `types.ts:16-19` 已经解释了持久化剥离，但没说**谁可以写**。未来面板写 `completedBuildings` 不会崩、也不会报错，只是重载后消失——这种「设置不生效」的 bug 比崩溃更难查。加一句：这两个字段是调度层拥有的会话状态，除升级建筑/研究科技外的面板不得写入。

10. **勾选框几何归一化。** 15 个站点有三种圆角两种尺寸：`w-4 h-4 rounded`（4px）×11、`w-[18px] h-[18px] rounded-[var(--radius-sm)]`（6px）×3、`w-[16px] h-[16px] rounded-[4px]` ×1。那条例外只豁免**颜色**不豁免几何，所以「统一圆角」本该覆盖它们。归一到 `w-4 h-4 rounded-[var(--radius-sm)]`。

11. **三个「有 `sr-only` 无 `peer`」的输入**（`AccountScheduleBar:135`、`GemGatherPanel:34`、`RunControlBar:203`）。约定漂移，都不算坏——但缺 `peer` 意味着它们无法用 `peer-checked:` / `peer-focus-visible:` 表达状态，只能靠 React 侧的条件类名。统一加上 `peer` 并检查是否有可以简化的条件表达式。

12. **`AccountScheduleBar:104` 是 `<span role="img">` 挂 `onClick` 打开 URL。** 它根本不可键盘聚焦，所以补焦点环也没用——这是语义问题，应改成 `<button>`。属于重构，单独做。

**明确不需要动作的三项**（评审结论）：`PanelProps` 保持六个显式字段（阈值：8 个字段、或出现第二层转发时再收成对象）；`applyToggle` 的两处 `as T` 保留（断言是成立的，`FeatureDef` 泛型化在数组元素上反而更糟）；`clearCompleted.ts` 保持独立（若将来要挪，去处是已有的 `web/src/utils/`，不要在 `home/` 下另建一个共享模块——`normalizeIntervals` / `toSwitchMeta` 是更自然的下一批抽取对象，归宿是 `utils/accountSwitchPlan.ts`）。
