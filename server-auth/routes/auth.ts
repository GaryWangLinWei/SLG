import Router from 'koa-router';
import { useCode, processInviteCode, unbindCode } from '../services/ActivationCodeService';
import { verifyAndHeartbeat, generateToken } from '../services/HeartbeatService';
import { webSocketHub } from '../services/WebSocketHub';
import { isEnabled, signTicket, getCurrentKid } from '../services/TicketService';
import { recordAuthOk, recordTicketIssued } from '../services/IssuanceMonitor';
import { resolveClientIp } from '../services/clientIp';

const router = new Router({ prefix: '/api/auth' });

export interface TicketFields {
  ticket?: string;
  /** 仅用于展示/日志；客户端判定一律以票据载荷 exp 为准 */
  ticketExpiresAt?: number;
  ticketUnavailable?: true;
}

/** 签发日志附带的请求上下文（真实 IP 与客户端版本），不参与签发逻辑。 */
export interface TicketLogContext {
  ip?: string;
  clientVersion?: string;
}

function logTicketIssued(codeId: number | string, kid: string, ctx?: TicketLogContext): void {
  const ip = ctx?.ip || 'unknown';
  const ver = ctx?.clientVersion || 'unknown';
  console.log(`[ticket] issued codeId=${codeId} kid=${kid} ip=${ip} ver=${ver}`);
  recordTicketIssued();
}

function logTicketRejected(codeId: number | string, reason: string, ctx?: TicketLogContext): void {
  const ip = ctx?.ip || 'unknown';
  const ver = ctx?.clientVersion || 'unknown';
  console.log(`[ticket] rejected codeId=${codeId} reason=${reason} ip=${ip} ver=${ver}`);
}

/**
 * 生成激活/心跳响应里的票据字段（路由与测试共用）。
 * - 签发禁用或 signTicket 返回 null → `{ ticketUnavailable: true }`，调用方仍返回 success: true；
 * - expires_at 非有限值（老数据 NULL / 脏值）时不得签发：signTicket 不校验，会签出验签失败的票据；
 * - tier 只认 'pro'，其余一律 'basic'，避免脏值进入签名的 payload。
 * - 每次签发/拒绝各打一行结构化日志并计入签发健康统计（spec §5.8）。
 */
export function buildTicketFields(
  fingerprint: string,
  code: { id: number; expires_at: number; tier?: string | null },
  now?: number,
  logCtx?: TicketLogContext
): TicketFields {
  const codeId = code && Number.isFinite(code.id) ? code.id : 'unknown';

  if (!code || !Number.isFinite(code.id) || !Number.isFinite(code.expires_at)) {
    logTicketRejected(codeId, 'invalid_code', logCtx);
    return { ticketUnavailable: true };
  }
  if (!isEnabled()) {
    logTicketRejected(codeId, 'disabled', logCtx);
    return { ticketUnavailable: true };
  }

  const signed = signTicket(
    {
      codeId: code.id,
      fingerprint,
      tier: code.tier === 'pro' ? 'pro' : 'basic',
      expiresAt: code.expires_at,
    },
    now
  );
  if (!signed) {
    logTicketRejected(codeId, 'sign_failed', logCtx);
    return { ticketUnavailable: true };
  }
  logTicketIssued(codeId, getCurrentKid(), logCtx);
  return { ticket: signed.ticket, ticketExpiresAt: signed.exp };
}

const ACTIVATE_STATUS_BY_CODE: Record<string, number> = {
  CODE_NOT_FOUND: 404,
  CODE_REVOKED: 409,
  CODE_BOUND_OTHER_DEVICE: 409,
  CODE_NOT_REBINDABLE: 409,
  DEVICE_ALREADY_BOUND: 409,
  CODE_EXPIRED: 409,
};

router.post('/activate', async (ctx) => {
  const { code, fingerprint, inviteCode, clientVersion } = ctx.request.body as {
    code?: string;
    fingerprint?: string;
    inviteCode?: string;
    clientVersion?: string;
  };

  if (!code || !fingerprint) {
    ctx.status = 400;
    ctx.body = { success: false, error: '缺少参数' };
    return;
  }

  const ip = resolveClientIp(ctx.headers) ?? ctx.ip ?? 'unknown';

  const result = useCode(code, fingerprint);
  if (!result.success) {
    ctx.status = result.code ? (ACTIVATE_STATUS_BY_CODE[result.code] ?? 400) : 400;
    ctx.body = result;
    return;
  }
  // 鉴权成功计入签发率监控（activate 成功，与是否签发出票据无关）
  recordAuthOk();

  // Get code ID from database (use returned code for trial codes)
  const db = (await import('../services/AuthDatabase')).getDb();
  const lookupCode = result.code || code;
  const codeRow = db.prepare('SELECT id, last_unbound_at FROM activation_codes WHERE code = ?').get(lookupCode) as any;

  // Generate JWT
  const token = generateToken(codeRow.id);

  // 处理邀请码（主激活成功后）
  let inviteError: string | undefined;
  let inviteBonus: boolean | undefined;
  let inviterBonusDays: number | undefined;
  let inviteeBonusDays: number | undefined;

  if (inviteCode) {
    const inviteResult = processInviteCode(inviteCode, fingerprint);
    if (inviteResult.success) {
      inviteBonus = true;
      inviterBonusDays = inviteResult.inviterBonusDays;
      inviteeBonusDays = inviteResult.inviteeBonusDays;
    } else {
      inviteError = inviteResult.error;
    }
  }

  // 签发票据必须在邀请码事务之后重新读 expires_at：processInviteCode 在事务内给被邀请人
  // +3 天，沿用开头的 result.expiresAt 会短算 3 天。
  const ticketRow = db.prepare('SELECT id, expires_at, tier FROM activation_codes WHERE code = ?').get(lookupCode) as
    | { id: number; expires_at: number; tier?: string | null }
    | undefined;
  const ticketFields = buildTicketFields(
    fingerprint,
    ticketRow ?? { id: codeRow.id, expires_at: result.expiresAt as number, tier: result.tier },
    undefined,
    { ip, clientVersion }
  );

  ctx.body = {
    success: true,
    token,
    expiresAt: inviteeBonusDays ? (result.expiresAt || 0) + inviteeBonusDays * 86400000 : result.expiresAt,
    serverNow: Date.now(),
    tier: result.tier || 'basic',
    lastUnboundAt: codeRow?.last_unbound_at ?? null,
    ...ticketFields,
    ...(inviteBonus ? { inviteBonus, inviterBonusDays, inviteeBonusDays } : {}),
    ...(inviteError ? { inviteError } : {})
  };
});

// 预览激活码（不消耗，续费前确认用）
router.post('/preview', async (ctx) => {
  const { code } = ctx.request.body as { code?: string };
  const { previewCode } = await import('../services/ActivationCodeService');
  const result = previewCode(code || '');
  ctx.body = result;
});

router.post('/heartbeat', async (ctx) => {
  const authHeader = ctx.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    ctx.status = 401;
    ctx.body = { success: false, error: '未授权' };
    return;
  }

  const token = authHeader.substring(7);
  const { fingerprint, clientVersion, ticketState } = ctx.request.body as {
    fingerprint?: string;
    clientVersion?: string;
    ticketState?: string;
  };

  if (!fingerprint) {
    ctx.status = 400;
    ctx.body = { success: false, error: '缺少设备指纹' };
    return;
  }

  // nginx 反代后 ctx.ip 依赖 app.proxy；同时显式读取 X-Real-IP / X-Forwarded-For 兜底
  const ip = resolveClientIp(ctx.headers) ?? ctx.ip ?? 'unknown';
  // clientVersion / ticketState 是客户端自报的灰度指标，只落库统计，不参与放行判断
  const result = verifyAndHeartbeat(token, fingerprint, ip, { clientVersion, ticketState });

  if (!result.success) {
    ctx.status = 401;
    ctx.body = result;
    return;
  }
  // 鉴权成功计入签发率监控（心跳成功，与是否签发出票据无关）
  recordAuthOk();

  // 心跳是唯一的换票路径：成功即按本次命中的激活码行签发（失败只标记 ticketUnavailable，success 保持 true）
  const ticketFields = buildTicketFields(
    fingerprint,
    {
      id: result.codeId as number,
      expires_at: result.expiresAt as number,
      tier: result.tier,
    },
    undefined,
    { ip, clientVersion }
  );
  // codeId 只供本路由签发使用，不扩大既有响应契约
  const { codeId: _codeId, ...response } = result;

  ctx.body = { ...response, ...ticketFields };
});

router.get('/my-invite-code', async (ctx) => {
  const fingerprint = ctx.query.fingerprint as string;
  if (!fingerprint) {
    ctx.status = 400;
    ctx.body = { success: false, error: '缺少设备指纹' };
    return;
  }
  const db = (await import('../services/AuthDatabase')).getDb();
  let row = db.prepare(
    "SELECT code FROM activation_codes WHERE type = 'invite' AND created_by = ?"
  ).get(fingerprint) as { code: string } | undefined;

  // 老用户补救：设备已激活但尚无邀请码，自动生成
  if (!row) {
    const binding = db.prepare(
      'SELECT * FROM device_bindings WHERE device_fingerprint = ? LIMIT 1'
    ).get(fingerprint) as any;
    if (binding) {
      const { generateInviteCode } = await import('../services/ActivationCodeService');
      const code = generateInviteCode();
      db.prepare(
        "INSERT INTO activation_codes (code, duration_days, status, type, created_at, created_by) VALUES (?, 3, 'unused', 'invite', ?, ?)"
      ).run(code, Date.now(), fingerprint);
      row = { code };
    }
  }

  ctx.body = { success: true, code: row?.code || null };
});

router.post('/unbind', async (ctx) => {
  const authHeader = ctx.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    ctx.status = 401;
    ctx.body = { success: false, code: 'INVALID_TOKEN', error: '未授权' };
    return;
  }
  const token = authHeader.substring(7);
  const { fingerprint } = ctx.request.body as { fingerprint?: string };
  if (!fingerprint) {
    ctx.status = 400;
    ctx.body = { success: false, code: 'BAD_REQUEST', error: '缺少设备指纹' };
    return;
  }

  const result = unbindCode(token, fingerprint, ctx.ip);
  if (result.success) {
    if (!result.alreadyUnbound) {
      // 解绑提交成功后踢断该设备的 device 连接与所有关联手机端连接
      try { webSocketHub.kick(fingerprint); } catch (e) { console.error('[unbind] kick failed:', e); }
    }
    ctx.body = result;
    return;
  }
  ctx.status = result.httpStatus || 400;
  const { httpStatus: _ignored, ...body } = result;
  ctx.body = body;
});

export default router;
