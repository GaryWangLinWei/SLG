import { api } from '../api/client';
import { appendLogLines } from './useHomeLoop';

export interface QuizTaskResult {
  ok: boolean;
  /** 一行结果摘要,供答题模式小窗显示 */
  summary: string;
}

/** 从后端日志提取一行摘要(对错判定 + 来源/入库状态,兜底最后一条) */
function summarize(logs: string[], ok: boolean): string {
  const strip = (l: string) => l.replace(/^\[[^\]]*\]\s*/, '').replace(/\[PluginContext\]\s*/g, '');
  const rev = [...logs].reverse();
  const verdict = rev.find((l) => /答对了|答错了|无法判定|豆包未返回|OCR 未能读出|无法定位|未配置豆包/.test(l));
  if (!verdict) {
    if (!ok) return '任务执行失败';
    const last = logs[logs.length - 1];
    return last ? strip(last) : '答题完成';
  }
  const text = strip(verdict);
  // 题库命中的题不用「已入库」字眼,避免让用户误以为是新题
  if (/题库命中/.test(logs.join('\n')) && /答对了/.test(text)) return `题库命中·${text}`;
  const lib = rev.find((l) => /已入库|不入库/.test(l));
  if (lib && lib !== verdict) return `${text}；${strip(lib)}`;
  return text;
}

/**
 * 触发一次国士无双答题(quiz-master action),Home 与答题模式小窗共用。
 * 豆包 key/模型不进前端:后端从本地文件 ~/.slg-automation/quiz.json 读取。
 * 结果写进首页日志面板(appendLogLines),小窗另取一行摘要显示。
 */
export async function runQuizTaskOnce(accountId: string): Promise<QuizTaskResult> {
  try {
    const res = await api.tasks.create(accountId, 'com.rok.automation', 'quiz-master', {});
    const taskId = res.task.id;
    await api.tasks.run(taskId);
    const result = await api.tasks.get(taskId);
    const logs = result.task.logs ?? [];
    const ok = result.task.status !== 'error';
    if (ok) {
      appendLogLines(logs.length > 0 ? logs : [`[${new Date().toLocaleTimeString()}] 答题完成（无日志返回）`]);
    } else {
      appendLogLines([...logs, `[${new Date().toLocaleTimeString()}] ❌ 答题任务失败`]);
    }
    return { ok, summary: summarize(logs, ok) };
  } catch (e: any) {
    appendLogLines([`[${new Date().toLocaleTimeString()}] ❌ 答题失败：${e?.message ?? e}`]);
    return { ok: false, summary: `答题失败：${e?.message ?? e}` };
  }
}
