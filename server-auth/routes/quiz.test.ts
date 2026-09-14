import Database from 'better-sqlite3';
import { normalizeQuestion, UPSERT_SQL } from './quiz';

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

it('同题重复上报覆盖 answer', () => {
  const db = createInMemoryDb();
  const upsert = db.prepare(UPSERT_SQL);
  upsert.run('题目甲', '答案乙');
  upsert.run('题目甲', '答案丙');
  const row = db.prepare('SELECT answer FROM quiz_questions WHERE question = ?').get('题目甲') as any;
  expect(row.answer).toBe('答案丙');
});

it('归一化去除标点/空白/符号后,同义题干落到同一行', () => {
  const db = createInMemoryDb();
  const upsert = db.prepare(UPSERT_SQL);
  upsert.run(normalizeQuestion('下列哪项 属于“三光”政策？'), '烧光、杀光、抢光');
  upsert.run(normalizeQuestion('下列哪项，属于三光政策。'), '正确的答案');
  const rows = db.prepare('SELECT question, answer FROM quiz_questions').all() as any[];
  expect(rows.length).toBe(1);
  expect(rows[0].answer).toBe('正确的答案');
});
