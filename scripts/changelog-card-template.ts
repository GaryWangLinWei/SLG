/**
 * 海报卡片 HTML 模板：视觉 = 已确认的 C 海报风 v7
 * （.superpowers/brainstorm/1805-1794497391/content/card-c-v7.html）逐字搬运，
 * 类名前缀 cl7- → cc-。卡片宽 340px，渲染层以 zoomFactor 3 输出 1020px 物理 PNG。
 *
 * fillDouyinTemplate：抖音 9:16 变体（2026-11-14 定稿，内容与方形版完全一致）——
 * CSS 直出 1080px 宽、min-height:1920px（内容多时向下扩展）、内容向上对齐，
 * 渲染层无 zoom 直接 1080×1920。构图经用户 spike 确认（Desktop 预览图）。
 */
import type { ChangelogCardData, ChangelogItem } from './changelog-card-parse';

const GROUP_LABELS: Record<ChangelogCardData['groups'][number]['key'], string> = {
  new: '新增',
  opt: '优化',
  fix: '修复',
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function segmentsHtml(prefix: string, item: ChangelogItem): string {
  return item.segments
    .map(s => (s.note ? `<span class="${prefix}-note">${escapeHtml(s.text)}</span>` : escapeHtml(s.text)))
    .join('');
}

function renderItems(prefix: string, key: string, items: ChangelogItem[]): string {
  return items.map((it, i) =>
    `<div class="${prefix}-item ${key} ${it.hang ? 'hang' : ''}"><span class="${prefix}-no">${i + 1}</span><span class="tx">${segmentsHtml(prefix, it)}</span></div>`
  ).join('\n          ');
}

function renderGroups(prefix: string, data: ChangelogCardData): string {
  return data.groups
    .map(g => {
      const label = `<div class="${prefix}-label ${g.key}">${GROUP_LABELS[g.key]}</div>`;
      return `          ${label}\n          ${renderItems(prefix, g.key, g.items)}`;
    })
    .join('\n          ');
}

export function fillTemplate(data: ChangelogCardData, dateText: string): string {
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
  <div class="cc-card cc-root">
    <div class="cc-head">
      <div class="cc-eyebrow">VERSION UPDATE</div>
      <div class="cc-ver">${escapeHtml(data.version)}</div>
      <div class="cc-line"></div>
      <div class="cc-date">${escapeHtml(dateText)} 发布</div>
    </div>
    <div class="cc-body">
          ${renderGroups('cc', data)}
    </div>
    <div class="cc-foot">⚔️ ROK助手 · 让游戏省心</div>
  </div>
</body>
</html>
`;
}

export function fillDouyinTemplate(data: ChangelogCardData, dateText: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: transparent; }
  .cc-dy-card { width:1080px; min-height:1920px; background:radial-gradient(120% 60% at 50% 0%,#1e3a5f 0%,#0f172a 55%); font-family:'Microsoft YaHei','Segoe UI',sans-serif; color:#e2e8f0; text-align:center; display:flex; flex-direction:column; position:relative; overflow:hidden; }
  .cc-dy-head { padding-top:150px; flex-shrink:0; }
  .cc-dy-eyebrow { font-size:30px; letter-spacing:.5em; color:#7c8aa5; }
  .cc-dy-ver { font-size:170px; font-weight:900; color:#fff; line-height:1.05; margin-top:20px; }
  .cc-dy-line { width:130px; height:9px; background:#fbbf24; margin:36px auto 0; border-radius:5px; }
  .cc-dy-date { font-size:32px; color:#64748b; margin-top:28px; }
  .cc-dy-body { flex:1; display:flex; flex-direction:column; justify-content:flex-start; padding:80px 110px 0; text-align:left; }
  .cc-dy-label { display:inline-block; font-size:40px; font-weight:800; padding:10px 36px; border-radius:12px; margin-bottom:20px; align-self:flex-start; }
  .cc-dy-label.new { background:#fbbf24; color:#78350f; }
  .cc-dy-label.opt { background:#38bdf8; color:#0c4a6e; }
  .cc-dy-label.fix { background:#334155; color:#cbd5e1; margin-top:44px; }
  .cc-dy-item { display:flex; align-items:baseline; padding:16px 0; font-size:42px; line-height:1.6; }
  .cc-dy-item .cc-dy-no { flex:0 0 64px; font-size:34px; font-weight:800; }
  .cc-dy-item .tx { display:block; }
  .cc-dy-item.hang .tx { text-indent:-.5em; }
  .cc-dy-item.new .tx { color:#f8fafc; font-weight:600; }
  .cc-dy-item.new .cc-dy-no { color:#fbbf24; }
  .cc-dy-item.opt .tx { color:#e2e8f0; font-weight:600; }
  .cc-dy-item.opt .cc-dy-no { color:#38bdf8; }
  .cc-dy-item.fix .tx { color:#9fb0c4; font-weight:500; }
  .cc-dy-item.fix .cc-dy-no { color:#5b6b82; }
  .cc-dy-note { font-size:34px; color:#7c8aa5; }
  .cc-dy-foot { position:absolute; bottom:0; left:0; right:0; background:rgba(251,191,36,.1); padding:34px; font-size:34px; color:#fbbf24; }
</style>
</head>
<body>
  <div class="cc-dy-card cc-root">
    <div class="cc-dy-head">
      <div class="cc-dy-eyebrow">VERSION UPDATE</div>
      <div class="cc-dy-ver">${escapeHtml(data.version)}</div>
      <div class="cc-dy-line"></div>
      <div class="cc-dy-date">${escapeHtml(dateText)} 发布</div>
    </div>
    <div class="cc-dy-body">
          ${renderGroups('cc-dy', data)}
    </div>
    <div class="cc-dy-foot">⚔️ ROK助手 · 让游戏省心</div>
  </div>
</body>
</html>
`;
}
