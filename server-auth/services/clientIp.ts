/**
 * 解析真实客户端 IP。
 *
 * nginx 终结 TLS 后应设置 `X-Real-IP` 与 `X-Forwarded-For`
 * （见 `server-auth/index.ts` 的 `app.proxy = true` 与 nginx location 配置）。
 * 该函数优先取 `X-Real-IP`，其次取 `X-Forwarded-For` 的第一个地址；
 * 纯函数，便于单测。
 */
export function resolveClientIp(
  headers: Record<string, string | string[] | undefined>
): string | undefined {
  const realIp = headerValue(headers['x-real-ip']);
  if (realIp) return realIp;

  const forwarded = headerValue(headers['x-forwarded-for']);
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return undefined;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    const joined = value.map((v) => v.trim()).filter(Boolean).join(', ');
    return joined || undefined;
  }
  if (typeof value === 'string' && value.trim()) return value.trim();
  return undefined;
}
