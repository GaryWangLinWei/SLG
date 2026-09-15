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
  for (const entry of bank) {
    const score = similarity(question, entry.question);
    if (!best || score > best.score) best = { answer: entry.answer, score };
  }
  return best && best.score >= threshold ? best.answer : null;
}
