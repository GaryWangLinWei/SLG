import { v4 as uuidv4 } from 'uuid';
import { getDb } from './AuthDatabase';
import { CONFIG } from '../config';
import { verifyTokenWithRotation } from './HeartbeatService';

export interface ActivationCode {
  id: number;
  code: string;
  duration_days: number;
  status: 'unused' | 'used' | 'revoked' | 'exported';
  type?: 'normal' | 'invite' | 'trial';
  tier?: 'basic' | 'pro';
  created_at: number;
  used_at?: number;
  expires_at?: number;
  last_unbound_at?: number;
  created_by: string;
}

function generateCode(): string {
  return uuidv4().replace(/-/g, '').substring(0, 16).toUpperCase();
}

const INVITE_BONUS_DAYS = 3;
const MAX_INVITE_USES = 5;

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
  let result = 'INV-';
  for (let i = 0; i < 8; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

export function generateCodes(count: number, durationDays: number = 30, tier: 'basic' | 'pro' = 'basic'): ActivationCode[] {
  const db = getDb();
  const insert = db.prepare(`
    INSERT INTO activation_codes (code, duration_days, status, tier, created_at, created_by)
    VALUES (?, ?, 'unused', ?, ?, 'admin')
  `);

  const codes: ActivationCode[] = [];

  for (let i = 0; i < count; i++) {
    const code = generateCode();
    const now = Date.now();

    try {
      const result = insert.run(code, durationDays, tier, now);
      codes.push({
        id: result.lastInsertRowid as number,
        code,
        duration_days: durationDays,
        status: 'unused',
        tier,
        created_at: now,
        created_by: 'admin'
      });
    } catch (e) {
      i--; // Retry on unique constraint violation
    }
  }

  return codes;
}

export function getCode(code: string): ActivationCode | null {
  const db = getDb();
  return db.prepare('SELECT * FROM activation_codes WHERE code = ?').get(code) as ActivationCode | null;
}

export function getAllCodes(limit: number = 100, offset: number = 0, status?: string): ActivationCode[] {
  const db = getDb();
  if (status) {
    return db.prepare('SELECT * FROM activation_codes WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(status, limit, offset) as ActivationCode[];
  }
  return db.prepare('SELECT * FROM activation_codes ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit, offset) as ActivationCode[];
}

export function getCodesCount(status?: string): number {
  const db = getDb();
  if (status) {
    const row = db.prepare('SELECT COUNT(*) as count FROM activation_codes WHERE status = ?').get(status) as any;
    return row.count;
  }
  const row = db.prepare('SELECT COUNT(*) as count FROM activation_codes').get() as any;
  return row.count;
}

export function revokeCode(id: number): boolean {
  const db = getDb();
  const result = db.prepare('UPDATE activation_codes SET status = ? WHERE id = ?').run('revoked', id);
  return result.changes > 0;
}

const TRIAL_CODES: Record<string, { days: number; tier: 'basic' | 'pro' }> = {
  'TRIAL-3DAYS': { days: 3, tier: 'basic' },
  'TRIAL-PRO-1DAY': { days: 1, tier: 'pro' },
};

/**
 * 旧码的剩余时长被并入另一枚码后，必须让旧码退役。
 * 手段是清空 last_unbound_at，使其回到 useCode 里"status=used 且无绑定且从未解绑"的砖码分支。
 * 不这样做的话：曾自助解绑过的旧码在被吞并后仍满足重绑条件，同一份时长能被激活两次
 * （激活 A → 解绑 → 重绑 → 激活 B 吞掉 A 的时间 → A 还能在别的设备再用一次）。
 * 砖码已无绑定、不可能再走解绑流程，所以清空该字段不影响 30 天解绑冷却；
 * 解绑历史仍完整保留在 unbind_logs 中。
 */
function retireAbsorbedCode(db: ReturnType<typeof getDb>, codeId: number): void {
  db.prepare('UPDATE activation_codes SET last_unbound_at = NULL WHERE id = ?').run(codeId);
}

export function useCode(code: string, deviceFingerprint: string): { success: boolean; expiresAt?: number; error?: string; renewType?: string; tier?: 'basic' | 'pro'; code?: string } {
  const db = getDb();
  const now = Date.now();
  const trial = TRIAL_CODES[code];

  // 试用码处理（仅限新用户）
  if (trial) {
    // 检查设备是否已有任何激活（新用户才能试用）
    const hasAnyActivation = db.prepare(
      'SELECT id FROM device_bindings WHERE device_fingerprint = ?'
    ).get(deviceFingerprint);
    if (hasAnyActivation) {
      return { success: false, code: 'TRIAL_NOT_NEW', error: '试用码仅限新用户使用' };
    }

    const alreadyTrialed = db.prepare(`
      SELECT 1 FROM device_bindings db
      JOIN activation_codes ac ON db.activation_code_id = ac.id
      WHERE db.device_fingerprint = ? AND ac.type = 'trial'
    `).get(deviceFingerprint);
    if (alreadyTrialed) {
      return { success: false, code: 'TRIAL_ALREADY_USED', error: '该设备已领取过试用' };
    }

    const insertCode = db.prepare(`
      INSERT INTO activation_codes (code, duration_days, status, type, created_at, created_by, expires_at)
      VALUES (?, ?, 'used', 'trial', ?, ?, ?)
    `);
    const insertBinding = db.prepare(`
      INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at)
      VALUES (?, ?, ?, ?)
    `);
    const trialCode = `TRIAL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const expiresAt = now + trial.days * 24 * 60 * 60 * 1000;

    const transaction = db.transaction(() => {
      const result = insertCode.run(trialCode, trial.days, now, deviceFingerprint, expiresAt);
      db.prepare('UPDATE activation_codes SET tier = ? WHERE id = ?').run(trial.tier, result.lastInsertRowid);
      insertBinding.run(result.lastInsertRowid, deviceFingerprint, now, now);
    });

    try {
      transaction();
      return { success: true, expiresAt, tier: trial.tier, code: trialCode };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }

  const activationCode = getCode(code);
  if (!activationCode) {
    return { success: false, code: 'CODE_NOT_FOUND', error: '激活码不存在' };
  }

  if (activationCode.type === 'invite') {
    return { success: false, code: 'CODE_INVITE', error: '邀请码不能直接激活，请使用购买的激活码' };
  }

  if (activationCode.status === 'revoked') {
    return { success: false, code: 'CODE_REVOKED', error: '激活码已被吊销' };
  }

  if (activationCode.status === 'used') {
    // 检查该激活码当前绑定的设备
    const codeBinding = db.prepare('SELECT * FROM device_bindings WHERE activation_code_id = ? LIMIT 1').get(activationCode.id) as any;

    if (codeBinding) {
      // 检查是否是同一设备（指纹完全匹配）
      if (codeBinding.device_fingerprint === deviceFingerprint) {
        // ✓ 同一设备：返回已有到期时间，不再重复加天数
        // （用户只是 license 文件丢了重新激活，不是真的续费）
        return {
          success: true,
          expiresAt: activationCode.expires_at,
          tier: activationCode.tier || 'basic'
        };
      } else {
        // 激活码已绑定到其他设备，给出明确提示
        return {
          success: false,
          code: 'CODE_BOUND_OTHER_DEVICE',
          error: '该激活码已绑定到其他设备，一个激活码只能用于一台设备。如需更换设备请联系客服处理。'
        };
      }
    }

    // status=used 且无绑定：只有 last_unbound_at 非空（用户/管理员解绑过）才允许在新设备重绑。
    // 续费切绑产生的旧码 last_unbound_at 为 NULL，维持砖码，防止绕过一码一机。
    if (activationCode.last_unbound_at == null) {
      return { success: false, code: 'CODE_NOT_REBINDABLE', error: '激活码无效或已失效，请联系客服' };
    }
    if (activationCode.expires_at && activationCode.expires_at <= now) {
      return { success: false, code: 'CODE_EXPIRED', error: '许可证已过期，请续费后再换机' };
    }
    // 目标设备上的残留绑定：已过期的视为空闲设备（清掉即可）；仍生效的按 tier 决定合并还是接管。
    const existingDeviceBinding = db.prepare(`
      SELECT db.activation_code_id AS code_id, ac.expires_at AS expires_at, ac.tier AS tier
      FROM device_bindings db
      JOIN activation_codes ac ON ac.id = db.activation_code_id
      WHERE db.device_fingerprint = ?
      LIMIT 1
    `).get(deviceFingerprint) as { code_id: number; expires_at?: number; tier?: string } | undefined;

    const codeTier = activationCode.tier || 'basic';
    const deviceActive = !!existingDeviceBinding
      && !(existingDeviceBinding.expires_at && existingDeviceBinding.expires_at <= now);
    // 同 tier 才合并剩余时长；tier 不同沿用首次激活分支的口径——不累加，本码直接接管设备。
    const absorbMs = deviceActive && (existingDeviceBinding!.tier || 'basic') === codeTier
      ? Math.max(0, (existingDeviceBinding!.expires_at || 0) - now)
      : 0;
    const mergedExpiresAt = absorbMs > 0
      ? (activationCode.expires_at || now) + absorbMs
      : activationCode.expires_at;

    try {
      db.transaction(() => {
        if (existingDeviceBinding) {
          db.prepare('DELETE FROM device_bindings WHERE activation_code_id = ? AND device_fingerprint = ?')
            .run(existingDeviceBinding.code_id, deviceFingerprint);
          // 只有真的吞并了时长才退役旧码；tier 不同时旧码时长未被并入，用户仍可拿去别处激活。
          if (absorbMs > 0) retireAbsorbedCode(db, existingDeviceBinding.code_id);
        }
        if (mergedExpiresAt !== activationCode.expires_at) {
          db.prepare('UPDATE activation_codes SET expires_at = ? WHERE id = ?')
            .run(mergedExpiresAt, activationCode.id);
        }
        db.prepare(`
          INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at)
          VALUES (?, ?, ?, ?)
        `).run(activationCode.id, deviceFingerprint, now, now);
      })();
    } catch {
      // 唯一索引冲突：并发重绑到同一台设备 / 同一码，或其他约束冲突
      return { success: false, code: 'DEVICE_ALREADY_BOUND', error: '该设备已绑定其他激活码' };
    }
    return {
      success: true,
      expiresAt: mergedExpiresAt,
      tier: codeTier
    };
  }

  // 首次激活：绑定设备
  // Check for existing device bindings to accumulate remaining time (renewal with new code)
  const existingBinding = db.prepare(`
    SELECT db.activation_code_id AS code_id, ac.expires_at, ac.tier
    FROM device_bindings db
    JOIN activation_codes ac ON db.activation_code_id = ac.id
    WHERE db.device_fingerprint = ?
    ORDER BY db.bound_at DESC
    LIMIT 1
  `).get(deviceFingerprint) as { code_id: number; expires_at?: number; tier?: string } | undefined;

  const newTier = activationCode.tier || 'basic';
  let remainingMs = 0;
  if (existingBinding?.expires_at) {
    const oldTier = existingBinding.tier || 'basic';
    // 同 tier 累加，不同 tier 重置
    if (oldTier === newTier) {
      remainingMs = Math.max(0, existingBinding.expires_at - now);
    }
  }

  const expiresAt = now + remainingMs + activationCode.duration_days * 24 * 60 * 60 * 1000;

  const updateCode = db.prepare(`
    UPDATE activation_codes SET status = 'used', used_at = ?, expires_at = ? WHERE id = ?
  `);

  // Upsert device binding: update existing or insert new
  const upsertBinding = db.prepare(`
    UPDATE device_bindings SET activation_code_id = ?, last_heartbeat_at = ?, bound_at = ? WHERE device_fingerprint = ?
  `);

  const transaction = db.transaction(() => {
    updateCode.run(now, expiresAt, activationCode.id);
    // 旧码剩余时长被累加进本码时必须退役，否则曾解绑过的旧码仍可重激活 → 时长被用两次。
    if (remainingMs > 0 && existingBinding) {
      retireAbsorbedCode(db, existingBinding.code_id);
    }
    const result = upsertBinding.run(activationCode.id, now, now, deviceFingerprint);
    // 新用户首次激活：没有现有绑定时 INSERT
    if (result.changes === 0) {
      db.prepare('INSERT INTO device_bindings (activation_code_id, device_fingerprint, bound_at, last_heartbeat_at) VALUES (?, ?, ?, ?)')
        .run(activationCode.id, deviceFingerprint, now, now);
    }

    // 首次激活成功后自动生成邀请码
    const existingInvite = db.prepare(
      "SELECT id FROM activation_codes WHERE type = 'invite' AND created_by = ?"
    ).get(deviceFingerprint);
    if (!existingInvite) {
      db.prepare(
        'INSERT INTO activation_codes (code, duration_days, status, type, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(generateInviteCode(), INVITE_BONUS_DAYS, 'unused', 'invite', now, deviceFingerprint);
    }
  });

  try {
    transaction();
    return { success: true, expiresAt, tier: newTier };
  } catch (e: any) {
    // 唯一索引冲突：并发激活到同一台设备/同一码，给出友好提示而非泄露 SQLite 原文
    if (/(UNIQUE constraint|SQLITE_CONSTRAINT)/i.test(e?.message || '')) {
      return { success: false, code: 'DEVICE_ALREADY_BOUND', error: '该设备已绑定其他激活码' };
    }
    return { success: false, error: '激活失败，请稍后重试' };
  }
}

const UNBIND_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export interface UnbindResult {
  success: boolean;
  alreadyUnbound?: boolean;
  lastUnboundAt?: number;
  code?: string;
  // 当前持有授权的卡密明文，解绑成功后回传给客户端展示，供在新设备重新输入
  activationCode?: string;
  error?: string;
  retryAfterMs?: number;
  httpStatus?: number;
}

export function unbindCode(token: string, deviceFingerprint: string, ip?: string): UnbindResult {
  const db = getDb();

  let codeId: number;
  try {
    const decoded = verifyTokenWithRotation(token, CONFIG.JWT_SECRET, CONFIG.JWT_SECRET_LEGACY || undefined) as { codeId: number };
    codeId = decoded.codeId;
  } catch {
    return { success: false, code: 'INVALID_TOKEN', error: '登录状态无效，请重新激活', httpStatus: 401 };
  }

  const codeRow = db.prepare('SELECT * FROM activation_codes WHERE id = ?').get(codeId) as ActivationCode | undefined;
  if (!codeRow) return { success: false, code: 'CODE_NOT_FOUND', error: '激活码不存在', httpStatus: 404 };
  if (codeRow.status !== 'used') return { success: false, code: 'CODE_NOT_USED', error: '激活码未处于使用状态', httpStatus: 409 };
  if (codeRow.type === 'trial') return { success: false, code: 'TRIAL_CODE', error: '试用码不可解绑换机', httpStatus: 409 };
  if (codeRow.expires_at && codeRow.expires_at <= Date.now()) {
    return { success: false, code: 'CODE_EXPIRED', error: '许可证已过期', httpStatus: 409 };
  }

  const binding = db.prepare(
    'SELECT * FROM device_bindings WHERE activation_code_id = ? AND device_fingerprint = ?'
  ).get(codeId, deviceFingerprint) as any;

  if (!binding) {
    // 该码已无绑定：幂等成功；若该码仍绑定着别的指纹则是身份不匹配
    const anyBinding = db.prepare('SELECT 1 FROM device_bindings WHERE activation_code_id = ?').get(codeId);
    if (!anyBinding) {
      return { success: true, alreadyUnbound: true, lastUnboundAt: codeRow.last_unbound_at, activationCode: codeRow.code };
    }
    return { success: false, code: 'FINGERPRINT_MISMATCH', error: '设备与绑定不匹配', httpStatus: 403 };
  }

  const now = Date.now();
  if (codeRow.last_unbound_at && now - codeRow.last_unbound_at < UNBIND_COOLDOWN_MS) {
    return {
      success: false, code: 'COOLDOWN_ACTIVE', error: '30 天内只能解绑一次', httpStatus: 429,
      retryAfterMs: UNBIND_COOLDOWN_MS - (now - codeRow.last_unbound_at),
    };
  }

  let deleted = false;
  try {
    deleted = performUnbind(codeId, deviceFingerprint, 'user', ip);
  } catch (e) {
    console.error('[unbind] transaction failed:', e);
    return { success: false, code: 'UNBIND_FAILED', error: '解绑失败，请稍后重试', httpStatus: 409 };
  }

  if (!deleted) {
    return { success: true, alreadyUnbound: true, lastUnboundAt: codeRow.last_unbound_at, activationCode: codeRow.code };
  }
  return { success: true, lastUnboundAt: now, activationCode: codeRow.code };
}

/**
 * 解绑的公共副作用核心，用户自助解绑与管理员解绑共用，保证两条路径效果一致。
 * 调用方负责各自的前置校验（token/指纹/冷却/试用码等）与解绑后的 WS kick。
 * 返回 false 表示绑定已不存在（幂等场景），此时不写时间戳也不写审计。
 */
function performUnbind(
  codeId: number,
  deviceFingerprint: string,
  source: 'user' | 'admin',
  ip?: string
): boolean {
  const db = getDb();
  const now = Date.now();
  let deleted = false;

  db.transaction(() => {
    // 同一 better-sqlite3 进程内检查与删除同步执行；WHERE 同时带 code_id 与指纹，
    // 跨进程竞争下若绑定已被删则 changes=0，按幂等成功处理，不重复写时间/审计。
    const del = db.prepare('DELETE FROM device_bindings WHERE activation_code_id = ? AND device_fingerprint = ?')
      .run(codeId, deviceFingerprint);
    if (del.changes === 0) return;
    deleted = true;
    db.prepare('UPDATE activation_codes SET last_unbound_at = ? WHERE id = ?').run(now, codeId);
    for (const table of ['remote_devices', 'remote_sessions', 'remote_logs', 'remote_codes']) {
      db.prepare(`DELETE FROM ${table} WHERE device_id = ?`).run(deviceFingerprint);
    }
    db.prepare(`
      INSERT INTO unbind_logs (activation_code_id, device_fingerprint, source, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(codeId, deviceFingerprint, source, ip || null, now);
  })();

  return deleted;
}

export interface AdminUnbindResult {
  success: boolean;
  alreadyUnbound?: boolean;
  /** 被解绑的设备指纹，供路由层 kick WebSocket */
  fingerprint?: string;
  lastUnboundAt?: number;
  code?: string;
  error?: string;
  httpStatus?: number;
}

/**
 * 管理员按激活码 id 解绑，数据副作用与用户自助解绑完全一致（共用 performUnbind）。
 * 有意跳过的用户侧限制：30 天解绑冷却、试用码不可解绑 —— 管理员是人工兜底通道。
 */
export function adminUnbindCode(id: number, ip?: string): AdminUnbindResult {
  const db = getDb();
  const codeRow = db.prepare('SELECT * FROM activation_codes WHERE id = ?').get(id) as ActivationCode | undefined;
  if (!codeRow) {
    return { success: false, code: 'CODE_NOT_FOUND', error: '激活码不存在', httpStatus: 404 };
  }

  const binding = db.prepare('SELECT device_fingerprint FROM device_bindings WHERE activation_code_id = ? LIMIT 1')
    .get(id) as { device_fingerprint: string } | undefined;
  if (!binding) {
    return { success: true, alreadyUnbound: true, lastUnboundAt: codeRow.last_unbound_at };
  }

  let deleted = false;
  try {
    deleted = performUnbind(id, binding.device_fingerprint, 'admin', ip);
  } catch (e) {
    console.error('[adminUnbind] transaction failed:', e);
    return { success: false, code: 'UNBIND_FAILED', error: '解绑失败，请稍后重试', httpStatus: 409 };
  }

  if (!deleted) {
    return { success: true, alreadyUnbound: true, fingerprint: binding.device_fingerprint, lastUnboundAt: codeRow.last_unbound_at };
  }
  return { success: true, fingerprint: binding.device_fingerprint, lastUnboundAt: Date.now() };
}

export interface CodeDetail {
  code: ActivationCode;
  binding: { device_fingerprint: string; bound_at?: number; last_heartbeat_at?: number } | null;
  unbindLogs: { id: number; device_fingerprint: string; source: string; ip_address?: string; created_at: number }[];
  /** 距到期的剩余毫秒；未激活或已过期均为 0 */
  remainingMs: number;
}

/** 按激活码明文查完整详情（含当前绑定与解绑历史）。查不到返回 null。 */
export function lookupCodeDetail(code: string): CodeDetail | null {
  const db = getDb();
  const normalized = (code || '').trim();
  if (!normalized) return null;

  // 卡密统一按大写存储，查询容忍大小写与首尾空格
  const codeRow = db.prepare('SELECT * FROM activation_codes WHERE code = ? COLLATE NOCASE')
    .get(normalized) as ActivationCode | undefined;
  if (!codeRow) return null;

  const binding = db.prepare(
    'SELECT device_fingerprint, bound_at, last_heartbeat_at FROM device_bindings WHERE activation_code_id = ? LIMIT 1'
  ).get(codeRow.id) as CodeDetail['binding'];

  const unbindLogs = db.prepare(
    'SELECT id, device_fingerprint, source, ip_address, created_at FROM unbind_logs WHERE activation_code_id = ? ORDER BY created_at DESC'
  ).all(codeRow.id) as CodeDetail['unbindLogs'];

  return {
    code: codeRow,
    binding: binding || null,
    unbindLogs,
    remainingMs: codeRow.expires_at ? Math.max(0, codeRow.expires_at - Date.now()) : 0,
  };
}

export function markCodeRebindable(id: number): { success: boolean; code?: string; error?: string } {
  const db = getDb();
  const code = db.prepare('SELECT id, status FROM activation_codes WHERE id = ?').get(id) as ActivationCode | undefined;
  if (!code) return { success: false, code: 'CODE_NOT_FOUND', error: '激活码不存在' };
  if (code.status !== 'used') return { success: false, code: 'CODE_NOT_USED', error: '仅已使用的码可解锁' };
  const stillBound = db.prepare('SELECT 1 FROM device_bindings WHERE activation_code_id = ?').get(id);
  if (stillBound) return { success: false, code: 'MARKREBIND_STILL_BOUND', error: '该码仍有绑定，无需解锁' };

  const now = Date.now();
  const transaction = db.transaction(() => {
    db.prepare('UPDATE activation_codes SET last_unbound_at = ? WHERE id = ?').run(now, id);
    db.prepare(`
      INSERT INTO unbind_logs (activation_code_id, device_fingerprint, source, ip_address, created_at)
      VALUES (?, ?, 'admin', NULL, ?)
    `).run(id, '(admin-mark)', now);
  });
  transaction();
  return { success: true };
}

export function getStats(): {
  total: number;
  unused: number;
  used: number;
  revoked: number;
  exported: number;
} {
  const db = getDb();
  const row = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'unused' THEN 1 ELSE 0 END) as unused,
      SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END) as used,
      SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) as revoked,
      SUM(CASE WHEN status = 'exported' THEN 1 ELSE 0 END) as exported
    FROM activation_codes
  `).get() as any;

  return {
    total: row.total || 0,
    unused: row.unused || 0,
    used: row.used || 0,
    revoked: row.revoked || 0,
    exported: row.exported || 0
  };
}

export interface ExtendAllResult {
  total: number;
  extended: number;
  skipped: number;
  details: Array<{ code: string; oldExpiresAt: number; newExpiresAt: number }>;
}

export function extendAllUsers(days: number, idleDays: number, dryRun: boolean): ExtendAllResult {
  const db = getDb();
  const now = Date.now();
  const idleMs = idleDays * 86400000;

  const rows = db.prepare(`
    SELECT ac.id, ac.code, ac.expires_at,
           COALESCE(b.last_heartbeat_at, ac.expires_at) AS active_at
    FROM activation_codes ac
    JOIN device_bindings b ON b.activation_code_id = ac.id
    WHERE ac.status = 'used'
  `).all() as Array<{ id: number; code: string; expires_at: number; active_at: number }>;

  const details: ExtendAllResult['details'] = [];
  const toExtend: Array<{ id: number; newExpiresAt: number }> = [];

  for (const row of rows) {
    if (now - row.active_at > idleMs) continue; // 僵尸设备，跳过
    const newExpiresAt = Math.max(now, row.expires_at) + days * 86400000;
    details.push({ code: row.code, oldExpiresAt: row.expires_at, newExpiresAt });
    toExtend.push({ id: row.id, newExpiresAt });
  }

  if (!dryRun && toExtend.length > 0) {
    const update = db.prepare('UPDATE activation_codes SET expires_at = ? WHERE id = ?');
    const runAll = db.transaction(() => {
      for (const item of toExtend) update.run(item.newExpiresAt, item.id);
    });
    runAll();
    console.log(`[admin] extend-all executed: days=${days} idleDays=${idleDays} extended=${toExtend.length}`);
  } else {
    console.log(`[admin] extend-all dryRun: days=${days} idleDays=${idleDays} matched=${toExtend.length}`);
  }

  return {
    total: rows.length,
    extended: dryRun ? 0 : toExtend.length,
    skipped: rows.length - toExtend.length,
    details
  };
}

// 查询激活码信息（不消耗，仅用于续费前确认）
export function previewCode(code: string): {
  success: boolean; error?: string; durationDays?: number; tier?: 'basic' | 'pro';
  rebindable?: boolean; remainingMs?: number;
} {
  const activationCode = getCode(code);
  if (!activationCode) {
    return { success: false, error: '激活码不存在' };
  }
  if (activationCode.status === 'revoked') {
    return { success: false, error: '激活码已被吊销' };
  }
  if (activationCode.status === 'used') {
    // 解绑过且未过期的码可在新设备重绑（useCode 同 tier 叠加剩余时长），预览不应拦截
    if (activationCode.last_unbound_at == null) {
      return { success: false, error: '激活码已被使用' };
    }
    if (activationCode.expires_at && activationCode.expires_at <= Date.now()) {
      return { success: false, error: '许可证已过期' };
    }
    const remainingMs = Math.max(0, (activationCode.expires_at || 0) - Date.now());
    return {
      success: true,
      tier: activationCode.tier || 'basic',
      rebindable: true,
      remainingMs,
      durationDays: Math.ceil(remainingMs / 86400000),
    };
  }

  return {
    success: true,
    durationDays: activationCode.duration_days || 30,
    tier: activationCode.tier || 'basic',
  };
}

// 获取指定 ID 的激活码
export function getCodesByIds(ids: number[]): ActivationCode[] {
  if (ids.length === 0) return [];
  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  return db.prepare(`SELECT * FROM activation_codes WHERE id IN (${placeholders})`).all(...ids) as ActivationCode[];
}

// 导出激活码为 TXT，每行一个激活码
export function exportCodes(ids?: number[]): string {
  const db = getDb();
  let rows: ActivationCode[];

  if (ids && ids.length > 0) {
    rows = getCodesByIds(ids).filter(c => c.status === 'unused');
  } else {
    rows = db.prepare("SELECT * FROM activation_codes WHERE status = 'unused' ORDER BY created_at DESC").all() as ActivationCode[];
  }

  // 标记为 exported
  const update = db.prepare('UPDATE activation_codes SET status = ? WHERE id = ?');
  const transaction = db.transaction(() => {
    for (const row of rows) {
      update.run('exported', row.id);
    }
  });
  transaction();

  // 生成 TXT，每行一个激活码
  return rows.map(r => r.code).join('\n');
}

export function processInviteCode(inviteCode: string, inviteeFingerprint: string): {
  success: boolean;
  inviterBonusDays?: number;
  inviteeBonusDays?: number;
  error?: string;
} {
  const db = getDb();
  const now = Date.now();

  const codeRow = db.prepare(
    "SELECT * FROM activation_codes WHERE code = ? AND type = 'invite'"
  ).get(inviteCode) as ActivationCode | undefined;

  if (!codeRow) {
    return { success: false, error: '邀请码不存在' };
  }
  if (codeRow.status === 'revoked') {
    return { success: false, error: '邀请码已失效' };
  }

  // 拦截自邀请：邀请人不能使用自己的邀请码
  if (inviteeFingerprint === codeRow.created_by) {
    return { success: false, error: '不能使用自己的邀请码' };
  }

  const alreadyInvited = db.prepare(
    'SELECT id FROM invitations WHERE invitee_fingerprint = ?'
  ).get(inviteeFingerprint);
  if (alreadyInvited) {
    return { success: false, error: '该设备已领取过邀请奖励' };
  }

  const inviterFingerprint = codeRow.created_by;

  // 查邀请人最新的 expires_at（在 activation_codes 上，不在 device_bindings）
  const inviterCode = db.prepare(`
    SELECT ac.id, ac.expires_at FROM activation_codes ac
    JOIN device_bindings db ON ac.id = db.activation_code_id
    WHERE db.device_fingerprint = ?
    ORDER BY ac.expires_at DESC LIMIT 1
  `).get(inviterFingerprint) as { id: number; expires_at: number } | undefined;

  // 查被邀请人最新的 activation_code
  const inviteeCode = db.prepare(`
    SELECT ac.id, ac.expires_at FROM activation_codes ac
    JOIN device_bindings db ON ac.id = db.activation_code_id
    WHERE db.device_fingerprint = ?
    ORDER BY ac.expires_at DESC LIMIT 1
  `).get(inviteeFingerprint) as { id: number; expires_at: number } | undefined;

  const transaction = db.transaction(() => {
    // 邀请码使用次数上限（检查与插入同事务，避免并发超发）
    const usedCount = db.prepare(
      'SELECT COUNT(*) as n FROM invitations WHERE invite_code_id = ?'
    ).get(codeRow.id) as { n: number };
    if (usedCount.n >= MAX_INVITE_USES) {
      throw new Error('该邀请码使用次数已达上限');
    }

    // 奖励邀请人：延长其激活码的到期时间
    if (inviterCode) {
      const newExpiresAt = Math.max(inviterCode.expires_at, now) + INVITE_BONUS_DAYS * 86400000;
      db.prepare('UPDATE activation_codes SET expires_at = ? WHERE id = ?')
        .run(newExpiresAt, inviterCode.id);
    }

    // 奖励被邀请人：延长其激活码的到期时间
    if (inviteeCode) {
      db.prepare('UPDATE activation_codes SET expires_at = expires_at + ? WHERE id = ?')
        .run(INVITE_BONUS_DAYS * 86400000, inviteeCode.id);
    }

    // 记录邀请关系
    db.prepare(
      'INSERT INTO invitations (invite_code_id, inviter_fingerprint, invitee_fingerprint, inviter_bonus_days, invitee_bonus_days, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(codeRow.id, inviterFingerprint, inviteeFingerprint, INVITE_BONUS_DAYS, INVITE_BONUS_DAYS, now);
  });

  try {
    transaction();
    return { success: true, inviterBonusDays: INVITE_BONUS_DAYS, inviteeBonusDays: INVITE_BONUS_DAYS };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}
