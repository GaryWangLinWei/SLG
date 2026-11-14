import { fillTemplate, fillDouyinTemplate } from './changelog-card-template';
import { parseChangelog } from './changelog-card-parse';

// 输入须覆盖全部视觉要素：hang（「开头）、note（全角括号备注）、两个分组
const SRC = '1.3.6更新内容\n1.修复端口占用bug\n2.增加「寨子互开」功能（含寨子搜索）';

test('模板包含确认稿的全部视觉要素', () => {
  const html = fillTemplate(parseChangelog(SRC), '2026.11.13');
  expect(html).toContain('1.3.6');
  expect(html).toContain('2026.11.13 发布');
  expect(html).toContain('cc-label new');
  expect(html).toContain('cc-label fix');
  expect(html).toMatch(/cc-item \w+ hang/);        // 「悬挂类
  expect(html).toContain('cc-note');               // 备注小字类
  expect(html).toContain('⚔️ ROK助手 · 让游戏省心');
  expect(html).toContain('width:340px');           // 模板宽 340，渲染层 zoom 3x
});

test('抖音 9:16 模板：1080 画布、向上对齐、视觉要素与方形版一致', () => {
  const html = fillDouyinTemplate(parseChangelog(SRC), '2026.11.14');
  expect(html).toContain('1.3.6');
  expect(html).toContain('2026.11.14 发布');
  expect(html).toContain('cc-dy-label new');
  expect(html).toContain('cc-dy-label fix');
  expect(html).toMatch(/cc-dy-item \w+ hang/);
  expect(html).toContain('cc-dy-note');
  expect(html).toContain('⚔️ ROK助手 · 让游戏省心');
  expect(html).toContain('width:1080px');          // CSS 直出 1080，渲染层无 zoom
  expect(html).toContain('min-height:1920px');     // 9:16 起步，内容多时向下扩展
  expect(html).not.toMatch(/justify-content:\s*center/); // 向上对齐
});
