import { app, BrowserWindow, dialog, session } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../dist-server/index.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let game;
let window;
let shuttingDown = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    game = createGameServer({ host: '127.0.0.1', port: 47831, staticDirectory: path.join(root, 'dist'), profileDirectory: path.join(app.getPath('userData'), 'profiles') });
    const port = await game.listen();
    const url = new URL(`http://127.0.0.1:${port}`);
    if (process.env.FISH_SERVER_URL) {
      const server = new URL(process.env.FISH_SERVER_URL);
      if (!['wss:', 'ws:'].includes(server.protocol)) throw new Error('FISH_SERVER_URL must be a ws:// or wss:// server address.');
      url.searchParams.set('server', server.href);
    }
    window = new BrowserWindow({
      width: 1440, height: 960, minWidth: 960, minHeight: 640,
      backgroundColor: '#07232b', title: '你是一條魚 · You Are a Fish',
      autoHideMenuBar: true, show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, backgroundThrottling: false },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== url.origin) event.preventDefault(); });
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'F11') { window.setFullScreen(!window.isFullScreen()); event.preventDefault(); }
    });
    window.once('ready-to-show', () => window.show());
    await window.loadURL(url.href);
    // Optional automated smoke for packaged build verification; normal launches stay open.
    if (process.env.FISH_SMOKE_TEST === '1') {
      const check = await window.webContents.executeJavaScript(`({ title: document.title, canvas: !!document.querySelector('#ocean'), play: !!document.querySelector('#play-button'), fatal: !!document.querySelector('.webgl-error') })`);
      console.log('Desktop smoke:', JSON.stringify(check));
      if (!check.canvas || !check.play || check.fatal) process.exitCode = 1;
      app.quit();
    }
  }).catch(error => { console.error(error); dialog.showErrorBox('海域尚未準備好', `遊戲無法啟動。請確認沒有另一個程式佔用 47831 連接埠。\n\n${error.message}`); app.quit(); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (!game || shuttingDown) return;
    event.preventDefault(); shuttingDown = true;
    game.close().finally(() => app.quit());
  });
}
