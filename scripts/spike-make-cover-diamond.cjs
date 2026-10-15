// 一次性脚本：把 cover_info.png 裁出黄色菱形区域并加菱形透明蒙版
const sharp = require('sharp');
const W = 44, H = 42;
const svg = Buffer.from(
  '<svg width="44" height="42"><polygon points="22,0 43,21 22,42 1,21" fill="white"/></svg>'
);
sharp('plugins/rok/templates/event/sichouzhilu/cover_info.png')
  .extract({ left: 44, top: 0, width: W, height: H })
  .composite([{ input: svg, blend: 'dest-in' }])
  .png()
  .toFile('plugins/rok/templates/event/sichouzhilu/cover_info_diamond.png')
  .then(() => console.log('done'))
  .catch((e) => { console.error(e); process.exit(1); });
