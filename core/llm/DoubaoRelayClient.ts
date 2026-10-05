import { DoubaoClient } from './DoubaoClient';

export interface QuizAiAnswer {
  question: string;
  answerKey: 'A' | 'B' | 'C' | 'D';
  optionTexts: Partial<Record<'A' | 'B' | 'C' | 'D', string>>;
}

/**
 * 豆包中继客户端:AI 调用统一走 server-auth 的 /api/quiz/ai-answer 代理,
 * 用户机器无需自配 key(key 只存 VPS)。
 * 中继失败(未部署/服务端未配 key/网络)且本地有 key 时,回退直连火山——
 * 兼容开发机场景,也保证中继故障时不完全失去 AI 兜底。
 */
export class DoubaoRelayClient {
  private direct: DoubaoClient | null;

  constructor(
    private authServerUrl: string,
    localApiKey?: string,
    localModel?: string,
    private timeoutMs: number = 12000
  ) {
    this.direct = localApiKey ? new DoubaoClient(localApiKey, localModel ?? 'doubao-seed-1-6-vision-250815') : null;
  }

  async askQuizAnswer(
    screenshot: Buffer,
    question: string,
    options: string[],
    licenseToken?: string
  ): Promise<QuizAiAnswer | null> {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (licenseToken) headers.Authorization = `Bearer ${licenseToken}`;
      const res = await fetch(`${this.authServerUrl}/api/quiz/ai-answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: screenshot.toString('base64'),
          question,
          options,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.ok) {
        const data: any = await res.json();
        const a = data?.answer;
        if (a && ['A', 'B', 'C', 'D'].includes(String(a.answerKey))) {
          return {
            question: String(a.question ?? question).trim(),
            answerKey: a.answerKey,
            optionTexts: a.optionTexts ?? {},
          };
        }
        return null; // 服务端明确返回但解析失败:与直连行为一致
      }
      // 404 = 服务端未部署该路由;503 = 服务端未配 key → 回退直连
    } catch {
      // 网络异常 → 回退直连
    }
    return this.direct ? this.direct.askQuizAnswer(screenshot, question, options) : null;
  }
}
