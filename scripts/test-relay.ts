/**
 * 中继端到端测试:本机解密 license token → 调 DoubaoRelayClient → 看服务端 [AI-RELAY] 日志与返回。
 * 用 1x1 假图,预期服务端成功鉴权并返回"AI 未返回有效答案"(证明 401 已修复、链路通)。
 */
import { loadLicense } from '../core/license/LicenseStorage';
import { DoubaoRelayClient } from '../core/llm/DoubaoRelayClient';

const AUTH_URL = process.env.AUTH_SERVER_URL || 'http://106.15.11.158:3456';

async function main() {
  const stored = await loadLicense();
  if (!stored?.token) {
    console.log('NO_TOKEN: 本机未激活或 token 为空');
    process.exit(1);
  }
  console.log('token len:', stored.token.length);
  const tinyJpeg = Buffer.from(
    'ffd8ffe000104a46494600010100000100010000ffdb004300ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffc00011080001000103012200021101031101ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbfe8a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a2800a28a28ffd9',
    'hex'
  );
  const client = new DoubaoRelayClient(AUTH_URL);
  const r = await client.askQuizAnswer(tinyJpeg, '测试题干?', ['甲', '乙', '丙', '丁'], stored.token);
  console.log('relay result:', r === null ? 'null(服务端返回失败/解析失败——但鉴权应已通过,查服务端日志确认)' : JSON.stringify(r));

  // 裸 fetch 对照:直接看 HTTP 状态与响应体,定位客户端库层还是网络层
  try {
    const res = await fetch(`${AUTH_URL}/api/quiz/ai-answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stored.token}` },
      body: JSON.stringify({ imageBase64: tinyJpeg.toString('base64'), question: '测试题干?', options: ['甲', '乙', '丙', '丁'] }),
      signal: AbortSignal.timeout(15000),
    });
    console.log('raw fetch status:', res.status);
    console.log('raw fetch body:', (await res.text()).slice(0, 200));
  } catch (e: any) {
    console.log('raw fetch EXC:', e?.message ?? e, '| cause:', String(e?.cause ?? ''));
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
