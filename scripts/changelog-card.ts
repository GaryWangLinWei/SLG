/**
 * 更新日志海报卡片生成 CLI：
 *   npm run changelog [--out-dir <目录>] [--date YYYY.MM.DD] [--expect-version <v>]
 * 更新内容一律来自 package.json 的 build.releaseInfo.releaseNotes（发布流程唯一内容源，
 * 应用内更新弹窗与群发海报同源）；不再读取桌面 txt。
 * 一次生成两版：更新卡片-<版本>.png（方形 1020）+ 更新卡片-<版本>-抖音.png（9:16 1080×1920）。
 * 输出默认 Desktop，可用 --out-dir 指定（构建钩子用它输出到 release/）。
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseChangelog } from './changelog-card-parse';
import { fillDouyinTemplate, fillTemplate } from './changelog-card-template';

interface CliArgs {
  outDir?: string;
  date?: string;
  /** 构建流水线传入：releaseNotes 首行版本必须等于此值，否则退出码 2（构建侧据此跳过海报） */
  expectVersion?: string;
}

/** 解析 CLI 参数：flag 消费紧跟的值；不支持位置参数（内容源固定为 build.releaseInfo.releaseNotes） */
export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  const flagsWithValues = ['--out-dir', '--date', '--expect-version'] as const;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (flagsWithValues.includes(a as typeof flagsWithValues[number])) {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`参数 ${a} 缺少值（用法: npm run changelog [--out-dir <目录>] [--date YYYY.MM.DD] [--expect-version <v>]）`);
      }
      if (a === '--out-dir') args.outDir = path.resolve(value);
      if (a === '--date') args.date = value;
      if (a === '--expect-version') args.expectVersion = value;
      i++; // 消费 flag 值
      continue;
    }
    if (a.startsWith('--')) {
      throw new Error(`未知参数 ${a}（支持: --out-dir --date --expect-version）`);
    }
    throw new Error(`不支持位置参数 "${a}"——更新内容请写入 package.json 的 build.releaseInfo.releaseNotes`);
  }
  return args;
}

/** 更新内容唯一来源：package.json 的 build.releaseInfo.releaseNotes（发布流程要求发版时同步修改） */
export function releaseNotesText(pkg: { build?: { releaseInfo?: { releaseNotes?: unknown }, releaseNotes?: unknown } }): string {
  // 发布流程写入位置是 build.releaseInfo.releaseNotes；build.releaseNotes 是 electron-builder 的等价位置，一并接受
  const notes = pkg.build?.releaseInfo?.releaseNotes ?? pkg.build?.releaseNotes;
  if (typeof notes !== 'string' || !notes.trim()) {
    throw new Error('package.json 的 build.releaseInfo.releaseNotes 未填写更新内容（格式：首行 "X.Y.Z更新内容"，其后为编号条目）');
  }
  return notes;
}

function todayDateText(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}.${mm}.${dd}`;
}

/** 两个海报变体：CSS 画布宽 / zoom / 文件名后缀 / 期望物理宽 */
const VARIANTS = [
  { key: 'square', fill: fillTemplate, cssWidth: 340, zoom: 3, suffix: '', expectedWidth: 1020 },
  { key: 'douyin', fill: fillDouyinTemplate, cssWidth: 1080, zoom: 1, suffix: '-抖音', expectedWidth: 1080 },
] as const;

function renderVariant(variant: typeof VARIANTS[number], htmlPath: string, pngPath: string): void {
  const electronPath = require('electron') as unknown as string;
  const renderEntry = path.join(__dirname, 'changelog-card-render.cjs');
  const code = spawnSync(electronPath, [renderEntry, htmlPath, pngPath, String(variant.cssWidth), String(variant.zoom)], { stdio: 'inherit' });
  if (code.status !== 0) throw new Error(`渲染失败（${variant.key}），electron 退出码 ${code.status}`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const dateText = args.date ?? todayDateText();

  const pkgPath = path.join(__dirname, '..', 'package.json');
  const notes = releaseNotesText(JSON.parse(fs.readFileSync(pkgPath, 'utf-8')));
  console.log(`[changelog] 内容源: package.json build.releaseInfo.releaseNotes`);

  const data = parseChangelog(notes);
  console.log(`[changelog] 版本 v${data.version}，分组: ${data.groups.map(g => `${g.key}×${g.items.length}`).join(' / ') || '（无条目）'}`);
  if (data.groups.length === 0) {
    throw new Error('releaseNotes 没有可渲染的条目');
  }
  if (args.expectVersion && data.version !== args.expectVersion) {
    // 正式构建钩子用：releaseNotes 首行版本 ≠ 构建版本号 → 不生成（绝不给旧版本出海报）
    console.error(`[changelog] build.releaseInfo.releaseNotes 最新段为 v${data.version}，与本次构建版本 v${args.expectVersion} 不一致，跳过海报生成`);
    process.exitCode = 2;
    return;
  }

  const outDir = args.outDir ?? path.join(os.homedir(), 'Desktop');
  for (const variant of VARIANTS) {
    const htmlPath = path.join(os.tmpdir(), `changelog-card-${variant.key}.html`);
    fs.writeFileSync(htmlPath, variant.fill(data, dateText), 'utf-8');
    const pngPath = path.join(outDir, `更新卡片-${data.version}${variant.suffix}.png`);
    renderVariant(variant, htmlPath, pngPath);

    const png = fs.readFileSync(pngPath);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== variant.expectedWidth) {
      throw new Error(`PNG 宽度异常（${variant.key}）：期望 ${variant.expectedWidth}，实际 ${width}`);
    }
    console.log(`[changelog] 完成: ${pngPath} (${width}x${height})`);
  }
}

// jest 直接 import 本模块做参数解析测试时不能触发渲染流程
if (require.main === module) {
  main().catch(err => {
    console.error('[changelog] 失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
