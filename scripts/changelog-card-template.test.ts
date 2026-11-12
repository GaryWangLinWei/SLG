import { fillTemplate } from './changelog-card-template';
import { parseChangelog } from './changelog-card-parse';

test('模板包含确认稿的全部视觉要素', () => {
  // 输入须覆盖全部视觉要素：hang（「开头）、note（全角括号备注）、两个分组
  const html = fillTemplate(
    parseChangelog('1.3.6更新内容\n1.修复端口占用bug\n2.增加「寨子互开」功能（含寨子搜索）'),
    '2026.11.13',
  );
  expect(html).toContain('1.3.6');
  expect(html).toContain('2026.11.13 发布');
  expect(html).toContain('cc-label new');
  expect(html).toContain('cc-label fix');
  expect(html).toMatch(/cc-item \w+ hang/);        // 「悬挂类
  expect(html).toContain('cc-note');               // 备注小字类
  expect(html).toContain('⚔️ ROK助手 · 让游戏省心');
  expect(html).toContain('width:340px');           // 模板宽 340，渲染层 zoom 3x
});
