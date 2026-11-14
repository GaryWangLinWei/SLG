/**
 * 更新日志 txt 解析器：取第一个版本段，按行首动词分组（新增/优化/修复），
 * 供海报卡片模板渲染。规则见 docs/superpowers/specs/2026-11-13-changelog-card-design.md。
 */

export interface ChangelogItem {
  segments: Array<{ text: string; note: boolean }>;
  hang: boolean;
}

export interface ChangelogCardData {
  version: string;
  groups: Array<{
    key: 'new' | 'opt' | 'fix';
    items: ChangelogItem[];
  }>;
}

const GROUP_ORDER: Array<ChangelogCardData['groups'][number]['key']> = ['new', 'opt', 'fix'];

// 行首动词 → 分组；标签已表达动词含义，正文里剥掉避免"FIX·修复 修复xxx"重复
const VERBS: Array<[RegExp, ChangelogCardData['groups'][number]['key']]> = [
  [/^修复/, 'fix'],
  [/^(?:增加|新增)/, 'new'],
  [/^优化/, 'opt'],
];

function splitNoteSegments(text: string): ChangelogItem['segments'] {
  const segments: ChangelogItem['segments'] = [];
  // 全角括号备注（…）拆成 note 段；支持多处
  const re = /（[^）]*）/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) segments.push({ text: text.slice(last, m.index), note: false });
    segments.push({ text: m[0], note: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), note: false });
  return segments;
}

export function parseChangelog(text: string): ChangelogCardData {
  const lines = text.split(/\r?\n/);
  const versionRe = /^\s*(\d+(?:\.\d+)+)更新内容/;
  const historyRe = /^—+历史修改/;

  // 取第一个版本段；若先撞上历史分隔符，说明当前版本段缺失（忘写或标题写错），
  // 此时把历史段当当前版渲染会向用户群发过期内容——必须报错而不是静默继续
  let version = '';
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (historyRe.test(lines[i])) break;
    const m = lines[i].match(versionRe);
    if (m) {
      version = m[1];
      start = i + 1;
      break;
    }
  }
  if (start === -1) {
    throw new Error('未找到当前版本段头（形如 "1.3.6更新内容" 的行）。若该行出现在"————历史修改————"之后，说明最新版本段缺失或标题写错。');
  }

  const buckets: Record<ChangelogCardData['groups'][number]['key'], ChangelogItem[]> = {
    new: [], opt: [], fix: [],
  };
  let lastGroup: ChangelogCardData['groups'][number]['key'] | null = null;

  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (versionRe.test(line) || historyRe.test(line)) break; // 段终止
    // 带编号（1.xxx / 1、xxx / 1．xxx）或无编号的非空行都算条目——
    // 历史日志里 1.0.2~1.2.2 等早期版本没有编号前缀，跳过会产出空卡片
    const numbered = line.match(/^\s*\d+[.、．]\s*(.*?)\s*$/);
    const content = (numbered ? numbered[1] : line.trim());
    if (!content) continue; // 空行

    let text = content;
    let key: ChangelogCardData['groups'][number]['key'] | null = null;
    for (const [re, k] of VERBS) {
      if (re.test(text)) {
        key = k;
        text = text.replace(re, '').trim();
        break;
      }
    }
    if (!key) key = lastGroup ?? 'new'; // 无动词归最近一组
    lastGroup = key;

    const segments = splitNoteSegments(text);
    buckets[key].push({
      segments,
      hang: (segments[0]?.text ?? '').startsWith('「'),
    });
  }

  return {
    version,
    groups: GROUP_ORDER.filter(k => buckets[k].length > 0).map(key => ({ key, items: buckets[key] })),
  };
}
