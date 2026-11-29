/**
 * 客户端内置的票据验签公钥表。
 *
 * 当前只支持 kid = `k1`。
 *
 * 注意：下面的 publicKeyPem 是 PLACEHOLDER 占位值。Task 7 必须用 VPS 上生成的
 * Ed25519 公钥（SPKI PEM）原样替换，并在替换后提交。替换前构建的客户端对任何
 * 票据都会验签失败（bad_sig），不得发版。
 */
export interface TicketKey {
  kid: string;
  publicKeyPem: string;
}

export const TICKET_KEYS: TicketKey[] = [
  {
    kid: 'k1',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
PLACEHOLDER_REPLACE_WITH_VPS_ED25519_PUBLIC_KEY
-----END PUBLIC KEY-----`,
  },
];
