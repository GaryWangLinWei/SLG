const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';

export class DoubaoClient {
  constructor(
    private apiKey: string,
    private model: string = 'doubao-seed-1-6-vision-250815',
    private timeoutMs: number = 8000
  ) {}

  async askQuizAnswer(screenshot: Buffer, question: string, options: string[]): Promise<string | null> {
    const prompt =
      `这是万国觉醒国士无双答题界面。题目:${question}\n` +
      `选项:A=${options[0]} B=${options[1]} C=${options[2]} D=${options[3]}\n` +
      `只返回正确选项的原文文本,不要任何解释或标点。`;
    const body = {
      model: this.model,
      thinking: { type: 'disabled' }, // 答题对延迟敏感,关闭深度思考
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${screenshot.toString('base64')}` } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    };
    try {
      const res = await fetch(`${ARK_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      const data: any = await res.json();
      const text: string | undefined = data?.choices?.[0]?.message?.content;
      return text ? text.trim() : null;
    } catch {
      return null;
    }
  }
}
