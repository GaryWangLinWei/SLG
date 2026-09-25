# 自动打野 vision 模式实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 自动打野新增 `vision` 模式（barbarian.onnx 识别斧头 + 地图扫描 + 徽章采集落盘），与现有 `search` 模式并存，用户可选。

**Architecture:** `attackBarbarian` 入口按 `params.mode` 分支；vision 分支新增 `barbarianVision.ts`（徽章窗口提取/数字分割/采集落盘 + 候选收集），后半段链路（编队/行军/体力/驻扎/召回/治疗）整体复用现有函数；次数不足或异常时回退 search 流程。

**Tech Stack:** TypeScript + sharp（图像处理）+ Jest；检测走 `ctx.detectImage`（barbarian.onnx 已由 PluginService 加载）。

**规格**：`docs/superpowers/specs/2026-09-24-barbarian-vision-mode-design.md`（已确认）

**背景知识**（执行者必读）：

- `Detection`（core/vision/yoloPostProcess.ts）的 `x,y` 是**检测框中心**，`width,height` 是框宽高
- 徽章 = 斧头框正下方的白底数字牌，窗口公式：`x∈[框左-2, 框右+2]`、`y∈[框底-0.2h, 框底+0.55h]`，4x 最近邻放大后处理
- 数字分割阈值是 **4x 放大尺度**上的：暗像素 `V<130`、组件面积≥250、高≥28；粘连组件按垂直投影谷底切分（已在 4 个实机 fixture 上验证）
- 测试夹具已提交：`plugins/rok/utils/__fixtures__/barbarian/`（badge_0~3.png + manifest.json，等级 24/20/23/21，提取位数均为 2）
- search 模式的现有行为**零变更**；vision 失败时回退 search

---

### Task 1: barbarianVision.ts — 徽章窗口提取与数字分割

**Files:**
- Create: `plugins/rok/utils/barbarianVision.ts`
- Test: `plugins/rok/utils/barbarianVision.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
// plugins/rok/utils/barbarianVision.test.ts
import * as path from 'path';
import { extractBadgeWindowPng, segmentDigitGlyphs } from './barbarianVision';

const FIXTURES = path.join(__dirname, '__fixtures__', 'barbarian');

describe('segmentDigitGlyphs', () => {
  it.each([
    ['badge_0.png', 24],
    ['badge_1.png', 20],
    ['badge_2.png', 23],
    ['badge_3.png', 21],
  ])('%s 分割出与等级位数一致的数字组件', async (file, level) => {
    const glyphs = await segmentDigitGlyphs(path.join(FIXTURES, file));
    expect(glyphs).not.toBeNull();
    expect(glyphs!.length).toBe(String(level).length);
  });

  it('纯色图返回 null（无白徽章）', async () => {
    const glyphs = await segmentDigitGlyphs(path.join(FIXTURES, 'blank.png'));
    expect(glyphs).toBeNull();
  });
});

describe('extractBadgeWindowPng', () => {
  it('按窗口公式裁剪并 4x 放大', async () => {
    const sharp = (await import('sharp')).default;
    const screenshot = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 180, b: 80 } },
    }).png().toBuffer();
    const win = await extractBadgeWindowPng(screenshot, { x: 100, y: 400, w: 30, h: 26 });
    const meta = await sharp(win!).metadata();
    // 宽 = 30+4 再 4x，高 = 26*0.75 ≈ 19~20 再 4x
    expect(meta.width).toBe((30 + 4) * 4);
    expect(meta.height).toBeGreaterThanOrEqual(19 * 4 - 4);
  });
});
```

另需一个空 fixture：`plugins/rok/utils/__fixtures__/barbarian/blank.png`（1600×900 纯草绿色图，用 sharp create 生成一次并提交，或测试里动态生成——上面第二段测试直接改为动态生成更简单，最终以测试代码为准：`segmentDigitGlyphs` 接受文件路径或 Buffer？统一为 Buffer，见实现。blank 用例写成：

```ts
  it('纯色图返回 null（无白徽章）', async () => {
    const sharp = (await import('sharp')).default;
    const blank = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 100, g: 180, b: 80 } } }).png().toBuffer();
    expect(await segmentDigitGlyphs(blank)).toBeNull();
  });
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 barbarianVision.ts（本 task 只实现提取与分割）**

```ts
// plugins/rok/utils/barbarianVision.ts
import sharp from 'sharp';

export interface AxeBox { x: number; y: number; w: number; h: number }
export interface GlyphBox { x: number; y: number; w: number; h: number }

/**
 * 徽章窗口：斧头框 ±2px 横向、框底 -20%h ~ +55%h 纵向，4x 最近邻放大。
 * 阈值均在 4x 尺度上校准（见 spec §徽章等级识别模块）。
 */
export async function extractBadgeWindowPng(screenshot: Buffer, axe: AxeBox): Promise<Buffer | null> {
  try {
    const meta = await sharp(screenshot).metadata();
    const W = meta.width ?? 1600;
    const H = meta.height ?? 900;
    const gx1 = Math.max(0, axe.x - 2);
    const gx2 = Math.min(W, axe.x + axe.w + 2);
    const gy1 = Math.max(0, axe.y + Math.floor(axe.h * 0.8));
    const gy2 = Math.min(H, axe.y + axe.h + Math.floor(axe.h * 0.55));
    if (gx2 - gx1 < 4 || gy2 - gy1 < 4) return null;
    return await sharp(screenshot)
      .extract({ left: gx1, top: gy1, width: gx2 - gx1, height: gy2 - gy1 })
      .resize({ width: (gx2 - gx1) * 4, kernel: 'nearest' })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

/**
 * 白徽章定位（HSV: S<90 且 V>150 最大连通块，开运算去噪）
 * + 暗数字组件（V<130，面积≥250、高≥28，4x 尺度）
 * + 粘连组件垂直投影谷底切分。返回数字组件（含在窗口图内的包围盒），异常/不合规返回 null。
 */
export async function segmentDigitGlyphs(badgeWindowPng: Buffer): Promise<GlyphBox[] | null> {
  try {
    const { data, info } = await sharp(badgeWindowPng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    const px = (i: number) => ({ r: data[i * 3], g: data[i * 3 + 1], b: data[i * 3 + 2] });
    // V = max(R,G,B)，S = (V-min)/V（V=0 时 S=0）
    const V = new Uint8Array(W * H);
    const white = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const { r, g, b } = px(i);
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      V[i] = mx;
      const s = mx === 0 ? 0 : Math.round(((mx - mn) * 255) / mx);
      white[i] = s < 90 && mx > 150 ? 1 : 0;
    }
    // 连通域（4 邻接 BFS，白块）
    const visited = new Uint8Array(W * H);
    let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let start = 0; start < W * H; start++) {
      if (visited[start] || !white[start]) continue;
      const stack = [start];
      visited[start] = 1;
      let minX = W, minY = H, maxX = 0, maxY = 0, area = 0;
      while (stack.length) {
        const cur = stack.pop()!;
        const cx = cur % W;
        const cy = (cur / W) | 0;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        const neighbors = [cur - 1, cur + 1, cur - W, cur + W];
        for (const nb of neighbors) {
          if (nb < 0 || nb >= W * H || visited[nb] || !white[nb]) continue;
          if ((nb === cur - 1 && cur % W === 0) || (nb === cur + 1 && (cur + 1) % W === 0)) continue;
          visited[nb] = 1;
          stack.push(nb);
        }
      }
      if (area > best.area) best = { area, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    }
    if (best.area < 200 || best.w < 40 || best.h < 24) return null;
    // 徽章 bbox 内的暗像素 → 数字组件
    const dark = new Uint8Array(W * H);
    for (let yy = best.y; yy < best.y + best.h; yy++) {
      for (let xx = best.x; xx < best.x + best.w; xx++) {
        const i = yy * W + xx;
        if (V[i] < 130) dark[i] = 1;
      }
    }
    const visited2 = new Uint8Array(W * H);
    const comps: GlyphBox[] = [];
    for (let start = best.y * W + best.x; start < (best.y + best.h) * W; start++) {
      if (visited2[start] || !dark[start]) continue;
      const stack = [start];
      visited2[start] = 1;
      let minX = W, minY = H, maxX = 0, maxY = 0, area = 0;
      while (stack.length) {
        const cur = stack.pop()!;
        const cx = cur % W;
        const cy = (cur / W) | 0;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        const neighbors = [cur - 1, cur + 1, cur - W, cur + W];
        for (const nb of neighbors) {
          if (nb < 0 || nb >= W * H || visited2[nb] || !dark[nb]) continue;
          if ((nb === cur - 1 && cur % W === 0) || (nb === cur + 1 && (cur + 1) % W === 0)) continue;
          visited2[nb] = 1;
          stack.push(nb);
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (area >= 250 && h >= 28) comps.push({ x: minX, y: minY, w, h });
    }
    comps.sort((a, b) => a.x - b.x);
    // 粘连切分：宽 > 高*0.9 的组件按中间 50% 区域最浅列谷切分
    const out: GlyphBox[] = [];
    for (const c of comps) {
      if (c.w > c.h * 0.9) {
        let cut = -1;
        let minVal = Number.POSITIVE_INFINITY;
        const lo = c.x + Math.floor(c.w * 0.25);
        const hi = c.x + Math.floor(c.w * 0.75);
        for (let xx = lo; xx < hi; xx++) {
          let darkCount = 0;
          for (let yy = c.y; yy < c.y + c.h; yy++) if (dark[yy * W + xx]) darkCount++;
          if (darkCount < minVal) {
            minVal = darkCount;
            cut = xx;
          }
        }
        if (cut > 0) {
          out.push({ ...c, w: cut - c.x });
          out.push({ ...c, x: cut, w: c.x + c.w - cut });
          continue;
        }
      }
      out.push(c);
    }
    return out.length >= 1 && out.length <= 2 ? out : null;
  } catch {
    return null;
  }
}
```

注意：第二段测试（extractBadgeWindowPng）里的 blank fixture 不需要单独文件，用动态生成。`segmentDigitGlyphs` 的 blank 用例同样动态生成纯色 Buffer。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: PASS（5 个用例）

- [ ] **Step 5: 提交**

```bash
git add plugins/rok/utils/barbarianVision.ts plugins/rok/utils/barbarianVision.test.ts plugins/rok/utils/__fixtures__/barbarian
git commit -m "feat(rok): 野蛮人徽章窗口提取与数字分割"
```

---

### Task 2: BadgeLevelReader — 采集落盘（阶段 1）

**Files:**
- Modify: `plugins/rok/utils/barbarianVision.ts`
- Test: `plugins/rok/utils/barbarianVision.test.ts`（追加 describe）

- [ ] **Step 1: 追加失败测试**

```ts
import * as fs from 'fs/promises';
import * as os from 'os';
import { BadgeLevelReader } from './barbarianVision';

describe('BadgeLevelReader（阶段1：采集落盘）', () => {
  it('readLevel 返回 null 并把徽章窗口写入 outDir', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'barb-'));
    const reader = new BadgeLevelReader(outDir);
    const sharp = (await import('sharp')).default;
    const screenshot = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 180, b: 80 } },
    }).png().toBuffer();
    const r = await reader.readLevel(screenshot, { x: 100, y: 400, w: 30, h: 26 }, 0.9);
    expect(r).toBeNull();
    const files = await fs.readdir(outDir);
    expect(files.filter((f) => f.endsWith('.png')).length).toBe(1);
  });

  it('超过 maxFiles 后不再新增', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'barb-'));
    const reader = new BadgeLevelReader(outDir, 3);
    const sharp = (await import('sharp')).default;
    const screenshot = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 180, b: 80 } },
    }).png().toBuffer();
    const axe = { x: 100, y: 400, w: 30, h: 26 };
    for (let i = 0; i < 5; i++) await reader.readLevel(screenshot, axe, 0.9);
    const files = await fs.readdir(outDir);
    expect(files.filter((f) => f.endsWith('.png')).length).toBe(3);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: FAIL（BadgeLevelReader 未导出）

- [ ] **Step 3: 实现 BadgeLevelReader（追加到 barbarianVision.ts）**

```ts
import * as fs from 'fs/promises';
import * as path from 'path';

export interface BadgeReadResult { level: number; confidence: number }

/**
 * 阶段 1：readLevel 恒返回 null（等级过滤未启用），同时把徽章窗口落盘采集，
 * 供后续人工标注 + CNN 训练（spec §徽章等级识别模块）。
 */
export class BadgeLevelReader {
  constructor(
    private outDir: string,
    private maxFiles: number = 200,
  ) {}

  async readLevel(screenshot: Buffer, axe: AxeBox, detConfidence: number): Promise<BadgeReadResult | null> {
    try {
      const win = await extractBadgeWindowPng(screenshot, axe);
      if (!win) return null;
      const glyphs = await segmentDigitGlyphs(win);
      // 阶段 2 接入点：glyphs + win 喂分类器。当前仅采集。
      if (glyphs) await this.collect(win, axe, detConfidence);
      return null;
    } catch {
      return null;
    }
  }

  private async collect(winPng: Buffer, axe: AxeBox, detConfidence: number): Promise<void> {
    await fs.mkdir(this.outDir, { recursive: true });
    const existing = (await fs.readdir(this.outDir)).filter((f) => f.endsWith('.png'));
    if (existing.length >= this.maxFiles) return;
    const name = `badge_${Date.now()}_${axe.x}_${axe.y}_${Math.round(detConfidence * 100)}.png`;
    await fs.writeFile(path.join(this.outDir, name), winPng);
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: PASS（7 个用例）

- [ ] **Step 5: 提交**

```bash
git add plugins/rok/utils/barbarianVision.ts plugins/rok/utils/barbarianVision.test.ts
git commit -m "feat(rok): BadgeLevelReader 徽章采集落盘（阶段1）"
```

---

### Task 3: collectVisionTargets — 候选收集与三档分类

**Files:**
- Modify: `plugins/rok/utils/barbarianVision.ts`
- Test: `plugins/rok/utils/barbarianVision.test.ts`（追加 describe）

- [ ] **Step 1: 追加失败测试**

```ts
import { collectVisionTargets } from './barbarianVision';

function makeCtx(dets: Array<{ x: number; y: number; width: number; height: number; confidence: number }>) {
  return {
    getScreenshot: jest.fn().mockResolvedValue(Buffer.from('shot')),
    detectImage: jest.fn().mockResolvedValue(dets),
  };
}

describe('collectVisionTargets', () => {
  const reader = { readLevel: jest.fn() } as any;

  it('范围命中 + uncertain(attack) 进入候选，范围外丢弃，按置信度降序', async () => {
    reader.readLevel
      .mockResolvedValueOnce({ level: 24, confidence: 0.9 })   // det conf 0.95 → in-range
      .mockResolvedValueOnce({ level: 50, confidence: 0.9 })   // det conf 0.90 → out of range
      .mockResolvedValueOnce(null);                            // det conf 0.85 → uncertain
    const ctx = makeCtx([
      { x: 200, y: 200, width: 30, height: 26, confidence: 0.85 },
      { x: 400, y: 200, width: 30, height: 26, confidence: 0.95 },
      { x: 600, y: 200, width: 30, height: 26, confidence: 0.90 },
    ]);
    const targets = await collectVisionTargets(ctx, reader, new Set([24, 25]), 'attack');
    expect(targets.map((t) => t.conf)).toEqual([0.95, 0.85]); // 0.90 的被丢弃
    expect(targets[0].level).toBe(24);
    expect(targets[1].level).toBeNull();
  });

  it('uncertain=skip 时只留确定命中的', async () => {
    reader.readLevel.mockReset();
    reader.readLevel
      .mockResolvedValueOnce({ level: 24, confidence: 0.9 })
      .mockResolvedValueOnce(null);
    const ctx = makeCtx([
      { x: 400, y: 200, width: 30, height: 26, confidence: 0.95 },
      { x: 200, y: 200, width: 30, height: 26, confidence: 0.85 },
    ]);
    const targets = await collectVisionTargets(ctx, reader, new Set([24]), 'skip');
    expect(targets.length).toBe(1);
    expect(targets[0].conf).toBe(0.95);
  });

  it('检测异常时抛出（由调用方捕获降级）', async () => {
    const ctx = makeCtx([]);
    (ctx.detectImage as jest.Mock).mockRejectedValue(new Error('model gone'));
    await expect(collectVisionTargets(ctx, reader, new Set([24]), 'attack')).rejects.toThrow('model gone');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: FAIL（collectVisionTargets 未导出）

- [ ] **Step 3: 实现（追加到 barbarianVision.ts）**

```ts
import * as os from 'os';

export interface VisionTarget { x: number; y: number; w: number; h: number; conf: number; level: number | null }

/**
 * 截图一次，detectImage 检测斧头（barbarian.onnx），逐个读徽章等级并三档分类：
 * 命中范围 → 候选；确定不在范围 → 丢弃；读不出 → uncertainMode 决定。
 * 返回候选（攻击档）按检测置信度降序。检测异常向上抛出，由调用方降级回 search。
 */
export async function collectVisionTargets(
  ctx: any,
  reader: BadgeLevelReader,
  allowedLevels: Set<number>,
  uncertainMode: 'attack' | 'skip',
): Promise<VisionTarget[]> {
  const shot = await ctx.getScreenshot();
  const tmp = path.join(os.tmpdir(), `vision-${Date.now()}.png`);
  await fs.writeFile(tmp, shot);
  try {
    const dets = (await ctx.detectImage(tmp, 0.5)) as Array<{
      x: number; y: number; width: number; height: number; confidence: number;
    }>;
    const targets: VisionTarget[] = [];
    for (const d of dets) {
      const axe: AxeBox = {
        x: Math.round(d.x - d.width / 2),
        y: Math.round(d.y - d.height / 2),
        w: Math.round(d.width),
        h: Math.round(d.height),
      };
      const r = await reader.readLevel(shot, axe, d.confidence);
      const level = r?.level ?? null;
      if (level !== null && !allowedLevels.has(level)) continue; // 确定不在范围
      if (level === null && uncertainMode === 'skip') continue;  // 读不出且配置跳过
      targets.push({ ...axe, conf: d.confidence, level });
    }
    targets.sort((a, b) => b.conf - a.conf);
    return targets;
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts --runInBand`
Expected: PASS（10 个用例）

- [ ] **Step 5: 提交**

```bash
git add plugins/rok/utils/barbarianVision.ts plugins/rok/utils/barbarianVision.test.ts
git commit -m "feat(rok): vision 候选收集与三档等级分类"
```

---

### Task 4: homeFeatures 配置项

**Files:**
- Modify: `plugins/rok/homeFeatures.ts`

- [ ] **Step 1: HomeFeatures 接口新增字段（`attackBarbarianFortressEnabled` 之后）**

```ts
  attackBarbarianMode: 'search' | 'vision';
  attackBarbarianVisionMaxSweeps: number;
  attackBarbarianVisionUncertainLevel: 'attack' | 'skip';
```

- [ ] **Step 2: DEFAULT_ROK_CONFIG 新增默认值（`attackBarbarianFortressEnabled: true` 之后）**

```ts
  attackBarbarianMode: 'search',
  attackBarbarianVisionMaxSweeps: 4,
  attackBarbarianVisionUncertainLevel: 'attack',
```

- [ ] **Step 3: 类型检查**

Run: `npx tsc --noEmit`
Expected: exit 0（新字段必填会使 web 侧若有字面量构造 HomeFeatures 的地方报错，逐处补默认值——`git grep attackBarbarianFortressEnabled web/` 找出所有构造点）

- [ ] **Step 4: 提交**

```bash
git add plugins/rok/homeFeatures.ts web/src
git commit -m "feat(rok): 打野方式配置项（mode/visionMaxSweeps/visionUncertainLevel）"
```

---

### Task 5: attackBarbarian vision 分支

**Files:**
- Modify: `plugins/rok/actions/attackBarbarian.ts`
- Test: `plugins/rok/actions/attackBarbarian.test.ts`（追加 vision 编排用例）

- [ ] **Step 1: 追加失败测试（mock vision 依赖注入到 params 测试专用入口）**

在 `attackBarbarian.ts` 中 vision 依赖通过可选参数注入以便测试：`AttackBarbarianParams` 增加：

```ts
  /** vision 模式依赖（测试注入用；生产用默认实现） */
  visionDeps?: {
    collect: typeof collectVisionTargets;
  };
```

测试：

```ts
// 追加到 plugins/rok/actions/attackBarbarian.test.ts
import { attackBarbarian } from './attackBarbarian';

describe('attackBarbarian vision 模式', () => {
  // 复用文件内已有的 makeCtx / mock 模式；若现有测试文件没有 ctx 工厂，按下述构造
  function makeVisionCtx(over: Record<string, any> = {}) {
    return {
      log: jest.fn(),
      getConfig: (k: string, d?: any) => (k === 'rokConfig' ? { attackBarbarianVisionMaxSweeps: 0 } : d),
      getScreenshot: jest.fn().mockResolvedValue(Buffer.from('shot')),
      detectImage: jest.fn().mockResolvedValue([]),
      tap: jest.fn(async () => {}),
      sleep: jest.fn(async () => {}),
      captureRegion: jest.fn(async () => { throw new Error('not used in vision with 0 attacks'); }),
      swipe: jest.fn(async () => {}),
      ...over,
    } as any;
  }

  it('扫描无目标 → not_found', async () => {
    const ctx = makeVisionCtx();
    const collect = jest.fn().mockResolvedValue([]);
    const r = await attackBarbarian(ctx, {} as any, {
      level: 24, count: 1, team: 1, teamPage: 'attack', usePotion: false,
      levelMode: 'fixed', fortressEnabled: false, mode: 'vision',
      visionDeps: { collect },
    });
    expect(r.result).toBe('not_found');
    expect(collect).toHaveBeenCalledTimes(1); // maxSweeps=0 只扫一轮
  });

  it('异常时回退 search：detectImage 抛错仍走完 search 流程', async () => {
    const ctx = makeVisionCtx();
    (ctx.detectImage as jest.Mock).mockRejectedValue(new Error('model gone'));
    const r = await attackBarbarian(ctx, {} as any, {
      level: 24, count: 1, team: 1, teamPage: 'attack', usePotion: false,
      levelMode: 'fixed', fortressEnabled: false, mode: 'vision',
      visionDeps: { collect: jest.fn() },
    });
    // search 流程在 mock ctx 上会因找不到模板而返回 not_found，但必须**不抛异常**
    expect(r.result).toBe('not_found');
  });
});
```

注意：先读现有 `plugins/rok/actions/attackBarbarian.test.ts` 的 ctx/mock 工厂，跟随其模式改写上述用例（若已有 makeCtx 则复用）。search 回退用例依赖现有文件里对 `findImageWithLocation` 等的 mock 方式。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest plugins/rok/actions/attackBarbarian.test.ts --runInBand`
Expected: FAIL（mode 不在 AttackBarbarianParams 中）

- [ ] **Step 3: 实现 vision 分支（attackBarbarian.ts）**

3a. 头部导入：

```ts
import { BadgeLevelReader, collectVisionTargets, VisionTarget } from '../utils/barbarianVision';
```

3b. `AttackBarbarianParams` 增加字段：

```ts
  mode?: 'search' | 'vision';
  visionDeps?: { collect: typeof collectVisionTargets };
```

3c. 队伍计数预检提取为公共函数（vision/search 共用；把 `attackBarbarian` 内 527-540 行那段搬进函数）：

```ts
/** OCR 队伍计数，满队返回 false */
async function hasFreeTeam(ctx: PluginContext): Promise<boolean> {
  const shot = await ctx.captureRegion(1507, 169, 55, 31);
  try {
    const text = (await ocrService.readTeamCount(shot)).trim();
    ctx.log(`[预备] 队伍计数 OCR: "${text}"`);
    const teamCount = parseTeamCount(text);
    if (teamCount && teamCount.used >= teamCount.total) {
      ctx.log(`⏭️ 无空闲队伍 (${teamCount.used}/${teamCount.total})，跳过打野`);
      return false;
    }
    return true;
  } finally {
    await fsp.unlink(shot).catch(() => {});
  }
}
```

原 `attackBarbarian` 中的预检段替换为：

```ts
  if (!await hasFreeTeam(ctx)) {
    await backToCity(ctx);
    return { result: 'team_unavailable' };
  }
```

3d. 主入口分支（`ensureInWorld` 之后、for 循环之前）：

```ts
  if (params.mode === 'vision') {
    return runVisionAttack(ctx, params, allowedLevels, count);
  }
```

3e. vision 主函数（追加在文件末尾）：

```ts
/** vision 扫描的平移序列（蛇形）：右 → 下 → 左 → 下，每次约半屏 */
const VISION_SWEEPS: Array<[number, number, number, number]> = [
  [1100, 450, 500, 450],
  [800, 650, 800, 250],
  [500, 450, 1100, 450],
  [800, 250, 800, 650],
];

async function sweepMap(ctx: PluginContext, sweep: number): Promise<void> {
  const [x1, y1, x2, y2] = VISION_SWEEPS[(sweep - 1) % VISION_SWEEPS.length];
  ctx.log(`  [vision] 平移地图 (${x1},${y1})→(${x2},${y2})`);
  await ctx.swipe(x1, y1, x2, y2, 600);
  await ctx.sleep(1.5);
}

async function runVisionAttack(
  ctx: PluginContext,
  params: AttackBarbarianParams,
  allowedLevels: Set<number>,
  count: number,
): Promise<{ result: AttackBarbarianResult }> {
  const { team, teamPage, usePotion } = params;
  const maxSweeps = Math.max(0, Math.round(params.visionMaxSweeps ?? 4));
  const uncertain = params.visionUncertainLevel === 'skip' ? 'skip' as const : 'attack' as const;
  const reader = new BadgeLevelReader(path.join(process.cwd(), 'temp', 'barbarian_levels'));
  const collect = params.visionDeps?.collect ?? collectVisionTargets;

  ctx.log(`=== 自动打野(vision) 共${count}次 maxSweeps=${maxSweeps} uncertain=${uncertain} ===`);
  let attacked = 0;
  let first = true;
  let visionError: string | null = null;

  try {
    for (let sweep = 0; sweep <= maxSweeps && attacked < count; sweep++) {
      if (sweep > 0) await sweepMap(ctx, sweep);
      const targets: VisionTarget[] = await collect(ctx, reader, allowedLevels, uncertain);
      ctx.log(`  [vision] 第${sweep + 1}屏 候选 ${targets.length} 个`);
      for (const t of targets) {
        if (attacked >= count) break;
        const cx = Math.round(t.x + t.w / 2);
        const cy = Math.round(t.y + t.h / 2);
        ctx.log(`  [vision] 点击斧头 (${cx},${cy}) conf=${t.conf.toFixed(2)}${t.level !== null ? ` Lv${t.level}` : ''}`);
        await ctx.tap(cx, cy);
        await ctx.sleep(1.5);

        let mr: 'marched' | 'team_unavailable' | 'stamina_insufficient' | 'no_march_button';
        if (first) {
          if (!await tapBiandui(ctx)) { await closeAndCity(ctx); continue; }
          mr = await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[vision首次]');
          if (mr === 'team_unavailable') { await closeAndCity(ctx); return { result: 'team_unavailable' }; }
          first = false;
        } else {
          mr = await marchFromGarrison(ctx, usePotion);
          if (mr === 'no_march_button') { await closeAndCity(ctx); return { result: 'no_march_button' }; }
        }
        if (mr === 'stamina_insufficient') {
          await finishAfterStaminaInsufficient(ctx);
          return { result: 'stamina_insufficient' };
        }
        attacked++;
        ctx.log(`  等待队伍驻扎...`);
        const ok = await waitForTopZhuzha(ctx);
        if (!ok) {
          ctx.log(`  ⚠️ 等待驻扎超时`);
          await backToCity(ctx);
          return { result: 'zhuzha_timeout' };
        }
        if (attacked >= count) await recallTopGarrison(ctx);
      }
    }
  } catch (e) {
    visionError = (e as Error).message;
    ctx.log(`  ⚠️ [vision] 异常，剩余次数回退搜索面板: ${visionError}`);
  }

  if (attacked < count) {
    // 回退 search：剩余次数走现有搜索面板流程（沿用 first/后续的队伍状态约定）
    ctx.log(`  [vision] 已攻击 ${attacked}/${count}，回退搜索面板补足`);
    const startLevel = pickRandomLevel([...allowedLevels], Math.random);
    for (let i = attacked; i < count; i++) {
      const lv = fallbackOrderWithinRange(startLevel, allowedLevels)[0];
      const r = await searchWithinRange(ctx, lv, allowedLevels, i === 0 || attacked > 0, params.fortressEnabled === true);
      if (!r) { await backFromSearchPanel(ctx); break; }
      const gr = first
        ? await (async () => {
            if (!await tapBiandui(ctx)) { await closeAndCity(ctx); return 'no_march_button' as const; }
            return await selectTeamAndMarch(ctx, team, teamPage, usePotion, '[回退首次]');
          })()
        : await marchFromGarrison(ctx, usePotion);
      first = false;
      if (gr === 'no_march_button') { await closeAndCity(ctx); break; }
      if (gr === 'stamina_insufficient') {
        await finishAfterStaminaInsufficient(ctx);
        return { result: 'stamina_insufficient' };
      }
      const ok = await waitForTopZhuzha(ctx);
      if (!ok) { await backToCity(ctx); return { result: 'zhuzha_timeout' }; }
      if (i === count - 1) await recallTopGarrison(ctx);
    }
  }

  await backToCity(ctx);
  ctx.log(`  --- 治疗伤兵 ---`);
  await treatWounded(ctx);
  ctx.log(`=== 自动打野(vision)完成 ${attacked}/${count} ===`);
  return { result: attacked >= 1 ? 'success' : 'not_found' };
}
```

3f. `AttackBarbarianParams` 补充 vision 配置透传字段（供 action 层传 config 值）：

```ts
  visionMaxSweeps?: number;
  visionUncertainLevel?: 'attack' | 'skip';
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx jest plugins/rok/actions/attackBarbarian.test.ts --runInBand`
Expected: PASS（新增用例 + 存量用例全绿）

- [ ] **Step 5: 提交**

```bash
git add plugins/rok/actions/attackBarbarian.ts plugins/rok/actions/attackBarbarian.test.ts
git commit -m "feat(rok): 打野 vision 模式主流程（扫描/过滤/回退）"
```

---

### Task 6: action 参数透传与首页调度

**Files:**
- Modify: `plugins/rok/index.ts:777-790`
- Modify: `web/src/home/useHomeLoop.ts:1475`

- [ ] **Step 1: index.ts 的 attack-barbarian action 透传新参数**

```ts
      run: async (ctx, params: { level?: number; count?: number; team?: number; teamPage?: TeamPage; usePotion?: boolean; levelMode?: AttackLevelMode; fortressEnabled?: boolean; mode?: 'search' | 'vision'; visionMaxSweeps?: number; visionUncertainLevel?: 'attack' | 'skip' } = {}) => {
        if (await ensureNoPopupBlocking(ctx, 'attack-barbarian')) return;
        const config = ctx.getConfig('rokConfig', DEFAULT_ROK_CONFIG);
        const outcome = await attackBarbarian(ctx, config, {
          level: params.level ?? 5,
          count: Math.max(1, params.count ?? 5),
          team: params.team ?? 1,
          teamPage: params.teamPage ?? 'attack',
          usePotion: params.usePotion === true,
          levelMode: isAttackLevelMode(params.levelMode) ? params.levelMode : 'plusMinus2',
          fortressEnabled: params.fortressEnabled === true,
          mode: params.mode ?? (config.attackBarbarianMode === 'vision' ? 'vision' : 'search'),
          visionMaxSweeps: params.visionMaxSweeps ?? config.attackBarbarianVisionMaxSweeps,
          visionUncertainLevel: params.visionUncertainLevel ?? config.attackBarbarianVisionUncertainLevel,
        });
        ctx.log(`自动打野: ${outcome.result}`);
      }
```

- [ ] **Step 2: useHomeLoop.ts:1475 的 createTask 参数追加**

```ts
{ level: featuresRef.current.attackBarbarianLevel, count: featuresRef.current.attackBarbarianCount, team: featuresRef.current.attackBarbarianTeam, teamPage: featuresRef.current.attackBarbarianTeamPage, usePotion: featuresRef.current.attackBarbarianUsePotion, levelMode: featuresRef.current.attackBarbarianLevelMode, fortressEnabled: featuresRef.current.attackBarbarianFortressEnabled, mode: featuresRef.current.attackBarbarianMode, visionMaxSweeps: featuresRef.current.attackBarbarianVisionMaxSweeps, visionUncertainLevel: featuresRef.current.attackBarbarianVisionUncertainLevel }
```

- [ ] **Step 3: 类型检查 + web 相关测试**

Run: `npx tsc --noEmit` → exit 0
Run: `cd web && npx vitest run src/home` → PASS（summaries 等既有用例不回归）

- [ ] **Step 4: 提交**

```bash
git add plugins/rok/index.ts web/src/home/useHomeLoop.ts
git commit -m "feat(rok): attack-barbarian action 与首页调度透传 vision 参数"
```

---

### Task 7: BarbarianPanel UI

**Files:**
- Modify: `web/src/home/panels/BarbarianPanel.tsx`

- [ ] **Step 1: 加"打野方式"下拉与 vision 次级选项**

在"已开启野蛮人城寨"块之前插入（跟随文件现有 select/label 结构与样式变量）：

```tsx
        {/* 打野方式 */}
        <label className="flex items-center gap-2">
          <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>打野方式</span>
          <select
            value={features.attackBarbarianMode}
            onChange={(e) => setFeatures({ ...features, attackBarbarianMode: e.target.value as HomeFeatures['attackBarbarianMode'] })}
            className="text-xs rounded px-1 py-0.5"
            style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
          >
            <option value="search">搜索面板</option>
            <option value="vision">视野识别</option>
          </select>
        </label>
        {features.attackBarbarianMode === 'vision' && (
          <>
            <label className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>扫描屏数</span>
              <input
                type="number" min={0} max={12}
                value={features.attackBarbarianVisionMaxSweeps}
                onChange={(e) => setFeatures({ ...features, attackBarbarianVisionMaxSweeps: Math.max(0, Math.min(12, Number(e.target.value) || 0)) })}
                className="text-xs rounded px-1 py-0.5 w-14"
                style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>读不出等级时</span>
              <select
                value={features.attackBarbarianVisionUncertainLevel}
                onChange={(e) => setFeatures({ ...features, attackBarbarianVisionUncertainLevel: e.target.value as HomeFeatures['attackBarbarianVisionUncertainLevel'] })}
                className="text-xs rounded px-1 py-0.5"
                style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
              >
                <option value="attack">照常攻击</option>
                <option value="skip">跳过</option>
              </select>
            </label>
          </>
        )}
```

注意：`HomeFeatures` 需 import（文件第 1 行如无则从 `../../plugins/rok/homeFeatures` 引入；跟随现有 import 写法）。

- [ ] **Step 2: web 类型检查与测试**

Run: `cd web && npx tsc --noEmit && npx vitest run src/home`
Expected: 全部通过

- [ ] **Step 3: 提交**

```bash
git add web/src/home/panels/BarbarianPanel.tsx
git commit -m "feat(web): 打野卡片增加视野识别方式与次级配置"
```

---

### Task 8: 收尾验证

- [ ] **Step 1: 根项目类型检查**

Run: `npx tsc --noEmit` → exit 0

- [ ] **Step 2: 相关测试全量**

Run: `npx jest plugins/rok/utils/barbarianVision.test.ts plugins/rok/actions/attackBarbarian.test.ts core/vision core/plugin --runInBand`
Expected: 全部 PASS

- [ ] **Step 3: 后端加载验证**

Run: `npm run server`（前台或后台均可），观察日志出现：
`[PluginService] barbarian detector initialized`
（若模型加载失败会打 warn 且 vision 模式回退 search，不阻塞）

- [ ] **Step 4: 真机验证清单（需连接模拟器，人工执行）**

1. 首页打野卡片切"视野识别"，运行自动打野：
   - 日志出现 `[vision] 第1屏 候选 N 个`，候选数与屏幕斧头数一致（检查 FP）
2. 视野内有目标时：点击 → 编队 → 行军 → 驻扎 → 连续攻击（确认"点击斧头后直接进入编队"这一假设成立；若实际弹出了其他界面，记录截图反馈给设计者调整流程）
3. 视野内无目标时：日志出现平移记录，扫描 `maxSweeps` 轮后回退搜索面板
4. `temp/barbarian_levels/` 目录出现徽章窗口 PNG（采集落盘生效）
5. 训练分类器前的预期：等级过滤实际不生效（readLevel 恒 null），打到等级外的野蛮人是**预期行为**，不是 bug

- [ ] **Step 5: 提交收尾**

```bash
git add -A
git commit -m "chore(rok): vision 打野模式收尾验证"
```

---

## 自检记录（计划完成时已核对）

- Spec 覆盖：窗口提取/数字分割（Task 1）、采集落盘（Task 2）、三档分类（Task 3）、配置项（Task 4/5）、vision 主流程+扫描+回退（Task 5）、action 透传+调度（Task 6）、UI（Task 7）、降级与验证（Task 5/8）
- 阶段 2（CNN 训练）不在本计划，属 spec 声明的后续单独迭代
- Detection 坐标语义（中心点）→ AxeBox（左上角+宽高）转换在 Task 3 代码中显式处理
