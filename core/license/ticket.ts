import crypto from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { TICKET_KEYS } from './ticketKeys';

export type TicketTier = 'basic' | 'pro';

/**
 * 服务端签发的票据载荷。字段与服务端 `server-auth/services/TicketService.ts`
 * 的 TicketPayload 保持一致（无 snow 字段）。
 * `fp` 是 sha256(设备指纹) 的前 16 位 hex。
 */
export interface TicketPayload {
  v: 1;
  kid: string;
  codeId: number;
  fp: string;
  tier: TicketTier;
  iat: number;
  exp: number;
}

export type TicketVerifyReason =
  | 'bad_format'
  | 'unknown_kid'
  | 'bad_sig'
  | 'fp_mismatch'
  | 'expired';

export type TicketVerifyResult =
  | { ok: true; payload: TicketPayload }
  | { ok: false; reason: TicketVerifyReason };

/** 本地票据文件（ticket.json）的内容。 */
export interface StoredTicket {
  ticket: string;
  exp: number;
  kid: string;
}

const TICKET_PREFIX = 'v1';

/**
 * 票据文件路径：`~/.slg-automation/ticket.json`。
 * 测试通过 `__setTicketPathForTesting` 指向临时目录，避免污染真实 home。
 */
export let TICKET_PATH = join(homedir(), '.slg-automation', 'ticket.json');

/** 仅测试用：把票据文件改指向临时路径（Task 4/5 测试复用）。 */
export function __setTicketPathForTesting(path: string): void {
  TICKET_PATH = path;
}

/** 指纹绑定值：sha256(fingerprint) 的前 16 位 hex，与服务端算法一致。 */
export function fingerprintHash(fingerprint: string): string {
  return crypto.createHash('sha256').update(fingerprint, 'utf8').digest('hex').slice(0, 16);
}

/**
 * 校验票据。顺序：前缀/分段 → kid 命中 → Ed25519 验签 → 指纹绑定 → 过期。
 * 绝不抛错：任何格式错误/公钥不可解析都返回 `{ ok: false, reason }`。
 * `exp` 只与调用方传入的 `now` 比较，不读取任何时钟。
 */
export function verifyTicket(
  ticket: string,
  fpHash: string,
  now: number
): TicketVerifyResult {
  if (typeof ticket !== 'string') return { ok: false, reason: 'bad_format' };

  const parts = ticket.split('.');
  if (parts.length !== 3 || parts[0] !== TICKET_PREFIX) {
    return { ok: false, reason: 'bad_format' };
  }
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { ok: false, reason: 'bad_format' };

  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'bad_format' };
  }
  if (!payload || typeof payload.kid !== 'string') {
    return { ok: false, reason: 'bad_format' };
  }

  const key = TICKET_KEYS.find((k) => k.kid === payload.kid);
  if (!key) return { ok: false, reason: 'unknown_kid' };

  let valid = false;
  try {
    valid = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      key.publicKeyPem,
      Buffer.from(sigB64, 'base64url')
    );
  } catch {
    return { ok: false, reason: 'bad_sig' };
  }
  if (!valid) return { ok: false, reason: 'bad_sig' };

  // 签名已通过，载荷仍做结构校验（防御服务端 bug / 未来格式漂移）
  if (
    payload.v !== 1 ||
    typeof payload.codeId !== 'number' ||
    typeof payload.fp !== 'string' ||
    (payload.tier !== 'basic' && payload.tier !== 'pro') ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number'
  ) {
    return { ok: false, reason: 'bad_format' };
  }

  if (payload.fp !== fpHash) return { ok: false, reason: 'fp_mismatch' };
  if (payload.exp <= now) return { ok: false, reason: 'expired' };

  return { ok: true, payload: payload as TicketPayload };
}

/** 读取本地票据；文件缺失/损坏/结构不合法时返回 null，不抛错。 */
export function readTicket(): StoredTicket | null {
  try {
    if (!existsSync(TICKET_PATH)) return null;
    const raw = JSON.parse(readFileSync(TICKET_PATH, 'utf8'));
    if (
      !raw ||
      typeof raw.ticket !== 'string' ||
      typeof raw.exp !== 'number' ||
      typeof raw.kid !== 'string'
    ) {
      return null;
    }
    return { ticket: raw.ticket, exp: raw.exp, kid: raw.kid };
  } catch {
    return null;
  }
}

/**
 * 写入本地票据。先写 `<path>.tmp` 再 `renameSync` 覆盖，
 * 保证任何时刻 ticket.json 要么是旧内容、要么是完整的新内容。
 */
export function writeTicket(ticket: string, exp: number, kid: string): void {
  const data: StoredTicket = { ticket, exp, kid };
  mkdirSync(dirname(TICKET_PATH), { recursive: true });
  const tmpPath = `${TICKET_PATH}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
  renameSync(tmpPath, TICKET_PATH);
}

/** 删除本地票据；文件不存在时静默返回（幂等）。 */
export function clearTicket(): void {
  try {
    unlinkSync(TICKET_PATH);
  } catch {
    /* 不存在即视为已清理 */
  }
}
