/**
 * 短版视频模式：单版本卡冲入 + 条目逐条淡入 + 尾卡（7 秒，每期一条）。
 *   npm run changelog-video -- --latest [--out <mp4>]
 * 内容源 = package.json build.releaseInfo.releaseNotes（与海报同源）。
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseChangelog } from './changelog-card-parse';
import { releaseNotesText } from './changelog-card';
import { computeLatestTimeline } from './changelog-video-timeline';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LABELS: Record<string, string> = { new: '新增', opt: '优化', fix: '修复' };

export function buildLatestHtml(data: ReturnType<typeof parseChangelog>): string {
  let body = '';
  let idx = 0;
  for (const g of data.groups) {
    body += `<div class="label ${g.key}">${LABELS[g.key]}</div>`;
    for (const [i, it] of g.items.entries()) {
      const seg = it.segments.map(s => s.note ? `<span class="note">${esc(s.text)}</span>` : esc(s.text)).join('');
      body += `<div class="item ${g.key} ${it.hang ? 'hang' : ''}" data-d="${(1.0 + idx * 0.15).toFixed(2)}"><span class="no">${i + 1}</span><span class="tx">${seg}</span></div>`;
      idx++;
    }
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#000}
.stage{width:1080px;height:1920px;position:relative;overflow:hidden;background:#0b1220;font-family:'Microsoft YaHei','Segoe UI',sans-serif;color:#e2e8f0;text-align:center}
.card{position:absolute;inset:0;background:radial-gradient(120% 60% at 50% 0%,#1e3a5f 0%,#0f172a 55%);display:flex;flex-direction:column;justify-content:flex-start;padding-top:300px;will-change:transform,opacity}
.eyebrow{font-size:30px;letter-spacing:.5em;color:#7c8aa5}
.ver{font-size:170px;font-weight:900;color:#fff;line-height:1.05;margin-top:20px}
.gline{width:130px;height:9px;background:#fbbf24;margin:36px auto 0;border-radius:5px}
.body{flex:1;display:flex;flex-direction:column;justify-content:flex-start;padding:70px 110px 0;text-align:left}
.label{display:inline-block;font-size:40px;font-weight:800;padding:10px 36px;border-radius:12px;align-self:flex-start;margin-bottom:20px}
.label.new{background:#fbbf24;color:#78350f}
.label.opt{background:#38bdf8;color:#0c4a6e}
.label.fix{background:#334155;color:#cbd5e1;margin-top:44px}
.item{display:flex;align-items:baseline;padding:16px 0;font-size:42px;line-height:1.6}
.item .no{flex:0 0 64px;font-size:34px;font-weight:800}
.item .tx{display:block}
.item.new .tx{color:#f8fafc;font-weight:600}
.item.new .no{color:#fbbf24}
.item.opt .tx{color:#e2e8f0;font-weight:600}
.item.opt .no{color:#38bdf8}
.item.fix .tx{color:#9fb0c4;font-weight:500}
.item.fix .no{color:#5b6b82}
.item.hang .tx{text-indent:-.5em}
.note{font-size:34px;color:#7c8aa5}
.endmask{position:absolute;inset:0;background:rgba(15,23,42,.94);opacity:0;z-index:490}
.endcard{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;opacity:0;z-index:500}
.endcard .big{font-size:84px;font-weight:900;color:#fff}
.endcard .big b{color:#fbbf24;font-size:110px}
.endcard .sub{font-size:40px;color:#94a3b8;margin-top:60px}
.bar{position:absolute;bottom:0;left:0;height:12px;background:#fbbf24;width:0;z-index:600}
.foot{position:absolute;bottom:40px;left:0;right:0;font-size:32px;color:#fbbf24;opacity:.9;z-index:600}
</style></head><body>
<div class="stage">
  <div class="card" id="c0">
    <div class="eyebrow">VERSION UPDATE</div>
    <div class="ver">${esc(data.version)}</div>
    <div class="gline"></div>
    <div class="body">${body}</div>
  </div>
  <div class="endmask" id="mask"></div>
  <div class="endcard" id="end"><div class="big"><b>${esc(data.version)}</b> 已发布</div><div class="sub">每一次更新，都在变强</div></div>
  <div class="bar" id="bar"></div>
  <div class="foot">⚔️ ROK助手 · 让游戏省心</div>
</div>
<script>
window.__seek = function (ms) {
  const t = ms / 1000;
  const card = document.getElementById('c0');
  let scale = 1, op = 1;
  if (t < 0.8) { const e = 1 - Math.pow(1 - Math.min(t / 0.8, 1), 3); scale = 0.35 + 0.65 * e; op = Math.min(t / 0.25, 1); }
  card.style.transform = 'scale(' + scale.toFixed(3) + ')';
  card.style.opacity = Math.max(0, Math.min(1, op)).toFixed(3);
  document.querySelectorAll('.item').forEach(function (el) {
    const d = Number(el.getAttribute('data-d'));
    const q = Math.min(Math.max((t - d) / 0.3, 0), 1);
    el.style.opacity = q.toFixed(3);
    el.style.transform = 'translateY(' + (8 * (1 - q)).toFixed(1) + 'px)';
  });
  const mask = document.getElementById('mask'), end = document.getElementById('end');
  if (t >= 4.2) {
    const q = Math.min((t - 4.2) / 0.4, 1);
    mask.style.opacity = q;
    end.style.opacity = q;
    end.style.transform = 'scale(' + (0.94 + 0.06 * q).toFixed(3) + ')';
  } else { mask.style.opacity = 0; end.style.opacity = 0; }
  document.getElementById('bar').style.width = Math.min(t / 7.0 * 100, 100) + '%';
};
</script></body></html>`;
}

export async function runLatest(outOverride?: string): Promise<void> {
  const pkgPath = path.join(__dirname, '..', 'package.json');
  const notes = releaseNotesText(JSON.parse(fs.readFileSync(pkgPath, 'utf-8')));
  const data = parseChangelog(notes);
  console.log(`[video] 短版模式：v${data.version}，分组 ${data.groups.map(g => g.key + '×' + g.items.length).join(' / ')}`);
  if (data.groups.length === 0) throw new Error('releaseNotes 没有可渲染的条目');

  const timeline = computeLatestTimeline(30);
  const tmp = os.tmpdir();
  const htmlPath = path.join(tmp, 'latest-video.html');
  fs.writeFileSync(htmlPath, buildLatestHtml(data), 'utf-8');
  const out = outOverride || path.join(os.homedir(), 'Desktop', `更新视频-${data.version}.mp4`);

  const framesDir = path.join(tmp, 'latest-video-frames');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const captureScript = path.join(__dirname, 'changelog-video-capture.cjs');
  const electronPath = require('electron') as unknown as string;
  const cap = spawnSync(electronPath, [captureScript, htmlPath, framesDir, String(timeline.fps), String(timeline.frames)], { stdio: 'inherit' });
  if (cap.status !== 0) throw new Error(`截屏失败，electron 退出码 ${cap.status}`);

  const ffmpeg = fs.existsSync(path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe'))
    ? path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe')
    : 'ffmpeg';
  const silentPath = path.join(tmp, 'latest-silent.mp4');
  const enc = spawnSync(ffmpeg, ['-y', '-framerate', String(timeline.fps), '-i', path.join(framesDir, 'f%05d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', silentPath], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (enc.status !== 0) throw new Error('ffmpeg 编码失败');

  // 音频：BGM 低音量铺底（无打字音、无卡点声）
  const bgmPath = path.join(__dirname, '..', 'tools', 'sfx', 'bgm-trap-electro-126.mp3');
  const audioPath = path.join(tmp, 'latest-audio.wav');
  const muxArgs: string[] = ['-y', '-i', silentPath];
  let hasAudio = false;
  if (fs.existsSync(bgmPath)) {
    const mix = spawnSync(ffmpeg, ['-y', '-i', bgmPath, '-af', 'atrim=0:' + timeline.total.toFixed(2) + ',volume=0.3', '-ac', '1', '-ar', '44100', audioPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (mix.status !== 0) throw new Error('音频合成失败');
    muxArgs.push('-i', audioPath);
    hasAudio = true;
    console.log('[video] 音频: BGM(Trap Electro Vibes)');
  }
  muxArgs.push('-c:v', 'copy');
  if (hasAudio) muxArgs.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  muxArgs.push('-movflags', '+faststart', out);
  const mux = spawnSync(ffmpeg, muxArgs, { stdio: ['ignore', 'ignore', 'inherit'] });
  if (mux.status !== 0) throw new Error('ffmpeg 混音失败');

  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.rmSync(silentPath, { force: true });
  console.log(`[video] 完成: ${out}`);
}
