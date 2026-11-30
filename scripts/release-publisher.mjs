import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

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

export async function publishRelease({ client, rootDir, version, editions, logger = console }) {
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
  // 官网“下载最新版”按钮走 slgbot.com 的 /download 302；nginx 里写死版本，发版后要同步改。
  const mainItem = items.find((item) => item.edition.id === 'main') || items[0];
  logger.log('');
  logger.log('⚠ 官网下载按钮：把 slgbot.com 的 /download 302 指向本次正式版 exe 后 reload nginx（否则官网仍下载上一版）');
  logger.log(`    当前应为: ${mainItem.artifacts[0].key}`);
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
