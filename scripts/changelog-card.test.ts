import { parseCliArgs, releaseNotesText } from './changelog-card';

test('--out/--date 不带位置参数，flag 值不被误认成 txt 路径', () => {
  const a = parseCliArgs(['--out', 'D:\\x\\card.png']);
  expect(a.out).toBe('D:\\x\\card.png');
  const b = parseCliArgs(['--date', '2026.11.13']);
  expect(b.date).toBe('2026.11.13');
});

test('flag 组合解析正确', () => {
  const a = parseCliArgs(['--out', 'D:\\x.png', '--date', '2026.01.02', '--expect-version', '1.3.6']);
  expect(a.out).toBe('D:\\x.png');
  expect(a.date).toBe('2026.01.02');
  expect(a.expectVersion).toBe('1.3.6');
});

test('flag 缺值：明确报错', () => {
  expect(() => parseCliArgs(['--out'])).toThrow('--out');
  expect(() => parseCliArgs(['--date'])).toThrow('--date');
  expect(() => parseCliArgs(['--out', '--date', '2026.01.02'])).toThrow('--out');
});

test('--expect-version 进入参数', () => {
  expect(parseCliArgs(['--expect-version', '1.3.6']).expectVersion).toBe('1.3.6');
  expect(() => parseCliArgs(['--expect-version'])).toThrow('--expect-version');
});

test('不支持位置参数：更新内容一律来自 package.json 的 build.releaseNotes', () => {
  expect(() => parseCliArgs(['C:\\日志.txt'])).toThrow('releaseNotes');
});

test('releaseNotesText：有内容返回原文；缺失/为空报可操作错误', () => {
  expect(releaseNotesText({ build: { releaseInfo: { releaseNotes: '1.3.5更新内容\n1.修复xx' } } }))
    .toBe('1.3.5更新内容\n1.修复xx');
  expect(releaseNotesText({ build: { releaseNotes: '1.3.5更新内容\n1.修复xx' } }))
    .toBe('1.3.5更新内容\n1.修复xx');
  expect(() => releaseNotesText({})).toThrow('releaseInfo.releaseNotes');
  expect(() => releaseNotesText({ build: { releaseInfo: { releaseNotes: '  ' } } })).toThrow('releaseInfo.releaseNotes');
});

