/** 一次性:对比新旧头像匹配耗时(真实档案+条带) */
import sharp from 'sharp';
import { locateAttackTeamInStrip } from '../plugins/rok/utils/teamQueueAvatar';
import { Vision } from '../core/vision/Vision';

const STRIP = 'D:/SLG/temp/debug_avatar_strip.png';
const TPL = 'C:/Users/54459/.slg-automation/avatars/acc_mqvyd7612tn98q_attack_team0.png';

async function main() {
  const ctx = { log: () => {} };

  // 预热(首次 sharp 解码/JIT)
  await locateAttackTeamInStrip(ctx as any, STRIP, 'acc_mqvyd7612tn98q', 0);

  let t0 = Date.now();
  for (let i = 0; i < 5; i++) await locateAttackTeamInStrip(ctx as any, STRIP, 'acc_mqvyd7612tn98q', 0);
  const newMs = (Date.now() - t0) / 5;

  const vision = new Vision();
  await vision.findImage(STRIP, TPL, 0.7, [0.9, 1.0, 1.1]);
  t0 = Date.now();
  for (let i = 0; i < 5; i++) await vision.findImage(STRIP, TPL, 0.7, [0.9, 1.0, 1.1]);
  const oldMs = (Date.now() - t0) / 5;

  console.log(`新 matchTemplateInStrip(经 locateAttackTeamInStrip): ${newMs.toFixed(0)}ms/次`);
  console.log(`旧 vision.findImage 3缩放:                                ${oldMs.toFixed(0)}ms/次`);
}
main().catch(e => { console.error(e); process.exit(1); });
