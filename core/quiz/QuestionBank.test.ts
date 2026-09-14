import { QuestionBank } from './QuestionBank';

describe('QuestionBank', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  it('refresh 拉取后 query 可模糊命中', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        questions: [
          { question: '统帅孙武的觉醒技能将增强哪个技能的效果', answer: '孙子兵法' },
        ],
      }),
    } as any);

    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://auth.example/api/quiz/questions',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) })
    );
    expect(bank.query('统帅孙武的觉醒技能，将增强哪个技能的效果?')).toBe('孙子兵法');
  });

  it('refresh 失败时 bank 为空,query 返回 null 且不抛错', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 } as any);
    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(bank.query('任意题目')).toBeNull();
  });

  it('refresh 请求超时(AbortError)时静默,query 返回 null', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    const bank = new QuestionBank('https://auth.example');
    await expect(bank.refresh('tok')).resolves.toBeUndefined();
    expect(bank.query('任意题目')).toBeNull();
  });

  it('reportCorrect POST question/answer/source,失败静默', async () => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as any);
    const bank = new QuestionBank('https://auth.example');
    await expect(bank.reportCorrect('tok', '题目甲', '答案乙', 'revealed')).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://auth.example/api/quiz/questions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ question: '题目甲', answer: '答案乙', source: 'revealed' }),
      })
    );
  });
});
