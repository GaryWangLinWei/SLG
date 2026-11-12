/**
 * 更新日志海报卡片生成 CLI：
 *   npx ts-node scripts/changelog-card.ts [txt路径] [--out <png路径>] [--date YYYY.MM.DD]
 * 无 txt 参数时取 Desktop/更新日志*.txt 中 mtime 最新者。
 * 输出默认 Desktop/更新卡片-<版本>.png（宽 1020px，高度随内容）。
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseChangelog } from './changelog-card-parse';
import { fillTemplate } from './changelog-card-template';

function resolveTxtPath(argv: string[]): string {
  const positional = argv.find(a => !a.startsWith('--'));
  if (positional) return path.resolve(positional);
  const desktop = path.join(os.homedir(), 'Desktop');
  const candidates = fs.readdirSync(desktop)
    .filter(f => /^更新日志.*\.txt$/.test(f))
    .map(f => ({ file: path.join(desktop, f), mtime: fs.statSync(path.join(desktop, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  if (candidates.length === 0) {
    throw new Error('未在桌面找到 更新日志*.txt，请显式传入 txt 路径');
  }
  return candidates[0].file;
}

function todayDateText(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}.${mm}.${dd}`;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const dateIdx = argv.indexOf('--date');
  const outPath = outIdx >= 0 ? path.resolve(argv[outIdx + 1]) : undefined;
  const dateText = dateIdx >= 0 ? argv[dateIdx + 1] : todayDateText();

  const txtPath = resolveTxtPath(argv);
  console.log(`[changelog] 输入: ${txtPath}`);
  const data = parseChangelog(fs.readFileSync(txtPath, 'utf-8'));
  console.log(`[changelog] 版本 v${data.version}，分组: ${data.groups.map(g => `${g.key}×${g.items.length}`).join(' / ') || '（无条目）'}`);
  if (data.groups.length === 0) {
    throw new Error('第一个版本段没有可渲染的条目');
  }

  const htmlPath = path.join(os.tmpdir(), 'changelog-card.html');
  fs.writeFileSync(htmlPath, fillTemplate(data, dateText), 'utf-8');

  const pngPath = outPath ?? path.join(os.homedir(), 'Desktop', `更新卡片-${data.version}.png`);
  const renderEntry = path.join(__dirname, 'changelog-card-render.cjs');
  const electronPath = require('electron') as unknown as string;
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(electronPath, [renderEntry, htmlPath, pngPath], { stdio: 'inherit' });
    child.on('exit', c => resolve(c ?? 1));
    child.on('error', reject);
  });
  if (code !== 0) throw new Error(`渲染失败，electron 退出码 ${code}`);

  const png = fs.readFileSync(pngPath);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width !== 1020) {
    throw new Error(`PNG 宽度异常：期望 1020，实际 ${width}（zoomFactor 截图行为与预期不符，见渲染入口 fallback）`);
  }
  console.log(`[changelog] 完成: ${pngPath} (${width}x${height})`);
}

main().catch(err => {
  console.error('[changelog] 失败:', err instanceof Error ? err.message : err);
  process.exit(1);
});
