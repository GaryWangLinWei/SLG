import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { detectFeedback, getGreenOptionSlot, SLOT_BOXES } from './quizFeedback';

jest.setTimeout(60000);
// git 跟踪的样图副本(temp 下的原件可能被清理)
const SAMPLE = path.join(__dirname, '../templates/quiz/sample-practice-feedback.png');

describe('detectFeedback(真实样图)', () => {
  it('D 槽(绿)判定 correct', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.D, scale)).toBe('correct');
  });
  it('B 槽(红)判定 wrong', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.B, scale)).toBe('wrong');
  });
  it('getGreenOptionSlot 返回 D', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await getGreenOptionSlot(buf, scale)).toBe('D');
  });
  it('未着色的 A 槽判定 unknown', async () => {
    const buf = fs.readFileSync(SAMPLE);
    const meta = await sharp(buf).metadata();
    const scale = (meta.width ?? 1600) / 1600;
    expect(await detectFeedback(buf, SLOT_BOXES.A, scale)).toBe('unknown');
  });
});
