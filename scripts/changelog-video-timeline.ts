/**
 * 历史快闪视频的时间轴与打字声音合成。
 * 用户口径：版本数从第一个（未写入日志的）版本算起，共 36——封面/尾卡文案以此为准；
 * 实际渲染的卡片数以 txt 解析结果为准。
 */
import type { ChangelogCardData } from './changelog-card-parse';

export interface HistorySection {
  version: string;
  data: ChangelogCardData;
}

/** 解析全部版本段：兼容裸版本号头（1.0.2~1.0.4）与"X.Y.Z更新内容"两种形态 */
export function parseAllChangelogs(text: string): HistorySection[] {
  const lines = text.split(/\r?\n/);
  const sections: Array<{ version: string; lines: string[] }> = [];
  const headerRe = /^\s*(\d+(?:\.\d+)+)(?:更新内容)?\s*$/;   // 条目行 "1.修复xx" 不会命中（点后非数字）
  for (const line of lines) {
    const m = line.match(headerRe);
    if (m) {
      sections.push({ version: m[1], lines: [`${m[1]}更新内容`] });
      continue;
    }
    if (/^—+历史修改/.test(line)) continue;                  // 分隔符只是排版，段边界由版本头决定
    if (sections.length > 0) sections[sections.length - 1].lines.push(line);
  }
  // parseChangelog 是惰性依赖（避免循环引用 & 便于单测），这里动态引入
  const { parseChangelog } = require('./changelog-card-parse') as typeof import('./changelog-card-parse');
  return sections.map(s => ({ version: s.version, data: parseChangelog(s.lines.join('\n')) }));
}

export interface VideoTimeline {
  /** 每张卡片的进场时刻（秒），首卡在打字封面结束之后 */
  starts: number[];
  /** 每张卡片的停留时长（秒），前慢后快 */
  durs: number[];
  typingDur: number;
  /** 尾卡叠加时刻 = 最后一张完整退场时刻 */
  endT: number;
  total: number;
  frames: number;
  fps: number;
}

export const XOV = 0.35;  // 相邻卡片重叠（穿越衔接）
const END_DUR = 2.6;     // 尾卡停留
const MIN_DUR = 0.4;     // 快闪下限

/** 前慢后快节奏：从 0.85s 线性减速到 0.4s 下限 */
export function computeTimeline(count: number, opts?: { typingDur?: number; fps?: number }): VideoTimeline {
  const typingDur = opts?.typingDur ?? 5.2;
  const fps = opts?.fps ?? 30;
  const durs: number[] = [];
  for (let i = 0; i < count; i++) {
    durs.push(Math.max(MIN_DUR, 0.85 - i * 0.013));
  }
  const starts: number[] = [];
  let t = typingDur;
  for (let i = 0; i < count; i++) {
    starts.push(t);
    t += durs[i] - XOV;
  }
  const endT = t + XOV;
  const total = endT + END_DUR;
  return { starts, durs, typingDur, endT, total, frames: Math.round(total * fps), fps };
}

/** 每个字符的击键时刻（秒）。标点追加额外停顿，模拟真实打字节奏 */
export function charTimes(text: string, opts?: { perCharMs?: number; startMs?: number }): number[] {
  const perCharMs = opts?.perCharMs ?? 145;
  const startMs = opts?.startMs ?? 0;
  const times: number[] = [];
  let t = startMs;
  for (const ch of text) {
    times.push(t);
    t += perCharMs + ('，。…？！'.includes(ch) ? 220 : 0);
  }
  return times;
}

/** 打字音风格：blue=机械青轴（v1）；capacitive=电容清脆；typewriter=老式打字机；none=静音；
 *  mech-clacky=机械键盘 v2·清脆（亮 click + thock 两层分离）；mech-thock=机械键盘 v2·厚实（低频落底为主） */
export type TypingSoundStyle = 'blue' | 'capacitive' | 'typewriter' | 'none' | 'mech-clacky' | 'mech-thock';

/** 合成击键音轨：16bit 单声道 PCM WAV */
export function synthTypingWav(clickTimesSec: number[], sampleRate = 44100, style: TypingSoundStyle = 'blue'): Buffer {
  const last = clickTimesSec.length ? clickTimesSec[clickTimesSec.length - 1] : 0;
  const tail = style === 'typewriter' ? 0.4 : 0.15;   // typewriter 的铃音余量更长
  const totalSamples = Math.ceil((last + tail) * sampleRate);
  const pcm = Buffer.alloc(totalSamples * 2);
  if (style === 'none') {
    return Buffer.concat([buildWavHeader(pcm.length, sampleRate), pcm]);
  }
  // 确定性伪随机（同输入同输出，便于测试与复现）
  let seed = 0x9e3779b9;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const clickLen = Math.round((style === 'capacitive' ? 0.018 : style === 'typewriter' ? 0.07 : 0.045) * sampleRate);
  let keyIndex = 0;
  for (const tSec of clickTimesSec) {
    const start = Math.round(tSec * sampleRate);
    keyIndex++;
    const gain = 0.45 + rand() * 0.25;                    // 每键力度略有差异
    const thumpHz = style === 'capacitive' ? 2400 + rand() * 500
      : style === 'typewriter' ? 90 + rand() * 30
      : 150 + rand() * 60;
    for (let i = 0; i < clickLen && start + i < totalSamples; i++) {
      const tSec2 = i / sampleRate;
      const env = Math.exp(-tSec2 * (style === 'capacitive' ? 220 : style === 'typewriter' ? 55 : 90));
      const noise = (rand() * 2 - 1) * (style === 'capacitive' ? 0.15 : 0.6);
      const thump = Math.sin(2 * Math.PI * thumpHz * tSec2) * (style === 'capacitive' ? 0.9 : 0.5);
      const v = Math.round(Math.max(-1, Math.min(1, (noise + thump) * env * gain)) * 32767);
      const off = (start + i) * 2;
      const cur = pcm.readInt16LE(off);
      const mixed = Math.max(-32768, Math.min(32767, cur + v));   // 重叠击键叠加
      pcm.writeInt16LE(mixed, off);
    }
    // 老式打字机：每 8 键一声"叮"（回车铃）
    if (style === 'typewriter' && keyIndex % 8 === 0) {
      const dingLen = Math.round(0.3 * sampleRate);
      const dingStart = start + Math.round(0.02 * sampleRate);
      for (let i = 0; i < dingLen && dingStart + i < totalSamples; i++) {
        const tSec2 = i / sampleRate;
        const env = Math.exp(-tSec2 * 14);
        const v = Math.round(Math.sin(2 * Math.PI * 1400 * tSec2) * env * 0.35 * 32767);
        const off = dingStart + i;
        if (off + 1 < pcm.length) {
          const cur = pcm.readInt16LE(off);
          pcm.writeInt16LE(Math.max(-32768, Math.min(32767, cur + v)), off);
        }
      }
    }
    // 机械键盘 v2：两层分离——按下瞬间的亮 click（高通化差分噪声）+ 4ms 后落底 thock
    if (style === 'mech-clacky' || style === 'mech-thock') {
      const clickMs = 6, thockDelayMs = 4, thockMs = 26;
      const n1 = rand() * 2 - 1, n2 = rand() * 2 - 1;      // 相邻差分 ≈ 高通，保留"脆"的高频
      const hp = (n1 - n2) * 0.7;
      for (let i = 0; i < Math.round(clickMs / 1000 * sampleRate) && start + i < totalSamples; i++) {
        const env = Math.exp(-(i / sampleRate) * 500);
        const v = Math.round(hp * env * gain * 0.85 * 32767);
        const off = start + i;
        if (off + 1 < pcm.length) {
          const cur2 = pcm.readInt16LE(off);
          pcm.writeInt16LE(Math.max(-32768, Math.min(32767, cur2 + v)), off);
        }
      }
      const thockStart = start + Math.round(thockDelayMs / 1000 * sampleRate);
      const thockHz = (style === 'mech-thock' ? 130 : 190) + rand() * 50;
      for (let i = 0; i < Math.round(thockMs / 1000 * sampleRate) && thockStart + i < totalSamples; i++) {
        const tSec2 = i / sampleRate;
        const env = Math.exp(-(i / sampleRate) * (style === 'mech-thock' ? 90 : 160));
        const body = Math.sin(2 * Math.PI * thockHz * tSec2) * 0.55 + (rand() * 2 - 1) * 0.25;
        const v = Math.round(Math.max(-1, Math.min(1, body * env * gain * (style === 'mech-thock' ? 0.9 : 0.6))) * 32767);
        const off = thockStart + i;
        if (off + 1 < pcm.length) {
          const cur2 = pcm.readInt16LE(off);
          pcm.writeInt16LE(Math.max(-32768, Math.min(32767, cur2 + v)), off);
        }
      }
    }
  }
  return Buffer.concat([buildWavHeader(pcm.length, sampleRate), pcm]);
}

function buildWavHeader(pcmLen: number, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);           // PCM
  header.writeUInt16LE(1, 22);           // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmLen, 40);
  return header;
}

// ── 快闪卡点音轨 ──────────────────────────────────────────────────────────

/** 从 WAV Buffer 中提取 data 块 PCM（跳过 ffmpeg 可能写入的额外 chunk） */
export function readWavPcm(buffer: Buffer): Buffer {
  let off = 12;
  while (off + 8 <= buffer.length) {
    const id = buffer.toString('ascii', off, off + 4);
    const size = buffer.readUInt32LE(off + 4);
    if (id === 'data') return buffer.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV 中未找到 data 块');
}

/** 合成快闪卡点轨：每个转场 = 嗖（噪声扫风 0.18s）+ 落底闷响；结尾 boom 收束。整轨长度=totalSec */
export function synthWhooshImpact(transitions: number[], boomAt: number | null, totalSec: number, sampleRate = 44100): Buffer {
  const totalSamples = Math.ceil(totalSec * sampleRate);
  const pcm = Buffer.alloc(totalSamples * 2);
  let seed = 0x1234567;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const add = (off: number, v: number) => {
    if (off < 0 || off >= totalSamples) return;
    const cur = pcm.readInt16LE(off * 2);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, cur + v)), off * 2);
  };
  for (const ev of transitions) {
    const start = Math.round(ev * sampleRate);
    const whooshLen = Math.round(0.18 * sampleRate);
    const sweepTo = 900 + rand() * 200;
    for (let i = 0; i < whooshLen; i++) {
      const q = i / whooshLen;
      const env = Math.sin(Math.PI * q);                 // 起-落对称
      const sweep = Math.sin(2 * Math.PI * (400 + sweepTo * q * q) * (i / sampleRate)) * 0.35;
      const noise = (rand() * 2 - 1) * 0.5;
      add(start + i, Math.round((noise * env * 0.7 + sweep * env * 0.5) * gain0() * 32767));
    }
    const impactStart = start + Math.round(0.14 * sampleRate);
    const impactLen = Math.round(0.14 * sampleRate);
    const thumpHz = 95 + rand() * 40;
    for (let i = 0; i < impactLen; i++) {
      const tS = i / sampleRate;
      const env = Math.exp(-tS * 55);
      const body = Math.sin(2 * Math.PI * thumpHz * tS) * 0.7 + (rand() * 2 - 1) * 0.2;
      add(impactStart + i, Math.round(body * env * 0.55 * 32767));
    }
  }
  if (boomAt !== null) {
    const start = Math.round(boomAt * sampleRate);
    const boomLen = Math.round(0.6 * sampleRate);
    for (let i = 0; i < boomLen; i++) {
      const tS = i / sampleRate;
      const env = Math.exp(-tS * 12);
      const body = Math.sin(2 * Math.PI * 58 * tS) * 0.8 + Math.sin(2 * Math.PI * 116 * tS) * 0.2;
      add(start + i, Math.round(body * env * 0.6 * 32767));
    }
  }
  function gain0() { return 0.8; }
  return Buffer.concat([buildWavHeader(pcm.length, sampleRate), pcm]);
}

/** 整轨合成：打字段（typingWav PCM 原样置于开头）+ 快闪卡点轨叠加 */
export function composeAudioTrack(typingWav: Buffer, transitions: number[], boomAt: number | null, totalSec: number, sampleRate = 44100): Buffer {
  const totalSamples = Math.ceil(totalSec * sampleRate);
  const pcm = Buffer.alloc(totalSamples * 2);
  const typingPcm = readWavPcm(typingWav);
  const copyLen = Math.min(typingPcm.length, pcm.length);
  typingPcm.copy(pcm, 0, 0, copyLen);
  const whoosh = readWavPcm(synthWhooshImpact(transitions, boomAt, totalSec, sampleRate));
  for (let i = 0; i < totalSamples; i++) {
    const v = whoosh.readInt16LE(i * 2);
    if (v !== 0) {
      const cur = pcm.readInt16LE(i * 2);
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, cur + v)), i * 2);
    }
  }
  return Buffer.concat([buildWavHeader(pcm.length, sampleRate), pcm]);
}

/** 短版模式时间轴：版本卡 0–4.2s（冲入+逐条淡入），尾卡 4.2–7.0s */
export function computeLatestTimeline(fps = 30): { endT: number; total: number; frames: number; fps: number } {
  const endT = 4.2;
  const total = 7.0;
  return { endT, total, frames: Math.round(total * fps), fps };
}
