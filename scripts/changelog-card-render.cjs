/**
 * 海报卡片渲染入口——在 Electron 主进程内运行：
 *   electron changelog-card-render.cjs <htmlPath> <outPath>
 * 首选 zoomFactor 3 输出 1020px 物理 PNG；若该环境 capturePage 不随 zoom 缩放
 * （不同 DPI 缩放/驱动差异），回退 deviceScaleFactor:3 重试。
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');

const [htmlPath, outPath] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function capture(widthDip, heightDip, preferences, applyZoom) {
  const win = new BrowserWindow({
    show: false,
    width: widthDip,
    height: heightDip,
    webPreferences: { offscreen: true, ...preferences },
  });
  await win.loadFile(htmlPath);
  // 字体加载就绪前截图会发虚；无字体加载完成事件，固定等待
  await sleep(300);
  const cardH = await win.webContents.executeJavaScript(
    'document.querySelector(".cc-card").offsetHeight',
  );
  if (applyZoom) {
    win.webContents.setZoomFactor(3);
    // zoom 3 下窗口 DIP 宽 1020 = 可视 CSS 宽 340
    win.setSize(1020, Math.ceil(cardH * 3) + 8);
    await sleep(100);
  } else {
    win.setSize(widthDip, Math.ceil(cardH) + 8);
    await sleep(100);
  }
  const img = await win.webContents.capturePage();
  win.destroy();
  return img;
}

app.whenReady().then(async () => {
  // 路径 A：zoomFactor 3
  let img = await capture(1020, 900, {}, true);

  // 回退 B：zoom 不影响 capturePage 的环境下，用 deviceScaleFactor 3（窗口 DIP = CSS 340）
  if (img.getSize().width !== 1020) {
    console.log('[render] zoomFactor 截图宽度异常（' + img.getSize().width + 'px），回退 deviceScaleFactor:3');
    img = await capture(340, 900, { deviceScaleFactor: 3 }, false);
  }

  fs.writeFileSync(outPath, img.toPNG());
  console.log(`[render] PNG written: ${outPath} (${img.getSize().width}x${img.getSize().height})`);
  app.quit();
}).catch(err => {
  console.error('[render] failed:', err);
  app.exit(1);
});
