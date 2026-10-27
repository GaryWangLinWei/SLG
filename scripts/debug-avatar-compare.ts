/** 一次性:并排对比当前截图图标与 team0 档案模板 */
import sharp from 'sharp';

async function main() {
  const icon = await sharp('C:/Users/54459/Desktop/QQ20261027-234404.png')
    .extract({ left: 1495, top: 215, width: 60, height: 60 })
    .resize(180, 180, { kernel: 'nearest' })
    .png().toBuffer();
  const tpl = await sharp('C:/Users/54459/.slg-automation/avatars/acc_mqvyd7612tn98q_attack_team0.png')
    .resize(180, 180, { kernel: 'nearest' })
    .png().toBuffer();
  await sharp({ create: { width: 380, height: 190, channels: 3, background: { r: 30, g: 30, b: 30 } } })
    .composite([
      { input: icon, top: 5, left: 5 },
      { input: tpl, top: 5, left: 195 },
    ])
    .png().toFile('D:/SLG/temp/debug_avatar_compare.png');
  console.log('saved D:/SLG/temp/debug_avatar_compare.png (左=截图当前图标, 右=team0档案模板)');
}
main().catch(e => { console.error(e); process.exit(1); });
