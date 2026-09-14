import Database from 'better-sqlite3';
import { normalizeQuestion, upsertSql } from './quiz';

function createInMemoryDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE quiz_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL UNIQUE,
    answer TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  return db;
}

it('同题重复上报覆盖 answer 与 source', () => {
  const db = createInMemoryDb();
  db.prepare(upsertSql('ai')).run('题目甲', '答案乙');
  db.prepare(upsertSql('revealed')).run('题目甲', '答案丙');
  const row = db.prepare('SELECT answer, source FROM quiz_questions WHERE question = ?').get('题目甲') as any;
  expect(row.answer).toBe('答案丙');
  expect(row.source).toBe('revealed');
});

it('source 白名单外回落 ai(此处模拟路由层归一后的行为)', () => {
  const db = createInMemoryDb();
  const raw = 'hacker';
  const source = ['ai', 'revealed'].includes(raw) ? raw : 'ai';
  db.prepare(upsertSql(source)).run('题目乙', '答案甲');
  const row = db.prepare('SELECT source FROM quiz_questions WHERE question = ?').get('题目乙') as any;
  expect(row.source).toBe('ai');
});

it('归一化去除标点/空白/符号后,同义题干落到同一行', () => {
  const db = createInMemoryDb();
  const upsert = db.prepare(upsertSql('ai'));
  upsert.run(normalizeQuestion('下列哪项 属于“三光”政策？'), '烧光、杀光、抢光');
  upsert.run(normalizeQuestion('下列哪项，属于三光政策。'), '正确的答案');
  const rows = db.prepare('SELECT question, answer FROM quiz_questions').all() as any[];
  expect(rows.length).toBe(1);
  expect(rows[0].answer).toBe('正确的答案');
});
