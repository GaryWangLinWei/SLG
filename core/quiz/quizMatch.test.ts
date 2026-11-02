import { normalizeQuestion, similarity, matchQuestion } from './quizMatch';

describe('normalizeQuestion', () => {
  it('去除空白与标点', () => {
    expect(normalizeQuestion(' 统帅孙武的觉醒技能，将增强哪个技能的效果? ')).toBe(
      '统帅孙武的觉醒技能将增强哪个技能的效果'
    );
  });

  it('去除 OCR 前缀/分隔噪声字符(‖/｜/∣)', () => {
    // 2026-11-02 居里案例:OCR 题干带 "‖" 前缀,与干净条目归一化不一致,
    // 造出重复题库条目并被 AI 错误答案污染
    expect(normalizeQuestion('‖唯一一位在两个科学领域获得诺贝尔奖的女性是')).toBe(
      '唯一一位在两个科学领域获得诺贝尔奖的女性是'
    );
    expect(normalizeQuestion('｜题目｜')).toBe('题目');
  });
});

describe('similarity', () => {
  it('相同文本为 1', () => {
    expect(similarity('abc', 'abc')).toBe(1);
  });
  it('完全不同接近 0', () => {
    expect(similarity('abcd', 'xyzw')).toBeLessThan(0.3);
  });
  it('OCR 个别字符错误仍高分', () => {
    expect(similarity('统帅孙武的觉醒技能', '统帅孙武的觉醒技熊')).toBeGreaterThan(0.9);
  });
});

describe('matchQuestion', () => {
  const bank = [{ question: '统帅孙武的觉醒技能将增强哪个技能的效果', answer: '孙子兵法' }];
  it('命中返回答案', () => {
    expect(matchQuestion('统帅孙武的觉醒技能，将增强哪个技能的效果?', bank)).toBe('孙子兵法');
  });
  it('低于阈值返回 null', () => {
    expect(matchQuestion('完全不相干的题目内容', bank)).toBeNull();
  });

  it('同分不同答案(归一化后同一题)返回 null,不盲取第一条', () => {
    // 2026-11-02 居里案例:‖ 前缀条目与干净条目归一化后完全相同但答案不同,
    // 旧逻辑按遍历顺序取第一条(错误答案);这种数据冲突应拒绝作答
    const dup = [
      { question: '唯一一位在两个科学领域获得诺贝尔奖的女性是', answer: '玛丽·居里' },
      { question: '‖唯一一位在两个科学领域获得诺贝尔奖的女性是', answer: '皮埃尔.居里' },
    ];
    expect(matchQuestion('‖唯一一位在两个科学领域获得诺贝尔奖的女性是', dup)).toBeNull();
  });

  it('最佳与次优答案得分接近时返回 null(同构正/否定题不串题)', () => {
    const pair = [
      { question: '游戏中以下哪个统帅擅长率领弓兵单位', answer: '李成桂' },
      { question: '游戏中以下哪个统帅不擅长率领弓兵单位', answer: '萨拉丁' },
    ];
    // 精确命中肯定题时差距足够大,照常返回
    expect(matchQuestion('游戏中以下哪个统帅擅长率领弓兵单位', pair)).toBe('李成桂');
  });
});
