import { parseCliArgs } from './changelog-card';

test('--out/--date 不带 txt 时，flag 值不被误认成 txt 路径', () => {
  const a = parseCliArgs(['--out', 'D:\\x\\card.png']);
  expect(a.txt).toBeUndefined();
  expect(a.out).toBe('D:\\x\\card.png');
  const b = parseCliArgs(['--date', '2026.11.13']);
  expect(b.txt).toBeUndefined();
  expect(b.date).toBe('2026.11.13');
});

test('位置参数 txt 与 flag 组合解析正确', () => {
  const a = parseCliArgs(['C:\\日志.txt', '--out', 'D:\\x.png', '--date', '2026.01.02']);
  expect(a.txt).toBe('C:\\日志.txt');
  expect(a.out).toBe('D:\\x.png');
  expect(a.date).toBe('2026.01.02');
});

test('flag 缺值：明确报错', () => {
  expect(() => parseCliArgs(['--out'])).toThrow('--out');
  expect(() => parseCliArgs(['--date'])).toThrow('--date');
  expect(() => parseCliArgs(['--out', '--date', '2026.01.02'])).toThrow('--out');
});

test('--expect-version 进入参数；版本不符时抛出带 code 的错误', () => {
  expect(parseCliArgs(['--expect-version', '1.3.6']).expectVersion).toBe('1.3.6');
  expect(() => parseCliArgs(['--expect-version'])).toThrow('--expect-version');
});
