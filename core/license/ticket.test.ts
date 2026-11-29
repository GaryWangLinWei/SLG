import crypto from 'node:crypto';
import * as fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// 用测试自造的 Ed25519 密钥对替换真实公钥表（占位 PEM 在 Task 7 前无法验签）。
// 密钥在 mock 工厂内部生成并通过 globalThis 交给测试用例，避免依赖模块求值顺序。
jest.mock('./ticketKeys', () => {
  const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
  const pair = nodeCrypto.generateKeyPairSync('ed25519');
  (globalThis as any).__SLG_TICKET_TEST_KEYS__ = pair;
  return {
    TICKET_KEYS: [
      {
        kid: 'k1',
        publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }) as string,
      },
      // 用于验证"公钥不可解析时不抛错、返回 bad_sig"的防御分支
      { kid: 'kbad', publicKeyPem: 'PLACEHOLDER_INVALID_PEM' },
    ],
  };
});

import {
  TICKET_PATH,
  __setTicketPathForTesting,
  clearTicket,
  fingerprintHash,
  readTicket,
  verifyTicket,
  writeTicket,
} from './ticket';

const testKeys = (globalThis as any).__SLG_TICKET_TEST_KEYS__ as {
  publicKey: crypto.KeyObject;
  privateKey: crypto.KeyObject;
};

// 在 __setTicketPathForTesting 之前捕获模块默认值，用于校验 TICKET_PATH 的定义
const DEFAULT_TICKET_PATH = TICKET_PATH;

const FP = 'device-fingerprint-123';
const FP_HASH = fingerprintHash(FP);
const IAT = 1_700_000_000_000;
const EXP = IAT + 3_600_000;
const NOW = IAT + 1_000;

function basePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, kid: 'k1', codeId: 42, fp: FP_HASH, tier: 'pro', iat: IAT, exp: EXP, ...overrides };
}

function encodePayload(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/** 按服务端格式签发测试票据：v1.<base64url(payload)>.<base64url(sig(payloadB64))> */
function signPayload(payload: Record<string, unknown>): string {
  const payloadB64 = encodePayload(payload);
  const sig = crypto
    .sign(null, Buffer.from(payloadB64, 'utf8'), testKeys.privateKey)
    .toString('base64url');
  return `v1.${payloadB64}.${sig}`;
}

describe('票据验签与原子存储', () => {
  let tmpDir: string;
  let tmpTicketPath: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(join(tmpdir(), 'slg-ticket-test-'));
    tmpTicketPath = join(tmpDir, 'ticket.json');
    __setTicketPathForTesting(tmpTicketPath);
  });

  afterAll(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    clearTicket();
  });

  test('TICKET_PATH 指向 ~/.slg-automation/ticket.json', () => {
    expect(DEFAULT_TICKET_PATH).toBe(join(homedir(), '.slg-automation', 'ticket.json'));
    expect(TICKET_PATH).toBe(tmpTicketPath);
  });

  test('fingerprintHash 与 node:crypto 的 sha256 前 16 位一致', () => {
    const expected = crypto.createHash('sha256').update(FP, 'utf8').digest('hex').slice(0, 16);
    expect(fingerprintHash(FP)).toBe(expected);
    expect(FP_HASH).toHaveLength(16);
  });

  test('合法票据验签通过，返回 tier/exp', () => {
    const result = verifyTicket(signPayload(basePayload()), FP_HASH, NOW);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.tier).toBe('pro');
      expect(result.payload.exp).toBe(EXP);
      expect(result.payload.kid).toBe('k1');
      expect(result.payload.codeId).toBe(42);
      expect(result.payload.fp).toBe(FP_HASH);
    }
  });

  test('payload 被改一个字符 → bad_sig', () => {
    const original = basePayload();
    const originalB64 = encodePayload(original);
    // 用原始 payload 的签名，配上被篡改（tier: pro → basic）但仍合法 JSON 的 payload
    const sig = crypto
      .sign(null, Buffer.from(originalB64, 'utf8'), testKeys.privateKey)
      .toString('base64url');
    const tamperedB64 = encodePayload({ ...original, tier: 'basic' });
    const tampered = `v1.${tamperedB64}.${sig}`;

    expect(verifyTicket(tampered, FP_HASH, NOW)).toEqual({ ok: false, reason: 'bad_sig' });
  });

  test('未知 kid → unknown_kid；格式错 → bad_format', () => {
    expect(verifyTicket(signPayload(basePayload({ kid: 'k9' })), FP_HASH, NOW)).toEqual({
      ok: false,
      reason: 'unknown_kid',
    });

    for (const bad of ['', 'not-a-ticket', 'v2.abc.def', 'v1.onlytwo', 'v1..', 'v1.%%%.zzz']) {
      expect(verifyTicket(bad, FP_HASH, NOW)).toEqual({ ok: false, reason: 'bad_format' });
    }
    // 非字符串输入也不能抛错
    expect(verifyTicket(undefined as unknown as string, FP_HASH, NOW)).toEqual({
      ok: false,
      reason: 'bad_format',
    });
  });

  test('公钥不可解析 → bad_sig（不抛错）', () => {
    expect(verifyTicket(signPayload(basePayload({ kid: 'kbad' })), FP_HASH, NOW)).toEqual({
      ok: false,
      reason: 'bad_sig',
    });
  });

  test('fp 不匹配 → fp_mismatch', () => {
    const ticket = signPayload(basePayload({ fp: fingerprintHash('another-device') }));
    expect(verifyTicket(ticket, FP_HASH, NOW)).toEqual({ ok: false, reason: 'fp_mismatch' });
  });

  test('now > exp → expired', () => {
    const ticket = signPayload(basePayload());
    expect(verifyTicket(ticket, FP_HASH, EXP + 1)).toEqual({ ok: false, reason: 'expired' });
    // 未到期时仍有效
    expect(verifyTicket(ticket, FP_HASH, EXP - 1).ok).toBe(true);
  });

  test('writeTicket 后 readTicket 能读回；写入是原子替换（中途的 .tmp 不出现半写）', () => {
    const ticketA = signPayload(basePayload());
    writeTicket(ticketA, EXP, 'k1');
    expect(readTicket()).toEqual({ ticket: ticketA, exp: EXP, kid: 'k1' });

    // 模拟上一次写入中断留下的临时文件：它不应影响读取
    const leftoverTmp = `${tmpTicketPath}.tmp`;
    fs.writeFileSync(leftoverTmp, 'GARBAGE-HALF-WRITTEN', 'utf8');
    expect(readTicket()).toEqual({ ticket: ticketA, exp: EXP, kid: 'k1' });

    // 下一次写入走 tmp + rename，旧票据在完成前始终可读，完成后被整体替换
    const ticketB = signPayload(basePayload({ iat: IAT + 1 }));
    writeTicket(ticketB, EXP + 1, 'k1');
    expect(readTicket()).toEqual({ ticket: ticketB, exp: EXP + 1, kid: 'k1' });
    expect(fs.existsSync(leftoverTmp)).toBe(false);
  });

  test('票据文件缺失或损坏 → readTicket 返回 null 不抛错', () => {
    expect(readTicket()).toBeNull();

    fs.writeFileSync(tmpTicketPath, '{ not valid json', 'utf8');
    expect(readTicket()).toBeNull();

    fs.writeFileSync(tmpTicketPath, JSON.stringify({ ticket: 123, exp: 'x' }), 'utf8');
    expect(readTicket()).toBeNull();
  });

  test('clearTicket 后 readTicket 返回 null，且重复调用幂等', () => {
    writeTicket(signPayload(basePayload()), EXP, 'k1');
    expect(readTicket()).not.toBeNull();

    clearTicket();
    expect(readTicket()).toBeNull();
    expect(() => clearTicket()).not.toThrow();
  });
});
