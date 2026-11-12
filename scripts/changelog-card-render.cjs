/**
 * 海报卡片渲染入口——在 Electron 主进程内运行：
 *   electron changelog-card-render.cjs <htmlPath> <outPath>
 * offscreen 窗口加载模板 HTML，zoomFactor 3 输出 1020px 物理 PNG。
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');

const [htmlPath, outPath] = process.argv.slice(2);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 420,
    height: 900,
    webPreferences: { offscreen: true },
  });
  await win.loadFile(htmlPath);
  // 字体加载就绪前截图会发虚；无字体加载完成事件，固定等待
  await new Promise(r => setTimeout(r, 300));
  win.webContents.setZoomFactor(3);
  // zoom 3 下窗口 DIP 宽 1020 = 可视 CSS 宽 340，卡片恰好充满
  const cardH = await win.webContents.executeJavaScript(
    'document.querySelector(".cc-card").offsetHeight',
  );
  win.setSize(1020, Math.ceil(cardH * 3) + 8);
  await new Promise(r => setTimeout(r, 100));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(outPath, img.toPNG());
  console.log(`[render] PNG written: ${outPath} (${img.getSize().width}x${img.getSize().height})`);
  app.quit();
}).catch(err => {
  console.error('[render] failed:', err);
  app.exit(1);
});
