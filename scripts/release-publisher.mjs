import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';

const DOWNLOAD_HOST = process.env.SLG_PUBLISH_HOST || 'root@106.15.11.158';
const DOWNLOAD_CONF = process.env.SLG_NGINX_CONF || '/etc/nginx/sites-enabled/slgbot-help.conf';

/** 官网「下载最新版」按钮应指向的 CDN 地址（正式版 exe，中文名做 URL 编码）。 */
export function buildDownloadUrl(item) {
  const file = item.artifacts[0].key.split('/').pop();
  return `${item.edition.updateUrl}/${encodeURIComponent(file)}`;
}

/**
 * 把官网 /download 的 302 改到本次正式版并 reload nginx（幂等：重复执行结果一致）。
 * 发布已经完成，这里失败只告警、不改变发布结果；会打印手动兜底命令。
 */
export function updateDownloadLink({ item, logger = console, host = DOWNLOAD_HOST, confPath = DOWNLOAD_CONF }) {
  const url = buildDownloadUrl(item);
  const script = `set -e
CONF='${confPath}'
URL='${url}'
BAK="/root/nginx-bak/$(basename "$CONF").bak-$(date +%s)"
mkdir -p /root/nginx-bak
cp -a "$CONF" "$BAK"
awk -v url="$URL" '
  index($0, "location = /download") { inblock = 1 }
  inblock && /return 302/ { sub(/return 302 [^;]+;/, "return 302 " url ";") }
  inblock && /}/ { inblock = 0 }
  { print }
' "$CONF" > /tmp/slg-download.conf
cp /tmp/slg-download.conf "$CONF"
if ! nginx -t; then cp -a "$BAK" "$CONF"; echo "nginx -t 失败，已还原 $CONF（备份 $BAK）"; exit 1; fi
systemctl reload nginx
grep -Fq "return 302 $URL;" "$CONF"
`;
  const payload = Buffer.from(script, 'utf8').toString('base64');
  const result = spawnSync('ssh', [host, `echo '${payload}' | base64 -d | bash`], { encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = `${result.stderr || ''} ${result.stdout || ''}`.trim().slice(0, 300);
    logger.log(`⚠ 官网 /download 自动更新失败（发布本身已完成）：${detail}`);
    logger.log(`   手动兜底：把 ${confPath} 里 location = /download 的 302 指向 ${url}，再 nginx -t && systemctl reload nginx`);
    return { ok: false, url };
  }
  logger.log(`官网下载已指向: ${url}`);
  return { ok: true, url };
}

function expandedArtifact(edition, version) {
  return edition.artifactName.replace('${version}', version);
}

export function validateRelease({ rootDir, version, editions }) {
  const items = editions.map((edition) => {
    const directory = path.resolve(rootDir, edition.outputDir);
    const manifestPath = path.join(directory, 'latest.yml');
    if (!fs.existsSync(manifestPath)) throw new Error(`Missing release file: ${manifestPath}`);
    const manifest = YAML.parse(fs.readFileSync(manifestPath, 'utf8'));
    const artifactName = expandedArtifact(edition, version);
    if (manifest.version !== version) throw new Error(`${edition.id} manifest version ${manifest.version} does not match ${version}`);
    if (manifest.path !== artifactName) throw new Error(`${edition.id} manifest path ${manifest.path} does not match ${artifactName}`);
    const artifactPath = path.join(directory, artifactName);
    const blockmapPath = `${artifactPath}.blockmap`;
    for (const file of [artifactPath, blockmapPath]) if (!fs.existsSync(file)) throw new Error(`Missing release file: ${file}`);
    return {
      edition,
      version,
      manifestPath,
      manifestKey: `${edition.remotePrefix}/latest.yml`,
      artifacts: [
        { key: `${edition.remotePrefix}/${artifactName}`, localPath: artifactPath },
        { key: `${edition.remotePrefix}/${artifactName}.blockmap`, localPath: blockmapPath },
      ],
    };
  });
  if (new Set(items.map((item) => item.version)).size !== 1) throw new Error('Edition versions do not match');
  return items;
}

async function oldManifest(client, key) {
  try {
    const result = await client.get(key);
    return Buffer.isBuffer(result) ? result : result?.content ?? result?.res?.data ?? null;
  } catch (error) {
    if (error?.status === 404 || error?.code === 'NoSuchKey') return null;
    throw error;
  }
}

export async function publishRelease({ client, rootDir, version, editions, logger = console, updateDownload = false, downloadHost, downloadConfPath }) {
  const items = validateRelease({ rootDir, version, editions });
  const old = new Map();
  for (const item of items) {
    const previous = await oldManifest(client, item.manifestKey);
    if (!previous) throw new Error(`Old manifest required for ${item.edition.id}; use --initialize-agent for the first agent release`);
    old.set(item.edition.id, previous);
  }
  for (const item of items) for (const artifact of item.artifacts) {
    await client.put(artifact.key, artifact.localPath);
    await client.head(artifact.key);
  }
  const switched = [];
  try {
    for (const item of items) {
      await client.put(item.manifestKey, item.manifestPath);
      switched.push(item);
    }
  } catch (publishError) {
    const rollbackErrors = [];
    for (const item of [...switched].reverse()) {
      try { await client.put(item.manifestKey, old.get(item.edition.id)); }
      catch (error) { rollbackErrors.push(`rollback failed for ${item.edition.id}: ${error.message}`); }
    }
    const suffix = rollbackErrors.length ? `; ${rollbackErrors.join('; ')}` : '';
    throw new Error(`publish failed: ${publishError.message}${suffix}`);
  }
  for (const item of items) logger.log(`${item.edition.id}: ${item.edition.updateUrl}/latest.yml`);
  // CDN 把 latest.yml 缓存很久（实测 Age 可达 12 天以上），不刷新的话客户端会一直
  // 读到旧 manifest——发布"成功"但没人收到更新。exe/blockmap 按版本号命名，是全新
  // 文件，回源即可，不要刷（旧客户端差量更新还要用旧 blockmap）。
  logger.log('');
  logger.log('⚠ 还没结束：必须去阿里云 CDN 控制台刷新这两个 URL，否则客户端仍读到旧版本');
  for (const item of items) logger.log(`    ${item.edition.updateUrl}/latest.yml`);
  logger.log('  只刷这两个 latest.yml；exe 与 blockmap 不要刷新、不要删除');
  // 官网“下载最新版”按钮走 slgbot.com 的 /download 302；默认由 CLI 打开自动更新，库调用默认关闭（测试不起 ssh）。
  const mainItem = items.find((item) => item.edition.id === 'main') || items[0];
  logger.log('');
  if (updateDownload) {
    updateDownloadLink({ item: mainItem, logger, host: downloadHost, confPath: downloadConfPath });
  } else {
    logger.log(`⚠ 官网下载跳转未自动更新；如需指向本次版本，把 /download 的 302 改为 ${buildDownloadUrl(mainItem)}`);
  }
  return items;
}

export async function initializeAgent({ client, rootDir, version, editions, logger = console }) {
  const items = validateRelease({ rootDir, version, editions });
  const agent = items.find((item) => item.edition.id === 'agent');
  if (!agent) throw new Error('Agent edition is not configured');
  for (const artifact of agent.artifacts) {
    await client.put(artifact.key, artifact.localPath);
    await client.head(artifact.key);
  }
  await client.put(agent.manifestKey, agent.manifestPath);
  logger.log(`agent initialized: ${agent.edition.updateUrl}/latest.yml`);
}
