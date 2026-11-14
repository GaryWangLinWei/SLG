# 更新日志海报卡片生成器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run changelog -- 更新日志X.X.X.txt` → 桌面生成海报风 PNG（宽 1020px，高度随内容），替代发用户群的裸 txt。

**Architecture:** 纯解析（TS，jest 直测）→ HTML 模板填充（v7 已确认视觉的逐字搬运）→ Electron offscreen 窗口截图（复用项目 electron 依赖，零新增包）。CLI 用 ts-node 运行。

**Tech Stack:** TypeScript + ts-node、ts-jest、Electron offscreen capturePage。

**Spec:** `docs/superpowers/specs/2026-11-13-changelog-card-design.md`

## Global Constraints

- 零新增 npm 依赖（electron/ts-node/ts-jest 均为现有 devDependencies）
- 视觉 = `.superpowers/brainstorm/1805-1794497391/content/card-c-v7.html` 的 CSS 逐字搬运（类名前缀改为 `cc-`），卡片宽 340px、zoomFactor 3 输出 1020px 物理 PNG
- 落款固定文案：`⚔️ ROK助手 · 让游戏省心`；组序固定 新增→优化→修复，空组不渲染，组内重新编号 1,2,3
- 日期格式 `YYYY.MM.DD 发布`，默认取生成当天
- 不改动应用代码；输出默认写到 `os.homedir()/Desktop/更新卡片-<版本>.png`

## Review Focus

- txt 为 Windows CRLF、条目行有多余首尾空格、全角序号点 `１．`/`1．`：必须正常解析，空行不得成条目 → Task 1 步骤 1 的 CRLF/容错用例
- 无动词条目（如 "2.B细节调整"）归属：归入最近的上一组，全段无组则归新增 → Task 1 步骤 1
- "————历史修改————" 之后的内容绝不进入卡片（version 必须是第一个版本段）→ Task 1 步骤 1
- PNG 物理宽度必须是 1020（QQ 缩略图可读的前提）：Task 3 步骤 4 用 PNG IHDR 头校验，不符则按 fallback 调整渲染方式
- 字体未就绪截图发虚：渲染入口截图前强制等待 ≥300ms → Task 3 步骤 2

---

### Task 1: txt 解析器 `parseChangelog`

**Files:**
- Create: `scripts/changelog-card-parse.ts`
- Test: `scripts/changelog-card-parse.test.ts`
- Modify: `jest.config.js`（roots 数组加入 `'<rootDir>/scripts'`）

**Interfaces:**
- Produces: `parseChangelog(text: string): ChangelogCardData`
  ```ts
  interface ChangelogCardData {
    version: string;                     // 如 '1.3.6'
    groups: Array<{
      key: 'new' | 'opt' | 'fix';
      items: Array<{
        segments: Array<{ text: string; note: boolean }>;  // （…）内容 note=true
        hang: boolean;                                       // 行首以「开头
      }>;
    }>;
  }
  ```

- [ ] **Step 1: 写失败测试** `scripts/changelog-card-parse.test.ts`

```ts
import { parseChangelog } from './changelog-card-parse';

const V136 = [
  '1.3.6更新内容',
  '1.修复端口占用bug',
  '2.增加登录自动滑块验证功能',
  '3.增加寨子互开功能',
  '',
  '————历史修改————',
  '1.3.5更新内容',
  '1.修复「资源援助」bug',
].join('\n');

test('取第一个版本段，按动词分组并剥动词', () => {
  const d = parseChangelog(V136);
  expect(d.version).toBe('1.3.6');
  expect(d.groups.map(g => g.key)).toEqual(['new', 'fix']);
  expect(d.groups[0].items[0].segments).toEqual([{ text: '登录自动滑块验证功能', note: false }]);
  expect(d.groups[1].items[0].segments).toEqual([{ text: '端口占用bug', note: false }]);
});

test('「 开头条目 hang=true，括号备注拆为 note 段', () => {
  const d = parseChangelog('1.3.4更新内容\n1.增加「采集分享矿」队伍及状态识别，不再影响其他出行队伍（如 1 兵建旗）');
  const it = d.groups[0].items[0];
  expect(it.hang).toBe(true);
  expect(it.segments).toEqual([
    { text: '「采集分享矿」队伍及状态识别，不再影响其他出行队伍', note: false },
    { text: '（如 1 兵建旗）', note: true },
  ]);
});

test('无动词条目归入最近的上一组；优化动词独立成组', () => {
  const d = parseChangelog('1.0.8更新内容\n1.增加自动下线功能\n2.优化自动收集资源逻辑');
  expect(d.groups.map(g => g.key)).toEqual(['new', 'opt']);
  expect(d.groups[0].items[1].segments[0].text).toBe('自动下线功能');
});

test('容错：CRLF、首尾空格、全角序号点、空行不成条目', () => {
  const d = parseChangelog('1.3.2更新内容\r\n 1． 增加受攻击自动开盾 \r\n\r\n2、 丝绸之路功能\r\n');
  expect(d.version).toBe('1.3.2');
  expect(d.groups[0].items[0].segments[0].text).toBe('受攻击自动开盾');
  expect(d.groups[0].items[1].segments[0].text).toBe('丝绸之路功能');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest scripts/changelog-card-parse --runInBand`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `scripts/changelog-card-parse.ts`**

规则（spec §解析规则）：版本段头 `/^\s*(\d+(?:\.\d+)+)更新内容/`；段终止 = 下一个版本头或 `/^—+历史修改/` 或文末；条目行 `/^\s*\d+[\.、．]\s*(.+)$/`（trim），非条目行 `console.warn` 跳过；行首动词正则 `/^(修复|增加|新增|优化)/`：修复→fix、增加|新增→new、优化→opt，剥动词并 trim，无动词归最近一组（无则 new）；`（…）` 用 `replace` 拆 segments（note=true）；`hang = 首段 text.startsWith('「')`；groups 按 new→opt→fix 排序过滤空组。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest scripts/changelog-card-parse --runInBand`
Expected: PASS（4 用例）

- [ ] **Step 5: Commit**

```bash
git add scripts/changelog-card-parse.ts scripts/changelog-card-parse.test.ts jest.config.js
git commit -m "feat(changelog): 更新日志 txt 解析器"
```

### Task 2: HTML 模板填充 `fillTemplate`

**Files:**
- Create: `scripts/changelog-card-template.ts`
- Test: `scripts/changelog-card-template.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `ChangelogCardData`
- Produces: `fillTemplate(data: ChangelogCardData, dateText: string): string`（完整 HTML 文档字符串）

- [ ] **Step 1: 写失败测试**

```ts
import { fillTemplate } from './changelog-card-template';
import { parseChangelog } from './changelog-card-parse';

test('模板包含确认稿的全部视觉要素', () => {
  const html = fillTemplate(parseChangelog('1.3.6更新内容\n1.修复端口占用bug\n2.增加寨子互开功能'), '2026.11.13');
  expect(html).toContain('1.3.6');
  expect(html).toContain('2026.11.13 发布');
  expect(html).toContain('cc-label new');
  expect(html).toContain('cc-label fix');
  expect(html).toContain('cc-item hang');          // 「悬挂类
  expect(html).toContain('cc-note');               // 备注小字类
  expect(html).toContain('⚔️ ROK助手 · 让游戏省心');
  expect(html).toContain('width:340px');           // 模板宽 340，渲染层 zoom 3x
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest scripts/changelog-card-template --runInBand`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `scripts/changelog-card-template.ts`**

把 v7 视觉稿的 `<style>` 逐字搬入（类名 `cl7-` → `cc-`，`.cc-item .tx.hang { text-indent:-.5em }`、`.cc-note { font-size:11px; color:#7c8aa5 }`），body 按组渲染：label（新增/优化/修复）→ 条目（`<span class="cc-no">n</span>` + segments 拼接，note 段包 `<span class="cc-note">`，hang 条目加 `hang` 类）；组内编号从 1 起。头部版本号/日期、底部落款按 Global Constraints 固定值。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest scripts/changelog-card-template --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/changelog-card-template.ts scripts/changelog-card-template.test.ts
git commit -m "feat(changelog): 海报卡片 HTML 模板"
```

### Task 3: CLI + Electron 渲染 + 真机验证

**Files:**
- Create: `scripts/changelog-card.ts`（CLI 入口）
- Create: `scripts/changelog-card-render.cjs`（Electron 内运行的极简渲染入口，纯 JS）
- Modify: `package.json`（scripts 加 `"changelog": "ts-node scripts/changelog-card.ts"`）

**Interfaces:**
- Consumes: Task 1 `parseChangelog`、Task 2 `fillTemplate`
- Produces: `npm run changelog -- <txt路径> [--out <png路径>] [--date YYYY.MM.DD]`，无 txt 参数时取 `Desktop/更新日志*.txt` 中 mtime 最新者

- [ ] **Step 1: 实现 `scripts/changelog-card-render.cjs`**

流程：`app.whenReady` → `new BrowserWindow({ show:false, width:420, height:900, webPreferences:{ offscreen:true } })` → `loadFile(htmlPath)` → **等待 ≥300ms 字体就绪** → `webContents.setZoomFactor(3)` → `executeJavaScript` 取 `document.querySelector('.cc-card').offsetHeight`（CSS px，×3 为物理高）→ `win.setSize(1020, Math.ceil(h*3)+8)` → `capturePage()` → `fs.writeFileSync(outPath, img.toPNG())` → `app.quit()`。fallback：若截图物理宽 ≠1020（zoom 不影响 capturePage 的环境差异），改用 `webPreferences:{ offscreen:true, deviceScaleFactor:3 }` 去掉 zoom 重试。

- [ ] **Step 2: 实现 `scripts/changelog-card.ts` CLI**

读 txt（参数或 Desktop 最新 `更新日志*.txt`）→ `parseChangelog` → `fillTemplate(data, dateText)` → 写 `os.tmpdir()/changelog-card.html` → `child_process.spawn(require('electron'), [renderEntry, htmlPath, outPath], { stdio:'inherit' })` 等退出 → 校验 PNG IHDR 宽度（`png.readUInt32BE(16) === 1020`）→ 控制台输出最终路径或报错。

- [ ] **Step 3: 真机验证**

```bash
npm run changelog -- "C:\Users\54459\Desktop\更新日志1.3.5.txt"
node -e "const b=require('fs').readFileSync(process.env.USERPROFILE+'/Desktop/更新卡片-1.3.6.png'); console.log('w=',b.readUInt32BE(16),'h=',b.readUInt32BE(20))"
```
Expected: 命令成功；宽=1020，高随内容；肉眼打开 PNG 与 v7 视觉稿一致（分类标签、悬挂、备注小字、落款）

- [ ] **Step 4: 6 条目压力验证**

构造 `%TEMP%\changelog-stress.txt`（1.3.4 的 6 条真实内容）→ `npm run changelog -- %TEMP%\changelog-stress.txt --out %TEMP%\changelog-stress.png` → 打开确认折行悬挂缩进、备注小字、高度自适应。

- [ ] **Step 5: Commit**

```bash
git add scripts/changelog-card.ts scripts/changelog-card-render.cjs package.json
git commit -m "feat(changelog): 一键生成发群海报 PNG（npm run changelog）"
```
