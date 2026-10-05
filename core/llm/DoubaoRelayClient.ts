import { DoubaoClient } from './DoubaoClient';
import sharp from 'sharp';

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
  /** 最近一次失败的详细原因(供调用方记入日志诊断) */
  lastError: string | null = null;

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
      // PNG 截图 base64 后 2-3MB,转 JPEG(q80)缩到几百 KB,省流量且远离服务端体积限制
      const jpeg = await sharp(screenshot).jpeg({ quality: 80 }).toBuffer();
      const res = await fetch(`${this.authServerUrl}/api/quiz/ai-answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: jpeg.toString('base64'),
          question,
          options,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.ok) {
        this.lastError = null;
        const data: any = await res.json();
        const a = data?.answer;
        if (a && ['A', 'B', 'C', 'D'].includes(String(a.answerKey))) {
          return {
            question: String(a.question ?? question).trim(),
            answerKey: a.answerKey,
            optionTexts: a.optionTexts ?? {},
          };
        }
        this.lastError = `中继响应异常: ${(data?.error ?? 'unknown').toString().slice(0, 120)}`;
        return null; // 服务端明确返回但解析失败:与直连行为一致
      }
      this.lastError = `中继 HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}`;
      // 404 = 服务端未部署该路由;503 = 服务端未配 key → 回退直连
    } catch (e: any) {
      this.lastError = `中继请求异常: ${e?.message ?? e}${e?.cause ? ` | cause: ${e.cause}` : ''}`;
      // 网络异常 → 回退直连
    }
    return this.direct ? this.direct.askQuizAnswer(screenshot, question, options) : null;
  }
}
