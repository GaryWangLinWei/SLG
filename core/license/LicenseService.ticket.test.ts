import crypto from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';

// 用临时 HOME 隔离 ~/.slg-automation，避免污染真实许可证。
// 仅重定向 homedir()，其余 os 能力（platform/hostname/cpus/userInfo）保持真实，
// 保证 DeviceFingerprint 在 saveLicense/loadLicense 之间稳定一致。
// 用 function 声明而非 const：jest.mock 会被提升到文件顶部，函数声明也随之可用。
function mockOsFactory() {
  const actual = jest.requireActual('os') as typeof import('node:os');
  const nfs = require('node:fs') as typeof import('node:fs');
  const npath = require('node:path') as typeof import('node:path');
  const g = globalThis as any;
  if (!g.__SLG_TEST_HOME__) {
    g.__SLG_TEST_HOME__ = nfs.mkdtempSync(npath.join(actual.tmpdir(), 'slg-license-ticket-home-'));
  }
  return { ...actual, default: actual, homedir: () => g.__SLG_TEST_HOME__ };
}
jest.mock('os', mockOsFactory);

// 用测试自造的 Ed25519 密钥对替换真实公钥表（占位 PEM 在 Task 7 前无法验签）。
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
    ],
  };
});

import { licenseService, LEGACY_LICENSE_ALLOWED_UNTIL } from './LicenseService';
import { generateFingerprint } from './DeviceFingerprint';
import { saveLicense } from './LicenseStorage';
import {
  __setTicketPathForTesting,
  clearTicket,
  fingerprintHash,
  readTicket,
  writeTicket,
} from './ticket';
import * as ticketModule from './ticket';

const testKeys = (globalThis as any).__SLG_TICKET_TEST_KEYS__ as {
  publicKey: crypto.KeyObject;
  privateKey: crypto.KeyObject;
};

const DAY = 86400000;
const HOME = (globalThis as any).__SLG_TEST_HOME__ as string;
const CONFIG_DIR = join(HOME, '.slg-automation');
const LICENSE_FILE = join(CONFIG_DIR, 'license.json');
const TICKET_FILE = join(CONFIG_DIR, 'ticket.json');

// ticket.ts 的默认路径基于真实 home（未 mock node:os），这里显式改到临时目录。
__setTicketPathForTesting(TICKET_FILE);

let FP = '';
let FP_HASH = '';

beforeAll(async () => {
  FP = await generateFingerprint();
  FP_HASH = fingerprintHash(FP);
});

afterAll(() => {
  try {
    fs.rmSync(HOME, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

beforeEach(() => {
  // 还原上个用例可能创建的 Date.now/heartbeat spy
  jest.restoreAllMocks();
  try { fs.rmSync(LICENSE_FILE, { force: true }); } catch { /* ignore */ }
  try { fs.rmSync(TICKET_FILE, { force: true }); } catch { /* ignore */ }
});

function makeStored(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    token: 'test-token',
    expiresAt: now + 30 * DAY,
    fingerprint: FP,
    activatedAt: now - 10 * DAY,
    lastHeartbeatAt: now - 3600_000,
    tier: 'basic' as 'basic' | 'pro',
    serverNowAt: now - 3600_000,
    serverNowLocalAt: now - 3600_000,
    lastVerifiedAt: now - 3600_000,
    ...overrides,
  };
}

interface TicketFields {
  tier: 'basic' | 'pro';
  exp: number;
  fp?: string;
  kid?: string;
}

/** 按服务端格式签发测试票据：v1.<base64url(payload)>.<base64url(sig(payloadB64))> */
function makeSignedTicket(fields: TicketFields): { ticket: string; exp: number; kid: string } {
  const now = Date.now();
  const payload = {
    v: 1,
    kid: fields.kid ?? 'k1',
    codeId: 7,
    fp: fields.fp ?? FP_HASH,
    tier: fields.tier,
    iat: now - 3600_000,
    exp: fields.exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .sign(null, Buffer.from(payloadB64, 'utf8'), testKeys.privateKey)
    .toString('base64url');
  return { ticket: `v1.${payloadB64}.${sig}`, exp: payload.exp, kid: payload.kid };
}

function storeTicket(tier: 'basic' | 'pro', exp: number, fp?: string) {
  const t = makeSignedTicket({ tier, exp, fp });
  writeTicket(t.ticket, t.exp, t.kid);
}

describe('getStatus / getStatusSync 票据三态（离线）', () => {
  test('只有 ticket.json、没有 license.json → activated:false（票据不能单独放行）', async () => {
    storeTicket('pro', Date.now() + DAY);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(false);
    expect(status.isExpired).toBe(true);
    // 票据被忽略而非删除（激活凭据以 license.json 为准）
    expect(readTicket()).not.toBeNull();
  });

  test('license 存在但记录指纹与当前不符 → 保留 fingerprintMismatch:true + storedFingerprint', async () => {
    await saveLicense(makeStored({ fingerprint: 'some-other-device-fingerprint' }) as any);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(false);
    expect(status.fingerprintMismatch).toBe(true);
    expect(status.storedFingerprint).toBe('some-other-device-fingerprint');
  });

  test('有效票据 → activated:true，tier 取票据（即使本地 JSON 写的是 basic）', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);
    storeTicket('pro', Date.now() + DAY);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(true);
    expect(status.isExpired).toBe(false);
    expect(status.isOffline).toBe(false);
    expect(status.tier).toBe('pro');
    // 票据分支不返回旧格式的 12h 宽限展示字段
    expect(status.graceRemainingMinutes).toBeUndefined();
  });

  test('票据过期 → activated:true + isOffline:true（不是未激活），tier 仍取票据', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);
    storeTicket('pro', Date.now() - 3600_000);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(true);
    expect(status.isOffline).toBe(true);
    expect(status.tier).toBe('pro');
    expect(status.graceRemainingMinutes).toBeUndefined();
  });

  test('无票据且在允许期内 → 走旧逻辑，tier 取本地', async () => {
    await saveLicense(makeStored({ tier: 'pro' }) as any);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(true);
    expect(status.isExpired).toBe(false);
    expect(status.tier).toBe('pro');
  });

  test('无票据且超过截止日 → activated:false + isExpired:true + authServiceUnavailable:true', async () => {
    const now = Date.now();
    // 墙钟仍在允许期内，但服务端可信时间（serverNowAt 锚点）已过截止日：
    // 验证截止日判定用的是 trustedNow，而非可被回拨的 Date.now()。
    await saveLicense(
      makeStored({
        serverNowAt: LEGACY_LICENSE_ALLOWED_UNTIL + DAY,
        serverNowLocalAt: now,
        lastVerifiedAt: now,
      }) as any
    );
    // 可信时间越过墙钟会同时触发时钟回拨自愈心跳，这里拦截以避免真实网络请求
    jest.spyOn(licenseService, 'heartbeat').mockResolvedValue({ success: false, isOffline: true } as any);

    const status = await licenseService.getStatus();

    expect(status.activated).toBe(false);
    expect(status.isExpired).toBe(true);
    expect(status.authServiceUnavailable).toBe(true);
  });

  test('deactivate() 后 ticket.json 被删除且 status 立即未激活', async () => {
    await saveLicense(makeStored() as any);
    storeTicket('pro', Date.now() + DAY);
    expect(readTicket()).not.toBeNull();

    await licenseService.deactivate();

    expect(readTicket()).toBeNull();
    expect(fs.existsSync(TICKET_FILE)).toBe(false);

    const status = await licenseService.getStatus();
    expect(status.activated).toBe(false);
  });

  test('坏票据文件 → 被删除并按无票据处理，不误删 license.json', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);

    // 截断/损坏 JSON
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(TICKET_FILE, '{ not valid json', 'utf8');

    const status = await licenseService.getStatus();

    expect(fs.existsSync(TICKET_FILE)).toBe(false);
    expect(fs.existsSync(LICENSE_FILE)).toBe(true);
    expect(status.activated).toBe(true);
    expect(status.tier).toBe('basic');

    // 签名/指纹不匹配的票据同样删除，按无票据处理
    storeTicket('pro', Date.now() + DAY, fingerprintHash('another-device'));
    const status2 = await licenseService.getStatus();
    expect(fs.existsSync(TICKET_FILE)).toBe(false);
    expect(status2.activated).toBe(true);
    expect(status2.tier).toBe('basic');
  });

  test('getStatusSync()：有效票据返回票据 tier（本地写 basic 也返回 pro）；无票据且在允许期内返回本地 tier', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);
    storeTicket('pro', Date.now() + DAY);

    const sync = licenseService.getStatusSync();
    expect(sync).toEqual({ activated: true, isExpired: false, isOffline: false, tier: 'pro' });

    clearTicket();
    await saveLicense(makeStored({ tier: 'pro' }) as any);

    const syncNoTicket = licenseService.getStatusSync();
    expect(syncNoTicket.activated).toBe(true);
    expect(syncNoTicket.tier).toBe('pro');
  });

  test('坏签名票据 → 被删除并按无票据处理', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);

    // 用另一把私钥签发（kid 仍是已知的 k1）→ 验签失败 bad_sig
    const foreign = crypto.generateKeyPairSync('ed25519');
    const now = Date.now();
    const payload = { v: 1, kid: 'k1', codeId: 7, fp: FP_HASH, tier: 'pro', iat: now, exp: now + DAY };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .sign(null, Buffer.from(payloadB64, 'utf8'), foreign.privateKey)
      .toString('base64url');
    writeTicket(`v1.${payloadB64}.${sig}`, payload.exp, 'k1');

    const status = await licenseService.getStatus();

    expect(fs.existsSync(TICKET_FILE)).toBe(false);
    expect(status.activated).toBe(true);
    expect(status.tier).toBe('basic');
  });

  test('未知 kid 票据 → 被删除并按无票据处理', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);

    const t = makeSignedTicket({ tier: 'pro', exp: Date.now() + DAY, kid: 'k9' });
    writeTicket(t.ticket, t.exp, 'k9');

    const status = await licenseService.getStatus();

    expect(fs.existsSync(TICKET_FILE)).toBe(false);
    expect(status.activated).toBe(true);
    expect(status.tier).toBe('basic');
  });

  test('getStatusSync()：票据过期 → activated:true + isOffline:true + 票据 tier', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);
    storeTicket('pro', Date.now() - 3600_000);

    const sync = licenseService.getStatusSync();

    expect(sync).toEqual({ activated: true, isExpired: false, isOffline: true, tier: 'pro' });
  });

  test('getStatusSync()：无票据且可信时间超过截止日 → activated:false + tier basic', async () => {
    const now = Date.now();
    // 墙钟仍在允许期内，但 serverNowAt 锚点已过截止日
    await saveLicense(
      makeStored({
        serverNowAt: LEGACY_LICENSE_ALLOWED_UNTIL + DAY,
        serverNowLocalAt: now,
        lastVerifiedAt: now,
      }) as any
    );

    const sync = licenseService.getStatusSync();

    expect(sync).toEqual({ activated: false, isExpired: true, isOffline: false, tier: 'basic' });
  });

  test('时钟回拨场景：evaluateLicense 返回 clockRollback 时状态按回拨处理', async () => {
    const now = Date.now();
    // 污染的锚点：serverNowAt 比 serverNowLocalAt 晚 30 天 → 二次偏差检测判 clockRollback
    await saveLicense(
      makeStored({
        serverNowAt: now - 3600_000,
        serverNowLocalAt: now - 30 * DAY,
        lastVerifiedAt: now - 30 * DAY,
        monoWallAt: now - 30 * DAY,
        monoAt: 0,
      }) as any
    );

    const heartbeatSpy = jest
      .spyOn(licenseService, 'heartbeat')
      .mockResolvedValue({ success: false, isOffline: true });

    const status = await licenseService.getStatus();

    expect(status.clockRollback).toBe(true);
    expect(status.isExpired).toBe(true);
    expect(heartbeatSpy).toHaveBeenCalledTimes(1);
  });

  test('无效票据删除前重读：两次读取之间被并发心跳改写 → 不删除新票据（TOCTOU）', async () => {
    await saveLicense(makeStored({ tier: 'basic' }) as any);

    // 磁盘上先放一份无效票据
    const invalid = { ticket: 'not-a-ticket', exp: 0, kid: 'k1' };
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(TICKET_FILE, JSON.stringify(invalid), 'utf8');

    // 第一次读取返回无效票据；删除前的重读返回并发心跳刚写入的新票据
    const fresh = makeSignedTicket({ tier: 'pro', exp: Date.now() + DAY });
    const spy = jest
      .spyOn(ticketModule, 'readTicket')
      .mockReturnValueOnce(invalid)
      .mockReturnValueOnce({ ticket: fresh.ticket, exp: fresh.exp, kid: fresh.kid });

    const status = await licenseService.getStatus();

    // 两次读取，且因为原始票据字符串已变化而没有删除文件
    expect(spy).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(TICKET_FILE)).toBe(true);
    expect(status.activated).toBe(true);
  });
});
