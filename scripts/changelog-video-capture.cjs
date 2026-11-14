/**
 * 历史快闪视频逐帧截屏入口——在 Electron 主进程内运行：
 *   electron changelog-video-capture.cjs <htmlPath> <framesDir> <fps> <totalFrames>
 * 每帧：__seek(时间) 确定性驱动动画 → capturePage → PNG。
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const [htmlPath, framesDir, fpsArg, totalFramesArg] = process.argv.slice(2);
const fps = Number(fpsArg);
const totalFrames = Number(totalFramesArg);

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1080, height: 1920, webPreferences: { offscreen: true } });
  await win.loadFile(htmlPath);
  win.setSize(1080, 1920);
  await new Promise(r => setTimeout(r, 400));
  for (let f = 0; f < totalFrames; f++) {
    await win.webContents.executeJavaScript(`window.__seek(${(f / fps * 1000).toFixed(1)})`);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(framesDir, `f${String(f).padStart(5, '0')}.png`), img.toPNG());
    if (f % 60 === 0) console.log(`[capture] frame ${f} / ${totalFrames}`);
  }
  console.log(`[capture] done: ${totalFrames} frames`);
  app.quit();
}).catch(err => {
  console.error('[capture] failed:', err);
  app.exit(1);
});
