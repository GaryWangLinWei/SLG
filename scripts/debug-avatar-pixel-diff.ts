/** 一次性:模板 vs 截图 5 个队列图标逐一像素差比对,输出最接近的槽位与差异热图 */
import sharp from 'sharp';

const SHOT = 'C:/Users/54459/Desktop/QQ20261027-234404.png';
const TPL = 'C:/Users/54459/.slg-automation/avatars/acc_mqvyd7612tn98q_attack_team0.png';
// ICON_SLOTS: 图标1 左上 (1500,217),间距 97,72x70;脸区偏移 (8,7) 56x56
const SLOT_LEFT = 1500, SLOT_TOP0 = 217, SLOT_W = 72, SLOT_H = 70;
const FACE_X = 8, FACE_Y = 7, FACE_SIZE = 56;

async function main() {
  const tpl = await sharp(TPL).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const tw = tpl.info.width, th = tpl.info.height, tc = tpl.info.channels;

  for (let slot = 0; slot < 5; slot++) {
    const top = SLOT_TOP0 + 97 * slot;
    const face = await sharp(SHOT)
      .extract({ left: SLOT_LEFT + FACE_X, top: top + FACE_Y, width: FACE_SIZE, height: FACE_SIZE })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (face.info.width !== tw || face.info.height !== th) { console.log(`slot${slot + 1}: 尺寸不符`); continue; }

    let sum = 0, bigDiff = 0, n = 0;
    const heat = Buffer.alloc(tw * th * 3);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        // 跳过模板右下 24x24 徽章掩码区(留档时置透明,但 removeAlpha 后无法识别,按坐标跳过)
        if (x >= tw - 24 && y >= th - 24) { for (let c = 0; c < 3; c++) heat[(y * tw + x) * 3 + c] = 0; continue; }
        const fi = (y * tw + x) * tc;
        let d = 0;
        for (let c = 0; c < 3; c++) d += Math.abs(face.data[fi + c] - tpl.data[fi + c]);
        d /= 3;
        sum += d; n++;
        if (d > 48) bigDiff++;
        const v = Math.min(255, d * 3);
        heat[(y * tw + x) * 3] = v; heat[(y * tw + x) * 3 + 1] = 0; heat[(y * tw + x) * 3 + 2] = 0;
      }
    }
    console.log(`slot${slot + 1} (top=${top}): 平均像素差=${(sum / n).toFixed(1)}/255, 差>48 占比=${((bigDiff / n) * 100).toFixed(1)}% → 匹配置信度≈${(100 - (bigDiff / n) * 100).toFixed(1)}%`);

    if (slot === 0) {
      await sharp(heat, { raw: { width: tw, height: th, channels: 3 } }).resize(224, 224, { kernel: 'nearest' }).png()
        .toFile('D:/SLG/temp/debug_avatar_heat_slot1.png');
    }
  }
  console.log('热图(仅slot1): D:/SLG/temp/debug_avatar_heat_slot1.png  红色=差异大,黑=一致');
}
main().catch(e => { console.error(e); process.exit(1); });
