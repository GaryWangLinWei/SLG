# 国士无双自动答题 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户点一次按钮,自动完成一题国士无双答题:OCR 读题 → 题库/豆包 VLM 出答案 → 点击选项 → 颜色判定对错 → 答对上报云端共享题库。

**Architecture:** 独立 action `quizMaster` 编排五个解耦单元:quizOcr(裁剪区域 OCR)、QuestionBank(云端题库拉取/查询/上报)、DoubaoClient(豆包 vision HTTP 封装)、quizFeedback(选项框颜色检测)。前端 Home 加独立按钮,走现有任务体系。

**Tech Stack:** TypeScript、tesseract.js(经 `core/ocr/OcrService`)、sharp(裁剪/取色)、fetch、better-sqlite3(server-auth)、Jest + ts-jest。

**Spec:** `docs/superpowers/specs/2026-09-14-quiz-master-design.md`

## Global Constraints

- 游戏坐标按 1600×900 设计;界面为 2×2 选项布局(A 左上、B 右上、C 左下、D 右下)。
- 链路总预算 ≤10s:截屏+OCR ~2s、豆包 ≤8s、点击 ~0.5s、反馈判定 ~2.5s。
- 任何环节失败:不点击、截图存 `temp/debug/quiz/`、日志说明原因、action 正常结束。
- 点击前、每个阻塞操作前依赖 `PluginContext` 内建的 `checkCancellation`(无需自己轮询停止)。
- 资源路径必须用 `core/resourcePath.ts` 的函数;模板/截图不留 `__dirname` 拼接。
- Jest 测试与源码同目录,`*.test.ts`;只跑与改动相关的测试。
- 题库上报鉴权:`Authorization: Bearer <license token>`(与 `core/license/LicenseService.ts:199-206` 一致)。
- 需要用户一次性提供:火山方舟 API key(运行时配置,不阻塞开发)。

## 已确认的代码事实(写代码时直接引用,不必重查)

- `PluginContext`(`core/plugin/PluginContext.ts`):`getScreenshot(): Promise<Buffer>`(:369)、`getScreenSize()`(:359)、`tap(x, y)`(:32)、`log(msg)`(:350)、`getConfig<T>(key, defaultValue)`(:346)、`sleep(seconds)`。无 `click`、无 `isStopRequested`。
- `ocrService`(`core/ocr/OcrService.ts`):单例 `import { ocrService } from '../../../core/ocr/OcrService'`;`readText(imagePath): Promise<string>`(:68)、`readChineseText(imagePath)`(:313)。只收路径、只返回字符串、无 bbox。
- `Vision.findImage(screenshotPath, templatePath, threshold?, scales?, normalize?, channel?)`(`core/vision/Vision.ts:22`),需文件路径。本计划不使用模板匹配,保留此信息备查。
- action 注册:`plugins/rok/index.ts` `RiseOfKingdomsPlugin.actions` 数组,元素 `{ id, name, description, run: async (ctx) => {} }`。
- 任务链:web `api.tasks.create(accountId, pluginId, actionId, config)`(`web/src/api/client.ts:145`)→ `POST /api/tasks/:id/run` → `TaskService.runTask` → `PluginManager.runAction`。
- HTTP mock 模式:`jest.spyOn(global, 'fetch').mockResolvedValue({...} as any)`(参考 `core/license/LicenseService.heartbeat.test.ts`)。
- server-auth:Koa + koa-router,better-sqlite3 单例 `getDb()`(`server-auth/services/AuthDatabase.ts:8`);路由文件在 `server-auth/routes/`,前缀如 `new Router({ prefix: '/api/xxx' })`,在 `server-auth/index.ts` 挂载。
- 开发样图:`temp/debug/quiz/sample-practice-feedback.png`(1600×900,含红/绿反馈态)。

---

### Task 1: 题干归一化与模糊匹配

**Files:**
- Create: `core/quiz/quizMatch.ts`
- Test: `core/quiz/quizMatch.test.ts`

**Interfaces:**
- Produces: `normalizeQuestion(s: string): string`;`similarity(a: string, b: string): number`(0~1);`matchQuestion(question: string, bank: { question: string; answer: string }[], threshold?: number): string | null`(threshold 默认 0.9,返回命中的 answer)。

- [ ] **Step 1: 写失败测试**

```ts
// core/quiz/quizMatch.test.ts
import { normalizeQuestion, similarity, matchQuestion } from './quizMatch';

describe('normalizeQuestion', () => {
  it('去除空白与标点', () => {
    expect(normalizeQuestion(' 统帅孙武的觉醒技能，将增强哪个技能的效果? ')).toBe(
      '统帅孙武的觉醒技能将增强哪个技能的效果'
    );
  });
});

describe('similarity', () => {
  it('相同文本为 1', () => {
    expect(similarity('abc', 'abc')).toBe(1);
  });
  it('完全不同接近 0', () => {
    expect(similarity('abcd', 'xyzw')).toBeLessThan(0.3);
  });
  it('OCR 个别字符错误仍高分', () => {
    expect(similarity('统帅孙武的觉醒技能', '统帅孙武的觉醒技熊')).toBeGreaterThan(0.9);
  });
});

describe('matchQuestion', () => {
  const bank = [{ question: '统帅孙武的觉醒技能将增强哪个技能的效果', answer: '孙子兵法' }];
  it('命中返回答案', () => {
    expect(matchQuestion('统帅孙武的觉醒技能，将增强哪个技能的效果?', bank)).toBe('孙子兵法');
  });
  it('低于阈值返回 null', () => {
    expect(matchQuestion('完全不相干的题目内容', bank)).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest core/quiz/quizMatch.test.ts --runInBand`
Expected: FAIL(模块不存在)

- [ ] **Step 3: 实现**

```ts
// core/quiz/quizMatch.ts
const PUNCT = /[\s,，。.?？!！:：;、"“”'‘’()（）【】\[\]-]/g;

export function normalizeQuestion(s: string): string {
  return s.replace(PUNCT, '');
}

export function similarity(a: string, b: string): number {
  const x = normalizeQuestion(a);
  const y = normalizeQuestion(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  // Levenshtein 距离,滚动手写实现
  const dist = levenshtein(x, y);
  return 1 - dist / Math.max(x.length, y.length);
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = curr;
  }
  return prev[b.length];
}

export interface BankEntry {
  question: string;
  answer: string;
}

export function matchQuestion(
  question: string,
  bank: BankEntry[],
  threshold = 0.9
): string | null {
  let best: { answer: string; score: number } | null = null;
  for (const entry of bank) {
    const score = similarity(question, entry.question);
    if (!best || score > best.score) best = { answer: entry.answer, score };
  }
  return best && best.score >= threshold ? best.answer : null;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest core/quiz/quizMatch.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add core/quiz/quizMatch.ts core/quiz/quizMatch.test.ts
git commit -m "feat(quiz): 题干归一化与编辑距离模糊匹配"
```

---

### Task 2: QuestionBank 题库服务

**Files:**
- Create: `core/quiz/QuestionBank.ts`
- Test: `core/quiz/QuestionBank.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `matchQuestion`、`BankEntry`。
- Produces:
  - `class QuestionBank { constructor(authServerUrl: string); refresh(token: string): Promise<void>; query(question: string): string | null; reportCorrect(token: string, question: string, answer: string, source?: 'ai' | 'revealed'): Promise<void>; }`
  - `AUTH_SERVER_URL` 从环境读取:`process.env.SLG_AUTH_SERVER ?? 'https://slg-auth.example'`——实现时先看 `core/license/LicenseService.ts` 里现有的 AUTH_SERVER_URL 定义方式并复用同一来源(不要新造 URL 常量)。

- [ ] **Step 1: 写失败测试**

```ts
// core/quiz/QuestionBank.test.ts
import { QuestionBank } from './QuestionBank';

describe('QuestionBank', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  it('refresh 拉取后 query 可模糊命中', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        questions: [
          { question: '统帅孙武的觉醒技能将增强哪个技能的效果', answer: '孙子兵法' },
        ],
      }),
    } as any);

    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://auth.example/api/quiz/questions',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) })
    );
    expect(bank.query('统帅孙武的觉醒技能，将增强哪个技能的效果?')).toBe('孙子兵法');
  });

  it('refresh 失败时 bank 为空,query 返回 null 且不抛错', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 } as any);
    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(bank.query('任意题目')).toBeNull();
  });

  it('reportCorrect POST question/answer/source,失败静默', async () => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as any);
    const bank = new QuestionBank('https://auth.example');
    await expect(bank.reportCorrect('tok', '题目甲', '答案乙', 'revealed')).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://auth.example/api/quiz/questions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ question: '题目甲', answer: '答案乙', source: 'revealed' }),
      })
    );
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest core/quiz/QuestionBank.test.ts --runInBand`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
// core/quiz/QuestionBank.ts
import { matchQuestion, BankEntry } from './quizMatch';

export class QuestionBank {
  private entries: BankEntry[] = [];

  constructor(private authServerUrl: string) {}

  async refresh(token: string): Promise<void> {
    try {
      const res = await fetch(`${this.authServerUrl}/api/quiz/questions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.success && Array.isArray(data.questions)) {
        this.entries = data.questions.map((q: any) => ({
          question: String(q.question ?? ''),
          answer: String(q.answer ?? ''),
        }));
      }
    } catch {
      // 网络失败:保持空库,走 AI 兜底
    }
  }

  query(question: string): string | null {
    return matchQuestion(question, this.entries);
  }

  async reportCorrect(token: string, question: string, answer: string, source: 'ai' | 'revealed' = 'ai'): Promise<void> {
    try {
      await fetch(`${this.authServerUrl}/api/quiz/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question, answer, source }),
      });
    } catch {
      // 上报失败不影响本地答题流程
    }
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest core/quiz/QuestionBank.test.ts core/quiz/quizMatch.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add core/quiz/QuestionBank.ts core/quiz/QuestionBank.test.ts
git commit -m "feat(quiz): QuestionBank 云端题库客户端(拉取缓存/模糊查询/上报)"
```

---

### Task 3: server-auth 题库接口

**Files:**
- Modify: `server-auth/services/AuthDatabase.ts`(建表)
- Create: `server-auth/routes/quiz.ts`
- Modify: `server-auth/index.ts`(挂载路由)
- Test: `server-auth/routes/quiz.test.ts`(纯逻辑单测:归一化去重与 upsert SQL 用内存库测)

**Interfaces:**
- Produces: `GET /api/quiz/questions` → `{ success: true, questions: [{ question, answer, source, updated_at }] }`;`POST /api/quiz/questions` body `{ question, answer }` → `{ success: true }`。两者都要求 `Authorization: Bearer <license token>`。
- Consumes: 现有 `getDb()`;license token 校验逻辑——实现第一步先打开 `server-auth/routes/auth.ts` 确认 `verifyAndHeartbeat`(或等价函数)的导出名与签名,quiz 路由用同样方式校验 `Authorization: Bearer` 头。若该函数要求 fingerprint 而题库接口不需要设备绑定校验,则改为轻校验:只验 token 格式与存在性由执行者对照 `verifyAndHeartbeat` 内部的 token 查表逻辑,写一个 `isValidLicenseToken(token, ip)` 帮助函数放在 `quiz.ts` 内,查的是与 heartbeat 相同的表。

- [ ] **Step 1: 阅读 `server-auth/routes/auth.ts` 与 `services/AuthDatabase.ts`**

确认:token 校验函数名/签名、表结构书写位置与风格、Router 前缀写法。后续步骤的代码以此为准,下面给出的是基于已确认结构的实现(逐字对照后小调)。

- [ ] **Step 2: AuthDatabase 建表**

在 `getDb()` 初始化 `db.exec(...)` 的建表区追加:

```sql
CREATE TABLE IF NOT EXISTS quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL UNIQUE,
  answer TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

- [ ] **Step 3: 写路由 `server-auth/routes/quiz.ts`**

```ts
import Router from 'koa-router';
import { getDb } from '../services/AuthDatabase';
// token 校验:与 routes/auth.ts 相同方式,以 Step 1 确认结果为准
import { isValidLicenseToken } from './quizAuth'; // 若 auth.ts 的校验可直接复用则直接 import,不新建文件

export const quizRouter = new Router({ prefix: '/api/quiz' });

quizRouter.get('/questions', async (ctx) => {
  const token = bearer(ctx);
  if (!token || !(await isValidLicenseToken(token, ctx.ip))) {
    ctx.status = 401;
    ctx.body = { success: false, error: '未授权' };
    return;
  }
  const rows = getDb().prepare('SELECT question, answer, source, updated_at FROM quiz_questions').all();
  ctx.body = { success: true, questions: rows };
});

quizRouter.post('/questions', async (ctx) => {
  const token = bearer(ctx);
  if (!token || !(await isValidLicenseToken(token, ctx.ip))) {
    ctx.status = 401;
    ctx.body = { success: false, error: '未授权' };
    return;
  }
  const question = String(ctx.request.body?.question ?? '').trim();
  const answer = String(ctx.request.body?.answer ?? '').trim();
  if (!question || !answer) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'question/answer 必填' };
    return;
  }
  const normalized = question.replace(/[\s,，。.?？!！:：;、"“”'‘’()（）【】\[\]-]/g, '');
  getDb()
    .prepare(
      `INSERT INTO quiz_questions (question, answer, source) VALUES (?, ?, 'ai')
       ON CONFLICT(question) DO UPDATE SET answer = excluded.answer, updated_at = datetime('now')`
    )
    .run(normalized, answer);
  ctx.body = { success: true };
});

function bearer(ctx: any): string | null {
  const h = ctx.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.substring(7) : null;
}
```

注意:`question` 列存的是归一化文本,客户端 `query` 也做归一化后比对,两边一致。若 Step 1 发现复用现成校验更简单(如直接 import `verifyAndHeartbeat`),删掉 `quizAuth` 引入并改用它;`isValidLicenseToken` 的实现必须放在 `quiz.ts` 内或 `routes/` 下新文件,逻辑对照 auth.ts 中 token 查表那几行。

- [ ] **Step 4: 挂载路由**

`server-auth/index.ts` 仿照 authRouter 的挂载写法:

```ts
import { quizRouter } from './routes/quiz';
// ...在 authRouter 挂载之后
app.use(quizRouter.routes()).use(quizRouter.allowedMethods());
```

- [ ] **Step 5: upsert 单测(内存库)**

```ts
// server-auth/routes/quiz.test.ts
import Database from 'better-sqlite3';

it('同题重复上报覆盖 answer', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE quiz_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL UNIQUE,
    answer TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const upsert = db.prepare(
    `INSERT INTO quiz_questions (question, answer, source) VALUES (?, ?, 'ai')
     ON CONFLICT(question) DO UPDATE SET answer = excluded.answer, updated_at = datetime('now')`
  );
  upsert.run('题目甲', '答案乙');
  upsert.run('题目甲', '答案丙');
  const row = db.prepare('SELECT answer FROM quiz_questions WHERE question = ?').get('题目甲') as any;
  expect(row.answer).toBe('答案丙');
});
```

- [ ] **Step 6: 跑测试**

Run: `npx jest server-auth/routes/quiz.test.ts --runInBand`
Expected: PASS(server-auth 无独立 jest 配置则确认根 jest.config roots 是否含 server-auth;若不含,在 roots 数组加 `'&lt;rootDir&gt;/server-auth'`)

- [ ] **Step 7: Commit**

```bash
git add server-auth/routes/quiz.ts server-auth/routes/quiz.test.ts server-auth/index.ts server-auth/services/AuthDatabase.ts
git commit -m "feat(server-auth): 国士无双题库 GET/POST 接口"
```

---

### Task 4: DoubaoClient 豆包 vision 客户端

**Files:**
- Create: `core/llm/DoubaoClient.ts`
- Test: `core/llm/DoubaoClient.test.ts`

**Interfaces:**
- Produces: `class DoubaoClient { constructor(apiKey: string, model?: string); askQuizAnswer(screenshot: Buffer, question: string, options: string[]): Promise&lt;string | null&gt; }` —— 返回正确选项的原文文本;超时(默认 8000ms)或调用失败返回 null。model 默认 `doubao-seed-1-6-vision-250815`(运行时可换,做成构造参数)。

- [ ] **Step 1: 写失败测试**

```ts
// core/llm/DoubaoClient.test.ts
import { DoubaoClient } from './DoubaoClient';

describe('DoubaoClient.askQuizAnswer', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  const okBody = {
    choices: [{ message: { content: '孙子兵法' } }],
  };

  it('返回模型给出的选项原文', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    } as any);
    const client = new DoubaoClient('key');
    const answer = await client.askQuizAnswer(Buffer.from('img'), '题目', ['用兵之道', '兵家至圣', '兵者诡道', '孙子兵法']);
    expect(answer).toBe('孙子兵法');
  });

  it('HTTP 失败返回 null', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 401 } as any);
    const client = new DoubaoClient('key');
    await expect(client.askQuizAnswer(Buffer.from('x'), 'q', ['a', 'b', 'c', 'd'])).resolves.toBeNull();
  });

  it('请求体包含图片 base64 与题干选项文本', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    } as any);
    const client = new DoubaoClient('key');
    await client.askQuizAnswer(Buffer.from('img'), '题目甲', ['甲', '乙', '丙', '丁']);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain('/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.messages[0].content[0].image_url.url).toContain('data:image/jpeg;base64,');
    expect(JSON.stringify(body.messages[0].content)).toContain('题目甲');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest core/llm/DoubaoClient.test.ts --runInBand`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
// core/llm/DoubaoClient.ts
const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';

export class DoubaoClient {
  constructor(
    private apiKey: string,
    private model: string = 'doubao-seed-1-6-vision-250815',
    private timeoutMs: number = 8000
  ) {}

  async askQuizAnswer(screenshot: Buffer, question: string, options: string[]): Promise<string | null> {
    const prompt =
      `这是万国觉醒国士无双答题界面。题目:${question}\n` +
      `选项:A=${options[0]} B=${options[1]} C=${options[2]} D=${options[3]}\n` +
      `只返回正确选项的原文文本,不要任何解释或标点。`;
    const body = {
      model: this.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${screenshot.toString('base64')}` } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    };
    try {
      const res = await fetch(`${ARK_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text: string | undefined = data?.choices?.[0]?.message?.content;
      return text ? text.trim() : null;
    } catch {
      return null;
    }
  }
}
```

注:模型名以用户开通的为准,上线前用真实 key 手动验证一次(Task 8)。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest core/llm/DoubaoClient.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add core/llm/DoubaoClient.ts core/llm/DoubaoClient.test.ts
git commit -m "feat(llm): DoubaoClient 豆包 vision 客户端(答题问答封装)"
```

---

### Task 5: quizOcr 答题界面识别

**Files:**
- Create: `plugins/rok/vision/quizOcr.ts`
- Test: `plugins/rok/vision/quizOcr.test.ts`

**Interfaces:**
- Consumes: `ocrService.readText/readChineseText(imagePath)`;sharp(根项目已有依赖,直接 `import sharp from 'sharp'`)。
- Produces: `interface QuizScreen { question: string; options: { key: 'A'|'B'|'C'|'D'; text: string }[] }`;`async readQuizScreen(screenshot: Buffer, workDir: string): Promise&lt;QuizScreen | null&gt;`。点击坐标不在 OCR 结果里——由 Task 7 的固定槽位表提供。`workDir` 传临时目录,裁剪出的 png 写在那里。

**区域常量**(1600×900,依据样图 `temp/debug/quiz/sample-practice-feedback.png`;实现时打开该样图与坐标核对,误差 ±10px 内不影响):题干区 `{ x: 350, y: 215, w: 900, h: 80 }`;选项区四槽 `{ A: {x:375,y:380,w:500,h:60}, B: {x:945,y:380,w:420,h:60}, C: {x:375,y:500,w:500,h:60}, D: {x:945,y:500,w:420,h:60} }`(只裁文字部分,不裁字母标签列)。

- [ ] **Step 1: 写测试(用真实样图,OCR 较慢属正常)**

```ts
// plugins/rok/vision/quizOcr.test.ts
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { readQuizScreen } from './quizOcr';

jest.setTimeout(120000);

const SAMPLE = path.join(__dirname, '../../../temp/debug/quiz/sample-practice-feedback.png');

describe('readQuizScreen(真实样图,耗时)', () => {
  it('提取题干与 4 个选项文本', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const result = await readQuizScreen(buf, os.tmpdir());
    expect(result).not.toBeNull();
    expect(result!.question).toContain('孙武');
    expect(result!.options).toHaveLength(4);
    expect(result!.options.map((o) => o.key)).toEqual(['A', 'B', 'C', 'D']);
    expect(result!.options.some((o) => o.text.includes('孙子兵法'))).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest plugins/rok/vision/quizOcr.test.ts --runInBand`
Expected: FAIL(模块不存在)

- [ ] **Step 3: 实现**

```ts
// plugins/rok/vision/quizOcr.ts
import sharp from 'sharp';
import * as path from 'path';
import * as fs from 'fs';
import { ocrService } from '../../../core/ocr/OcrService';

export interface QuizOption {
  key: 'A' | 'B' | 'C' | 'D';
  text: string;
}

export interface QuizScreen {
  question: string;
  options: QuizOption[];
}

// 1600×900 布局;若截图尺寸不同按比例缩放坐标
const QUESTION_REGION = { x: 350, y: 215, w: 900, h: 80 };
const OPTION_REGIONS: Record<QuizOption['key'], { x: number; y: number; w: number; h: number }> = {
  A: { x: 375, y: 380, w: 500, h: 60 },
  B: { x: 945, y: 380, w: 420, h: 60 },
  C: { x: 375, y: 500, w: 500, h: 60 },
  D: { x: 945, y: 500, w: 420, h: 60 },
};

async function cropText(screenshot: Buffer, region: { x: number; y: number; w: number; h: number }, out: string, scale: number): Promise<void> {
  await sharp(screenshot)
    .extract({ left: Math.round(region.x * scale), top: Math.round(region.y * scale), width: Math.round(region.w * scale), height: Math.round(region.h * scale) })
    .resize({ width: Math.round(region.w * scale) * 2 }) // 放大提高 OCR 命中
    .png()
    .toFile(out);
}

export async function readQuizScreen(screenshot: Buffer, workDir: string): Promise<QuizScreen | null> {
  try {
    const meta = await sharp(screenshot).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    const qPath = path.join(workDir, `quiz_q_${Date.now()}.png`);
    await cropText(screenshot, QUESTION_REGION, qPath, scale);
    const question = (await ocrService.readChineseText(qPath)).trim();
    fs.unlinkSync(qPath);
    if (!question) return null;

    const options: QuizOption[] = [];
    for (const key of ['A', 'B', 'C', 'D'] as const) {
      const oPath = path.join(workDir, `quiz_${key}_${Date.now()}.png`);
      await cropText(screenshot, OPTION_REGIONS[key], oPath, scale);
      const text = (await ocrService.readText(oPath)).replace(/\s/g, '').trim();
      fs.unlinkSync(oPath);
      options.push({ key, text });
    }
    return { question, options };
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest plugins/rok/vision/quizOcr.test.ts --runInBand`
Expected: PASS。若题干或某选项文本抽不对,调整区域常量后重跑(此时允许迭代常量,属校准而非改测试)。

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/vision/quizOcr.ts plugins/rok/vision/quizOcr.test.ts
git commit -m "feat(quiz): 答题界面区域裁剪 OCR(题干+四选项)"
```

---

### Task 6: quizFeedback 对错颜色判定

**Files:**
- Create: `plugins/rok/vision/quizFeedback.ts`
- Test: `plugins/rok/vision/quizFeedback.test.ts`

**Interfaces:**
- Produces: `type QuizFeedback = 'correct' | 'wrong' | 'unknown'`;`detectFeedback(screenshot: Buffer, slot: SlotRegion, scale: number): Promise&lt;QuizFeedback&gt;`;`getGreenOptionSlot(screenshot: Buffer, scale: number): Promise&lt;'A'|'B'|'C'|'D' | null&gt;`(用于答错时读正确答案)。`SlotRegion = { x: number; y: number; w: number; h: number }`——导出 Task 5 同一套槽位常量:实现时把 `OPTION_REGIONS` 从 quizOcr.ts 抽到 `plugins/rok/vision/quizSlots.ts` 共用(Task 5 相应改为 import),槽位**整框**(含底色)区域,非文字区:整框约 `{ A: {x:360,y:370,w:530,h:85}, B: {x:910,y:370,w:530,h:85}, C: {x:360,y:490,w:530,h:85}, D: {x:910,y:490,w:530,h:85} }`,以样图核对。

- [ ] **Step 1: 写测试(样图中 B 红、D 绿)**

```ts
// plugins/rok/vision/quizFeedback.test.ts
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { detectFeedback, getGreenOptionSlot, SLOT_BOXES } from './quizFeedback';

jest.setTimeout(60000);
const SAMPLE = path.join(__dirname, '../../../temp/debug/quiz/sample-practice-feedback.png');

describe('detectFeedback(真实样图)', () => {
  it('D 槽(绿)判定 correct', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.D, scale)).toBe('correct');
  });
  it('B 槽(红)判定 wrong', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.B, scale)).toBe('wrong');
  });
  it('getGreenOptionSlot 返回 D', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await getGreenOptionSlot(buf, scale)).toBe('D');
  });
  it('未着色的 A 槽判定 unknown', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.A, scale)).toBe('unknown');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest plugins/rok/vision/quizFeedback.test.ts --runInBand`
Expected: FAIL

- [ ] **Step 3: 实现(先抽槽位到 quizSlots.ts,quizOcr.ts 改为 import)**

```ts
// plugins/rok/vision/quizSlots.ts
export interface SlotRegion { x: number; y: number; w: number; h: number }
// 选项整框(含底色),1600×900
export const SLOT_BOXES: Record<'A' | 'B' | 'C' | 'D', SlotRegion> = {
  A: { x: 360, y: 370, w: 530, h: 85 },
  B: { x: 910, y: 370, w: 530, h: 85 },
  C: { x: 360, y: 490, w: 530, h: 85 },
  D: { x: 910, y: 490, w: 530, h: 85 },
};
```

```ts
// plugins/rok/vision/quizFeedback.ts
import sharp from 'sharp';
import { SlotRegion, SLOT_BOXES } from './quizSlots';

export type QuizFeedback = 'correct' | 'wrong' | 'unknown';

interface AvgColor { r: number; g: number; b: number }

async function averageColor(screenshot: Buffer, region: SlotRegion, scale: number): Promise<AvgColor> {
  const { data, info } = await sharp(screenshot)
    .extract({ left: Math.round(region.x * scale), top: Math.round(region.y * scale), width: Math.round(region.w * scale), height: Math.round(region.h * scale) })
    .resize(4, 4, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < info.width * info.height; i++) {
    r += data[i * 3]; g += data[i * 3 + 1]; b += data[i * 3 + 2];
  }
  const n = info.width * info.height;
  return { r: r / n, g: g / n, b: b / n };
}

export async function detectFeedback(screenshot: Buffer, slot: SlotRegion, scale: number): Promise<QuizFeedback> {
  const { r, g, b } = await averageColor(screenshot, slot, scale);
  if (g > 110 && g > r * 1.5 && g > b * 1.5) return 'correct';
  if (r > 110 && r > g * 1.8 && r > b * 1.8) return 'wrong';
  return 'unknown';
}

export async function getGreenOptionSlot(screenshot: Buffer, scale: number): Promise<'A' | 'B' | 'C' | 'D' | null> {
  for (const key of ['A', 'B', 'C', 'D'] as const) {
    if ((await detectFeedback(screenshot, SLOT_BOXES[key], scale)) === 'correct') return key;
  }
  return null;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest plugins/rok/vision/quizFeedback.test.ts --runInBand`
Expected: PASS。绿色阈值若与样图偏差(样图绿框偏深/偏浅),调 `detectFeedback` 的比较式,以 4 个用例全绿为准。

- [ ] **Step 5: Commit**

```bash
git add plugins/rok/vision/quizSlots.ts plugins/rok/vision/quizFeedback.ts plugins/rok/vision/quizFeedback.test.ts plugins/rok/vision/quizOcr.ts
git commit -m "feat(quiz): 选项框颜色对错判定与正确答案槽位识别"
```

---

### Task 7: quizMaster action 编排与注册

**Files:**
- Create: `plugins/rok/actions/quizMaster.ts`
- Modify: `plugins/rok/index.ts`(actions 数组追加注册;`RokConfig` 不动,豆包 key 用 task config 传入)
- Test: `plugins/rok/actions/quizMaster.test.ts`(编排逻辑,mock 全部依赖)

**Interfaces:**
- Consumes: Task 2 `QuestionBank`、Task 4 `DoubaoClient`、Task 5 `readQuizScreen`、Task 6 `detectFeedback/getGreenOptionSlot/SLOT_BOXES`、Task 1 归一化。
- Produces: action id `'quiz-master'`;`runQuizMaster(ctx: PluginContext, deps?: QuizDeps): Promise&lt;QuizResult&gt;`,`QuizResult = 'answered_correct' | 'answered_wrong' | 'no_question' | 'no_answer' | 'no_api_key' | 'click_failed'`。`QuizDeps` 可注入 QuestionBank/DoubaoClient/TokenProvider 供测试 mock。

**config 约定**:action 从 `ctx.getConfig('quizConfig')` 读 `{ doubaoApiKey?: string }`;license token 复用 `core/license/LicenseService` 现有的 `loadLicense()`(先打开该文件确认导出名,`stored.token`/`stored.fingerprint` 已确认存在);AUTH_SERVER_URL 同 Task 2 约定复用 LicenseService 的来源。

- [ ] **Step 1: 写失败测试(mock 注入,不碰真机/真网)**

```ts
// plugins/rok/actions/quizMaster.test.ts
import { runQuizMaster, QuizDeps } from './quizMaster';

function makeCtx(overrides: Partial<Record<string, any>> = {}) {
  const taps: Array<{ x: number; y: number }> = [];
  return {
    ctx: {
      log: jest.fn(),
      getConfig: (k: string, d?: any) => (k === 'quizConfig' ? { doubaoApiKey: 'key' } : d),
      getScreenshot: jest.fn().mockResolvedValue(Buffer.from('screenshot')),
      tap: jest.fn(async (x: number, y: number) => { taps.push({ x, y }); }),
      sleep: jest.fn(async () => {}),
      ...overrides,
    } as any,
    taps,
  };
}

const screen = {
  question: '统帅孙武的觉醒技能将增强哪个技能的效果',
  options: [
    { key: 'A' as const, text: '用兵之道' },
    { key: 'B' as const, text: '兵家至圣' },
    { key: 'C' as const, text: '兵者诡道' },
    { key: 'D' as const, text: '孙子兵法' },
  ],
};

function makeDeps(overrides: Partial<QuizDeps> & { detect?: { feedback: 'correct' | 'wrong' | 'unknown'; greenSlot: 'A' | 'B' | 'C' | 'D' | null } } = {}): QuizDeps {
  const { detect, ...rest } = overrides;
  return {
    bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue(null), reportCorrect: jest.fn() } as any,
    doubao: { askQuizAnswer: jest.fn().mockResolvedValue('孙子兵法') } as any,
    getToken: jest.fn().mockResolvedValue(null), // 无 token:不上报但不影响答题
    detectFn: detect ? jest.fn().mockResolvedValue(detect.feedback) : undefined,
    greenSlotFn: detect ? jest.fn().mockResolvedValue(detect.greenSlot) : undefined,
    ...rest,
  };
}

describe('runQuizMaster', () => {
  it('题库命中:点击对应槽位,上报题库', async () => {
    const { ctx, taps } = makeCtx();
    const deps = makeDeps({
      bank: { refresh: jest.fn(), query: jest.fn().mockReturnValue('孙子兵法'), reportCorrect: jest.fn() } as any,
      getToken: jest.fn().mockResolvedValue('tok'),
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(taps).toHaveLength(1);
    expect(taps[0].y).toBeLessThan(600); // 槽位中心在选项区
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'ai');
  });

  it('题库未命中:走豆包', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps();
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_correct');
    expect(deps.doubao.askQuizAnswer).toHaveBeenCalled();
  });

  it('无 API key 且题库未命中:no_api_key', async () => {
    const { ctx } = makeCtx({ getConfig: (k: string, d?: any) => (k === 'quizConfig' ? {} : d) });
    const result = await runQuizMaster(ctx, makeDeps());
    expect(result).toBe('no_api_key');
  });

  it('答案文本匹配不上任何选项:click_failed,不点击', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps({ doubao: { askQuizAnswer: jest.fn().mockResolvedValue('不存在的答案') } as any });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('click_failed');
  });

  it('答错时读取绿色正确答案槽位并以 revealed 上报', async () => {
    const { ctx } = makeCtx();
    const deps = makeDeps({
      getToken: jest.fn().mockResolvedValue('tok'),
      detect: {
        feedback: 'wrong',
        greenSlot: 'D',
      },
    });
    const result = await runQuizMaster(ctx, deps);
    expect(result).toBe('answered_wrong');
    expect(deps.bank.reportCorrect).toHaveBeenCalledWith('tok', screen.question, '孙子兵法', 'revealed');
  });
});
```

注:`QuizDeps` 中反馈判定走可注入出口 `detectFn?: (screenshot: Buffer, slot: SlotRegion, scale: number) => Promise<'correct'|'wrong'|'unknown'>` 与 `greenSlotFn?: (screenshot: Buffer, scale: number) => Promise<'A'|'B'|'C'|'D'|null>`;测试里 makeDeps 的 `detect` 对象会被转成这两个 mock 函数(上面 makeDeps 代码已实现该转换)。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx jest plugins/rok/actions/quizMaster.test.ts --runInBand`
Expected: FAIL

- [ ] **Step 3: 实现编排**

```ts
// plugins/rok/actions/quizMaster.ts
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PluginContext } from '../../../core/plugin';
import { QuestionBank } from '../../../core/quiz/QuestionBank';
import { normalizeQuestion } from '../../../core/quiz/quizMatch';
import { DoubaoClient } from '../../../core/llm/DoubaoClient';
import { readQuizScreen } from '../vision/quizOcr';
import { SLOT_BOXES, SlotRegion } from '../vision/quizSlots';
import { detectFeedback, getGreenOptionSlot } from '../vision/quizFeedback';

export type QuizResult =
  | 'answered_correct' | 'answered_wrong' | 'no_question'
  | 'no_answer' | 'no_api_key' | 'click_failed';

export interface QuizDeps {
  bank: QuestionBank;
  doubao: DoubaoClient;
  getToken: () => Promise<{ token: string } | null>;
  detectFn?: (screenshot: Buffer, slot: SlotRegion, scale: number) => Promise<'correct' | 'wrong' | 'unknown'>;
  greenSlotFn?: (screenshot: Buffer, scale: number) => Promise<'A' | 'B' | 'C' | 'D' | null>;
}

function defaultDeps(ctx: PluginContext): QuizDeps {
  // AUTH_SERVER_URL 来源与 core/license/LicenseService.ts 保持一致(打开确认后引用同一常量/环境变量)
  const authServerUrl = process.env.SLG_AUTH_SERVER ?? 'https://slg-auth.example';
  const apiKey = ctx.getConfig('quizConfig', {})?.doubaoApiKey ?? '';
  return {
    bank: new QuestionBank(authServerUrl),
    doubao: new DoubaoClient(apiKey),
    getToken: async () => {
      try {
        const { loadLicense } = require('../../../core/license/LicenseService');
        const stored = await loadLicense();
        return stored ? { token: stored.token } : null;
      } catch {
        return null;
      }
    },
  };
}

async function saveDebug(screenshot: Buffer, tag: string): Promise<void> {
  try {
    const dir = path.join(process.cwd(), 'temp', 'debug', 'quiz');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `quiz_${tag}_${Date.now()}.png`), screenshot);
  } catch { /* 留档失败不影响主流程 */ }
}

export async function runQuizMaster(ctx: PluginContext, depsIn?: QuizDeps): Promise<QuizResult> {
  ctx.log('=== 国士无双答题 ===');
  const deps = depsIn ?? defaultDeps(ctx);

  // 1. 题库预取(无 token 静默跳过)
  const license = await deps.getToken();
  if (license) await deps.bank.refresh(license.token);

  // 2. 截屏 + OCR
  const screenshot = await ctx.getScreenshot();
  const screen = await readQuizScreen(screenshot, os.tmpdir());
  if (!screen || !screen.question) {
    ctx.log('OCR 未能读出题干,放弃本题');
    await saveDebug(screenshot, 'ocr_fail');
    return 'no_question';
  }
  ctx.log(`题目:${screen.question}`);
  ctx.log(`选项:${screen.options.map((o) => `${o.key}=${o.text}`).join(' | ')}`);

  // 3. 题库 → 豆包
  const normalized = normalizeQuestion(screen.question);
  let answer = deps.bank.query(normalized);
  let source: 'bank' | 'ai' = 'bank';
  if (!answer) {
    const apiKey = ctx.getConfig('quizConfig', {})?.doubaoApiKey ?? '';
    if (!apiKey) {
      ctx.log('题库未命中且未配置豆包 API key');
      await saveDebug(screenshot, 'no_api_key');
      return 'no_api_key';
    }
    ctx.log('题库未命中,调用豆包…');
    answer = await deps.doubao.askQuizAnswer(
      screenshot, screen.question, screen.options.map((o) => o.text)
    );
    source = 'ai';
    if (!answer) {
      ctx.log('豆包未返回答案');
      await saveDebug(screenshot, 'ai_fail');
      return 'no_answer';
    }
    ctx.log(`豆包答案:${answer}`);
  } else {
    ctx.log(`题库命中:${answer}`);
  }

  // 4. 答案文本 → 选项槽位 → 点击
  const option = screen.options.find((o) => o.text && (o.text.includes(answer) || answer.includes(o.text)));
  if (!option) {
    ctx.log(`答案「${answer}」无法匹配到选项,不点击`);
    await saveDebug(screenshot, 'match_fail');
    return 'click_failed';
  }
  const box = SLOT_BOXES[option.key];
  ctx.log(`点击选项 ${option.key}(${option.text})`);
  await ctx.tap(box.x + box.w / 2, box.y + box.h / 2);

  // 5. 反馈判定
  await ctx.sleep(1.5);
  const fbShot = await ctx.getScreenshot();
  const { detectFn = detectFeedback, greenSlotFn = getGreenOptionSlot } = deps;
  const scale = 1; // getScreenshot 输出与 1600×900 坐标系一致;若实测有偏差在此换算
  const fb = await detectFn(fbShot, SLOT_BOXES[option.key], scale);
  if (fb === 'correct') {
    ctx.log('答对了 ✓');
    if (license) await deps.bank.reportCorrect(license.token, normalized, option.text);
    return 'answered_correct';
  }
  if (fb === 'wrong') {
    ctx.log('答错了 ✗');
    const greenKey = await greenSlotFn(fbShot, scale);
    if (license && greenKey) {
      const green = screen.options.find((o) => o.key === greenKey);
      if (green) {
        ctx.log(`正确答案是 ${greenKey}(${green.text}),已入库(revealed)`);
        await deps.bank.reportCorrect(license.token, normalized, green.text, 'revealed');
      }
    }
    return 'answered_wrong';
  }
  ctx.log('无法判定对错,不上报');
  await saveDebug(fbShot, 'feedback_unknown');
  return 'answered_wrong';
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx jest plugins/rok/actions/quizMaster.test.ts --runInBand`
Expected: PASS

- [ ] **Step 5: 注册 action(`plugins/rok/index.ts` actions 数组)**

```ts
{
  id: 'quiz-master',
  name: '国士无双答题',
  description: '识别当前答题界面,题库/豆包作答一题',
  run: async (ctx) => {
    await runQuizMaster(ctx);
  },
},
```

文件顶部 import `runQuizMaster`(`import { runQuizMaster } from './actions/quizMaster';`)。

- [ ] **Step 6: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无新增错误(require 引入 loadLicense 处若报类型,改为文件顶部 `import { loadLicense } from '../../../core/license/LicenseService'` 并 try/catch 包裹调用)

- [ ] **Step 7: Commit**

```bash
git add plugins/rok/actions/quizMaster.ts plugins/rok/actions/quizMaster.test.ts plugins/rok/index.ts
git commit -m "feat(quiz): quizMaster action 编排(OCR→题库/豆包→点击→反馈上报)"
```

---

### Task 8: 前端入口按钮

**Files:**
- Modify: `web/src/pages/Home.tsx`(按钮 UI + 点击处理)
- Modify: `plugins/rok/homeFeatures.ts`(加 `quizDoubaoApiKey` 设置字段,用户填 key)

**Interfaces:**
- Consumes: `api.tasks.create(accountId, 'com.rok.automation', 'quiz-master', config)` + `POST /api/tasks/:id/run`(经 `api.tasks` 现有封装,先打开 `web/src/api/client.ts` 确认 run 的方法名)。
- Produces: Home 页「国士无双答题」按钮;`homeFeatures.ts` 新增 `quizDoubaoApiKey: string`(默认 `''`),进设置面板输入框。

- [ ] **Step 1: 确认 client.ts 的 task run 封装与 Home 设置面板模式**

打开 `web/src/api/client.ts` 找到 `tasks.run`(或等价)与 `Home.tsx` 中现有设置输入框(如其它 API key 类字段)的写法,后面照抄模式。

- [ ] **Step 2: homeFeatures.ts 加字段**

在 `HomeFeatures` 接口与默认值对象中各加一行:

```ts
quizDoubaoApiKey: string;  // 接口内
// 默认值对象内
quizDoubaoApiKey: '',
```

并在设置面板渲染区仿照现有文本输入字段加一个输入框(label「豆包 API Key(国士无双答题)」,type password)。若 homeFeatures 有字段清单数组(驱动 UI 渲染),同步登记。

- [ ] **Step 3: Home.tsx 加按钮**

在功能卡片区域旁加独立按钮(不进 hasAnyFeature、不进子循环),点击处理:

```tsx
const [quizRunning, setQuizRunning] = useState(false);
const handleQuizMaster = async () => {
  if (!currentAccountId || quizRunning) return;
  setQuizRunning(true);
  try {
    const res = await api.tasks.create(currentAccountId, 'com.rok.automation', 'quiz-master', {
      rokConfig: { quizConfig: { doubaoApiKey: featuresRef.current.quizDoubaoApiKey } },
    });
    const taskId = res.task.id;
    await api.tasks.run(taskId);   // 以 client.ts 实际方法名为准
    const task = await api.tasks.get(taskId);   // 拉最终日志展示
    alert(task.logs?.slice(-10).join('\n') ?? '答题完成');
  } catch (e: any) {
    alert(`答题失败:${e?.message ?? e}`);
  } finally {
    setQuizRunning(false);
  }
};

<button onClick={handleQuizMaster} disabled={quizRunning}>
  {quizRunning ? '答题中…' : '国士无双答题'}
</button>
```

放置位置照 Home.tsx 现有独立操作按钮的区域样式;日志展示若 Home 已有任务日志面板组件则复用之,不新造。

- [ ] **Step 4: 前端类型检查与构建**

Run: `cd web && VITE_APP_EDITION=main npm run build`
Expected: 成功(无类型错误)

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/Home.tsx plugins/rok/homeFeatures.ts
git commit -m "feat(web): 国士无双答题按钮与豆包 key 设置"
```

---

### Task 9: 真机联调验证

**Files:** 无新增(验证任务)

**Interfaces:** 端到端,消费全部前序任务。

- [ ] **Step 1: 启动后端与前端**

```bash
npm run server    # 终端 1
cd web && npm run dev   # 终端 2
```

- [ ] **Step 2: 配置 key**

设置面板填入火山方舟 API key;模拟器进入国士无双「习题演练」,停在答题界面。

- [ ] **Step 3: 先验证题库路径(不依赖 AI)**

临时用 curl 自测 server-auth 接口(先本地起 server-auth:`cd server-auth && npm run dev`):

```bash
curl -X POST http://localhost:PORT/api/quiz/questions -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d "{\"question\":\"测试题目\",\"answer\":\"测试答案\"}"
curl http://localhost:PORT/api/quiz/questions -H "Authorization: Bearer <token>"
```

Expected: POST 返回 `{success:true}`,GET 能看到该条。随后把这条测试数据当题库命中源,在界面点「国士无双答题」,观察日志:OCR 题干 → 题库未命中(AI 兜底)→ 答案 → 点击 → 对/错。

- [ ] **Step 4: 校准**

按联调结果调:OCR 区域常量(Task 5)、颜色阈值(Task 6)、豆包模型名与超时(Task 4)。每轮改动跑对应单测再重试真机。

- [ ] **Step 5: 关键场景各过一遍**

- 题库命中(预插入一条匹配题);
- 题库未命中 + 有 key(真 AI);
- 无 key + 未命中(应 no_api_key,不点击);
- 答错(revealed 入库)。

- [ ] **Step 6: 最终提交**

```bash
git add -A
git commit -m "chore(quiz): 真机联调校准记录"
```
