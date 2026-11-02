import { QuestionBank } from './QuestionBank';

describe('QuestionBank', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  it('refresh 拉取后 query 可模糊命中', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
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

  it('304 时携带 If-None-Match 并保留现有题库', async () => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ ETag: '"abc123"' }),
        json: async () => ({
          success: true,
          questions: [{ question: '题目甲', answer: '答案乙' }],
        }),
      } as any)
      .mockResolvedValueOnce({ ok: false, status: 304 } as any);

    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(bank.query('题目甲')).toBe('答案乙');

    await bank.refresh('tok');
    const [, secondInit] = fetchSpy.mock.calls[1];
    expect((secondInit as any).headers['If-None-Match']).toBe('"abc123"');
    expect(bank.query('题目甲')).toBe('答案乙'); // 304 后题库不被清空
  });

  it('信任级:confirmed 优先于 provisional,即使 provisional 文本完全一致(2026-11-02 居里案例)', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        success: true,
        questions: [
          { question: '唯一一位在两个科学领域获得诺贝尔奖的女性是', answer: '玛丽·居里', status: 'confirmed' },
          // AI 上报的错误答案,带着 OCR 前缀噪声,归一化后与上条一致
          { question: '‖唯一一位在两个科学领域获得诺贝尔奖的女性是', answer: '皮埃尔.居里', status: 'provisional' },
        ],
      }),
    } as any);

    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(bank.query('‖唯一一位在两个科学领域获得诺贝尔奖的女性是')).toBe('玛丽·居里');
  });

  it('无 confirmed 命中时回退到 provisional', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        success: true,
        questions: [{ question: '题目甲', answer: '答案乙', status: 'provisional' }],
      }),
    } as any);

    const bank = new QuestionBank('https://auth.example');
    await bank.refresh('tok');
    expect(bank.query('题目甲')).toBe('答案乙');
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
