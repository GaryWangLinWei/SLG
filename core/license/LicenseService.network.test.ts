import crypto from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 用临时 HOME 隔离 ~/.slg-automation：init() 会清理历史明文指纹文件，
// 不能碰开发者真实 home。函数声明配合 jest.mock 提升。
function mockOsFactory() {
  const actual = jest.requireActual('os') as typeof import('node:os');
  const nfs = require('node:fs') as typeof import('node:fs');
  const npath = require('node:path') as typeof import('node:path');
  const g = globalThis as any;
  if (!g.__SLG_NET_TEST_HOME__) {
    g.__SLG_NET_TEST_HOME__ = nfs.mkdtempSync(npath.join(actual.tmpdir(), 'slg-license-net-home-'));
  }
  return { ...actual, default: actual, homedir: () => g.__SLG_NET_TEST_HOME__ };
}
jest.mock('os', mockOsFactory);

// 用测试自造的 Ed25519 密钥对替换真实公钥表（占位 PEM 在 Task 7 前无法验签）。
jest.mock('./ticketKeys', () => {
  const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
  const pair = nodeCrypto.generateKeyPairSync('ed25519');
  (globalThis as any).__SLG_NET_TEST_KEYS__ = pair;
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
import * as storage from './LicenseStorage';
import * as device from './DeviceFingerprint';
import { APP_VERSION } from '../version';
import {
  __setTicketPathForTesting,
  clearTicket,
  fingerprintHash,
  readTicket,
  writeTicket,
} from './ticket';

const testKeys = (globalThis as any).__SLG_NET_TEST_KEYS__ as {
  publicKey: crypto.KeyObject;
  privateKey: crypto.KeyObject;
};

const DAY = 86400000;
const FP = 'net-test-fingerprint';
const FP_HASH = fingerprintHash(FP);

const PRIMARY = process.env.AUTH_SERVER_URL || 'https://slgbot.com/authsvc';
const FALLBACK = 'http://106.15.11.158:3456';

const ticketDir = fs.mkdtempSync(join(tmpdir(), 'slg-license-net-ticket-'));
const TICKET_FILE = join(ticketDir, 'ticket.json');
__setTicketPathForTesting(TICKET_FILE);

afterAll(() => {
  try { fs.rmSync(ticketDir, { recursive: true, force: true }); } catch { /* ignore */ }
  const home = (globalThis as any).__SLG_NET_TEST_HOME__ as string | undefined;
  if (home) {
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* ignore */ }
  }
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

function makeSignedTicket(fields: { tier: 'basic' | 'pro'; exp: number; fp?: string; kid?: string }) {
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

function storeValidTicket(tier: 'basic' | 'pro' = 'pro', exp = Date.now() + 5 * DAY) {
  const t = makeSignedTicket({ tier, exp });
  writeTicket(t.ticket, t.exp, t.kid);
  return t;
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as any;
}

function nonJsonResponse(status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => { throw new SyntaxError('Unexpected token < in JSON'); },
  } as any;
}

let fetchSpy: jest.SpyInstance;
let saveSpy: jest.SpyInstance;
let clearSpy: jest.SpyInstance;
let loadSpy: jest.SpyInstance;
let loadSyncSpy: jest.SpyInstance;

beforeEach(() => {
  jest.restoreAllMocks();
  try { fs.rmSync(TICKET_FILE, { force: true }); } catch { /* ignore */ }

  // LicenseService 是单例：清掉上个用例可能留下的运行期标记（needsReactivation / serverRejectedExpired）
  const svc = licenseService as any;
  svc.needsReactivation = false;
  svc.serverRejectedExpired = false;

  loadSpy = jest.spyOn(storage, 'loadLicense').mockResolvedValue(makeStored() as any);
  loadSyncSpy = jest.spyOn(storage, 'loadLicenseSync').mockReturnValue(makeStored() as any);
  saveSpy = jest.spyOn(storage, 'saveLicense').mockResolvedValue(undefined as any);
  // 按 Task 4 的契约，clearLicense() 同时删除 ticket.json；测试里委托真实清理行为
  clearSpy = jest.spyOn(storage, 'clearLicense').mockImplementation(async () => { clearTicket(); });
  jest.spyOn(device, 'verifyFingerprint').mockResolvedValue(true);
  jest.spyOn(device, 'verifyFingerprintSync').mockReturnValue(true);
  fetchSpy = jest.spyOn(global, 'fetch');
});

afterEach(() => {
  licenseService.stopHeartbeatInterval();
  jest.restoreAllMocks();
});

describe('activate 换票', () => {
  test('activate 成功带 ticket → 写 license 与 ticket；旧票据在写 license 前被替换', async () => {
    const oldTicket = storeValidTicket('pro');
    const newTicket = makeSignedTicket({ tier: 'basic', exp: Date.now() + 7 * DAY });
    const expiresAt = Date.now() + 30 * DAY;
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true,
      token: 'new-token',
      expiresAt,
      serverNow: Date.now(),
      tier: 'basic',
      ticket: newTicket.ticket,
      ticketExpiresAt: newTicket.exp,
    }));

    const ticketsSeenAtSave: Array<{ ticket: string } | null> = [];
    saveSpy.mockImplementation(async () => { ticketsSeenAtSave.push(readTicket()); });

    const result = await licenseService.activate('CODE-OK');

    expect(result.success).toBe(true);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0][0].token).toBe('new-token');
    expect(readTicket()?.ticket).toBe(newTicket.ticket);
    // 关键：旧 pro 票据在写 license 之前就已被替换，不存在“旧票据 + 新 license”窗口
    expect(ticketsSeenAtSave[0]?.ticket).toBe(newTicket.ticket);
    expect(ticketsSeenAtSave[0]?.ticket).not.toBe(oldTicket.ticket);
  });

  test('activate 请求失败（网络/400/401）→ 旧票据与 license 均未被删除', async () => {
    const oldTicket = storeValidTicket('pro');

    // 网络错误：主地址与回退地址都失败
    fetchSpy.mockRejectedValue(new Error('ECONNREFUSED'));
    let result = await licenseService.activate('CODE-NET');
    expect(result.success).toBe(false);
    expect(readTicket()?.ticket).toBe(oldTicket.ticket);

    // 400 / 401：服务端明确拒绝，不回退、不动本地票据
    for (const status of [400, 401]) {
      fetchSpy.mockReset();
      fetchSpy.mockResolvedValue(jsonResponse(status, { success: false, error: 'bad code' }));
      result = await licenseService.activate('CODE-BAD');
      expect(result.success).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(readTicket()?.ticket).toBe(oldTicket.ticket);
    }

    expect(saveSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(fs.existsSync(TICKET_FILE)).toBe(true);
  });

  test('activate 返回 ticketUnavailable 且在截止日后 → 视为激活失败（不写 license）', async () => {
    const oldTicket = storeValidTicket('pro');
    const nowSpy = jest
      .spyOn(Date, 'now')
      .mockReturnValue(LEGACY_LICENSE_ALLOWED_UNTIL + DAY);

    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true,
      token: 'new-token',
      expiresAt: LEGACY_LICENSE_ALLOWED_UNTIL + 30 * DAY,
      serverNow: LEGACY_LICENSE_ALLOWED_UNTIL + DAY,
      tier: 'basic',
      ticketUnavailable: true,
    }));

    const failed = await licenseService.activate('CODE-NO-TICKET');
    expect(failed.success).toBe(false);
    expect(failed.error).toMatch(/授权服务暂不可用/);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(readTicket()?.ticket).toBe(oldTicket.ticket);

    // 过渡期内（截止日前）同样的响应仍按老语义激活成功
    nowSpy.mockRestore();
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true,
      token: 'new-token',
      expiresAt: Date.now() + 30 * DAY,
      serverNow: Date.now(),
      tier: 'basic',
      ticketUnavailable: true,
    }));
    const ok = await licenseService.activate('CODE-TRANSITION');
    expect(ok.success).toBe(true);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    // 响应没带 ticket → 旧票据不保留
    expect(readTicket()).toBeNull();
  });

  test('截止日判定用可信时间：本地墙钟被前拨越过截止日、服务端锚点仍在允许期 → 按过渡期成功', async () => {
    // 本地墙钟超前到截止日之后（模拟系统时间被前拨），但服务端锚点（可信时间）仍在截止日前
    const fakeWall = LEGACY_LICENSE_ALLOWED_UNTIL + 90 * DAY;
    const serverNow = LEGACY_LICENSE_ALLOWED_UNTIL - 10 * DAY;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fakeWall);

    const stored = makeStored({
      expiresAt: serverNow + 200 * DAY,
      activatedAt: serverNow - 10 * DAY,
      lastHeartbeatAt: serverNow - 3600_000,
      serverNowAt: serverNow,
      // 本地墙钟锚点与当前墙钟一致（冻结在前拨值），不触发回拨/篡改判定
      serverNowLocalAt: fakeWall,
      lastVerifiedAt: fakeWall,
    });
    loadSpy.mockResolvedValue(stored as any);

    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true,
      token: 'new-token',
      expiresAt: fakeWall + 30 * DAY,
      serverNow: fakeWall,
      tier: 'basic',
      ticketUnavailable: true,
    }));

    const result = await licenseService.activate('CODE-TRUSTED');

    // 可信时间 ≈ serverNow < 截止日 → 仍在过渡期，按老语义激活成功
    // （若用 Date.now()，fakeWall 已越过截止日会被误判为“授权服务不可用”）
    expect(result.success).toBe(true);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    nowSpy.mockRestore();
  });

  test('无许可证时截止日退回墙钟：墙钟已过截止日 + 无票据 → 激活失败', async () => {
    const fakeWall = LEGACY_LICENSE_ALLOWED_UNTIL + DAY;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fakeWall);
    loadSpy.mockResolvedValue(null);
    loadSyncSpy.mockReturnValue(null);

    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true,
      token: 'new-token',
      expiresAt: fakeWall + 30 * DAY,
      serverNow: fakeWall,
      tier: 'basic',
      ticketUnavailable: true,
    }));

    const result = await licenseService.activate('CODE-NO-LICENSE');

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/授权服务暂不可用/);
    expect(saveSpy).not.toHaveBeenCalled();

    nowSpy.mockRestore();
  });
});

describe('heartbeat 请求体与换票', () => {
  test('heartbeat 请求体包含 clientVersion 与 ticketState', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true, expiresAt: Date.now() + 30 * DAY, serverNow: Date.now(), tier: 'basic',
    }));
    const bodyOf = () => JSON.parse(fetchSpy.mock.calls[0][1].body as string);

    // 无票据
    await licenseService.heartbeat();
    expect(bodyOf().fingerprint).toBe(FP);
    expect(bodyOf().clientVersion).toBe(APP_VERSION);
    expect(bodyOf().ticketState).toBe('missing');

    // 有效票据
    storeValidTicket('pro');
    fetchSpy.mockClear();
    await licenseService.heartbeat();
    expect(bodyOf()).toMatchObject({ fingerprint: FP, clientVersion: APP_VERSION, ticketState: 'ok' });

    // 过期票据
    clearTicket();
    storeValidTicket('pro', Date.now() - 60_000);
    fetchSpy.mockClear();
    await licenseService.heartbeat();
    expect(bodyOf().ticketState).toBe('expired');

    // 损坏票据文件
    fs.writeFileSync(TICKET_FILE, '{ broken json', 'utf8');
    fetchSpy.mockClear();
    await licenseService.heartbeat();
    expect(bodyOf().ticketState).toBe('invalid');
  });

  test('响应里的 ticketExpiresAt 被伪造也不影响判定（以载荷 exp 为准）', async () => {
    // 伪造一：载荷仍有效，但响应 ticketExpiresAt 写成已过期 → 不得当成过期
    const futureExp = Date.now() + 7 * DAY;
    const good = makeSignedTicket({ tier: 'pro', exp: futureExp });
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true, expiresAt: Date.now() + 30 * DAY, serverNow: Date.now(), tier: 'pro',
      ticket: good.ticket,
      ticketExpiresAt: Date.now() - 30 * DAY,
    }));

    await licenseService.heartbeat();
    expect(readTicket()?.exp).toBe(futureExp);
    let status = await licenseService.getStatus();
    expect(status.activated).toBe(true);
    expect(status.isOffline).toBe(false);

    // 伪造二：载荷已过期，但响应 ticketExpiresAt 写得很长 → 仍按载荷判离线超限
    const expired = makeSignedTicket({ tier: 'pro', exp: Date.now() - 60_000 });
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true, expiresAt: Date.now() + 30 * DAY, serverNow: Date.now(), tier: 'pro',
      ticket: expired.ticket,
      ticketExpiresAt: Date.now() + 30 * DAY,
    }));

    await licenseService.heartbeat();
    expect(readTicket()?.exp).toBe(expired.exp);
    status = await licenseService.getStatus();
    expect(status.activated).toBe(true);
    expect(status.isOffline).toBe(true);
  });
});

describe('heartbeat 401 分支', () => {
  test('401「许可证已过期」且无票据 → 清除（无票据视同过期）', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(401, { success: false, error: '许可证已过期' }));

    const result = await licenseService.heartbeat();

    expect(result.success).toBe(false);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(readTicket()).toBeNull();
  });

  test('401「许可证已过期」且票据仍有效 → 保留到票据到期，并立即标 isExpired', async () => {
    const ticket = storeValidTicket('pro');
    fetchSpy.mockResolvedValue(jsonResponse(401, { success: false, error: '许可证已过期' }));

    const result = await licenseService.heartbeat();

    expect(result.success).toBe(false);
    expect(clearSpy).not.toHaveBeenCalled();
    expect(readTicket()?.ticket).toBe(ticket.ticket);

    const status = await licenseService.getStatus();
    expect(status.activated).toBe(true);
    expect(status.isExpired).toBe(true);
    expect(status.tier).toBe('pro');
  });

  test('401「无效的许可证」/「设备不匹配」→ 即使票据有效也立即清除（license + ticket）', async () => {
    for (const err of ['无效的许可证', '设备不匹配']) {
      storeValidTicket('pro');
      fetchSpy.mockReset();
      fetchSpy.mockResolvedValue(jsonResponse(401, { success: false, error: err }));

      const result = await licenseService.heartbeat();

      expect(result.success).toBe(false);
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(readTicket()).toBeNull();
      expect(fs.existsSync(TICKET_FILE)).toBe(false);
      clearSpy.mockClear();
    }
  });

  test('401「Token已过期」→ 不清除，返回 needsReactivation', async () => {
    const ticket = storeValidTicket('pro');
    fetchSpy.mockResolvedValue(jsonResponse(401, { success: false, error: 'Token已过期' }));

    const result = await licenseService.heartbeat();

    expect(result.success).toBe(false);
    expect(clearSpy).not.toHaveBeenCalled();
    expect(readTicket()?.ticket).toBe(ticket.ticket);

    const status = await licenseService.getStatus();
    expect(status.activated).toBe(true);
    expect(status.needsReactivation).toBe(true);
  });
});

describe('heartbeat 网络类失败保留本地状态', () => {
  test('网络错误/超时/5xx → 本地 license 与 ticket 都保留', async () => {
    const ticket = storeValidTicket('pro');

    fetchSpy.mockRejectedValue(new Error('ETIMEDOUT'));
    let result = await licenseService.heartbeat();
    expect(result.success).toBe(false);
    expect(result.isOffline).toBe(true);
    expect(clearSpy).not.toHaveBeenCalled();
    expect(readTicket()?.ticket).toBe(ticket.ticket);

    fetchSpy.mockReset();
    fetchSpy.mockResolvedValue(jsonResponse(500, { success: false, error: 'internal' }));
    result = await licenseService.heartbeat();
    expect(result.success).toBe(false);
    expect(clearSpy).not.toHaveBeenCalled();
    expect(readTicket()?.ticket).toBe(ticket.ticket);
    // 5xx 属于不回滚保护的“回退条件”：主地址 + 回退地址各请求一次
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('init 启动自愈', () => {
  test('init(): license.json 有 token、无票据 → 发一次心跳（截止日后仍发）', async () => {
    const fakeNow = LEGACY_LICENSE_ALLOWED_UNTIL + DAY;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fakeNow);
    // 时钟一致（锚点都在 fakeNow 域内），因此不会触发 clockRollback 自愈心跳
    const stored = makeStored({
      expiresAt: fakeNow + 30 * DAY,
      activatedAt: fakeNow - 10 * DAY,
      lastHeartbeatAt: fakeNow - 3600_000,
      serverNowAt: fakeNow - 3600_000,
      serverNowLocalAt: fakeNow - 3600_000,
      lastVerifiedAt: fakeNow - 3600_000,
    });
    loadSyncSpy.mockReturnValue(stored as any);
    loadSpy.mockResolvedValue(stored as any);
    fetchSpy.mockResolvedValue(jsonResponse(200, {
      success: true, expiresAt: fakeNow + 30 * DAY, serverNow: fakeNow, tier: 'basic',
    }));

    // 前置确认：此刻状态是未激活（旧 init 条件 activated||clockRollback||isOffline 不会心跳）
    const before = await licenseService.getStatus();
    expect(before.activated).toBe(false);
    expect(before.clockRollback).toBeFalsy();
    expect(before.authServiceUnavailable).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    await licenseService.init();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/api/auth/heartbeat');
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body as string);
    expect(body.ticketState).toBe('missing');
    expect(body.clientVersion).toBe(APP_VERSION);

    nowSpy.mockRestore();
  });
});

describe('基址回退', () => {
  test('https 返回 404/非 JSON → 回退 http 并成功', async () => {
    storeValidTicket('pro');

    // 404（回滚时删掉 nginx location）→ 回退
    fetchSpy
      .mockResolvedValueOnce(jsonResponse(404, { error: 'not found' }))
      .mockResolvedValueOnce(jsonResponse(200, {
        success: true, expiresAt: Date.now() + 30 * DAY, serverNow: Date.now(), tier: 'pro',
      }));
    let result = await licenseService.heartbeat();
    expect(result.success).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0][0])).toBe(`${PRIMARY}/api/auth/heartbeat`);
    expect(String(fetchSpy.mock.calls[1][0])).toBe(`${FALLBACK}/api/auth/heartbeat`);

    // 200 但不是 JSON（官网返回 HTML）→ 回退
    fetchSpy.mockReset();
    fetchSpy
      .mockResolvedValueOnce(nonJsonResponse(200))
      .mockResolvedValueOnce(jsonResponse(200, {
        success: true, expiresAt: Date.now() + 30 * DAY, serverNow: Date.now(), tier: 'pro',
      }));
    result = await licenseService.heartbeat();
    expect(result.success).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1][0])).toBe(`${FALLBACK}/api/auth/heartbeat`);
  });

  test('https 返回 401 → 不回退', async () => {
    storeValidTicket('pro');
    fetchSpy.mockResolvedValue(jsonResponse(401, { success: false, error: '许可证已过期' }));

    const result = await licenseService.heartbeat();

    expect(result.success).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toBe(`${PRIMARY}/api/auth/heartbeat`);
  });
});
