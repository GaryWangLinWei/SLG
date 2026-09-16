import { DoubaoClient } from './DoubaoClient';

describe('DoubaoClient.askQuizAnswer', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  const okBody = (content: string) => ({ choices: [{ message: { content } }] });
  const json =
    '{"question":"题目原文","answer":"D","options":{"A":"甲","B":"乙","C":"丙","D":"丁"}}';

  it('解析模型返回的 JSON,给出题干与答案字母', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody(json),
    } as any);
    const client = new DoubaoClient('key');
    const answer = await client.askQuizAnswer(Buffer.from('img'), '题目', ['甲', '乙', '丙', '丁']);
    expect(answer).toEqual({
      question: '题目原文',
      answerKey: 'D',
      optionTexts: { A: '甲', B: '乙', C: '丙', D: '丁' },
    });
  });

  it('容忍 ```json 围栏与前后杂文本', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody(`好的,结果如下:\n\`\`\`json\n${json}\n\`\`\``),
    } as any);
    const client = new DoubaoClient('key');
    await expect(client.askQuizAnswer(Buffer.from('x'), 'q', ['a', 'b', 'c', 'd'])).resolves.toEqual({
      question: '题目原文',
      answerKey: 'D',
      optionTexts: { A: '甲', B: '乙', C: '丙', D: '丁' },
    });
  });

  it('answer 字母非法返回 null', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody('{"question":"q","answer":"E"}'),
    } as any);
    const client = new DoubaoClient('key');
    await expect(client.askQuizAnswer(Buffer.from('x'), 'q', ['a', 'b', 'c', 'd'])).resolves.toBeNull();
  });

  it('HTTP 失败返回 null', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 401 } as any);
    const client = new DoubaoClient('key');
    await expect(client.askQuizAnswer(Buffer.from('x'), 'q', ['a', 'b', 'c', 'd'])).resolves.toBeNull();
  });

  it('请求体包含图片 base64、题干选项文本与 thinking disabled', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody(json),
    } as any);
    const client = new DoubaoClient('key');
    await client.askQuizAnswer(Buffer.from('img'), '题目甲', ['甲', '乙', '丙', '丁']);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain('/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.messages[0].content[0].image_url.url).toContain('data:image/jpeg;base64,');
    expect(JSON.stringify(body.messages[0].content)).toContain('题目甲');
    expect(body.thinking).toEqual({ type: 'disabled' });
  });
});
