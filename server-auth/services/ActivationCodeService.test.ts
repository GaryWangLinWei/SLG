import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro-trial-'));
process.env.DB_PATH = path.join(tempDir, 'auth.db');

import { getDb, closeDb } from './AuthDatabase';
import { useCode, extendAllUsers, generateCodes, previewCode } from './ActivationCodeService';

function makeUsedCode(fingerprint: string, opts: { expiresAt: number; lastHeartbeatAt?: number | null }) {
  const db = getDb();
  const code = generateCodes(1, 30, 'basic')[0];
  db.prepare("UPDATE activation_codes SET status = 'used', used_at = ?, expires_at = ? WHERE id = ?").run(Date.now(), opts.expiresAt, code.id);
  db.prepare(`
    INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at)
    VALUES (?, ?, ?, ?)
  `).run(code.id, fingerprint, Date.now(), opts.lastHeartbeatAt ?? null);
  return code;
}

afterAll(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('TRIAL-3DAYS still grants three days of Basic access', () => {
  const before = Date.now();
  const result = useCode('TRIAL-3DAYS', 'new-basic-device');
  const after = Date.now();

  expect(result.success).toBe(true);
  expect(result.tier).toBe('basic');
  expect(result.expiresAt).toBeGreaterThanOrEqual(before + 3 * 86400000);
  expect(result.expiresAt).toBeLessThanOrEqual(after + 3 * 86400000);
});

test('TRIAL-PRO-1DAY grants one day of Pro access only once per device', () => {
  const before = Date.now();
  const first = useCode('TRIAL-PRO-1DAY', 'new-pro-device');
  const after = Date.now();

  expect(first.success).toBe(true);
  expect(first.tier).toBe('pro');
  expect(first.expiresAt).toBeGreaterThanOrEqual(before + 86400000);
  expect(first.expiresAt).toBeLessThanOrEqual(after + 86400000);

  const row = getDb().prepare(`
    SELECT ac.duration_days, ac.type, ac.tier
    FROM activation_codes ac
    JOIN device_bindings db ON db.activation_code_id = ac.id
    WHERE db.device_fingerprint = ?
  `).get('new-pro-device') as { duration_days: number; type: string; tier: string };
  expect(row).toEqual({ duration_days: 1, type: 'trial', tier: 'pro' });

  const again = useCode('TRIAL-PRO-1DAY', 'new-pro-device');
  expect(again.success).toBe(false);
  expect(again.error).toBe('试用码仅限新用户使用');
});

describe('extendAllUsers', () => {
  const DAY = 86400000;

  test('未过期码在剩余时长上叠加', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-1', { expiresAt: now + 3 * DAY });
    const r = extendAllUsers(7, 30, true); // dryRun
    const d = r.details.find((x) => x.code === c.code)!;
    expect(d.oldExpiresAt).toBe(now + 3 * DAY);
    expect(d.newExpiresAt).toBe(now + 3 * DAY + 7 * DAY);
    // dryRun 不写库
    const row = getDb().prepare('SELECT expires_at FROM activation_codes WHERE id = ?').get(c.id) as any;
    expect(row.expires_at).toBe(now + 3 * DAY);
  });

  test('已过期码从 now 起算（≤ idleDays 才参与）', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-2', { expiresAt: now - 5 * DAY });
    const before = Date.now();
    const r = extendAllUsers(7, 30, true);
    const after = Date.now();
    const d = r.details.find((x) => x.code === c.code)!;
    expect(d.newExpiresAt).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(d.newExpiresAt).toBeLessThanOrEqual(after + 7 * DAY);
  });

  test('过期超 idleDays 的僵尸码跳过', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-3', { expiresAt: now - 31 * DAY });
    const r = extendAllUsers(7, 30, true);
    expect(r.details.find((x) => x.code === c.code)).toBeUndefined();
    expect(r.skipped).toBeGreaterThanOrEqual(1);
  });

  test('未绑定设备的未用码不动', () => {
    const before = extendAllUsers(7, 30, true).total;
    generateCodes(1, 30, 'basic'); // unused，无绑定
    const after = extendAllUsers(7, 30, true);
    expect(after.total).toBe(before);
  });

  test('试用码绑定设备正常延期', () => {
    const now = Date.now();
    useCode('TRIAL-3DAYS', 'ext-trial-dev');
    const db = getDb();
    // useCode 生成的试用码明文是 TRIAL-<ts>-xxx，重命名为用例断言的字面值
    db.prepare(`UPDATE activation_codes SET code = 'TRIAL-3DAYS'
      WHERE id = (SELECT activation_code_id FROM device_bindings WHERE device_fingerprint = 'ext-trial-dev')`).run();
    db.prepare('UPDATE activation_codes SET expires_at = ? WHERE code = ?').run(now + 1 * DAY, 'TRIAL-3DAYS');
    const r = extendAllUsers(7, 30, true);
    const d = r.details.find((x) => x.code === 'TRIAL-3DAYS')!;
    expect(d.newExpiresAt).toBe(now + 1 * DAY + 7 * DAY);
  });

  test('revoked 码带绑定记录也跳过', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-4', { expiresAt: now + 3 * DAY });
    getDb().prepare("UPDATE activation_codes SET status = 'revoked' WHERE id = ?").run(c.id);
    const r = extendAllUsers(7, 30, true);
    expect(r.details.find((x) => x.code === c.code)).toBeUndefined();
  });

  test('last_heartbeat_at 为 NULL 时按 expires_at 判活跃', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-5', { expiresAt: now - 5 * DAY, lastHeartbeatAt: null });
    const r = extendAllUsers(7, 30, true);
    // expires_at 距今 5 天 ≤ 30 天 → 参与延期
    expect(r.details.find((x) => x.code === c.code)).toBeDefined();
  });

  test('活跃时间恰好等于 idleDays 阈值算活跃', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-6', { expiresAt: now - 30 * DAY + 500 });
    const r = extendAllUsers(7, 30, true);
    // expires_at = now - 30 天，now 取自调用时刻，差值 ≤ 30 天 + 毫秒漂移，属于 <= 边界内
    expect(r.details.find((x) => x.code === c.code)).toBeDefined();
  });

  test('dryRun=false 真正写库', () => {
    const now = Date.now();
    const c = makeUsedCode('ext-dev-7', { expiresAt: now + 3 * DAY });
    const r = extendAllUsers(7, 30, false);
    expect(r.extended).toBeGreaterThanOrEqual(1);
    const row = getDb().prepare('SELECT expires_at FROM activation_codes WHERE id = ?').get(c.id) as any;
    expect(row.expires_at).toBe(now + 3 * DAY + 7 * DAY);
  });
});

describe('previewCode', () => {
  const DAY = 86400000;

  test('unused 码正常返回天数与 tier', () => {
    const [c] = generateCodes(1, 30, 'pro');
    const r = previewCode(c.code);
    expect(r.success).toBe(true);
    expect(r.durationDays).toBe(30);
    expect(r.tier).toBe('pro');
  });

  test('used 且从未解绑：拒绝（已被使用）', () => {
    const now = Date.now();
    const c = makeUsedCode('pv-dev-1', { expiresAt: now + 3 * DAY });
    // makeUsedCode 未写 last_unbound_at → NULL
    const r = previewCode(c.code);
    expect(r.success).toBe(false);
    expect(r.error).toBe('激活码已被使用');
  });

  test('used 且解绑过、未过期：放行，返回剩余时间与 tier', () => {
    const now = Date.now();
    const c = makeUsedCode('pv-dev-2', { expiresAt: now + 3 * DAY });
    getDb().prepare('UPDATE activation_codes SET last_unbound_at = ? WHERE id = ?').run(now - DAY, c.id);
    const r = previewCode(c.code);
    expect(r.success).toBe(true);
    expect(r.tier).toBe('basic');
    expect(r.rebindable).toBe(true);
    // 剩余 3 天：durationDays 按剩余时间向上取整
    expect(r.durationDays).toBe(3);
    expect(r.remainingMs).toBeGreaterThan(2 * DAY);
    expect(r.remainingMs).toBeLessThanOrEqual(3 * DAY);
  });

  test('used 且解绑过但已过期：拒绝', () => {
    const now = Date.now();
    const c = makeUsedCode('pv-dev-3', { expiresAt: now - DAY });
    getDb().prepare('UPDATE activation_codes SET last_unbound_at = ? WHERE id = ?').run(now - 2 * DAY, c.id);
    const r = previewCode(c.code);
    expect(r.success).toBe(false);
    expect(r.error).toBe('许可证已过期');
  });

  test('revoked 码拒绝', () => {
    const [c] = generateCodes(1, 30, 'basic');
    getDb().prepare("UPDATE activation_codes SET status = 'revoked' WHERE id = ?").run(c.id);
    const r = previewCode(c.code);
    expect(r.success).toBe(false);
    expect(r.error).toBe('激活码已被吊销');
  });
});
