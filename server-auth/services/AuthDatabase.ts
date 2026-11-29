import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { CONFIG } from '../config';

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const dir = dirname(CONFIG.DB_PATH);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    db = new Database(CONFIG.DB_PATH);
    db.pragma('journal_mode = WAL');
    initTables();
  }
  return db;
}

function initTables() {
  const database = db!;

  database.exec(`
    CREATE TABLE IF NOT EXISTS activation_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      duration_days INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'unused',
      created_at INTEGER NOT NULL,
      used_at INTEGER,
      expires_at INTEGER,
      created_by TEXT DEFAULT 'system'
    )
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS device_bindings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activation_code_id INTEGER NOT NULL,
      device_fingerprint TEXT NOT NULL,
      bound_at INTEGER NOT NULL,
      last_heartbeat_at INTEGER,
      FOREIGN KEY (activation_code_id) REFERENCES activation_codes(id),
      UNIQUE(activation_code_id, device_fingerprint)
    )
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS heartbeat_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activation_code_id INTEGER NOT NULL,
      device_fingerprint TEXT NOT NULL,
      heartbeat_at INTEGER NOT NULL,
      ip_address TEXT,
      FOREIGN KEY (activation_code_id) REFERENCES activation_codes(id)
    )
  `);
  // 按时间清理过期心跳日志用（cleanupHeartbeatLogs）
  database.exec(`CREATE INDEX IF NOT EXISTS idx_heartbeat_logs_time ON heartbeat_logs(heartbeat_at)`);

  // 心跳请求的客户端版本与票据状态：仅用于灰度统计/排查，客户端自报、可伪造，不参与放行判断。
  // 老库幂等补列（可空），老客户端不传时落 'unknown'，历史行为 NULL。
  try {
    database.exec(`ALTER TABLE heartbeat_logs ADD COLUMN client_version TEXT`);
  } catch { /* 字段已存在，忽略 */ }
  try {
    database.exec(`ALTER TABLE heartbeat_logs ADD COLUMN ticket_state TEXT`);
  } catch { /* 字段已存在，忽略 */ }

  // 邀请关系表
  database.exec(`
    CREATE TABLE IF NOT EXISTS invitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invite_code_id INTEGER NOT NULL,
      inviter_fingerprint TEXT NOT NULL,
      invitee_fingerprint TEXT NOT NULL,
      inviter_bonus_days INTEGER NOT NULL,
      invitee_bonus_days INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (invite_code_id) REFERENCES activation_codes(id)
    )
  `);

  // activation_codes 新增 type 字段
  try {
    database.exec(`ALTER TABLE activation_codes ADD COLUMN type TEXT NOT NULL DEFAULT 'normal'`);
  } catch { /* 字段已存在，忽略 */ }

  // activation_codes 新增 tier 字段
  try {
    database.exec(`ALTER TABLE activation_codes ADD COLUMN tier TEXT NOT NULL DEFAULT 'basic'`);
  } catch { /* 字段已存在，忽略 */ }

  // 自助换机：记录码最近一次解绑时间（NULL = 从未解绑/续费砖码）
  try {
    database.exec(`ALTER TABLE activation_codes ADD COLUMN last_unbound_at INTEGER`);
  } catch { /* 字段已存在，忽略 */ }

  // 解绑审计表（source: user 用户自助 / admin 管理员操作）
  database.exec(`
    CREATE TABLE IF NOT EXISTS unbind_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activation_code_id INTEGER NOT NULL,
      device_fingerprint TEXT NOT NULL,
      source TEXT NOT NULL,
      ip_address TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (activation_code_id) REFERENCES activation_codes(id)
    )
  `);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_unbind_logs_code ON unbind_logs(activation_code_id)`);

  // 兜底：一个激活码至多一行绑定。套 try/catch，若生产库存在历史重复绑定，
  // 打印明确提示但不让启动崩溃；部署前需先跑查重 SQL 清理。
  try {
    database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bindings_single_code ON device_bindings(activation_code_id)`);
  } catch (e) {
    console.error('[DB] 无法建立 idx_bindings_single_code：可能存在历史重复绑定，请先执行\n' +
      'SELECT activation_code_id, COUNT(*) FROM device_bindings GROUP BY activation_code_id HAVING COUNT(*)>1;\n' +
      '清理后重启。错误:', (e as Error).message);
  }

  // 兜底：一台设备至多一行绑定（一码一机的另一半不变量）。重绑走显式 INSERT，
  // 依赖此唯一索引在并发下兜底；历史重复同样 try/catch 不让启动崩溃。
  try {
    database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bindings_single_device ON device_bindings(device_fingerprint)`);
  } catch (e) {
    console.error('[DB] 无法建立 idx_bindings_single_device：可能存在历史重复绑定，请先执行\n' +
      'SELECT device_fingerprint, COUNT(*) FROM device_bindings GROUP BY device_fingerprint HAVING COUNT(*)>1;\n' +
      '清理后重启。错误:', (e as Error).message);
  }

  // 远程控制 - 验证码表
  database.exec(`
    CREATE TABLE IF NOT EXISTS remote_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      device_id TEXT NOT NULL,
      activation_code TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER DEFAULT 0,
      used_at INTEGER
    )
  `);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_remote_codes_code ON remote_codes(code)`);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_remote_codes_device ON remote_codes(device_id)`);

  // 远程控制 - 云端日志表
  database.exec(`
    CREATE TABLE IF NOT EXISTS remote_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      activation_code TEXT NOT NULL,
      message TEXT NOT NULL,
      level TEXT DEFAULT 'info',
      timestamp INTEGER NOT NULL
    )
  `);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_remote_logs_device ON remote_logs(device_id, timestamp DESC)`);

  // 远程控制 - 会话表（手机端登录后的 session token）
  database.exec(`
    CREATE TABLE IF NOT EXISTS remote_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token TEXT UNIQUE NOT NULL,
      device_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )
  `);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_remote_sessions_token ON remote_sessions(session_token)`);

  // 远程控制 - 设备访问密码表（识别码 + 用户设置的 6 位数字密码）
  database.exec(`
    CREATE TABLE IF NOT EXISTS remote_devices (
      device_id TEXT PRIMARY KEY,
      short_id TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      activation_code TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_remote_devices_short ON remote_devices(short_id)`);

  // 国士无双自动答题 - 云端题库（question 存归一化后的题干文本）
  // status: 证据分级——confirmed(已验证) / provisional(仅 AI 上报,待确认) / disputed(被答错实锤)
  database.exec(`
    CREATE TABLE IF NOT EXISTS quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL UNIQUE,
      answer TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'ai',
      status TEXT NOT NULL DEFAULT 'confirmed',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  // 旧库迁移:补 status 列,存量条目视为 confirmed(历史数据大体可靠,可疑项后续人工处理)
  const quizCols = database.pragma('table_info(quiz_questions)') as Array<{ name: string }>;
  if (!quizCols.some((c) => c.name === 'status')) {
    database.exec("ALTER TABLE quiz_questions ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed'");
  }

  // 国士无双 - 云端乱码别名（OCR 稳定乱码 → 正确答案文本，客户端学习后上报共享）
  database.exec(`
    CREATE TABLE IF NOT EXISTS quiz_aliases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      garbled TEXT NOT NULL UNIQUE,
      truth TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // 国士无双 - 全平台答题事件流水（每答一题一条,供全平台统计:总量/命中率/各激活码分布）
  database.exec(`
    CREATE TABLE IF NOT EXISTS quiz_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activation_code_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      answer TEXT,
      outcome TEXT NOT NULL DEFAULT 'unknown',
      source TEXT NOT NULL DEFAULT 'unknown',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  database.exec('CREATE INDEX IF NOT EXISTS idx_quiz_events_created ON quiz_events(created_at)');

  database.exec('CREATE INDEX IF NOT EXISTS idx_codes_status ON activation_codes(status)');
  database.exec('CREATE INDEX IF NOT EXISTS idx_codes_code ON activation_codes(code)');
  database.exec('CREATE INDEX IF NOT EXISTS idx_bindings_fingerprint ON device_bindings(device_fingerprint)');
  database.exec('CREATE INDEX IF NOT EXISTS idx_invitations_inviter ON invitations(inviter_fingerprint)');
  database.exec('CREATE INDEX IF NOT EXISTS idx_invitations_invitee ON invitations(invitee_fingerprint)');
}

export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}
