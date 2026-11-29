import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-ticket-'));
process.env.DB_PATH = path.join(tempDir, 'auth.db');

import { buildTicketFields } from './auth';
import { getDb, closeDb } from '../services/AuthDatabase';
import { initSigningKey, verifyTicketWithKey } from '../services/TicketService';
import { generateCodes, useCode, processInviteCode } from '../services/ActivationCodeService';
import { generateToken, verifyAndHeartbeat } from '../services/HeartbeatService';

const DAY = 86400000;
const TTL_MS = 168 * 3600_000;

// 测试专用密钥对：注入 base64 单行 PEM，与线上 LICENSE_TICKET_PRIVATE_KEY 形式一致。
const KEYPAIR = crypto.generateKeyPairSync('ed25519');
const PUBLIC_PEM = KEYPAIR.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIVATE_PEM_B64 = Buffer.from(
  KEYPAIR.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  'utf8'
).toString('base64');

function fpHash(fingerprint: string): string {
  return crypto.createHash('sha256').update(fingerprint, 'utf8').digest('hex').slice(0, 16);
}

interface CodeRow {
  id: number;
  expires_at: number;
  tier: string;
  type?: string;
}

function readCodeRow(code: string): CodeRow {
  return getDb()
    .prepare('SELECT id, expires_at, tier, type FROM activation_codes WHERE code = ?')
    .get(code) as CodeRow;
}

/** 激活一枚新码并把过期时间设在 days 天后，返回激活码行。 */
function activeCode(fingerprint: string, days: number, tier: 'basic' | 'pro' = 'basic'): CodeRow {
  const [code] = generateCodes(1, days, tier);
  const r = useCode(code.code, fingerprint);
  expect(r.success).toBe(true);
  return readCodeRow(code.code);
}

/** 关闭签发（模拟未配置私钥），执行完恢复由 beforeEach 负责。 */
function disableSigning(): void {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    delete process.env.LICENSE_TICKET_PRIVATE_KEY;
    initSigningKey();
  } finally {
    warn.mockRestore();
  }
}

beforeEach(() => {
  initSigningKey(PRIVATE_PEM_B64);
});

afterAll(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('activate 成功且签发启用 → 返回 ticket 与 ticketExpiresAt', () => {
  const fp = 'activate-dev-1';
  const row = activeCode(fp, 30, 'pro');
  const now = Date.now();

  const fields = buildTicketFields(fp, row, now);

  expect(fields.ticketUnavailable).toBeUndefined();
  expect(typeof fields.ticket).toBe('string');
  // 30 天剩余远大于 7 天 TTL，故 exp = now + TTL
  expect(fields.ticketExpiresAt).toBe(now + TTL_MS);

  const payload = verifyTicketWithKey(fields.ticket!, PUBLIC_PEM);
  expect(payload).not.toBeNull();
  expect(payload!.codeId).toBe(row.id);
  expect(payload!.tier).toBe('pro');
  expect(payload!.fp).toBe(fpHash(fp));
  expect(payload!.exp).toBe(fields.ticketExpiresAt);
});

test('带 inviteCode 激活 → 票据 exp 等于事务后延长过的 expires_at（多 3 天）', () => {
  const inviterFp = 'inviter-dev-1';
  activeCode(inviterFp, 30, 'basic'); // useCode 会自动为邀请人生成邀请码

  const invite = getDb()
    .prepare("SELECT code FROM activation_codes WHERE type = 'invite' AND created_by = ?")
    .get(inviterFp) as { code: string };
  expect(invite?.code).toBeTruthy();

  const inviteeFp = 'invitee-dev-1';
  const [inviteeCode] = generateCodes(1, 3, 'basic');
  const before = Date.now();
  expect(useCode(inviteeCode.code, inviteeFp).success).toBe(true);
  expect(processInviteCode(invite.code, inviteeFp).success).toBe(true);
  const after = Date.now();

  // 路由在 processInviteCode 之后重新 SELECT，才能拿到 +3 天的到期时间
  const row = readCodeRow(inviteeCode.code);
  expect(row.expires_at).toBeGreaterThanOrEqual(before + 6 * DAY - 5000);
  expect(row.expires_at).toBeLessThanOrEqual(after + 6 * DAY + 5000);

  // 6 天 < 7 天 TTL，票据 exp 应被钳到延长后的 expires_at，而不是 now + TTL
  const fields = buildTicketFields(inviteeFp, row);
  expect(fields.ticketUnavailable).toBeUndefined();
  expect(fields.ticketExpiresAt).toBe(row.expires_at);

  const payload = verifyTicketWithKey(fields.ticket!, PUBLIC_PEM);
  expect(payload!.exp).toBe(row.expires_at);
});

test('签发未启用 → success 仍为 true，带 ticketUnavailable: true，无 ticket', () => {
  const fp = 'disabled-dev-1';
  const [code] = generateCodes(1, 30, 'basic');
  const activated = useCode(code.code, fp);
  expect(activated.success).toBe(true);

  disableSigning();
  expect(buildTicketFields(fp, readCodeRow(code.code))).toEqual({ ticketUnavailable: true });
});

test('expires_at 非有限值（NULL/NaN）→ ticketUnavailable，不签发坏票据', () => {
  expect(buildTicketFields('fp-null', { id: 1, expires_at: null as unknown as number })).toEqual({
    ticketUnavailable: true,
  });
  expect(buildTicketFields('fp-nan', { id: 1, expires_at: NaN })).toEqual({ ticketUnavailable: true });
});

test('heartbeat 成功 → 返回 ticket；未启用 → ticketUnavailable', () => {
  const fp = 'hb-dev-1';
  const code = activeCode(fp, 30, 'basic');
  const token = generateToken(code.id);
  const now = Date.now();

  const result = verifyAndHeartbeat(token, fp, '127.0.0.1', {
    clientVersion: '1.3.8',
    ticketState: 'ok',
  });

  expect(result.success).toBe(true);
  expect(result.codeId).toBe(code.id);
  expect(result.expiresAt).toBeGreaterThan(now);
  expect(result.tier).toBe('basic');

  const fields = buildTicketFields(fp, {
    id: result.codeId!,
    expires_at: result.expiresAt!,
    tier: result.tier,
  });
  expect(fields.ticketUnavailable).toBeUndefined();
  const payload = verifyTicketWithKey(fields.ticket!, PUBLIC_PEM);
  expect(payload!.codeId).toBe(code.id);
  expect(payload!.tier).toBe('basic');
  expect(payload!.exp).toBe(fields.ticketExpiresAt);

  disableSigning();
  expect(
    buildTicketFields(fp, { id: result.codeId!, expires_at: result.expiresAt!, tier: result.tier })
  ).toEqual({ ticketUnavailable: true });
});

test('heartbeat 请求带 clientVersion/ticketState → heartbeat_logs 对应列落值（老客户端为 NULL/unknown），响应不变', () => {
  const fp = 'hb-log-dev-1';
  const code = activeCode(fp, 30, 'basic');
  const token = generateToken(code.id);

  const fresh = verifyAndHeartbeat(token, fp, '1.2.3.4', { clientVersion: '1.3.8', ticketState: 'ok' });
  const legacy = verifyAndHeartbeat(token, fp, '1.2.3.5'); // 老客户端不带这两个字段

  const rows = getDb()
    .prepare(
      'SELECT client_version, ticket_state, ip_address FROM heartbeat_logs WHERE activation_code_id = ? ORDER BY id'
    )
    .all(code.id) as Array<{ client_version: string | null; ticket_state: string | null; ip_address: string }>;

  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ client_version: '1.3.8', ticket_state: 'ok', ip_address: '1.2.3.4' });
  expect(rows[1]).toMatchObject({ client_version: 'unknown', ticket_state: 'unknown' });

  // 指标字段只落库，不进响应（不改变既有响应契约）
  expect(fresh).not.toHaveProperty('clientVersion');
  expect(fresh).not.toHaveProperty('ticketState');
  expect(legacy).not.toHaveProperty('clientVersion');
  expect(legacy).not.toHaveProperty('ticketState');
});
