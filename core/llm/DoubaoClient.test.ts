import { DoubaoClient } from './DoubaoClient';

describe('DoubaoClient.askQuizAnswer', () => {
  let fetchSpy: jest.SpyInstance;
  afterEach(() => jest.restoreAllMocks());

  const okBody = {
    choices: [{ message: { content: '孙子兵法' } }],
  };

  it('返回模型给出的选项原文', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    } as any);
    const client = new DoubaoClient('key');
    const answer = await client.askQuizAnswer(Buffer.from('img'), '题目', ['用兵之道', '兵家至圣', '兵者诡道', '孙子兵法']);
    expect(answer).toBe('孙子兵法');
  });

  it('HTTP 失败返回 null', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 401 } as any);
    const client = new DoubaoClient('key');
    await expect(client.askQuizAnswer(Buffer.from('x'), 'q', ['a', 'b', 'c', 'd'])).resolves.toBeNull();
  });

  it('请求体包含图片 base64 与题干选项文本', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, status: 200, json: async () => okBody,
    } as any);
    const client = new DoubaoClient('key');
    await client.askQuizAnswer(Buffer.from('img'), '题目甲', ['甲', '乙', '丙', '丁']);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain('/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.messages[0].content[0].image_url.url).toContain('data:image/jpeg;base64,');
    expect(JSON.stringify(body.messages[0].content)).toContain('题目甲');
  });
});
