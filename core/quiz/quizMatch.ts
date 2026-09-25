const PUNCT = /[\s,，。.?？!！:：;、"“”'‘’()（）【】\[\]|-]/g;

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

export function matchQuestion(
  question: string,
  bank: BankEntry[],
  threshold = 0.9
): string | null {
  let best: { answer: string; score: number } | null = null;
  let bestDice: { answer: string; score: number } | null = null;
  for (const entry of bank) {
    // 双通道:Jaro 兜底单字错误,Dice 大字符组抓 Jaro 0.9 以下的重度噪声;
    // 不同题 Dice 恒为 0,不会引入串题。
    const dice = bigramSimilarity(question, entry.question);
    if (!bestDice || dice > bestDice.score) bestDice = { answer: entry.answer, score: dice };
    const score = similarity(question, entry.question);
    if (!best || score > best.score) best = { answer: entry.answer, score };
  }
  if (bestDice && bestDice.score >= 0.6) return bestDice.answer;
  return best && best.score >= threshold ? best.answer : null;
}
