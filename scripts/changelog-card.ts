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

interface CliArgs {
  txt?: string;
  out?: string;
  date?: string;
}

/** 解析 CLI 参数：flag 消费紧跟的值，位置参数（txt）不能是某个 flag 的值 */
export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  const flagsWithValues = ['--out', '--date'] as const;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (flagsWithValues.includes(a as typeof flagsWithValues[number])) {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`参数 ${a} 缺少值（用法: npx ts-node scripts/changelog-card.ts [txt路径] [--out <png>] [--date YYYY.MM.DD]）`);
      }
      if (a === '--out') args.out = path.resolve(value);
      if (a === '--date') args.date = value;
      i++; // 消费 flag 值
      continue;
    }
    if (!a.startsWith('--') && args.txt === undefined) {
      args.txt = path.resolve(a);
    } else if (a.startsWith('--')) {
      throw new Error(`未知参数 ${a}（支持: --out --date）`);
    }
  }
  return args;
}

function resolveTxtPath(explicitTxt: string | undefined): string {
  if (explicitTxt) return explicitTxt;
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
  const args = parseCliArgs(process.argv.slice(2));
  const outPath = args.out;
  const dateText = args.date ?? todayDateText();

  const txtPath = resolveTxtPath(args.txt);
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

// jest 直接 import 本模块做参数解析测试时不能触发渲染流程
if (require.main === module) {
  main().catch(err => {
    console.error('[changelog] 失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
