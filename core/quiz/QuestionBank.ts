import { matchQuestion, BankEntry } from './quizMatch';

export class QuestionBank {
  private entries: BankEntry[] = [];

  constructor(private authServerUrl: string) {}

  async refresh(token: string): Promise<void> {
    try {
      const res = await fetch(`${this.authServerUrl}/api/quiz/questions`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const data: any = await res.json();
      if (data?.success && Array.isArray(data.questions)) {
        this.entries = data.questions.map((q: any) => ({
          question: String(q.question ?? ''),
          answer: String(q.answer ?? ''),
        }));
      }
    } catch {
      // 网络失败:保持空库,走 AI 兜底
    }
  }

  query(question: string): string | null {
    return matchQuestion(question, this.entries);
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
}
