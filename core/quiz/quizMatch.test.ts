import { normalizeQuestion, similarity, matchQuestion } from './quizMatch';

describe('normalizeQuestion', () => {
  it('去除空白与标点', () => {
    expect(normalizeQuestion(' 统帅孙武的觉醒技能，将增强哪个技能的效果? ')).toBe(
      '统帅孙武的觉醒技能将增强哪个技能的效果'
    );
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
});
