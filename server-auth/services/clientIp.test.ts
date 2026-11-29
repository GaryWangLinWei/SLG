import { resolveClientIp } from './clientIp';

describe('resolveClientIp', () => {
  test('优先使用 X-Real-IP', () => {
    expect(
      resolveClientIp({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' })
    ).toBe('203.0.113.7');
  });

  test('没有 X-Real-IP 时取 X-Forwarded-For 的第一个地址', () => {
    expect(resolveClientIp({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' })).toBe('198.51.100.1');
  });

  test('数组形式的头也能解析', () => {
    expect(resolveClientIp({ 'x-forwarded-for': ['198.51.100.9', '10.0.0.2'] })).toBe('198.51.100.9');
    expect(resolveClientIp({ 'x-real-ip': ['203.0.113.9'] })).toBe('203.0.113.9');
  });

  test('去除空白，空值回退到下一个来源', () => {
    expect(resolveClientIp({ 'x-real-ip': '   ', 'x-forwarded-for': ' 198.51.100.2 , 10.0.0.3' })).toBe(
      '198.51.100.2'
    );
  });

  test('没有任何头时返回 undefined', () => {
    expect(resolveClientIp({})).toBeUndefined();
    expect(resolveClientIp({ 'x-real-ip': '', 'x-forwarded-for': '' })).toBeUndefined();
  });
});
