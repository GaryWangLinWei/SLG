import Database from 'better-sqlite3';
import { normalizeQuestion, recordAnswer, applyEventFeedback, aliasUpsertSql } from './quiz';

function createInMemoryDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE quiz_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL UNIQUE,
    answer TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai',
    status TEXT NOT NULL DEFAULT 'confirmed',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec(`CREATE TABLE quiz_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    garbled TEXT NOT NULL UNIQUE,
    truth TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  return db;
}

function getRow(db: Database.Database, question: string): any {
  return db.prepare('SELECT answer, source, status FROM quiz_questions WHERE question = ?').get(question);
}

describe('recordAnswer 证据分级入库', () => {
  it('revealed 上报新题直接 confirmed', () => {
    const db = createInMemoryDb();
    expect(recordAnswer(db, '题目甲', '答案乙', 'revealed')).toBe('inserted');
    expect(getRow(db, '题目甲')).toMatchObject({ status: 'confirmed', source: 'revealed' });
  });

  it('ai 上报新题只落 provisional', () => {
    const db = createInMemoryDb();
    expect(recordAnswer(db, '题目甲', '答案乙', 'ai')).toBe('inserted');
    expect(getRow(db, '题目甲')).toMatchObject({ status: 'provisional' });
  });

  it('confirmed 不接受 ai 覆盖(防单机误判污染)', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '正确答案', 'revealed');
    expect(recordAnswer(db, '题目甲', '污染答案', 'ai')).toBe('ignored');
    expect(getRow(db, '题目甲').answer).toBe('正确答案');
  });

  it('provisional 接受 ai 重复上报更新,仍为 provisional', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '答案乙', 'ai');
    expect(recordAnswer(db, '题目甲', '答案丙', 'ai')).toBe('provisional');
    expect(getRow(db, '题目甲')).toMatchObject({ answer: '答案丙', status: 'provisional' });
  });

  it('revealed 可覆盖 disputed(复活)与 confirmed(纠正)', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '错误答案', 'ai');
    applyEventFeedback(db, '题目甲', 'wrong', 'bank');
    expect(getRow(db, '题目甲').status).toBe('disputed');
    expect(recordAnswer(db, '题目甲', '正确答案', 'revealed')).toBe('confirmed');
    expect(getRow(db, '题目甲')).toMatchObject({ answer: '正确答案', status: 'confirmed' });
  });

  it('revealed 可覆盖被 ai 污染前的 confirmed 答案', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '旧答案', 'revealed');
    expect(recordAnswer(db, '题目甲', '新答案', 'revealed')).toBe('confirmed');
    expect(getRow(db, '题目甲').answer).toBe('新答案');
  });
});

describe('applyEventFeedback 事件流状态转移', () => {
  it('bank 答对确认 provisional → confirmed', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '答案乙', 'ai');
    applyEventFeedback(db, '题目甲', 'correct', 'bank');
    expect(getRow(db, '题目甲').status).toBe('confirmed');
  });

  it('bank 答错将任意状态标 disputed', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '答案乙', 'revealed');
    applyEventFeedback(db, '题目甲', 'wrong', 'bank');
    expect(getRow(db, '题目甲').status).toBe('disputed');
  });

  it('ai/correct 等弱证据不触发状态转移', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '答案乙', 'revealed');
    applyEventFeedback(db, '题目甲', 'correct', 'ai');
    applyEventFeedback(db, '题目甲', 'wrong', 'ai');
    expect(getRow(db, '题目甲').status).toBe('confirmed');
  });

  it('disputed 不会被 bank 答对复活,只有 revealed 能', () => {
    const db = createInMemoryDb();
    recordAnswer(db, '题目甲', '答案乙', 'revealed');
    applyEventFeedback(db, '题目甲', 'wrong', 'bank');
    applyEventFeedback(db, '题目甲', 'correct', 'bank');
    expect(getRow(db, '题目甲').status).toBe('disputed');
  });
});

it('归一化去除标点/空白/符号后,同义题干落到同一行', () => {
  const db = createInMemoryDb();
  recordAnswer(db, normalizeQuestion('下列哪项 属于“三光”政策？'), '烧光、杀光、抢光', 'ai');
  recordAnswer(db, normalizeQuestion('下列哪项，属于三光政策。'), '正确的答案', 'ai');
  const rows = db.prepare('SELECT question, answer FROM quiz_questions').all() as any[];
  expect(rows.length).toBe(1);
  expect(rows[0].answer).toBe('正确的答案');
});

describe('quiz_aliases 别名上报', () => {
  it('同乱码重复上报 count 累加,truth 更新', () => {
    const db = createInMemoryDb();
    const upsert = db.prepare(aliasUpsertSql());
    upsert.run('吊洁', '一只鸟', 1);
    upsert.run('吊洁', '一只鸟', 1);
    upsert.run('吊洁', '神鸟', 1);
    const row = db.prepare('SELECT garbled, truth, count FROM quiz_aliases WHERE garbled = ?').get('吊洁') as any;
    expect(row.count).toBe(3);
    expect(row.truth).toBe('神鸟');
    expect((db.prepare('SELECT COUNT(*) AS n FROM quiz_aliases').get() as any).n).toBe(1);
  });

  it('不同乱码各自成行', () => {
    const db = createInMemoryDb();
    const upsert = db.prepare(aliasUpsertSql());
    upsert.run('吊洁', '一只鸟', 2);
    upsert.run('大熊猎', '大熊猫', 2);
    expect((db.prepare('SELECT COUNT(*) AS n FROM quiz_aliases').get() as any).n).toBe(2);
  });
});
