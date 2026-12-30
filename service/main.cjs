// Kea's background service (Electron). It starts with Windows, sits in the tray and has no main window.
// Why Electron: the service needs Windows' own encryption for the vault (safeStorage, which is DPAPI), a tray icon,
// and small windows of its own for the sign-in prompt and approvals. Electron gives all three with no native code
// to build, and its program can also run the MCP bridge on a PC that has no Node.
// What it holds is in core/: the vault, Kea's browser window, the channel the MCP servers talk to, the updater.
'use strict';
const path = require('path');
const fs = require('fs');
const { app, Tray, Menu, BrowserWindow, ipcMain, nativeImage, safeStorage } = require('electron');
const paths = require('./core/paths.cjs');

const home = paths.home();
// (Electron's own files go in Kea's folder too. Never %APPDATA%\Kea: that is the Kea desktop app's from before.)
app.setPath('userData', path.join(home, 'App'));
app.setAppUserModelId('com.kea.connector');

const unpacked = (...p) => path.join(app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : path.join(__dirname, '..'), ...p);
const version = app.getVersion();

const logFile = path.join(home, 'logs', 'service.log');
function log(line) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2_000_000) fs.renameSync(logFile, `${logFile}.1`);
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let svc = null;
  let tray = null;
  let vaultWin = null;
  let status = '';

  // ---------- Kea's small windows ----------
  /** A small window in front of everything that ends with one answer. Closing it answers `whenClosed`. */
  function ask(file, query, { width, height, whenClosed, maxMs = 0 }) {
    return new Promise((resolve) => {
      const win = new BrowserWindow({
        width,
        height,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        autoHideMenuBar: true,
        title: 'Kea',
        icon: path.join(__dirname, 'assets', 'icon.png'),
        backgroundColor: '#F6F4EE',
        webPreferences: { preload: path.join(__dirname, 'ui', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
      });
      win.setMenu(null);
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        ipcMain.removeListener('kea:answer', onAnswer);
        clearTimeout(timer);
        if (!win.isDestroyed()) win.destroy();
        resolve(value);
      };
      const onAnswer = (e, value) => e.sender === win.webContents && finish(value);
      ipcMain.on('kea:answer', onAnswer);
      win.on('closed', () => finish(whenClosed));
      const timer = maxMs ? setTimeout(() => finish(whenClosed), maxMs) : null;
      // (The prompt never leaves Kea's own page.)
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.loadFile(path.join(__dirname, 'ui', file), { query });
      win.once('ready-to-show', () => {
        win.show();
        win.focus();
        // (Development: write the window's picture and close it.)
        if (!app.isPackaged && process.env.KEA_CAPTURE) {
          setTimeout(async () => {
            const img = await win.webContents.capturePage().catch(() => null);
            if (img) fs.writeFileSync(path.join(process.env.KEA_CAPTURE, `${file}.png`), img.toPNG());
            finish(whenClosed);
          }, 700);
        }
      });
    });
  }
  const prompts = {
    signIn: ({ site, note }) => ask('signin.html', { site, note: note || '' }, { width: 440, height: note ? 400 : 370, whenClosed: null, maxMs: 10 * 60_000 }),
    approve: async ({ message, kind }) => (await ask('approve.html', { message, kind }, { width: 460, height: 330, whenClosed: false, maxMs: 10 * 60_000 })) === true,
    // (A batch of drafts, one tick each. Closed or left alone: no answer, and nothing is sent.)
    approveBatch: async ({ items }) => {
      const r = await ask('batch.html', { items: JSON.stringify(items) }, { width: 560, height: Math.min(700, 240 + 96 * items.length), whenClosed: null, maxMs: 30 * 60_000 });
      return Array.isArray(r) && r.length === items.length ? r.map((x) => x === true) : null;
    },
    secret: async ({ what, help }) => {
      const r = await ask('key.html', { what, help: help || '' }, { width: 480, height: 440, whenClosed: null, maxMs: 10 * 60_000 });
      return typeof r === 'string' ? r : null;
    }
  };
  function showVault() {
    if (vaultWin && !vaultWin.isDestroyed()) return vaultWin.focus();
    vaultWin = new BrowserWindow({
      width: 520,
      height: 480,
      autoHideMenuBar: true,
      title: 'Kea: saved sign-ins',
      icon: path.join(__dirname, 'assets', 'icon.png'),
      backgroundColor: '#F6F4EE',
      webPreferences: { preload: path.join(__dirname, 'ui', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    vaultWin.setMenu(null);
    vaultWin.webContents.on('will-navigate', (e) => e.preventDefault());
    vaultWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    vaultWin.loadFile(path.join(__dirname, 'ui', 'vault.html'));
  }
  const fromVaultWin = (e) => vaultWin && !vaultWin.isDestroyed() && e.sender === vaultWin.webContents;
  ipcMain.handle('kea:vault-list', (e) => (fromVaultWin(e) && svc ? svc.vault.list().map((x) => ({ site: x.site, username: x.username })) : []));
  ipcMain.handle('kea:vault-remove', (e, site, username) => (fromVaultWin(e) && svc ? svc.vault.remove(String(site), String(username)) : 0));

  // ---------- The tray ----------
  function drawTray() {
    if (!tray) return;
    tray.setToolTip(`Kea ${version}`);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Kea ${version}`, enabled: false },
        ...(status ? [{ label: status, enabled: false }] : []),
        { type: 'separator' },
        {
          label: 'Show Kea’s browser window',
          click: async () => {
            try {
              await svc.browser.start();
              await svc.browser.forward(svc.browser.tabs().slice(-1)[0]);
            } catch (e) {
              log(`show window: ${e.message}`);
            }
          }
        },
        { label: 'Close Kea’s browser window', click: () => svc.browser.stop().catch(() => {}) },
        { label: 'Saved sign-ins…', click: showVault },
        { type: 'separator' },
        { label: 'Quit Kea', click: () => app.quit() }
      ])
    );
  }

  // ---------- Updates ----------
  function watchUpdates() {
    const { makeUpdater, makeAutoUpdate, installCommand } = require('./core/update.cjs');
    const updater = makeUpdater({ version, dir: () => path.join(home, 'updates'), log });
    makeAutoUpdate({
      updater,
      activity: () => svc.activity(),
      triedFile: path.join(home, 'updates', 'tried.json'),
      log,
      install: async (ready) => {
        // (The plugin's server waits for the service to come back instead of starting the program mid-install.)
        fs.writeFileSync(path.join(home, 'updating.json'), JSON.stringify({ version: ready.version, at: Date.now() }));
        const run = installCommand(ready.file, process.execPath);
        require('child_process').spawn(run.command, run.args, run.options).unref();
        app.quit();
      }
    }).watch();
  }
  /** The plugin in Claude Code follows this repository: looked at when the service starts and every three hours. */
  function watchPlugin() {
    const { refreshPlugin } = require('./core/register.cjs');
    const { CHECK_EVERY_MS } = require('./core/update.cjs');
    const go = () => refreshPlugin({ log }).catch((e) => log(`plugin update: ${e.message}`));
    go();
    setInterval(go, CHECK_EVERY_MS).unref();
  }

  app.on('window-all-closed', () => {});
  app.on('second-instance', () => {});

  app.whenReady().then(async () => {
    try {
      const { startService } = require('./core/service.cjs');
      svc = await startService({
        version,
        safe: safeStorage,
        prompts,
        placeScript: unpacked('service', 'win', 'place.ps1'),
        downloads: () => path.join(app.getPath('downloads'), 'Kea'),
        exe: app.isPackaged ? process.execPath : '',
        log
      });
    } catch (e) {
      log(`service failed to start: ${e.stack || e.message}`);
      app.exit(1);
      return;
    }
    // (Tests and development only: sign-ins to start with, read once and deleted. An installed Kea never reads this.)
    if (!app.isPackaged && process.env.KEA_TEST_SEED && fs.existsSync(process.env.KEA_TEST_SEED)) {
      try {
        for (const x of JSON.parse(fs.readFileSync(process.env.KEA_TEST_SEED, 'utf8'))) svc.vault.save(x.site, x.username, x.password);
      } catch (e) {
        log(`seed: ${e.message}`);
      }
      fs.rmSync(process.env.KEA_TEST_SEED, { force: true });
    }
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.on('click', () => tray.popUpContextMenu());
    drawTray();

    if (app.isPackaged) {
      // (Starts with Windows. KEA_NO_AUTOSTART: an installer test that must leave nothing behind.)
      if (process.env.KEA_NO_AUTOSTART !== '1') app.setLoginItemSettings({ openAtLogin: true, name: 'Kea Connector', args: ['--hidden'] });
      watchUpdates();
    }
    if (app.isPackaged || process.env.KEA_REGISTER === '1') {
      const { register } = require('./core/register.cjs');
      register({ exe: process.execPath, bridge: unpacked('plugin', 'server', 'bridge.cjs'), stateFile: path.join(home, 'claude-code.json'), log })
        .then((r) => {
          if (r.state === 'plugin') watchPlugin();
          status = r.state === 'no-claude' ? 'Claude Code isn’t installed on this PC' : r.state === 'failed' ? 'Couldn’t add Kea to Claude Code' : 'Ready in Claude Code';
          drawTray();
        })
        .catch((e) => log(`register: ${e.message}`));
    }
    // (Development: show each prompt window once and write its picture, to look at it.)
    if (!app.isPackaged && process.env.KEA_CAPTURE) {
      await prompts.signIn({ site: 'example.com', note: process.env.KEA_CAPTURE_NOTE || '' });
      await prompts.approve({ kind: 'purchase', message: 'Claude wants Kea to press “Place order” on shop.example.com.\nThis looks like a purchase.\nThe page says: Order total: $19.99.\nPage: Checkout\nAllow it?' });
      await prompts.approveBatch({ items: [{ heading: 'Reply on studio.youtube.com to Sam Rivers, who wrote “Where is this harbour? It looks like the one my grandfather fished from.”', text: 'It’s Port Isaac, in Cornwall. Thanks for watching!' }, { heading: 'Reply on studio.youtube.com to Dee, who wrote “What camera did you use?”', text: 'A Sony a6400 with the kit lens.' }, { heading: 'On instagram.com: answer to Robin’s message about the print', text: 'Yes, prints are open again from Monday. I’ll send you the link then.' }] });
      await prompts.secret({ what: 'YouTube Data API key', help: 'From Google Cloud console: APIs & Services, Credentials, Create credentials, API key (with YouTube Data API v3 turned on). Kea reads comments with it. Replies still go through Kea’s browser window.' });
      app.quit();
    }
  });

  let stopping = false;
  app.on('before-quit', (e) => {
    if (stopping || !svc) return;
    stopping = true;
    e.preventDefault();
    svc.stop().catch(() => {}).finally(() => app.quit());
  });
}
