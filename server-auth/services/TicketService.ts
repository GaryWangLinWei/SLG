import crypto from 'node:crypto';
import { CONFIG } from '../config';

export type TicketTier = 'basic' | 'pro';

export interface TicketPayload {
  v: 1;
  kid: string;
  codeId: number;
  fp: string;
  tier: TicketTier;
  iat: number;
  exp: number;
}

export interface SignTicketInput {
  codeId: number;
  fingerprint: string;
  tier: TicketTier;
  /** 激活码到期时间（ms），票据 exp 不会越过它 */
  expiresAt: number;
}

const TICKET_PREFIX = 'v1';

let signingKey: crypto.KeyObject | null = null;

/** 指纹绑定值：sha256(指纹) 的前 16 位 hex，与客户端算法一致 */
function fingerprintHash(fingerprint: string): string {
  return crypto.createHash('sha256').update(fingerprint, 'utf8').digest('hex').slice(0, 16);
}

/**
 * 环境变量里的私钥可以是 PEM 本身，也可以是 PEM 的 base64 单行编码。
 * 统一还原成 PEM 文本后再交给 node:crypto 解析。
 */
function toPemText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('-----BEGIN')) return trimmed;
  return Buffer.from(trimmed, 'base64').toString('utf8').trim();
}

/**
 * 初始化票据签名私钥。启动时调用一次。
 * - 未配置（override 与 env/CONFIG 均为空）：只打印警告，isEnabled() 保持 false，老客户端不受影响；
 * - 已配置但无法解析（或不是 Ed25519）：抛出 Error，由调用方 fail-fast。
 * `privateKeyOverride` 仅供测试注入，避免测试受 CONFIG 在模块导入时求值的影响。
 */
export function initSigningKey(privateKeyOverride?: string): void {
  signingKey = null;
  const raw = privateKeyOverride ?? process.env.LICENSE_TICKET_PRIVATE_KEY ?? CONFIG.LICENSE_TICKET_PRIVATE_KEY;

  if (!raw || !raw.trim()) {
    console.warn(
      '[TicketService] LICENSE_TICKET_PRIVATE_KEY 未配置，票据签发已禁用（激活/心跳仍可用，但客户端拿不到签名票据）'
    );
    return;
  }

  try {
    const pem = toPemText(raw);
    if (!pem.includes('-----BEGIN')) {
      throw new Error('既不是 PEM，也不是 base64 编码的 PEM');
    }
    const key = crypto.createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') {
      throw new Error(`密钥类型为 ${key.asymmetricKeyType}，需要 ed25519`);
    }
    signingKey = key;
  } catch (e) {
    throw new Error(`LICENSE_TICKET_PRIVATE_KEY 解析失败: ${(e as Error).message}`);
  }
}

export function isEnabled(): boolean {
  return signingKey !== null;
}

/** 当前签名密钥 id（用于日志与签发；空值回退 k1）。 */
export function getCurrentKid(): string {
  return CONFIG.LICENSE_TICKET_KID || 'k1';
}

/**
 * 签发票据：`v1.<base64url(payloadJson)>.<base64url(sig)>`，签名对象为 base64url payload 字符串本身。
 * 未启用签名时返回 null（调用方按 ticketUnavailable 处理）。
 */
export function signTicket(
  input: SignTicketInput,
  now: number = Date.now()
): { ticket: string; exp: number } | null {
  if (!signingKey) return null;

  // 不得越过激活码到期时间，否则会多出最多一个 TTL 的免费尾巴
  const exp = Math.min(now + CONFIG.LICENSE_TICKET_TTL_HOURS * 3600_000, input.expiresAt);

  const payload: TicketPayload = {
    v: 1,
    kid: getCurrentKid(),
    codeId: input.codeId,
    fp: fingerprintHash(input.fingerprint),
    tier: input.tier,
    iat: now,
    exp,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), signingKey).toString('base64url');

  return { ticket: `${TICKET_PREFIX}.${payloadB64}.${sig}`, exp };
}

/**
 * 用给定公钥验签并返回载荷。仅测试/排查用；客户端使用自己的 verifyTicket，
 * 两者不共享代码，避免把"服务端信任"混进客户端判据。
 */
export function verifyTicketWithKey(ticket: string, publicKeyPem: string): TicketPayload | null {
  if (typeof ticket !== 'string' || typeof publicKeyPem !== 'string') return null;

  const parts = ticket.split('.');
  if (parts.length !== 3 || parts[0] !== TICKET_PREFIX) return null;

  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  let valid = false;
  try {
    valid = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      publicKeyPem,
      Buffer.from(sigB64, 'base64url')
    );
  } catch {
    return null;
  }
  if (!valid) return null;

  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.kid !== 'string' ||
    typeof payload.codeId !== 'number' ||
    typeof payload.fp !== 'string' ||
    (payload.tier !== 'basic' && payload.tier !== 'pro') ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number'
  ) {
    return null;
  }

  return payload as TicketPayload;
}
