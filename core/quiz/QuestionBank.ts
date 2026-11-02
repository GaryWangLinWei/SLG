import { matchQuestion } from './quizMatch';

export interface BankEntryWithStatus {
  question: string;
  answer: string;
  /** 证据分级:confirmed(已验证)/provisional(仅AI上报)/disputed(被答错实锤,跳过) */
  status: string;
}

export class QuestionBank {
  private entries: BankEntryWithStatus[] = [];
  private etag: string | null = null;
  private aliases: Array<[string, string]> = [];
  private aliasEtag: string | null = null;

  constructor(private authServerUrl: string) {}

  async refresh(token: string): Promise<void> {
    try {
      // ETag 协商:题库未变时服务端 304 空体,周末集中答题的 GET 带宽开销降 ~99%
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (this.etag) headers['If-None-Match'] = this.etag;
      const res = await fetch(`${this.authServerUrl}/api/quiz/questions`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 304) return; // 未变化,保留现有题库
      if (!res.ok) return;
      this.etag = res.headers.get('etag');
      const data: any = await res.json();
      if (data?.success && Array.isArray(data.questions)) {
        this.entries = data.questions.map((q: any) => ({
          question: String(q.question ?? ''),
          answer: String(q.answer ?? ''),
          status: String(q.status ?? 'confirmed'),
        }));
      }
    } catch {
      // 网络失败:保留现有题库,走 AI 兜底
    }
  }

  query(question: string): string | null {
    // disputed(已被答错实锤)的条目不可信,跳过走 AI 兜底
    const usable = this.entries.filter((e) => e.status !== 'disputed');
    // 信任级:confirmed 优先于 provisional(AI 上报未验证)。provisional 只在没有
    // 任何 confirmed 命中时才使用——2026-11-02 居里案例:AI 猜错的 provisional
    // 重复条目与干净 confirmed 条目文本一致时,旧逻辑按遍历顺序胜出 → 反复答错。
    const confirmedHit = matchQuestion(question, usable.filter((e) => e.status !== 'provisional'));
    if (confirmedHit) return confirmedHit;
    return matchQuestion(question, usable.filter((e) => e.status === 'provisional'));
  }

  async reportCorrect(token: string, question: string, answer: string, source: 'ai' | 'revealed' = 'ai'): Promise<void> {
    try {
      await fetch(`${this.authServerUrl}/api/quiz/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question, answer, source }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // 上报失败不影响本地答题流程
    }
  }

  /** 拉取云端乱码别名(ETag 协商);失败静默保留现有 */
  async refreshAliases(token: string): Promise<void> {
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (this.aliasEtag) headers['If-None-Match'] = this.aliasEtag;
      const res = await fetch(`${this.authServerUrl}/api/quiz/aliases`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 304) return;
      if (!res.ok) return;
      this.aliasEtag = res.headers.get('etag');
      const data: any = await res.json();
      if (data?.success && Array.isArray(data.aliases)) {
        this.aliases = data.aliases
          .map((a: any) => [String(a.garbled ?? ''), String(a.truth ?? '')] as [string, string])
          .filter(([g, t]: [string, string]) => g && t);
      }
    } catch {
      // 网络失败:保留现有别名
    }
  }

  getAliases(): Array<[string, string]> {
    return this.aliases;
  }

  /** 上报本地学习的乱码别名(激活时调用一次),失败静默 */
  async reportAlias(token: string, garbled: string, truth: string): Promise<void> {
    try {
      await fetch(`${this.authServerUrl}/api/quiz/aliases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ garbled, truth }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // 上报失败不影响本地答题流程
    }
  }

  /** 上报一条答题事件(全平台统计用),失败静默 */
  async reportEvent(
    token: string,
    question: string,
    answer: string,
    outcome: 'correct' | 'wrong' | 'unknown',
    source: 'bank' | 'ai' | 'unknown'
  ): Promise<void> {
    try {
      await fetch(`${this.authServerUrl}/api/quiz/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question, answer, outcome, source }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // 上报失败不影响本地答题流程
    }
  }
}
