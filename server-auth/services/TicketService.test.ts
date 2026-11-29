import crypto from 'node:crypto';
import { initSigningKey, isEnabled, signTicket, verifyTicketWithKey } from './TicketService';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

// 测试专用密钥对：通过 base64 单行 PEM 注入，模拟线上 LICENSE_TICKET_PRIVATE_KEY 的形式。
const KEYPAIR = crypto.generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEYPAIR.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_PEM = KEYPAIR.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIVATE_PEM_BASE64 = Buffer.from(PRIVATE_PEM, 'utf8').toString('base64');

const TTL_MS = 168 * 3600_000;

beforeEach(() => {
  process.env.LICENSE_TICKET_PRIVATE_KEY = PRIVATE_PEM_BASE64;
  initSigningKey(PRIVATE_PEM_BASE64);
});

test('签/验往返且 fp 为指纹 hash 前 16 位', () => {
  const now = 1_700_000_000_000;
  // expiresAt 远晚于 now + TTL，因此 exp 取 now + TTL
  const r = signTicket(
    { codeId: 7, fingerprint: 'dev-fp', tier: 'pro', expiresAt: Date.now() + 86400_000 },
    now
  );

  expect(r).not.toBeNull();
  expect(r!.exp).toBe(now + TTL_MS);
  expect(r!.ticket.startsWith('v1.')).toBe(true);

  const p = verifyTicketWithKey(r!.ticket, PUBLIC_PEM);
  expect(p).not.toBeNull();
  expect(p!.codeId).toBe(7);
  expect(p!.tier).toBe('pro');
  expect(p!.kid).toBe('k1');
  expect(p!.iat).toBe(now);
  expect(p!.exp).toBe(now + TTL_MS);
  expect(p!.fp).toBe(sha256Hex('dev-fp').slice(0, 16));
});

test('篡改 payload 任一段 → 验签失败', () => {
  const r = signTicket(
    { codeId: 9, fingerprint: 'dev-fp', tier: 'basic', expiresAt: Date.now() + 86400_000 },
    1_700_000_000_000
  )!;

  const [prefix, payload, sig] = r.ticket.split('.');
  // 只改 payload 段最后一个字符：签名覆盖的是 payload 字符串本身，任何改动都应导致验签失败
  const lastChar = payload.slice(-1);
  const flippedPayload = payload.slice(0, -1) + (lastChar === 'A' ? 'B' : 'A');

  expect(verifyTicketWithKey(`${prefix}.${flippedPayload}.${sig}`, PUBLIC_PEM)).toBeNull();
  expect(verifyTicketWithKey(`${prefix}.${payload}.${sig}`, PUBLIC_PEM)).not.toBeNull();
});

test('exp 被钳到激活码到期时间', () => {
  const now = 1_700_000_000_000;
  const expiresAt = now + 2 * 3600_000; // 2 小时，远小于 168 小时 TTL

  const r = signTicket({ codeId: 3, fingerprint: 'fp-x', tier: 'basic', expiresAt }, now)!;

  expect(r.exp).toBe(expiresAt);
  expect(verifyTicketWithKey(r.ticket, PUBLIC_PEM)!.exp).toBe(expiresAt);
});

test('未配置私钥 → isEnabled=false, signTicket 返回 null', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    delete process.env.LICENSE_TICKET_PRIVATE_KEY;
    initSigningKey();

    expect(isEnabled()).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('LICENSE_TICKET_PRIVATE_KEY 未配置'));
    expect(
      signTicket({ codeId: 1, fingerprint: 'fp', tier: 'basic', expiresAt: Date.now() + 86400_000 })
    ).toBeNull();
  } finally {
    warn.mockRestore();
  }
});

test('配置了但解析失败 → initSigningKey 抛错', () => {
  expect(() => initSigningKey('not-a-valid-private-key')).toThrow(/LICENSE_TICKET_PRIVATE_KEY 解析失败/);
});
