/**
 * 海报卡片 HTML 模板：视觉 = 已确认的 C 海报风 v7
 * （.superpowers/brainstorm/1805-1794497391/content/card-c-v7.html）逐字搬运，
 * 类名前缀 cl7- → cc-。卡片宽 340px，渲染层以 zoomFactor 3 输出 1020px 物理 PNG。
 */
import type { ChangelogCardData, ChangelogItem } from './changelog-card-parse';

const GROUP_LABELS: Record<ChangelogCardData['groups'][number]['key'], string> = {
  new: '新增',
  opt: '优化',
  fix: '修复',
};

function renderItem(item: ChangelogItem & { keyClass: string }, no: number): string {
  const body = item.segments
    .map(s => (s.note ? `<span class="cc-note">${escapeHtml(s.text)}</span>` : escapeHtml(s.text)))
    .join('');
  return `<div class="cc-item ${item.keyClass} ${item.hang ? 'hang' : ''}"><span class="cc-no">${no}</span><span class="tx">${body}</span></div>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function fillTemplate(data: ChangelogCardData, dateText: string): string {
  const groupsHtml = data.groups
    .map(g => {
      const label = `<div class="cc-label ${g.key}">${GROUP_LABELS[g.key]}</div>`;
      const items = g.items.map((it, i) => renderItem({ ...it, keyClass: g.key }, i + 1)).join('\n          ');
      return `          ${label}\n          ${items}`;
    })
    .join('\n          ');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: transparent; }
  .cc-card { width:340px; margin:0 auto; background:radial-gradient(120% 90% at 50% 0%,#1e3a5f 0%,#0f172a 55%); border-radius:16px; overflow:hidden; font-family:'Microsoft YaHei','Segoe UI',sans-serif; color:#e2e8f0; text-align:center; display:flex; flex-direction:column; }
  .cc-head { padding:24px 20px 14px; flex-shrink:0; }
  .cc-eyebrow { font-size:10px; letter-spacing:.4em; color:#7c8aa5; }
  .cc-ver { font-size:32px; font-weight:900; color:#fff; line-height:1.15; margin-top:4px; }
  .cc-line { width:40px; height:3px; background:#fbbf24; margin:10px auto 0; border-radius:2px; }
  .cc-date { font-size:10.5px; color:#64748b; margin-top:7px; }
  .cc-body { padding:10px 22px 16px; text-align:left; }
  .cc-label { display:inline-block; font-size:13px; font-weight:800; padding:3px 12px; border-radius:5px; margin-bottom:7px; }
  .cc-label.new { background:#fbbf24; color:#78350f; }
  .cc-label.opt { background:#38bdf8; color:#0c4a6e; }
  .cc-label.fix { background:#334155; color:#cbd5e1; margin-top:14px; }
  .cc-item { display:flex; align-items:baseline; padding:4.5px 0; font-size:13px; line-height:1.55; }
  .cc-item .cc-no { flex:0 0 22px; font-size:11px; font-weight:800; }
  .cc-item .tx { display:block; }
  .cc-item.hang .tx { text-indent:-.5em; }
  .cc-item.new .tx { color:#f8fafc; font-weight:600; }
  .cc-item.new .cc-no { color:#fbbf24; }
  .cc-item.opt .tx { color:#e2e8f0; font-weight:600; }
  .cc-item.opt .cc-no { color:#38bdf8; }
  .cc-item.fix .tx { color:#9fb0c4; font-weight:500; }
  .cc-item.fix .cc-no { color:#5b6b82; }
  .cc-note { font-size:11px; color:#7c8aa5; }
  .cc-foot { background:rgba(251,191,36,.1); padding:11px; font-size:11px; color:#fbbf24; flex-shrink:0; }
</style>
</head>
<body>
  <div class="cc-card">
    <div class="cc-head">
      <div class="cc-eyebrow">VERSION UPDATE</div>
      <div class="cc-ver">${escapeHtml(data.version)}</div>
      <div class="cc-line"></div>
      <div class="cc-date">${escapeHtml(dateText)} 发布</div>
    </div>
    <div class="cc-body">
          ${groupsHtml}
    </div>
    <div class="cc-foot">⚔️ ROK助手 · 让游戏省心</div>
  </div>
</body>
</html>
`;
}
