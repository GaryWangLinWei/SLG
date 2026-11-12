import { parseChangelog } from './changelog-card-parse';

const V136 = [
  '1.3.6更新内容',
  '1.修复端口占用bug',
  '2.增加登录自动滑块验证功能',
  '3.增加寨子互开功能',
  '',
  '————历史修改————',
  '1.3.5更新内容',
  '1.修复「资源援助」bug',
].join('\n');

test('取第一个版本段，按动词分组并剥动词', () => {
  const d = parseChangelog(V136);
  expect(d.version).toBe('1.3.6');
  expect(d.groups.map(g => g.key)).toEqual(['new', 'fix']);
  expect(d.groups[0].items[0].segments).toEqual([{ text: '登录自动滑块验证功能', note: false }]);
  expect(d.groups[1].items[0].segments).toEqual([{ text: '端口占用bug', note: false }]);
});

test('「 开头条目 hang=true，括号备注拆为 note 段', () => {
  const d = parseChangelog('1.3.4更新内容\n1.增加「采集分享矿」队伍及状态识别，不再影响其他出行队伍（如 1 兵建旗）');
  const it = d.groups[0].items[0];
  expect(it.hang).toBe(true);
  expect(it.segments).toEqual([
    { text: '「采集分享矿」队伍及状态识别，不再影响其他出行队伍', note: false },
    { text: '（如 1 兵建旗）', note: true },
  ]);
});

test('无动词条目归入最近的上一组；优化动词独立成组', () => {
  const d = parseChangelog('1.0.8更新内容\n1.增加自动下线功能\n2.优化自动收集资源逻辑');
  expect(d.groups.map(g => g.key)).toEqual(['new', 'opt']);
  expect(d.groups[0].items[0].segments[0].text).toBe('自动下线功能');
});

test('容错：CRLF、首尾空格、全角序号点、空行不成条目', () => {
  const d = parseChangelog('1.3.2更新内容\r\n 1． 增加受攻击自动开盾 \r\n\r\n2、 丝绸之路功能\r\n');
  expect(d.version).toBe('1.3.2');
  expect(d.groups[0].items[0].segments[0].text).toBe('受攻击自动开盾');
  expect(d.groups[0].items[1].segments[0].text).toBe('丝绸之路功能');
});

test('版本头缺失或位于历史分隔符之后：明确报错而非渲染历史段', () => {
  // 忘写新版本段 / 新版本段标题写错时，绝不能把历史段当成当前版渲染出去
  expect(() => parseChangelog('————历史修改————\n1.3.5更新内容\n1.修复端口占用bug'))
    .toThrow('未找到当前版本段头');
  // 对照：分隔符前没有版本头才算缺失；版本头前的杂行跳过、正常解析
  const d = parseChangelog('随便一行文字\n1.3.5更新内容\n1.修复端口占用bug');
  expect(d.version).toBe('1.3.5');
  expect(d.groups[0].items[0].segments[0].text).toBe('端口占用bug');
});
