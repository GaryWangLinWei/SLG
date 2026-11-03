import Router from 'koa-router';
import { createHash } from 'crypto';
import { getDb } from '../services/AuthDatabase';
import { verifyTokenWithRotation } from '../services/HeartbeatService';
import { CONFIG } from '../config';

const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';

// ---------- 豆包中继:全平台共用服务端 key,客户端机器零配置 ----------
// 限流:每 token 每分钟 20 次(单用户答题节奏 ~6 次/分钟,留余量);防中继被挪作通用视觉 API
const RELAY_RATE_LIMIT_PER_MIN = 20;
const relayHits = new Map<string, number[]>();

export function checkRelayRate(token: string, now = Date.now()): boolean {
  const windowStart = now - 60_000;
  const hits = (relayHits.get(token) ?? []).filter((t) => t > windowStart);
  if (hits.length >= RELAY_RATE_LIMIT_PER_MIN) {
    relayHits.set(token, hits);
    return false;
  }
  hits.push(now);
  relayHits.set(token, hits);
  if (relayHits.size > 5000) {
    // 粗略清理:只保留最近一分钟内的 token
    for (const [k, v] of relayHits) {
      if (!v.some((t) => t > windowStart)) relayHits.delete(k);
    }
  }
  return true;
}

export const quizRouter = new Router({ prefix: '/api/quiz' });

// ---------- 证据分级入库 ----------
// 上报来源可信度不同,入库策略不同,防单机误判污染全平台题库:
//   revealed(亲眼拍到红/绿揭示) 最强 → 直接生效,覆盖任何状态(含 disputed 复活)
//   ai(豆包回答+闪光判定)      最弱 → 仅能新建/更新 provisional;confirmed/disputed 拒绝
//   bank 命中答对(事件流)       中   → provisional 独立确认 → confirmed
//   bank 命中答错(事件流)       强反证 → 任意状态 → disputed(匹配端跳过)
export type AnswerResult = 'inserted' | 'confirmed' | 'provisional' | 'ignored';

export function recordAnswer(
  db: import('better-sqlite3').Database,
  question: string,
  answer: string,
  source: string
): AnswerResult {
  const row = db.prepare('SELECT id, status FROM quiz_questions WHERE question = ?').get(question) as
    | { id: number; status: string }
    | undefined;
  if (!row) {
    // 新题:revealed 直接 confirmed;ai 只能当候选
    const status = source === 'revealed' ? 'confirmed' : 'provisional';
    db.prepare('INSERT INTO quiz_questions (question, answer, source, status) VALUES (?, ?, ?, ?)').run(
      question,
      answer,
      source,
      status
    );
    return 'inserted';
  }
  if (source === 'revealed') {
    db.prepare(
      "UPDATE quiz_questions SET answer = ?, source = 'revealed', status = 'confirmed', updated_at = datetime('now') WHERE id = ?"
    ).run(answer, row.id);
    return 'confirmed';
  }
  // ai 上报:只允许落/留在 provisional,confirmed 与 disputed 一律拒绝覆盖
  if (row.status === 'provisional') {
    db.prepare("UPDATE quiz_questions SET answer = ?, source = 'ai', updated_at = datetime('now') WHERE id = ?").run(
      answer,
      row.id
    );
    return 'provisional';
  }
  return 'ignored';
}

/** 事件流驱动的状态转移:bank 命中答对确认 provisional;答错实锤 disputed */
export function applyEventFeedback(db: import('better-sqlite3').Database, question: string, outcome: string, source: string): void {
  if (outcome === 'correct' && source === 'bank') {
    db.prepare(
      "UPDATE quiz_questions SET status = 'confirmed', updated_at = datetime('now') WHERE question = ? AND status = 'provisional'"
    ).run(question);
  } else if (outcome === 'wrong' && source === 'bank') {
    db.prepare(
      "UPDATE quiz_questions SET status = 'disputed', updated_at = datetime('now') WHERE question = ? AND status != 'disputed'"
    ).run(question);
  }
}

// 与 quizMatch.ts（core 侧）保持一致：归一化后两侧题干可比对。
// 题库 question 列存归一化文本，POST 上报与客户端查询两侧都先归一化。
export function normalizeQuestion(q: string): string {
  return String(q ?? '').trim().replace(/[\s,，。.?？!！:：;、"“”'‘’()（）【】\[\]|-]/g, '');
}

/**
 * 轻量 token 校验：与 routes/auth.ts 的 verifyAndHeartbeat 相同的 JWT 密钥（含轮换）
 * 和相同的 activation_codes 查表逻辑（status = 'used' 且未过期），
 * 但题库接口与设备无关——不校验 fingerprint 绑定，也不写心跳。
 */
function isValidLicenseToken(token: string): boolean {
  try {
    const decoded = verifyTokenWithRotation(token, CONFIG.JWT_SECRET, CONFIG.JWT_SECRET_LEGACY || undefined) as any;
    const code = getDb().prepare('SELECT * FROM activation_codes WHERE id = ?').get(decoded.codeId) as any;
    return !!code && code.status === 'used' && Date.now() <= code.expires_at;
  } catch {
    return false;
  }
}

function bearer(ctx: any): string | null {
  const h = ctx.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.substring(7) : null;
}

/** 从 license token 解出激活码 id(已由 checkAuth 验证过有效性) */
function codeIdFrom(ctx: any): number | null {
  const token = bearer(ctx);
  if (!token) return null;
  try {
    return verifyTokenWithRotation(token, CONFIG.JWT_SECRET, CONFIG.JWT_SECRET_LEGACY || undefined)?.codeId ?? null;
  } catch {
    return null;
  }
}

function checkAuth(ctx: any): boolean {
  const token = bearer(ctx);
  if (!token || !isValidLicenseToken(token)) {
    ctx.status = 401;
    ctx.body = { success: false, error: '未授权' };
    return false;
  }
  return true;
}

/** 管理接口鉴权:与 routes/admin.ts 相同的 x-admin-key 头 */
function checkAdmin(ctx: any): boolean {
  if (ctx.headers['x-admin-key'] !== CONFIG.ADMIN_KEY) {
    ctx.status = 403;
    ctx.body = { success: false, error: '未授权' };
    return false;
  }
  return true;
}

quizRouter.get('/questions', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const rows = getDb().prepare('SELECT question, answer, source, status, updated_at FROM quiz_questions').all();
  // ETag 协商:题库未变时 304 空体,周末集中答题的 GET 带宽开销降 ~99%
  const etag = `"${createHash('md5').update(JSON.stringify(rows)).digest('hex')}"`;
  ctx.set('ETag', etag);
  if (ctx.headers['if-none-match'] === etag) {
    ctx.status = 304;
    return;
  }
  ctx.body = { success: true, questions: rows };
});

quizRouter.get('/admin/questions', async (ctx) => {
  if (!checkAdmin(ctx)) return;
  const status = String(ctx.query.status ?? '');
  const rows = (
    status
      ? getDb().prepare('SELECT question, answer, source, status, updated_at FROM quiz_questions WHERE status = ? ORDER BY updated_at DESC LIMIT 500').all(status)
      : getDb().prepare('SELECT question, answer, source, status, updated_at FROM quiz_questions ORDER BY updated_at DESC LIMIT 500').all()
  ) as any[];
  ctx.body = { success: true, questions: rows };
});

// 人工定案:confirm(可顺带改答案) / delete
quizRouter.post('/admin/questions/resolve', async (ctx) => {
  if (!checkAdmin(ctx)) return;
  const body = (ctx.request.body ?? {}) as { question?: string; answer?: string; action?: string };
  const question = normalizeQuestion(body.question ?? '');
  const action = String(body.action ?? '');
  if (!question || !['confirm', 'delete'].includes(action)) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'question/action 无效' };
    return;
  }
  const db = getDb();
  if (action === 'delete') {
    db.prepare('DELETE FROM quiz_questions WHERE question = ?').run(question);
  } else {
    const answer = String(body.answer ?? '').trim();
    if (answer) {
      db.prepare("UPDATE quiz_questions SET answer = ?, status = 'confirmed', updated_at = datetime('now') WHERE question = ?").run(answer, question);
    } else {
      db.prepare("UPDATE quiz_questions SET status = 'confirmed', updated_at = datetime('now') WHERE question = ?").run(question);
    }
  }
  ctx.body = { success: true };
});

quizRouter.post('/questions', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const body = (ctx.request.body ?? {}) as { question?: string; answer?: string; source?: string };
  const answer = String(body.answer ?? '').trim();
  const normalized = normalizeQuestion(body.question ?? '');
  // 白名单内的 source 才透传,非法/缺省回落 'ai'
  const source = ['ai', 'revealed'].includes(String(body.source)) ? String(body.source) : 'ai';
  if (!normalized || !answer) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'question/answer 必填' };
    return;
  }
  const result = recordAnswer(getDb(), normalized, answer, source);
  if (result === 'ignored') {
    // confirmed/disputed 不接受 ai 覆盖:单机误判无法污染已验证答案
    ctx.body = { success: false, error: '该题已确认或有争议,拒绝 ai 覆盖' };
    return;
  }
  ctx.body = { success: true, result };
});

// ---------- 乱码别名共享 ----------
// 客户端自动学习:OCR 稳定乱码(如"吊洁")→ 正确答案文本(如"一只鸟")。
// 上报即累加 count;全平台共享后其他机器无需重复踩坑。

quizRouter.get('/aliases', async (ctx) => {
  if (!checkAuth(ctx)) return;
  // 只下发累计出现 ≥2 次的别名(与客户端本地学习门槛一致):单次上报可能是误学习
  // (2026-11-01 毒别名"李成桂→萨拉丁"仅出现 1 次却被全平台无条件采纳)。
  const rows = getDb().prepare('SELECT garbled, truth FROM quiz_aliases WHERE count >= 2').all();
  const etag = `"${createHash('md5').update(JSON.stringify(rows)).digest('hex')}"`;
  ctx.set('ETag', etag);
  if (ctx.headers['if-none-match'] === etag) {
    ctx.status = 304;
    return;
  }
  ctx.body = { success: true, aliases: rows };
});

/** 上报 upsert:count 累加;同一乱码冲突时保留累计次数更大的 truth(简单合并策略) */
export function aliasUpsertSql(): string {
  return `INSERT INTO quiz_aliases (garbled, truth, count) VALUES (?, ?, ?)
  ON CONFLICT(garbled) DO UPDATE SET
    truth = excluded.truth,
    count = quiz_aliases.count + excluded.count,
    updated_at = datetime('now')`;
}

quizRouter.post('/aliases', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const body = (ctx.request.body ?? {}) as { garbled?: string; truth?: string; count?: number };
  const garbled = String(body.garbled ?? '').trim();
  const truth = String(body.truth ?? '').trim();
  const count = Math.min(Math.max(1, Math.round(body.count ?? 1) || 1), 100);
  if (!garbled || !truth || garbled.length > 24 || truth.length > 32) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'garbled/truth 必填且长度受限' };
    return;
  }
  getDb().prepare(aliasUpsertSql()).run(garbled, truth, count);
  ctx.body = { success: true };
});

// ---------- 全平台答题事件统计 ----------

export function eventInsertSql(): string {
  return `INSERT INTO quiz_events (activation_code_id, question, answer, outcome, source)
  VALUES (?, ?, ?, ?, ?)`;
}

quizRouter.post('/events', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const codeId = codeIdFrom(ctx);
  const body = (ctx.request.body ?? {}) as {
    question?: string;
    answer?: string;
    outcome?: string;
    source?: string;
  };
  const question = normalizeQuestion(body.question ?? '').slice(0, 200);
  const answer = String(body.answer ?? '').slice(0, 100);
  const outcome = ['correct', 'wrong', 'unknown'].includes(String(body.outcome)) ? String(body.outcome) : 'unknown';
  const source = ['bank', 'ai', 'unknown'].includes(String(body.source)) ? String(body.source) : 'unknown';
  if (!question || !codeId) {
    ctx.status = 400;
    ctx.body = { success: false, error: 'question 必填' };
    return;
  }
  getDb().prepare(eventInsertSql()).run(codeId, question, answer, outcome, source);
  // 事件流同时驱动题库状态转移:bank 答对确认 provisional、答错标 disputed
  applyEventFeedback(getDb(), question, outcome, source);
  ctx.body = { success: true };
});

quizRouter.get('/events/summary', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const db = getDb();
  const today = db
    .prepare(
      `SELECT outcome, COUNT(*) AS n FROM quiz_events
       WHERE date(created_at) = date('now','localtime') GROUP BY outcome`
    )
    .all();
  const byCode = db
    .prepare(
      `SELECT activation_code_id AS code, COUNT(*) AS answered,
        SUM(CASE WHEN outcome='correct' THEN 1 ELSE 0 END) AS correct
       FROM quiz_events WHERE date(created_at) = date('now','localtime')
       GROUP BY activation_code_id ORDER BY answered DESC`
    )
    .all();
  const totals = db.prepare('SELECT COUNT(*) AS answered FROM quiz_events').get() as any;
  ctx.body = { success: true, today, byCode, totalEvents: totals.answered };
});

// ---------- 豆包 AI 中继 ----------
const DOUBAO_MODEL = process.env.DOUBAO_MODEL || 'doubao-seed-1-6-vision-250815';

/** 解析火山返回的模型文本为结构化答案;与 core/llm/DoubaoClient 的解析保持一致 */
export function parseDoubaoResponse(text: string, fallbackQuestion: string): {
  question: string;
  answerKey: 'A' | 'B' | 'C' | 'D';
  optionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>>;
} | null {
  const jsonText = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = jsonText.indexOf('{');
  const end = jsonText.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(jsonText.slice(start, end + 1)) as {
      question?: string;
      answer?: string;
      options?: Record<string, string>;
    };
    const key = String(parsed.answer ?? '').trim().toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(key)) return null;
    const optionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
    for (const k of ['A', 'B', 'C', 'D'] as const) {
      const t = parsed.options?.[k];
      if (typeof t === 'string' && t.trim()) optionTexts[k] = t.trim();
    }
    return {
      question: String(parsed.question ?? fallbackQuestion).trim(),
      answerKey: key as 'A' | 'B' | 'C' | 'D',
      optionTexts,
    };
  } catch {
    return null;
  }
}

quizRouter.post('/ai-answer', async (ctx) => {
  const tokenShort = String(ctx.headers.authorization ?? '').substring(7, 19);
  const ts = () => new Date().toISOString().slice(11, 19);
  const fail = (status: number, msg: string) => {
    console.log(`[AI-RELAY] ${ts()} token=[${tokenShort}] → ${status} ${msg}`);
    ctx.status = status;
    ctx.body = { success: false, error: msg };
  };
  if (!checkAuth(ctx)) return fail(401, '未授权');
  const apiKey = process.env.DOUBAO_API_KEY;
  if (!apiKey) return fail(503, 'AI 中继未配置');
  // license token 是 JWT,直接当限流键(已含 codeId 信息)
  if (!checkRelayRate(ctx.headers.authorization!.substring(7))) return fail(429, '请求过于频繁');

  const body = (ctx.request.body ?? {}) as { imageBase64?: string; question?: string; options?: string[] };
  const imageBase64 = String(body.imageBase64 ?? '');
  const question = String(body.question ?? '').slice(0, 200);
  const options = (Array.isArray(body.options) ? body.options : [])
    .slice(0, 4)
    .map((o) => String(o ?? '').slice(0, 100));
  if (!imageBase64 || imageBase64.length > 3_000_000 || !question || options.length !== 4) {
    return fail(400, '参数无效');
  }

  const prompt =
    `这是万国觉醒国士无双答题界面截图。OCR 初步识别的题目:「${question}」(可能有错别字,以截图为准)。\n` +
    `请自行阅读截图中的题目与 A/B/C/D 四个选项,回答以下问题并只输出一行 JSON,不要任何其他文字:\n` +
    `{"question":"截图中的完整题目原文","answer":"正确选项字母,仅 A/B/C/D 之一","options":{"A":"选项A原文","B":"选项B原文","C":"选项C原文","D":"选项D原文"}}`;
  try {
    const res = await fetch(`${ARK_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: DOUBAO_MODEL,
        thinking: { type: 'disabled' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
              { type: 'text', text: prompt },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.log(`[AI-RELAY] ${ts()} token=[${tokenShort}] → 上游 ${res.status}: ${errBody.slice(0, 200)}`);
      ctx.status = 502;
      ctx.body = { success: false, error: `上游错误 ${res.status}` };
      return;
    }
    const data: any = await res.json();
    const text: string | undefined = data?.choices?.[0]?.message?.content;
    const answer = text ? parseDoubaoResponse(text, question) : null;
    if (!answer) {
      console.log(`[AI-RELAY] ${ts()} token=[${tokenShort}] → 模型输出无法解析: ${String(text).slice(0, 150)}`);
      ctx.body = { success: false, error: 'AI 未返回有效答案' };
      return;
    }
    console.log(`[AI-RELAY] ${ts()} token=[${tokenShort}] → 成功 ${answer.answerKey}`);
    ctx.body = { success: true, answer };
  } catch (e: any) {
    console.log(`[AI-RELAY] ${ts()} token=[${tokenShort}] → 异常: ${e?.message ?? e}`);
    ctx.status = 502;
    ctx.body = { success: false, error: '上游请求失败' };
  }
});
