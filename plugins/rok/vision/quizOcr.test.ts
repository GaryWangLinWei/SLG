import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { readQuizScreen } from './quizOcr';
import { ocrService } from '../../../core/ocr/OcrService';

// tesseract worker 不销毁会导致 jest 进程不退出(参考 core/ocr/OcrService.test.ts)
afterAll(async () => {
  await ocrService.destroy();
});

jest.setTimeout(120000);

// temp/ 被 gitignore,样图副本随 templates 打包(git 跟踪)
const SAMPLE = path.join(__dirname, '../templates/quiz/sample-practice-feedback.png');

describe('readQuizScreen(真实样图,耗时)', () => {
  it('提取题干与 4 个选项文本', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const result = await readQuizScreen(buf, os.tmpdir());
    expect(result).not.toBeNull();
    expect(result!.question).toContain('孙武');
    expect(result!.options).toHaveLength(4);
    expect(result!.options.map((o) => o.key)).toEqual(['A', 'B', 'C', 'D']);
    expect(result!.options.some((o) => o.text.includes('孙子兵法'))).toBe(true);
  });
});
