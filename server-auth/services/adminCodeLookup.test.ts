import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-lookup-'));
process.env.DB_PATH = path.join(tempDir, 'auth.db');

import { getDb, closeDb } from './AuthDatabase';
import { generateCodes, unbindCode, adminUnbindCode, lookupCodeDetail } from './ActivationCodeService';
import { generateToken } from './HeartbeatService';

afterAll(() => { closeDb(); fs.rmSync(tempDir, { recursive: true, force: true }); });

function makeUsedCode(
  fingerprint: string,
  expiresAt: number,
  tier: 'basic' | 'pro' = 'basic'
): { id: number; code: string } {
  const [c] = generateCodes(1, 30, tier);
  const now = Date.now();
  const db = getDb();
  db.prepare("UPDATE activation_codes SET status='used', used_at=?, expires_at=? WHERE id=?")
    .run(now, expiresAt, c.id);
  db.prepare('INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at) VALUES (?,?,?,?)')
    .run(c.id, fingerprint, now, now);
  return { id: c.id, code: c.code };
}

/** 给设备铺上远程控制相关记录，用于验证解绑会清理它们 */
function seedRemoteRows(fingerprint: string) {
  const db = getDb();
  const now = Date.now();
  db.prepare('INSERT INTO remote_devices (device_id, short_id, password_hash, salt, activation_code, updated_at) VALUES (?,?,?,?,?,?)')
    .run(fingerprint, 's-' + fingerprint.slice(0, 4), 'h', 's', fingerprint, now);
}

describe('adminUnbindCode 与用户自助解绑效果一致', () => {
  test('删绑定、写 last_unbound_at、清 remote_*，审计 source=admin', () => {
    const future = Date.now() + 10 * 86400000;
    const { id } = makeUsedCode('admin-unbind-dev', future);
    seedRemoteRows('admin-unbind-dev');

    const res = adminUnbindCode(id);
    expect(res.success).toBe(true);
    expect(res.fingerprint).toBe('admin-unbind-dev');

    const db = getDb();
    expect(db.prepare('SELECT COUNT(*) n FROM device_bindings WHERE activation_code_id=?').get(id)).toEqual({ n: 0 });
    expect((db.prepare('SELECT last_unbound_at FROM activation_codes WHERE id=?').get(id) as any).last_unbound_at)
      .not.toBeNull();
    expect(db.prepare('SELECT COUNT(*) n FROM remote_devices WHERE device_id=?').get('admin-unbind-dev'))
      .toEqual({ n: 0 });
    const log = db.prepare('SELECT source FROM unbind_logs WHERE activation_code_id=?').get(id) as any;
    expect(log.source).toBe('admin');
    // 到期时间与状态不动，剩余时长保留
    const row = db.prepare('SELECT status, expires_at FROM activation_codes WHERE id=?').get(id) as any;
    expect(row.status).toBe('used');
    expect(row.expires_at).toBe(future);
  });

  test('副作用与 unbindCode 逐字段一致（仅 source 不同）', () => {
    const future = Date.now() + 10 * 86400000;
    const db = getDb();

    // 用户自助解绑
    const user = makeUsedCode('parity-user-dev', future);
    seedRemoteRows('parity-user-dev');
    expect(unbindCode(generateToken(user.id), 'parity-user-dev').success).toBe(true);

    // 管理员解绑
    const admin = makeUsedCode('parity-admin-dev', future);
    seedRemoteRows('parity-admin-dev');
    expect(adminUnbindCode(admin.id).success).toBe(true);

    const shape = (id: number, fp: string) => ({
      bindings: (db.prepare('SELECT COUNT(*) n FROM device_bindings WHERE activation_code_id=?').get(id) as any).n,
      unboundSet: (db.prepare('SELECT last_unbound_at FROM activation_codes WHERE id=?').get(id) as any).last_unbound_at != null,
      status: (db.prepare('SELECT status FROM activation_codes WHERE id=?').get(id) as any).status,
      expires: (db.prepare('SELECT expires_at FROM activation_codes WHERE id=?').get(id) as any).expires_at,
      remoteDevices: (db.prepare('SELECT COUNT(*) n FROM remote_devices WHERE device_id=?').get(fp) as any).n,
      logs: (db.prepare('SELECT COUNT(*) n FROM unbind_logs WHERE activation_code_id=?').get(id) as any).n,
    });

    expect(shape(admin.id, 'parity-admin-dev')).toEqual(shape(user.id, 'parity-user-dev'));
  });

  test('无绑定时幂等成功，不重复写审计', () => {
    const future = Date.now() + 10 * 86400000;
    const { id } = makeUsedCode('idem-admin-dev', future);
    expect(adminUnbindCode(id).success).toBe(true);

    const again = adminUnbindCode(id);
    expect(again.success).toBe(true);
    expect(again.alreadyUnbound).toBe(true);
    expect(getDb().prepare('SELECT COUNT(*) n FROM unbind_logs WHERE activation_code_id=?').get(id))
      .toEqual({ n: 1 });
  });

  test('无视 30 天解绑冷却（管理员兜底）', () => {
    const future = Date.now() + 10 * 86400000;
    const { id } = makeUsedCode('cooldown-admin-dev', future);
    const db = getDb();
    // 刚刚解绑过 —— 用户路径此时会被 COOLDOWN_ACTIVE 拒绝
    db.prepare('UPDATE activation_codes SET last_unbound_at=? WHERE id=?').run(Date.now(), id);

    const res = adminUnbindCode(id);
    expect(res.success).toBe(true);
    expect(db.prepare('SELECT COUNT(*) n FROM device_bindings WHERE activation_code_id=?').get(id))
      .toEqual({ n: 0 });
  });

  test('试用码也可由管理员解绑（用户路径不允许）', () => {
    const db = getDb();
    const now = Date.now();
    const r = db.prepare("INSERT INTO activation_codes (code, duration_days, status, type, tier, created_at, used_at, expires_at) VALUES ('TX-ADM',1,'used','trial','basic',?,?,?)")
      .run(now, now, now + 86400000);
    const id = Number(r.lastInsertRowid);
    db.prepare('INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at) VALUES (?,?,?,?)')
      .run(id, 'trial-adm-dev', now, now);

    expect(adminUnbindCode(id).success).toBe(true);
  });

  test('未知 id 返回 CODE_NOT_FOUND', () => {
    const res = adminUnbindCode(99999999);
    expect(res.success).toBe(false);
    expect(res.code).toBe('CODE_NOT_FOUND');
  });
});

describe('lookupCodeDetail', () => {
  test('返回卡密字段、当前绑定与解绑历史', () => {
    const future = Date.now() + 10 * 86400000;
    const { id, code } = makeUsedCode('lookup-dev', future, 'pro');

    const found = lookupCodeDetail(code);
    expect(found).not.toBeNull();
    expect(found!.code.id).toBe(id);
    expect(found!.code.tier).toBe('pro');
    expect(found!.code.status).toBe('used');
    expect(found!.binding).not.toBeNull();
    expect(found!.binding!.device_fingerprint).toBe('lookup-dev');
    expect(found!.remainingMs).toBeGreaterThan(9 * 86400000);
    expect(found!.unbindLogs).toHaveLength(0);

    // 解绑后：绑定为空、历史出现一条
    adminUnbindCode(id);
    const after = lookupCodeDetail(code);
    expect(after!.binding).toBeNull();
    expect(after!.unbindLogs).toHaveLength(1);
    expect(after!.unbindLogs[0].source).toBe('admin');
  });

  test('未激活的码返回 remainingMs 为 0 且无绑定', () => {
    const [c] = generateCodes(1, 30, 'basic');
    const found = lookupCodeDetail(c.code);
    expect(found!.code.status).toBe('unused');
    expect(found!.binding).toBeNull();
    expect(found!.remainingMs).toBe(0);
  });

  test('未知卡密返回 null，查询不区分大小写与首尾空格', () => {
    expect(lookupCodeDetail('NO-SUCH-CODE-XXXX')).toBeNull();

    const future = Date.now() + 5 * 86400000;
    const { code } = makeUsedCode('case-dev', future);
    expect(lookupCodeDetail(`  ${code.toLowerCase()}  `)).not.toBeNull();
  });
});
