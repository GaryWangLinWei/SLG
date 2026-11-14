/**
 * 海报卡片渲染入口——在 Electron 主进程内运行：
 *   electron changelog-card-render.cjs <htmlPath> <outPath> <cssWidth> <zoom>
 * 通用流程：加载 HTML → 测量 .cc-root 高度 → 按 zoom 缩放窗口 → capturePage。
 *   zoom=3（方形 340 CSS）：窗口 DIP=cssWidth*zoom，输出 1020px 物理 PNG
 *   zoom=1（抖音 1080 CSS）：窗口 DIP=cssWidth，CSS 直出 1080px
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');

const [htmlPath, outPath, cssWidthArg, zoomArg] = process.argv.slice(2);
const cssWidth = Number(cssWidthArg);
const zoom = Number(zoomArg);
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: cssWidth * zoom,
    height: 900 * zoom,
    webPreferences: { offscreen: true },
  });
  await win.loadFile(htmlPath);
  // 字体加载就绪前截图会发虚；无字体加载完成事件，固定等待
  await sleep(300);
  const rootH = await win.webContents.executeJavaScript(
    'document.querySelector(".cc-root").scrollHeight',
  );
  win.webContents.setZoomFactor(zoom);
  win.setSize(cssWidth * zoom, Math.ceil(rootH * zoom) + 8);
  await sleep(100);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(outPath, img.toPNG());
  console.log(`[render] PNG written: ${outPath} (${img.getSize().width}x${img.getSize().height})`);
  app.quit();
}).catch(err => {
  console.error('[render] failed:', err);
  app.exit(1);
});
