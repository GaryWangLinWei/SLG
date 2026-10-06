/**
 * 游戏 OCR 高频混淆字符表。
 *
 * 游戏内字体的 OCR 结果存在稳定的形近混淆（如"佝偻病"被读成"伯偿病"、
 * 元素符号 Sb 被读成 St）。把同组内的字符归一到组首字符后，两侧文本即可
 * 在"混淆等价"的意义上做精确包含/相似度比对。
 *
 * 只收录有真实日志证据或极高频的混淆对；新发现一对就在对应组里加一个字符。
 * 归一化是单遍映射：每个字符只映射到"所属组"的组首字符，因此同一字符只能
 * 出现在一个组里；整组合并成一个组即可表达链式混淆（如 6/b/t/f 互混）。
 */
export const OCR_CONFUSION_GROUPS: string[][] = [
  ['0', 'o', 'O', '〇'],
  ['1', 'l', 'i', 'I'],
  ['5', 's', 'S'],
  ['6', 'b', 't', 'f'], // Sb 被读成 St；s/5、b/6、t/f 同为游戏字体的拉丁/数字互混
  ['佝', '伯'],
  ['偻', '偿'],
  ['猫', '猎'], // 大熊猫被读成"大熊猎"（2026-09-30 真实案例）
  ['戎', '戏'], // 戎马一生被读成"戏马一生"（2026-10-05 笔记本首条云端别名，真实案例）
];

const CANON: Map<string, string> = new Map();
for (const group of OCR_CONFUSION_GROUPS) {
  for (const ch of group) CANON.set(ch, group[0]);
}

/** 把文本中所有混淆字符替换为所属组的组首字符（单遍映射） */
export function canonicalizeOcr(s: string): string {
  if (!s) return s;
  let out = '';
  for (const ch of s) out += CANON.get(ch) ?? ch;
  return out;
}

/**
 * 乱码别名表：整串级替换，处理混淆字符表覆盖不了的多字乱码。
 * 只收"同一选项被 OCR 稳定读成同一乱码"的高频案例（带日志日期）。
 * 替换方向：OCR 乱码 → 题库答案文本。
 */
export const OCR_GARBLED_ALIASES: Array<[string, string]> = [
  ['吊洁', '一只鸟'], // 精卫填海题选项"一只鸟"，2026-09-23/25/30 连续 4 次被读成"吊洁"
  ['灰鲱埔', '鮟鱇鱼'], // 发光鱼题选项"鮟鱇鱼"，2026-09-30/10-06 连续被读成"灰鲱埔"
  ['玑丽-居里', '玛丽·居里'], // 居里题选项"玛丽·居里"，2026-10-06 被读成"玑丽-居里"
];

/** 在混淆字符归一化之前应用乱码别名替换 */
export function applyGarbledAliases(s: string, dynamic: Array<[string, string]> = []): string {
  if (!s) return s;
  let out = s;
  for (const [garbled, truth] of [...dynamic, ...OCR_GARBLED_ALIASES]) {
    // 单字符乱码只允许整串等值替换(replaceAll 会误伤其他选项文本的子串)
    if (garbled.length === 1) {
      if (out === garbled) out = truth;
      continue;
    }
    if (out.includes(garbled)) out = out.replaceAll(garbled, truth);
  }
  return out;
}

/**
 * 动态乱码别名（自动学习层）：
 * quizMaster 在豆包兜底答对后把 (被点选项 OCR 乱码 → 正确答案文本) 记入
 * ~/.slg-automation/quiz-aliases.json，同一对出现 ≥2 次自动生效。
 * 这里只负责读取（60s 缓存），收录逻辑在 quizMaster 侧。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ALIAS_TTL_MS = 60_000;
let aliasCache: { pairs: Array<[string, string]>; loadedAt: number } = { pairs: [], loadedAt: 0 };

/** 动态别名文件路径（env 可覆盖，便于测试隔离） */
export function getAliasFilePath(): string {
  return process.env.SLG_QUIZ_ALIAS_FILE || path.join(os.homedir(), '.slg-automation', 'quiz-aliases.json');
}

export function loadDynamicAliases(): Array<[string, string]> {
  const now = Date.now();
  if (now - aliasCache.loadedAt < ALIAS_TTL_MS) return aliasCache.pairs;
  try {
    const raw = JSON.parse(fs.readFileSync(getAliasFilePath(), 'utf8'));
    const pairs = Array.isArray(raw?.pairs)
      ? raw.pairs.filter((p: unknown): p is [string, string] =>
          Array.isArray(p) && p.length === 2 && typeof p[0] === 'string' && typeof p[1] === 'string')
      : [];
    aliasCache = { pairs, loadedAt: now };
  } catch {
    aliasCache = { pairs: [], loadedAt: now };
  }
  return aliasCache.pairs;
}

/** 测试/内部用：清空动态别名缓存 */
export function resetAliasCache(): void {
  aliasCache = { pairs: [], loadedAt: 0 };
}
