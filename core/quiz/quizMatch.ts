// ‖/｜/∣/│:OCR 常把装饰竖线/分隔符读进题干(2026-11-02 居里案例:"‖唯一一位…"),
// 不归一化会造出与干净条目不一致的重复题库条目
const PUNCT = /[\s,，。.?？!！:：;、"“”'‘’()（）【】\[\]|-‖｜∣│]/g;

export function normalizeQuestion(s: string): string {
  return s.replace(PUNCT, '');
}

export function similarity(a: string, b: string): number {
  const x = normalizeQuestion(a);
  const y = normalizeQuestion(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  // Jaro 相似度:OCR 个别字符错误仍能保持高分(单字替换 9 字串 ≈ 0.926)
  return jaro(x, y);
}

/**
 * Dice 大字符组(bigram)相似度:同题 OCR 噪声实测 0.78~1.0,不同题恒为 0,
 * 区分度远高于 Jaro(同构句式的不同题 Jaro 也可达 0.44)。短串(<5 字)没有
 * 足够的 bigram,返回 0 退回 Jaro 判定。
 */
export function bigramSimilarity(a: string, b: string): number {
  const x = normalizeQuestion(a);
  const y = normalizeQuestion(b);
  if (x.length < 5 || y.length < 5) return 0;
  if (x === y) return 1;
  const grams = (s: string) => {
    const out = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
    return out;
  };
  const gx = grams(x);
  const gy = grams(y);
  let inter = 0;
  for (const [g, n] of gx) inter += Math.min(n, gy.get(g) ?? 0);
  const total = (x.length - 1) + (y.length - 1);
  return (2 * inter) / total;
}

function jaro(a: string, b: string): number {
  const aLen = a.length;
  const bLen = b.length;
  const window = Math.floor(Math.max(aLen, bLen) / 2) - 1;
  if (window < 0) return a === b ? 1 : 0;
  const aMatch = new Array<boolean>(aLen).fill(false);
  const bMatch = new Array<boolean>(bLen).fill(false);
  let matches = 0;
  for (let i = 0; i < aLen; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(bLen - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (!bMatch[j] && a[i] === b[j]) {
        aMatch[i] = true;
        bMatch[j] = true;
        matches++;
        break;
      }
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < aLen; i++) {
    if (aMatch[i]) {
      while (!bMatch[k]) k++;
      if (a[i] !== b[k]) transpositions++;
      k++;
    }
  }
  transpositions /= 2;
  return (matches / aLen + matches / bLen + (matches - transpositions) / matches) / 3;
}

export interface BankEntry {
  question: string;
  answer: string;
}

/** 最佳答案与次优(不同答案)的分数差小于该值时视为歧义,拒绝作答 */
const AMBIGUITY_MARGIN = 0.05;

interface Ranked {
  answer: string;
  score: number;
  second: { answer: string; score: number } | null;
}

function rank(entries: BankEntry[], scoreOf: (e: BankEntry) => number): Ranked | null {
  let bestAnswer: string | null = null;
  let bestScore = -1;
  let secondAnswer: string | null = null;
  let secondScore = -1;
  for (const entry of entries) {
    const score = scoreOf(entry);
    if (score > bestScore) {
      // 旧最优若答案不同,降级为次优
      if (bestAnswer !== null && bestAnswer !== entry.answer) {
        secondAnswer = bestAnswer;
        secondScore = bestScore;
      }
      bestAnswer = entry.answer;
      bestScore = score;
    } else if (entry.answer !== bestAnswer && score > secondScore) {
      secondAnswer = entry.answer;
      secondScore = score;
    }
  }
  if (bestAnswer === null) return null;
  return {
    answer: bestAnswer,
    score: bestScore,
    second: secondAnswer === null ? null : { answer: secondAnswer, score: secondScore },
  };
}

/**
 * 判定歧义:最佳与次优(答案不同)分数过于接近时不作答。
 * 2026-11-02 居里案例:OCR 前缀造出的重复条目与干净条目同分但答案不同,
 * 旧逻辑按遍历顺序取第一条(错误答案);同分的不同答案只能说明数据冲突,应拒绝。
 */
function ambiguous(r: Ranked | null): boolean {
  return !!r?.second && r.score - r.second.score < AMBIGUITY_MARGIN;
}

export function matchQuestion(
  question: string,
  bank: BankEntry[],
  threshold = 0.9
): string | null {
  // 双通道:Jaro 兜底单字错误,Dice 大字符组抓 Jaro 0.9 以下的重度噪声;
  // 不同题 Dice 恒为 0,不会引入串题。
  const diceRank = rank(bank, (e) => bigramSimilarity(question, e.question));
  const jaroRank = rank(bank, (e) => similarity(question, e.question));
  if (diceRank && diceRank.score >= 0.6) {
    return ambiguous(diceRank) ? null : diceRank.answer;
  }
  if (!jaroRank || jaroRank.score < threshold) return null;
  return ambiguous(jaroRank) ? null : jaroRank.answer;
}
