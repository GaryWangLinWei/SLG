#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEdition } from './edition-config.mjs';
import { loadEnvFile } from './env-file.mjs';
import { initializeAgent, publishRelease, validateRelease } from './release-publisher.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(rootDir, '.env'));
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const editions = await Promise.all(['main', 'agent'].map((id) => getEdition(id)));
const args = new Set(process.argv.slice(2));

function printDryRun(items) {
  console.log(`Dry run: version ${pkg.version}; no OSS client created`);
  for (const item of items) {
    console.log(`${item.edition.id}: ${item.edition.updateUrl}`);
    for (const artifact of item.artifacts) console.log(`  ${artifact.localPath} -> ${artifact.key}`);
    console.log(`  ${item.manifestPath} -> ${item.manifestKey}`);
  }
}

try {
  const KNOWN_FLAGS = new Set(['--dry-run', '--initialize-agent', '--skip-download-link']);
  for (const arg of args) {
    if (!KNOWN_FLAGS.has(arg)) throw new Error(`未知参数 ${arg}（支持: --dry-run --initialize-agent --skip-download-link）`);
  }
  if (args.has('--dry-run')) {
    printDryRun(validateRelease({ rootDir, version: pkg.version, editions }));
  } else {
    if (!process.env.OSS_KEY_ID || !process.env.OSS_KEY_SECRET) throw new Error('OSS_KEY_ID and OSS_KEY_SECRET are required');
    const { default: OSS } = await import('ali-oss');
    const client = new OSS({ region: 'oss-cn-shanghai', bucket: 'slg-updates', accessKeyId: process.env.OSS_KEY_ID, accessKeySecret: process.env.OSS_KEY_SECRET });
    const options = {
      client, rootDir, version: pkg.version, editions, logger: console,
      // 默认把官网 /download 指向本次版本；--skip-download-link 可跳过（如无 SSH 环境）
      updateDownload: !args.has('--skip-download-link'),
    };
    if (args.has('--initialize-agent')) await initializeAgent(options);
    else await publishRelease(options);
  }
} catch (error) {
  console.error(`Release failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
