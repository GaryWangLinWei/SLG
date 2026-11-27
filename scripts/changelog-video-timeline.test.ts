import { parseAllChangelogs, computeTimeline, charTimes, synthTypingWav } from './changelog-video-timeline';

// ── parseAllChangelogs：桌面 更新日志.txt 的真实边界形态 ──────────────────
const FULL = [
  '1.3.6更新内容',
  '1.修复端口占用bug',
  '2.增加寨子互开功能：现已支持2个账号双开寨子',
  '',
  '————历史修改————',
  '1.2.2更新内容',
  '修复账号调度部分情况依然失效bug',        // 无编号条目行（1.2.2 真实形态）
  '',
  '1.0.4',                                  // 裸版本号头（1.0.2~1.0.4 真实形态）
  '1.增加山洞探索功能',
  '',
  '1.0.3',
  '增加宝石采集功能',                        // 无编号
  '增加pro权限',                             // 无编号（多条）
  '',
].join('\n');

test('parseAllChangelogs：全部段按序解析，裸版本号头/无编号行/历史分隔符均正确处理', () => {
  const all = parseAllChangelogs(FULL);
  expect(all.map(s => s.version)).toEqual(['1.3.6', '1.2.2', '1.0.4', '1.0.3']);
  expect(all[0].data.groups.map(g => g.key)).toEqual(['new', 'fix']);   // 组序：新增→修复
  expect(all[0].data.groups[1].items[0].segments[0].text).toBe('端口占用bug');
  // 1.2.2 的无编号条目行（"修复账号调度…"）也按条目处理，且剥动词归入修复组
  expect(all[1].data.groups.map(g => g.key)).toEqual(['fix']);
  expect(all[1].data.groups[0].items[0].segments[0].text).toBe('账号调度部分情况依然失效bug');
  expect(all[2].data.groups[0].items[0].segments[0].text).toBe('山洞探索功能');
  // 1.0.3 无编号行也按条目处理（不再产出空卡片）
  expect(all[3].data.groups.map(g => g.key)).toEqual(['new']);
  expect(all[3].data.groups[0].items[0].segments[0].text).toBe('宝石采集功能');
  expect(all[3].data.groups[0].items[1].segments[0].text).toBe('pro权限');
});

test('parseAllChangelogs：条目行 "1.修复xx" 不会被误认为版本头；无编号行分入对应组', () => {
  const all = parseAllChangelogs('1.0.2\n新增寨子搜索功能\n1.修复随机拖拽导致打开聊天面板的bug');
  expect(all.map(s => s.version)).toEqual(['1.0.2']);
  expect(all[0].data.groups.map(g => g.key)).toEqual(['new', 'fix']);
  expect(all[0].data.groups[0].items[0].segments[0].text).toBe('寨子搜索功能');
  expect(all[0].data.groups[1].items[0].segments[0].text).toBe('随机拖拽导致打开聊天面板的bug');
});

// ── computeTimeline：节奏前慢后快，总帧数闭合 ────────────────────────────
test('computeTimeline：时长递减且不低于下限，starts 单调递增', () => {
  const tl = computeTimeline(35, { typingDur: 5.2, fps: 30 });
  expect(tl.durs).toHaveLength(35);
  for (let i = 1; i < tl.durs.length; i++) {
    expect(tl.durs[i]).toBeLessThanOrEqual(tl.durs[i - 1]);
    expect(tl.durs[i]).toBeGreaterThanOrEqual(0.4);
  }
  for (let i = 1; i < tl.starts.length; i++) {
    expect(tl.starts[i]).toBeGreaterThan(tl.starts[i - 1]);
  }
  expect(tl.starts[0]).toBeCloseTo(5.2, 5);          // 打字封面之后开始
  expect(tl.frames).toBe(Math.round(tl.total * tl.fps));
  expect(tl.total).toBeGreaterThan(15);              // 35 版 + 封面 + 尾卡 ≈ 18s
});

// ── 打字声音：字符时刻 + WAV 合成 ────────────────────────────────────────
test('charTimes：每字符一个时刻，标点额外停顿', () => {
  const times = charTimes('开始，结果……', { perCharMs: 145, startMs: 0 });
  expect(times).toHaveLength(7);                     // '……' 是两个 U+2026 字符
  expect(times[1] - times[0]).toBe(145);             // 普通字符 145ms
  expect(times[3] - times[2]).toBeGreaterThan(145);  // '，' 后加停顿
  expect(times[6] - times[5]).toBeGreaterThan(145);  // '…' 后加停顿
});

test('synthTypingWav：合法 16bit 单声道 PCM WAV，长度覆盖最后一个击键', () => {
  const wav = synthTypingWav([0.1, 0.35, 0.6], 44100);
  expect(wav.readUInt32BE(0)).toBe(0x52494646);      // 'RIFF'
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  const dataLen = wav.readUInt32LE(40);
  const expectedSamples = Math.ceil((0.6 + 0.15) * 44100);
  expect(dataLen).toBe(expectedSamples * 2);          // 16bit mono
  expect(wav.length).toBe(44 + dataLen);
});

// ── 快闪卡点音轨：whoosh+impact 合成与整轨合成 ───────────────────────────
import { synthWhooshImpact, composeAudioTrack } from './changelog-video-timeline';

test('synthWhooshImpact：合法 WAV、长度=总时长、首个转场前静音、转场处有声', () => {
  const sr = 44100;
  const wav = synthWhooshImpact([2.0, 2.6, 3.2], 3.8, 4.5, sr);
  expect(wav.readUInt32BE(0)).toBe(0x52494646);
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  const dataLen = wav.readUInt32LE(40);
  expect(dataLen).toBe(Math.ceil(4.5 * sr) * 2);
  const sampleAt = (sec: number) => Math.abs(wav.readInt16LE(44 + Math.round(sec * sr) * 2));
  // 转场前（打字段末尾之后仍无快闪音）：2.0s 之前应有较长静音
  let maxBefore = 0;
  for (let s = Math.round(1.0 * sr); s < Math.round(1.9 * sr); s++) maxBefore = Math.max(maxBefore, Math.abs(wav.readInt16LE(44 + s * 2)));
  expect(maxBefore).toBeLessThan(2000);
  expect(sampleAt(2.08)).toBeGreaterThan(2000);     // whoosh 进行中
  expect(sampleAt(3.9)).toBeGreaterThan(2000);      // 尾部 boom
});

test('composeAudioTrack：打字段开头保留、总长一致', () => {
  const sr = 44100;
  const typing = synthTypingWav([0.05, 0.3], sr);
  const composed = composeAudioTrack(typing, [1.0, 1.5], 1.8, 2.5, sr);
  const dataLen = composed.readUInt32LE(40);
  expect(dataLen).toBe(Math.ceil(2.5 * sr) * 2);
  // 打字段（0.05s 附近）应有打字声
  const sampleAt = (sec: number) => Math.abs(composed.readInt16LE(44 + Math.round(sec * sr) * 2));
  expect(sampleAt(0.06)).toBeGreaterThan(2000);
});

// ── 短版模式时间轴（每期一条：版本卡冲入+驻留 → 尾卡）────────────────────
import { computeLatestTimeline } from './changelog-video-timeline';

test('computeLatestTimeline：7 秒固定结构，210 帧', () => {
  const tl = computeLatestTimeline(30);
  expect(tl.endT).toBe(4.2);
  expect(tl.total).toBe(7.0);
  expect(tl.frames).toBe(210);
});
