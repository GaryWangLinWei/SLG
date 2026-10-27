/** 一次性:验证槽位检测(相同条带→无新图标;空白条带→全部为新) */
import sharp from 'sharp';
import { detectNewIconSlots, detectNewIconSlot } from '../plugins/rok/utils/teamQueueAvatar';

async function main() {
  const after = 'D:/SLG/temp/debug_avatar_strip.png';
  const blank = 'D:/SLG/temp/debug_blank_strip.png';
  await sharp({ create: { width: 130, height: 520, channels: 3, background: { r: 60, g: 80, b: 40 } } }).png().toFile(blank);
  console.log('after==before(相同条带):', await detectNewIconSlots(after, after), '/ 单数:', await detectNewIconSlot(after, after));
  console.log('before=空白条带:', await detectNewIconSlots(after, blank), '/ 单数:', await detectNewIconSlot(after, blank));
}
main().catch(e => { console.error(e); process.exit(1); });
