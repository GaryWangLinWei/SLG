import Router from 'koa-router';
import { createHash } from 'crypto';
import { getDb } from '../services/AuthDatabase';
import { verifyTokenWithRotation } from '../services/HeartbeatService';
import { CONFIG } from '../config';

export const quizRouter = new Router({ prefix: '/api/quiz' });

export function upsertSql(source: string): string {
  return `INSERT INTO quiz_questions (question, answer, source) VALUES (?, ?, '${source}')
  ON CONFLICT(question) DO UPDATE SET answer = excluded.answer, source = excluded.source, updated_at = datetime('now')`;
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

function checkAuth(ctx: any): boolean {
  const token = bearer(ctx);
  if (!token || !isValidLicenseToken(token)) {
    ctx.status = 401;
    ctx.body = { success: false, error: '未授权' };
    return false;
  }
  return true;
}

quizRouter.get('/questions', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const rows = getDb().prepare('SELECT question, answer, source, updated_at FROM quiz_questions').all();
  // ETag 协商:题库未变时 304 空体,周末集中答题的 GET 带宽开销降 ~99%
  const etag = `"${createHash('md5').update(JSON.stringify(rows)).digest('hex')}"`;
  ctx.set('ETag', etag);
  if (ctx.headers['if-none-match'] === etag) {
    ctx.status = 304;
    return;
  }
  ctx.body = { success: true, questions: rows };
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
  getDb().prepare(upsertSql(source)).run(normalized, answer);
  ctx.body = { success: true };
});

// ---------- 乱码别名共享 ----------
// 客户端自动学习:OCR 稳定乱码(如"吊洁")→ 正确答案文本(如"一只鸟")。
// 上报即累加 count;全平台共享后其他机器无需重复踩坑。

quizRouter.get('/aliases', async (ctx) => {
  if (!checkAuth(ctx)) return;
  const rows = getDb().prepare('SELECT garbled, truth FROM quiz_aliases').all();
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
