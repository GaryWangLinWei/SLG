/** 一次性:验证 matchTemplateInStrip 定位真实档案(经 locateAttackTeamInStrip) */
import { locateAttackTeamInStrip } from '../plugins/rok/utils/teamQueueAvatar';

async function main() {
  const ctx = { log: (m: string) => console.log(m) };
  const r = await locateAttackTeamInStrip(ctx as any, 'D:/SLG/temp/debug_avatar_strip.png', 'acc_mqvyd7612tn98q', 0);
  console.log(JSON.stringify(r));
}
main().catch(e => { console.error(e); process.exit(1); });
