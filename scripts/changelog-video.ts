/**
 * 历史快闪视频生成 CLI：
 *   npm run changelog-video [--txt <路径>] [--out <mp4路径>] [--number <N>]
 * 内容源：桌面 更新日志.txt 的全部版本段（1.0.2 → 1.3.6），按时间正序快闪。
 * 结构：打字机封面（键盘音）→ 版本卡冲屏快闪（前慢后快）→ 尾卡「N 个版本 · 持续打磨」。
 * 产出 1080×1920 MP4（30fps，无 BGM——卡点音乐在抖音编辑器里配）。
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseAllChangelogs, computeTimeline, charTimes, synthTypingWav, composeAudioTrack, XOV, type HistorySection } from './changelog-video-timeline';
import { runLatest } from './changelog-video-latest';

const TYPING_TEXT = '一开始只是好奇AI的能力，尝试用它做一个游戏助手，结果……';

interface VideoArgs {
  txt: string;
  out: string;
  number: number;
  latest: boolean;
}

function parseVideoArgs(argv: string[]): VideoArgs {
  const args: VideoArgs = { txt: '', out: '', number: 36, latest: false };
  const flagsWithValues = ['--txt', '--out', '--number'] as const;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--latest') { args.latest = true; continue; }
    if (flagsWithValues.includes(a as typeof flagsWithValues[number])) {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`参数 ${a} 缺少值`);
      if (a === '--txt') args.txt = path.resolve(value);
      if (a === '--out') args.out = path.resolve(value);
      if (a === '--number') args.number = Number(value);
      i++;
      continue;
    }
    throw new Error(`未知参数 ${a}（支持: --txt --out --number --latest）`);
  }
  if (!args.txt) {
    const desktop = path.join(os.homedir(), 'Desktop');
    const exact = path.join(desktop, '更新日志.txt');
    if (fs.existsSync(exact)) args.txt = exact;
    else {
      const candidates = fs.readdirSync(desktop)
        .filter(f => /^更新日志.*\.txt$/.test(f))
        .map(f => ({ file: path.join(desktop, f), mtime: fs.statSync(path.join(desktop, f)).mtimeMs }))
        .sort((x, y) => y.mtime - x.mtime);
      if (candidates.length === 0) throw new Error('桌面未找到 更新日志.txt，请用 --txt 显式指定');
      args.txt = candidates[0].file;
    }
  }
  // 历史版默认输出在这里定；短版（--latest）由 runLatest 自行决定文件名，不能共用此前缀
  return args;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LABELS: Record<string, string> = { new: '新增', opt: '优化', fix: '修复' };

function buildHtml(cards: HistorySection[], timeline: ReturnType<typeof computeTimeline>, typedText: string, versionCount: number): string {
  const starts = JSON.stringify(timeline.starts.map(s => Number(s.toFixed(3))));
  const durs = JSON.stringify(timeline.durs.map(s => Number(s.toFixed(3))));
  const typingChars = typedText.length;

  // 打字封面：字符按 charTimes 逐个出现，光标闪烁，结束后冲屏
  // 版本卡：与 fillDouyinTemplate 同构
  const cardsHtml = cards.map((c, i) => {
    let inner = `<div class="eyebrow">VERSION UPDATE</div><div class="ver">${esc(c.version)}</div><div class="gline"></div><div class="body">`;
    for (const g of c.data.groups) {
      inner += `<div class="label ${g.key}">${LABELS[g.key]}</div>`;
      for (const [idx, it] of g.items.entries()) {
        const body = it.segments.map(s => s.note ? `<span class="note">${esc(s.text)}</span>` : esc(s.text)).join('');
        inner += `<div class="item ${g.key} ${it.hang ? 'hang' : ''}"><span class="no">${idx + 1}</span><span class="tx">${body}</span></div>`;
      }
    }
    inner += `</div>`;
    return `  <div class="card" id="c${i}">${inner}</div>`;
  }).join('\n');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#000}
.stage{width:1080px;height:1920px;position:relative;overflow:hidden;background:#0b1220;font-family:'Microsoft YaHei','Segoe UI',sans-serif;color:#e2e8f0;text-align:center}
.card{position:absolute;inset:0;opacity:0;background:radial-gradient(120% 60% at 50% 0%,#1e3a5f 0%,#0f172a 55%);display:flex;flex-direction:column;justify-content:flex-start;padding-top:260px;will-change:transform,opacity,filter}
.typecard{position:absolute;inset:0;background:radial-gradient(120% 60% at 50% 0%,#1e3a5f 0%,#0f172a 55%);display:flex;flex-direction:column;justify-content:flex-start;padding:560px 120px 0;text-align:left;will-change:transform,opacity,filter;z-index:400}
.typed{font-size:56px;line-height:1.9;color:#f8fafc;font-weight:600;word-break:break-all}
.caret{font-size:56px;color:#fbbf24}
.eyebrow{font-size:30px;letter-spacing:.5em;color:#7c8aa5}
.ver{font-size:170px;font-weight:900;color:#fff;line-height:1.05;margin-top:20px}
.gline{width:130px;height:9px;background:#fbbf24;margin:36px auto 0;border-radius:5px}
.body{flex:1;display:flex;flex-direction:column;justify-content:flex-start;padding:80px 110px 0;text-align:left}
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
.endcard{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;opacity:0}
.endcard .big{font-size:84px;font-weight:900;color:#fff}
.endcard .big b{color:#fbbf24;font-size:110px}
.endcard .sub{font-size:40px;color:#94a3b8;margin-top:60px}
.bar{position:absolute;bottom:0;left:0;height:12px;background:#fbbf24;width:0;border-radius:0 6px 0 0;z-index:600}
.foot{position:absolute;bottom:40px;left:0;right:0;font-size:32px;color:#fbbf24;opacity:.9;z-index:600}
</style></head><body>
<div class="stage">
  <div class="typecard" id="typecard"><div class="typed"><span id="typedText"></span><span class="caret" id="caret">▍</span></div></div>
${cardsHtml}
  <div class="endmask" id="mask"></div>
  <div class="endcard" id="end"><div class="big"><b>${versionCount}</b> 个版本 · 持续打磨</div><div class="sub">每一次更新，都在变强</div></div>
  <div class="bar" id="bar"></div>
  <div class="foot">⚔️ ROK助手 · 让游戏省心</div>
</div>
<script>
const TYPED_TEXT = ${JSON.stringify(typedText)};
const TYPING_CHARS = ${typingChars};
const TYPING_DUR = ${timeline.typingDur.toFixed(3)};
const CARDS = ${starts};
const DURS = ${durs};
const XOV = 0.35, END_T = ${timeline.endT.toFixed(3)}, TOTAL = ${timeline.total.toFixed(3)};
const ease = p => 1 - Math.pow(1 - p, 3);
window.__seek = function (ms) {
  const t = ms / 1000;
  // 打字封面：逐字出现 + 光标闪烁；结束后冲屏（放大模糊淡出）
  const tc = document.getElementById('typecard');
  const typedEl = document.getElementById('typedText');
  const caret = document.getElementById('caret');
  const typedEnd = TYPING_DUR - 1.0;                 // 最后 1s 停顿给"结果……"
  if (t < TYPING_DUR) {
    const shown = Math.min(TYPING_CHARS, TYPED_TEXT.length, Math.floor(Math.min(t, typedEnd) / typedEnd * TYPING_CHARS));
    typedEl.textContent = TYPED_TEXT.slice(0, Math.min(shown, TYPED_TEXT.length));
    caret.style.opacity = (t % 0.8) < 0.45 ? 1 : 0.15;
    tc.style.transform = t > typedEnd + 0.55 ? 'scale(' + (1 + (t - typedEnd - 0.55) * 2.2) + ')' : 'scale(1)';
    tc.style.opacity = t > typedEnd + 0.55 ? String(Math.max(0, 1 - (t - typedEnd - 0.55) * 2.4)) : '1';
    tc.style.filter = t > typedEnd + 0.55 ? 'blur(' + ((t - typedEnd - 0.55) * 10).toFixed(1) + 'px)' : 'none';
    tc.style.zIndex = 400;
    return;
  }
  tc.style.opacity = 0;
  for (let i = 0; i < CARDS.length; i++) {
    const el = document.getElementById('c' + i);
    const start = CARDS[i], dur = DURS[i];
    const isLast = i === CARDS.length - 1;
    const exitStart = start + dur - XOV;
    const endT2 = start + dur;
    if (t < start) { el.style.opacity = 0; el.style.transform = 'scale(0.2)'; continue; }   // 未进场（含最后一张）一律隐藏，防打字封面期间"鬼影"
    if (!isLast && t > endT2) { el.style.opacity = 0; continue; }
    let scale, opacity, blur;
    if (!isLast && t >= exitStart) {
      const q = Math.min((t - exitStart) / (endT2 - exitStart), 1);
      scale = 1.0 + q * 2.7;
      opacity = q < 0.5 ? 1 : Math.max(0, (1 - q) * 2);
      blur = q * 14;
    } else {
      const p = Math.min(Math.max((t - start) / (dur - XOV), 0), 1);   // 进场→驻留；最后一张驻留到结尾
      const e = ease(Math.min(p / 0.4, 1));
      scale = 0.2 + 0.8 * e;                                            // 驻留锁死 1.0，内容完整
      opacity = Math.min(p / 0.25, 1);
      blur = (1 - e) * 10;
    }
    el.style.transform = 'scale(' + scale.toFixed(3) + ')';
    el.style.opacity = Math.max(0, Math.min(1, opacity)).toFixed(3);
    el.style.filter = blur > 0.3 ? 'blur(' + blur.toFixed(1) + 'px)' : 'none';
    el.style.zIndex = 10 + i;
  }
  const mask = document.getElementById('mask'), end = document.getElementById('end');
  if (t >= END_T) {
    const q = Math.min((t - END_T) / 0.5, 1);
    mask.style.opacity = q;
    end.style.opacity = q;
    end.style.transform = 'scale(' + (0.94 + 0.06 * q) + ')';
    end.style.zIndex = 500;
  } else { mask.style.opacity = 0; end.style.opacity = 0; }
  document.getElementById('bar').style.width = Math.min(t / TOTAL * 100, 100) + '%';
};
</script></body></html>`;
}

async function main(): Promise<void> {
  const args = parseVideoArgs(process.argv.slice(2));
  if (args.latest) { await runLatest(args.out || undefined); return; }
  console.log(`[video] 内容源: ${args.txt}`);
  const all = parseAllChangelogs(fs.readFileSync(args.txt, 'utf-8'));
  if (all.length === 0) throw new Error('未解析到任何版本段');
  const cards = [...all].reverse();                   // txt 最新在前 → 视频按 1.0.2→1.3.6 正序
  console.log(`[video] ${cards.length} 个版本: ${cards.map(c => c.version).join(', ')}`);

  // 打字封面时长 = 最后一个字符时刻 + 1s 停顿
  const cts = charTimes(TYPING_TEXT);
  const typingDur = cts[cts.length - 1] / 1000 + 1.0;
  const timeline = computeTimeline(cards.length, { typingDur, fps: 30 });
  console.log(`[video] 总长 ${timeline.total.toFixed(1)}s，${timeline.frames} 帧 @${timeline.fps}fps`);

  const tmp = os.tmpdir();
  const htmlPath = path.join(tmp, 'history-flash-video.html');
  fs.writeFileSync(htmlPath, buildHtml(cards, timeline, TYPING_TEXT, args.number), 'utf-8');

  // 打字键盘音：优先用真实录音采样（Mixkit 1387，已裁至打字时长）；缺失时回退合成音
  const wavPath = path.join(tmp, 'typing.wav');
  const typingAudioSrc = path.join(__dirname, '..', 'tools', 'sfx', 'typing-mixkit-1387.mp3');
  const ffmpeg0 = fs.existsSync(path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe'))
    ? path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe')
    : 'ffmpeg';
  if (fs.existsSync(typingAudioSrc)) {
    const conv = spawnSync(ffmpeg0, ['-y', '-i', typingAudioSrc, '-t', String(typingDur), '-ac', '1', '-ar', '44100', '-b:a', '128k', wavPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (conv.status !== 0) throw new Error('打字音裁剪失败');
    console.log('[video] 打字音: 真实录音采样 (Mixkit 1387)');
  } else {
    fs.writeFileSync(wavPath, synthTypingWav(cts.map(t => t / 1000)));
    console.log('[video] 打字音: 程序合成（未找到 tools/sfx/typing-mixkit-1387.mp3）');
  }

  // 逐帧截屏
  const framesDir = path.join(tmp, 'flash-video-frames');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const captureScript = path.join(__dirname, 'changelog-video-capture.cjs');
  const electronPath = require('electron') as unknown as string;
  const cap = spawnSync(electronPath, [captureScript, htmlPath, framesDir, String(timeline.fps), String(timeline.frames)], { stdio: 'inherit' });
  if (cap.status !== 0) throw new Error(`截屏失败，electron 退出码 ${cap.status}`);

  // 编码（无音轨）→ 混入键盘音
  const ffmpeg = fs.existsSync(path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe'))
    ? path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe')
    : 'ffmpeg';
  const silentPath = path.join(tmp, 'flash-video-silent.mp4');
  const enc = spawnSync(ffmpeg, ['-y', '-framerate', String(timeline.fps), '-i', path.join(framesDir, 'f%05d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', silentPath], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (enc.status !== 0) throw new Error('ffmpeg 编码失败');
  // 音频：BGM 铺底（低音量）+ 封面打字键盘音，合成整轨后混入
  const bgmPath = path.join(__dirname, '..', 'tools', 'sfx', 'bgm-trap-electro-126.mp3');
  const audioPath = path.join(tmp, 'flash-audio.wav');
  if (fs.existsSync(bgmPath)) {
    const mix = spawnSync(ffmpeg0, ['-y', '-i', wavPath, '-i', bgmPath, '-filter_complex', '[0:a]apad[ty];[1:a]atrim=0:' + timeline.total.toFixed(2) + ',volume=0.3[bg];[ty][bg]amix=inputs=2:duration=longest[a]', '-map', '[a]', '-t', timeline.total.toFixed(2), audioPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (mix.status !== 0) throw new Error('音频合成失败');
    console.log('[video] 音频: BGM(Trap Electro Vibes) + 打字键盘音');
  } else {
    fs.copyFileSync(wavPath, audioPath);
    console.log('[video] 音频: 仅打字音（未找到 tools/sfx/bgm-trap-electro-126.mp3）');
  }
  const outPath = args.out || path.join(os.homedir(), 'Desktop', '历史快闪.mp4');
  const mux = spawnSync(ffmpeg, ['-y', '-i', silentPath, '-i', audioPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', outPath], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (mux.status !== 0) throw new Error('ffmpeg 混音失败');

  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.rmSync(silentPath, { force: true });
  console.log(`[video] 完成: ${outPath}`);
}

if (require.main === module) {
  main().catch(err => {
    console.error('[video] 失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
