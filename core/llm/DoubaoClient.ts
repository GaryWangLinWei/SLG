const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';

export class DoubaoClient {
  constructor(
    private apiKey: string,
    private model: string = 'doubao-seed-1-6-vision-250815',
    private timeoutMs: number = 8000
  ) {}

  async askQuizAnswer(
    screenshot: Buffer,
    question: string,
    options: string[],
    /** 直连模式不使用;中继客户端用该参数携带 license token(签名一致,便于互换) */
    _licenseToken?: string
  ): Promise<{
    question: string;
    answerKey: 'A' | 'B' | 'C' | 'D';
    optionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>>;
  } | null> {
    const prompt =
      `这是万国觉醒国士无双答题界面截图。OCR 初步识别的题目:「${question}」(可能有错别字,以截图为准)。\n` +
      `请自行阅读截图中的题目与 A/B/C/D 四个选项,回答以下问题并只输出一行 JSON,不要任何其他文字:\n` +
      `{"question":"截图中的完整题目原文","answer":"正确选项字母,仅 A/B/C/D 之一","options":{"A":"选项A原文","B":"选项B原文","C":"选项C原文","D":"选项D原文"}}`;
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
      if (!text) return null;
      // 模型偶发包 ```json 围栏,剥掉后解析
      const jsonText = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
      const start = jsonText.indexOf('{');
      const end = jsonText.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      const parsed = JSON.parse(jsonText.slice(start, end + 1)) as {
        question?: string;
        answer?: string;
        options?: Record<string, string>;
      };
      const key = String(parsed.answer ?? '').trim().toUpperCase();
      if (!['A', 'B', 'C', 'D'].includes(key)) return null;
      const optionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
      for (const k of ['A', 'B', 'C', 'D'] as const) {
        const t = parsed.options?.[k];
        if (typeof t === 'string' && t.trim()) optionTexts[k] = t.trim();
      }
      return {
        question: String(parsed.question ?? question).trim(),
        answerKey: key as 'A' | 'B' | 'C' | 'D',
        optionTexts,
      };
    } catch {
      return null;
    }
  }
}
