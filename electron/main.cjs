const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
// Kea's riskiest IPC (files, settings, opening programs) answers only Kea's own top-level page.
const { appOnly, handleApp } = require('./ipcGuard.cjs');

// Developer aids, only in a development copy (never an installed Kea, where anything that can set an environment
// variable could otherwise load another page into Kea's window or run a script in it): the Vite dev server, and
// KEA_CAPTURE / KEA_EVAL (a screenshot after load, with a script run in the page first).
const DEV_URL = app.isPackaged ? '' : process.env.VITE_DEV_SERVER_URL;
// KEA_WALK (with KEA_CAPTURE and KEA_EVAL): a folder the eval script saves screenshots into as it goes (devWalk.cjs).
const DEV_HOOKS = app.isPackaged ? {} : { capture: process.env.KEA_CAPTURE || '', eval: process.env.KEA_EVAL || '', walk: process.env.KEA_WALK || '' };
// KEA_DIST (dev checkouts only) points the window at another build folder, so test harnesses can run their own build.
const DIST = (!app.isPackaged && process.env.KEA_DIST) ? path.resolve(process.env.KEA_DIST) : path.join(__dirname, '..', 'dist');
const RECENT_FILE = () => path.join(app.getPath('userData'), 'recent.json');
const MAX_RECENT = () => Math.max(0, Number(require('./settings.cjs').get('files.recentMax', 30)) || 0);

let mainWindow = null;
let allowClose = false;
let rendererReady = false;
let pendingOpen = collectFileArgs(process.argv);
// A join link for an organization's server (kea://join?s=<address>&c=<code>): Work opens with it filled in.
const joinArg = (argv) => argv.find((a) => /^kea:\/\/join\?/i.test(String(a))) || null;
let pendingJoin = joinArg(process.argv);
// A phone's sign-in code as a link (kea://pair?c=<code>: its QR, scanned with the computer's camera app): Settings →
// Account opens with the code filled in, for Approve.
const pairArg = (argv) => argv.find((a) => /^kea:\/\/pair\?/i.test(String(a))) || null;
let pendingPair = pairArg(process.argv);
// An item from Google Calendar's "Open in Kea" (kea://open?i=<item>&d=<day>, Kea 0.194): its panel on Kea's calendar.
const openItemArg = (argv) => argv.find((a) => /^kea:\/\/open\?/i.test(String(a))) || null;
let pendingItem = openItemArg(process.argv);

// Small rolling log in the user data folder, for diagnosing problems on real machines.
// Errors from Kea's background work (scans, sync, checks) are kept in kea.log too, so a problem can be found later.
for (const level of ['error', 'warn']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    if (level === 'error' || /fail|error|couldn/i.test(String(args[0]))) log(level, ...args);
  };
}

function log(...parts) {
  try {
    if (require('./settings.cjs').get('privacy.log', true) === false) return;
    const file = path.join(app.getPath('userData'), 'kea.log');
    const line = `[${new Date().toISOString()}] ${parts.map((p) => (p instanceof Error ? p.stack : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}
`;
    if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.renameSync(file, file + '.old');
    fs.appendFileSync(file, line);
  } catch {}
}
process.on('uncaughtException', (err) => log('uncaughtException', err));
process.on('unhandledRejection', (err) => log('unhandledRejection', err));


protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  require('./media.cjs').SCHEME
]);

// Developer aid: KEA_USERDATA runs a separate profile (and lock), so tests don't touch a running copy.
const devUserData = process.env.KEA_USERDATA;
if (devUserData) app.setPath('userData', devUserData);
// Windows knows Kea by this id (its shortcuts carry the same one), for notifications and the taskbar. A development
// copy gets its own: sharing the id left an "Electron" Start-menu shortcut that Windows then showed on Kea's taskbar
// button.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.kea.app' : 'com.kea.app.dev');
// Single instance: only the copy of Kea that holds the profile goes on (the rest of it is below).
const firstInstance = app.requestSingleInstanceLock();
// Data moves (core/dataMoves.cjs): a profile from an older Kea is brought up to date before anything reads it, the
// settings included. (What they say is logged after, because the log reads the settings.)
if (firstInstance) {
  const said = [];
  const moved = require('./core/dataMoves.cjs').run({ profile: app.getPath('userData'), app: app.getVersion(), log: (...parts) => said.push(parts) });
  for (const parts of said) log(...parts);
  if (moved.failed) console.error(`Data move ${moved.failed.id} (${moved.failed.name}) failed and was undone: ${moved.failed.error}`);
}
const settings = require('./settings.cjs');

// Smooth, GPU-accelerated scrolling everywhere (both can be turned off in Settings → General → Advanced).
if (settings.get('general.smoothScrolling', true)) app.commandLine.appendSwitch('enable-smooth-scrolling');
if (settings.get('general.hardwareAcceleration', true)) app.commandLine.appendSwitch('enable-gpu-rasterization');
else app.disableHardwareAcceleration();

// Single instance: opening a file from Explorer while the app runs sends it to the existing window.
if (!firstInstance) {
  app.exit(0);
} else {
  app.on('second-instance', (_e, argv) => {
    const pair = pairArg(argv);
    if (pair && mainWindow && !mainWindow.isDestroyed()) {
      bringToFront(mainWindow);
      mainWindow.webContents.send('hub:pairLink', pair);
      return;
    }
    if (pair) pendingPair = pair;
    const item = openItemArg(argv);
    if (item && mainWindow && !mainWindow.isDestroyed()) {
      bringToFront(mainWindow);
      mainWindow.webContents.send('scholar:openLink', item);
      return;
    }
    if (item) pendingItem = item;
    const join = joinArg(argv);
    if (join && mainWindow && !mainWindow.isDestroyed()) {
      bringToFront(mainWindow);
      mainWindow.webContents.send('work:joinLink', join);
      return;
    }
    if (join) pendingJoin = join;
    const files = collectFileArgs(argv);
    log('second-instance', files);
    // If the window was lost (crash, never shown), bring a fresh one up instead of swallowing the request.
    if (!mainWindow || mainWindow.isDestroyed()) {
      pendingOpen.push(...files);
      if (app.isReady()) createWindow();
      return;
    }
    bringToFront(mainWindow);
    sendOpen(files);
  });
}

/**
 * Show the window and really bring it forward: back onto a screen if it was left on one that's gone, and past
 * Windows' focus-stealing guard (a hidden or background app's focus() is often ignored, so clicking Kea seemed to do
 * nothing: 10/19, fifteen clicks in a minute).
 */
function bringToFront(win) {
  try {
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    const { screen } = require('electron');
    const b = win.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    const onScreen = b.x < area.x + area.width - 80 && b.x + b.width > area.x + 80 && b.y < area.y + area.height - 80 && b.y + 40 > area.y;
    if (!onScreen) win.setBounds({ x: area.x + 40, y: area.y + 40, width: Math.min(b.width, area.width - 80), height: Math.min(b.height, area.height - 80) });
    win.setAlwaysOnTop(true);
    win.focus();
    app.focus({ steal: true });
    setTimeout(() => !win.isDestroyed() && win.setAlwaysOnTop(false), 300);
  } catch (err) {
    log('bringToFront', err);
  }
}

function sendOpen(files) {
  if (!files.length) return;
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) mainWindow.webContents.send('app:open-paths', files);
  else pendingOpen.push(...files);
}

function collectFileArgs(argv) {
  return argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && a !== '.' && !a.endsWith('.cjs') && !a.toLowerCase().endsWith('electron.exe'))
    .map((a) => path.resolve(a))
    .filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
}

/**
 * The window's address was app://slate until 0.45, and what a page keeps in its browser storage (saved signatures)
 * belongs to its address: once, it's copied to app://kea before the app opens there.
 */
async function moveStorage(win) {
  if (settings.get('app.storageMoved', false)) return;
  try {
    // (Kea's address under its earlier name.)
    const before = 'app://slate/__blank';
    await win.loadURL(before);
    const dump = await win.webContents.executeJavaScript('JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])))');
    await win.loadURL('app://kea/__blank');
    await win.webContents.executeJavaScript(`(() => { const d = ${dump}; for (const k of Object.keys(d)) if (localStorage.getItem(k) === null) localStorage.setItem(k, d[k]); })()`);
    settings.set({ 'app.storageMoved': true });
  } catch (err) {
    console.error('Moving browser storage', err);
  }
}

/** The theme's colours for the window frame before the page has loaded (Settings → Appearance → Theme). */
function windowTheme() {
  const themes = require('./themes.json');
  let id = 'dark';
  try {
    id = require('./settings.cjs').get('appearance.theme', 'dark');
  } catch {}
  return (themes[id] || themes.dark).c;
}

function createWindow(opts = {}) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: windowTheme().bg,
    show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32' ? { color: '#00000000', symbolColor: windowTheme()['text-2'], height: 40 } : undefined,
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });

  Menu.setApplicationMenu(null);

  // Show as soon as there is something to paint, and never leave the window hidden.
  rendererReady = false;
  const win = mainWindow;
  // (Hidden: opened only to run a pipeline while Kea sits in the notification area; pipelineTriggers.cjs.)
  const reveal = () => {
    if (!opts.hidden && !win.isDestroyed() && !win.isVisible()) win.show();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', reveal);
  setTimeout(reveal, 3000);
  win.webContents.on('did-fail-load', (_e, code, desc) => log('did-fail-load', code, desc));
  win.webContents.on('render-process-gone', (_e, details) => {
    log('render-process-gone', details);
    rendererReady = false;
    if (!win.isDestroyed() && details.reason !== 'clean-exit') win.reload();
  });

  if (DEV_URL) mainWindow.loadURL(DEV_URL);
  else moveStorage(mainWindow).then(() => mainWindow.loadURL('app://kea/index.html'));

  // Links open in the system browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return;
    if (url.startsWith('app://')) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  mainWindow.webContents.on('context-menu', (_e, params) => {
    const items = [];
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 5)) {
        items.push({ label: s, click: () => mainWindow.webContents.replaceMisspelling(s) });
      }
      if (items.length) items.push({ type: 'separator' });
    }
    if (params.isEditable || params.selectionText) {
      items.push(
        { role: 'cut', enabled: params.isEditable },
        { role: 'copy' },
        { role: 'paste', enabled: params.isEditable },
        { role: 'selectAll' }
      );
      Menu.buildFromTemplate(items).popup();
    }
  });

  // Ask the renderer about unsaved work before closing.
  mainWindow.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    mainWindow.webContents.send('app:before-close');
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
    // Kea's hidden class-site window keeps the app alive, so closing the last window decides here: stay in the
    // notification area for class checks, or quit for real.
    if (backgroundWanted()) ensureTray();
    else app.quit();
  });

  // Developer aid: KEA_CAPTURE=path.png captures a screenshot after load, then exits.
  if (DEV_HOOKS.capture) {
    // (After the app's own page: not the empty one moveStorage passes through first.)
    const loaded = () => {
      if (mainWindow.webContents.getURL().includes('/__blank')) return;
      mainWindow.webContents.off('did-finish-load', loaded);
      captureNow();
    };
    mainWindow.webContents.on('did-finish-load', loaded);
    const captureNow = () => {
      if (DEV_HOOKS.walk) require('./devWalk.cjs').attach(mainWindow, DEV_HOOKS.walk);
      // Background windows don't run CSS animations, so turn them off for captures.
      mainWindow.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
      // KEA_CAPTURE_SIZE=1000x800: the window's size for the capture (to check how a screen fits narrow windows).
      const size = /^(\d{3,4})x(\d{3,4})$/.exec(String(process.env.KEA_CAPTURE_SIZE || ''));
      if (size) {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        mainWindow.setMinimumSize(320, 320);
        mainWindow.setSize(Number(size[1]), Number(size[2]));
      }
      setTimeout(async () => {
        if (DEV_HOOKS.eval) {
          try {
            const out = await mainWindow.webContents.executeJavaScript(fs.readFileSync(DEV_HOOKS.eval, 'utf8'));
            if (out !== undefined) console.log('[eval]', typeof out === 'string' ? out : JSON.stringify(out));
          } catch (err) {
            console.log('[eval error]', err.message);
          }
        }
        const img = await mainWindow.webContents.capturePage();
        fs.writeFileSync(DEV_HOOKS.capture, img.toPNG());
        allowClose = true;
        app.quit();
      }, Number(process.env.KEA_CAPTURE_DELAY || 4000));
    };
    // (Newer Electron passes one details object; older ones passed the parts as arguments.)
    mainWindow.webContents.on('console-message', (e, level, message, line, source) => {
      const d = e && typeof e.message === 'string' ? { level: { warning: 2, error: 3 }[e.level] ?? 0, message: e.message, line: e.lineNumber, source: e.sourceId } : { level, message, line, source };
      if (d.level >= 2) console.log(`[renderer] ${d.message} (${d.source}:${d.line})`);
    });
  }
}

// ---------- What pages in Kea's own session may use ----------
// (electron/appPermissions.cjs: the microphone, the camera only while a pipeline's teleprompter is open, the clipboard,
// full screen, and opening mailto: or web links. Everything else, and anything another page asks, is refused.)
const appPerms = require('./appPermissions.cjs');
const { isAppOrigin, appMayUse } = appPerms.makeGuard(DEV_URL);
function guardDefaultSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    // The window itself must be showing Kea's page too, not only the frame asking.
    let top = '';
    try {
      top = wc ? wc.getURL() : '';
    } catch {}
    let id;
    try {
      id = wc?.id;
    } catch {}
    callback(appMayUse(permission, details?.requestingUrl || '', details || {}, id) && isAppOrigin(top));
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    let id;
    try {
      id = wc?.id;
    } catch {}
    return appMayUse(permission, details?.requestingUrl || origin || '', details || {}, id);
  });
}

// ---------- Running in the background (class checks while the window is closed) ----------
let tray = null;
const startHidden = process.argv.includes('--background');
/** Scholar's class checks want Kea running: they're on and a class site is set up. */
function scholarWanted() {
  if (DEV_HOOKS.capture || settings.get('scholar.background', true) === false || settings.get('scholar.enabled', true) === false) return false;
  try {
    return !!require('./scholar/browser.cjs').schoolInfo().home;
  } catch {
    return false;
  }
}
/** A pipeline's trigger is switched on, and Settings → Pipelines keeps Kea running for them (the default). */
function pipelinesWanted() {
  if (DEV_HOOKS.capture || settings.get('pipelines.background', true) === false) return false;
  try {
    return require('./pipelineTriggers.cjs').anyActive();
  } catch {
    return false;
  }
}
/** Stay running after the window closes: for Scholar's class checks, or for pipelines with a trigger switched on. */
function backgroundWanted() {
  return scholarWanted() || pipelinesWanted();
}
/** What the notification-area icon says Kea is doing. */
function trayText() {
  const n = pipelinesWanted() ? require('./pipelineTriggers.cjs').activeCount() : 0;
  const parts = [scholarWanted() ? 'checking your classes' : '', n ? `running ${n} pipeline${n === 1 ? '' : 's'}` : ''].filter(Boolean);
  return `Kea: ${parts.join(' and ') || 'running in the background'}`;
}
function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow();
  bringToFront(mainWindow);
}
function ensureTray() {
  if (tray && !tray.isDestroyed()) return;
  const { Tray, nativeImage } = require('electron');
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(trayText());
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Kea', click: showWindow },
      { type: 'separator' },
      { label: 'Quit Kea', click: () => app.quit() }
    ])
  );
  tray.on('click', showWindow);
}
/**
 * Start quietly when the user signs in to Windows, so the morning check runs even if Kea wasn't opened. For pipelines
 * only when the person said so (Settings → Pipelines → Start Kea when I sign in to Windows).
 */
function applyLoginItem() {
  if (tray && !tray.isDestroyed()) tray.setToolTip(trayText());
  if (!app.isPackaged) return;
  const on = scholarWanted() || (pipelinesWanted() && settings.get('pipelines.startAtSignIn', false) === true);
  try {
    app.setLoginItemSettings({ openAtLogin: on, args: ['--background'] });
  } catch {}
}

/**
 * A Start-menu shortcut left by a development copy that carries Kea's id ("Electron.lnk", pointing at a developer's
 * electron.exe) makes Windows show Electron's icon on Kea's taskbar button: removed.
 */
function removeStrayShortcuts() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  for (const name of ['Electron.lnk']) {
    const f = path.join(dir, name);
    try {
      if (!fs.existsSync(f)) continue;
      const link = shell.readShortcutLink(f);
      if (link.appUserModelId === 'com.kea.app' && path.resolve(link.target || '') !== path.resolve(process.execPath)) {
        fs.rmSync(f, { force: true });
        log('removed stray shortcut', f, link.target);
      }
    } catch {}
  }
}

app.whenReady().then(() => {
  log('start', app.getVersion(), process.argv.slice(1));
  removeStrayShortcuts();
  require('./ai.cjs').register({ log, getWindow: () => mainWindow });
  require('./files.cjs').register({ log, getWindow: () => mainWindow });
  settings.register();
  require('./history.cjs').register({ log });
  require('./google.cjs').register({ log });
  require('./cloudFiles.cjs').register({ log });
  require('./cite.cjs').register({ log });
  require('./sources.cjs').register();
  require('./library.cjs').register();
  require('./figures.cjs').register();
  require('./windowAgent.cjs').register();
  require('./assistant.cjs').register();
  require('./assistantPlan.cjs').register({ getWindow: () => mainWindow });
  require('./docChats.cjs').register();
  require('./ownAi.cjs').register();
  // (Claude Code and Codex sessions: an opt-in feature, Settings → AI & tools → Advanced.)
  require('./sessions/index.cjs').register({ getWindow: () => mainWindow });
  require('./pipelines/web.cjs').register();
  require('./pipelines/outbound.cjs').register();
  require('./pipelines/generate/index.cjs').register();
  require('./pipelines/local.cjs').register({ getWindow: () => mainWindow });
  require('./fonts.cjs').register();
  require('./media.cjs').register();
  require('./mcp/server.cjs').register({ getWindow: () => mainWindow });
  require('./account.cjs').register();
  require('./hub.cjs').register();
  require('./plus.cjs').register();
  require('./keaCloud.cjs').register();
  require('./hubOrg.cjs').register();
  require('./calendarShare.cjs').register();
  require('./personalEvents.cjs').register();
  require('./gcal.cjs').register();
  require('./contacts.cjs').register();
  require('./teamFolders.cjs').register();
  require('./usageTally.cjs').register();
  require('./mail.cjs').register();
  require('./contextShares.cjs').register();
  require('./contextCards.cjs').register();
  // Sign-in clients from the Kea account server when this build has none (Kea 0.102.1).
  require('./oauthClients.cjs').ensure();
  require('./servers.cjs').register();
  // (Only the installed Kea opens kea:// links: a development copy never takes them over.)
  if (app.isPackaged) app.setAsDefaultProtocolClient('kea');
  handleApp(ipcMain, 'hub:pendingPair', () => {
    const p = pendingPair;
    pendingPair = null;
    return p;
  });
  handleApp(ipcMain, 'scholar:pendingOpenLink', () => {
    const i = pendingItem;
    pendingItem = null;
    return i;
  });
  handleApp(ipcMain, 'work:pendingJoin', () => {
    const j = pendingJoin;
    pendingJoin = null;
    return j;
  });
  require('./syncChoice.cjs').register();
  require('./scholar/index.cjs').register();
  updateLoop();
  // Quizzes were removed in v0.15.0: clear the per-file quiz progress they kept.
  fs.rm(path.join(app.getPath('userData'), 'study'), { recursive: true, force: true }, () => {});
  require('./present.cjs').register({ log, getWindow: () => mainWindow });
  require('./search.cjs').register();
  require('./tts.cjs').register();
  require('./speech.cjs').register({ log, getWindow: () => mainWindow });
  require('./models.cjs').register({ log, getWindow: () => mainWindow });
  require('./engine.cjs').register({ log });
  // Pipelines: Connections (write-only secrets for pipeline steps) and the triggers that run on this PC.
  require('./credentials.cjs').register();
  // Approvals on the phone, and the social post queue that uses them (2026-12-11).
  require('./approvals/index.cjs').register({ getWindow: () => mainWindow });
  require('./social/index.cjs').register({ log });
  require('./pipelineTriggers.cjs').register({
    log,
    getWindow: () => mainWindow,
    wakeWindow: () => createWindow({ hidden: true }),
    showWindow,
    // (A window opened hidden for a run closes again when nothing is running; one the person opened stays.)
    releaseWindow: () => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.destroy();
    },
    onChange: applyLoginItem
  });
  // Webhook and Kea form triggers (answered by the Kea account server while this PC is off) and this PC as a runner.
  require('./pipelineRemote.cjs').register({ log });
  require('./orgPipelines.cjs').register({ log });
  // Business steps: Google Sheets rows, Drive upload, the Kea calendar and named folders (pipelines/biz.cjs).
  require('./pipelines/biz.cjs').register();
  // The Kea browser (Kea 0.185): hidden tabs the AI opens and works in, signed in as the person (keaBrowser.cjs).
  require('./keaBrowser.cjs').register();
  // Kea's own web search, for an AI that can't search by itself (Kea 0.186, freeSearch.cjs).
  require('./freeSearch.cjs').register();
  // Spaces (Kea 0.184): Media, YMCA…, each one folder of its own (spaces.cjs). A move keeps Recent and sidebar chats.
  require('./spaces.cjs').register(ipcMain, {
    onMoved: (from, to) => {
      const lc = (p) => path.resolve(p).toLowerCase();
      const list = readRecent().map((r) => (lc(r.path) === lc(from) || lc(r.path).startsWith(lc(from) + path.sep) ? { ...r, path: to + r.path.slice(from.length), name: path.basename(to + r.path.slice(from.length)) } : r));
      writeRecent(list);
      require('./docChats.cjs').renamed(from, to);
    }
  });
  // "Which AI does what" follows the person to their other PCs, in the pipelines folder (Kea 0.155: aiChoices.cjs).
  // (Not in a hidden worker copy of Kea.)
  if (!process.env.KEA_WORKER_JOB) {
    try {
      require('./aiChoices.cjs').start();
    } catch (e) {
      console.warn('Which AI sync', e);
    }
  }
  guardDefaultSession(session.defaultSession);
  const applySpell = () => session.defaultSession.setSpellCheckerEnabled(settings.get('general.spellcheck', true) !== false);
  applySpell();
  settings.onChange(applySpell);
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    // An empty page (for moving browser storage between addresses: moveStorage).
    if (rel === '/__blank') return new Response('<!doctype html><title></title>', { headers: { 'Content-Type': 'text/html' } });
    // Downloaded voice-typing models live in the user's data folder, not inside the app.
    // Cross-origin isolation lets WebAssembly use several CPU cores (voice typing, OCR). "credentialless"
    // doesn't block anything Kea loads; every file comes from the app itself.
    const isoHeaders = (res, extra = {}) => {
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      for (const [k, v] of Object.entries(extra)) headers.set(k, v);
      return headers;
    };
    const isolated = (res, extra) => new Response(res.body, { status: res.status, headers: isoHeaders(res, extra) });
    if (rel.startsWith('/__speech/')) {
      const p = require('./speech.cjs').resolveServed(rel.slice('/__speech/'.length));
      if (!p || !fs.existsSync(p)) return new Response('Not found', { status: 404 });
      return isolated(await net.fetch(pathToFileURL(p).toString()));
    }
    if (rel.startsWith('/__aimodels/')) {
      const p = require('./models.cjs').resolveServed(rel.slice('/__aimodels/'.length));
      if (!p || !fs.existsSync(p)) return new Response('Not found', { status: 404 });
      return isolated(await net.fetch(pathToFileURL(p).toString()));
    }
    const filePath = path.normalize(path.join(DIST, rel));
    if (!filePath.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(filePath).toString());
    // WebAssembly (the offline grammar checker) must be served with its proper type.
    if (filePath.endsWith('.wasm')) return isolated(res, { 'Content-Type': 'application/wasm' });
    if (!filePath.endsWith('.html')) return isolated(res);
    // Lock the renderer down: only our own code, no remote content.
    const headers = isoHeaders(res);
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: kea-media:; media-src 'self' data: blob: kea-media:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' data: blob: kea-media:; object-src 'none'; base-uri 'none'"
    );
    return new Response(res.body, { status: res.status, headers });
  });

  // Worker mode: a hidden copy that runs one shared-Claude job for someone else, then quits (scholar/worker.cjs).
  if (process.env.KEA_WORKER_JOB) return void require('./scholar/worker.cjs').run();
  // Started by Windows at sign-in: stay in the notification area until the user opens Kea.
  if (startHidden && backgroundWanted() && !pendingOpen.length) ensureTray();
  else createWindow();
  applyLoginItem();
  settings.onChange(applyLoginItem);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('open-file', (e, filePath) => {
  // macOS: file opened from Finder / dock.
  e.preventDefault();
  sendOpen([filePath]);
});

// Anything that quits the app (updates, shutdown) must not be blocked by the unsaved-work prompt.
app.on('before-quit', () => {
  allowClose = true;
  // Lets the hidden class-site window close too (it normally only hides).
  global.keaQuitting = true;
  // Don't leave a voice talking after Kea closes.
  require('./tts.cjs').stop();
  // Nor a research run using the person's Claude plan with no one to see it (Kea 0.167.1).
  try {
    require('./pipelines/research.cjs').stopAll();
  } catch {}
});

app.on('window-all-closed', () => {
  if (process.env.KEA_WORKER_JOB) return;
  if (process.platform !== 'darwin' && !backgroundWanted()) app.quit();
});

// ---------- Recent files ----------
function readRecent() {
  try {
    const list = JSON.parse(fs.readFileSync(RECENT_FILE(), 'utf8'));
    return Array.isArray(list) ? list.filter((r) => r && typeof r.path === 'string') : [];
  } catch {
    return [];
  }
}
function writeRecent(list) {
  try {
    fs.writeFileSync(RECENT_FILE(), JSON.stringify(list.slice(0, MAX_RECENT()), null, 2));
  } catch {}
}

function readFileEntry(p) {
  const data = fs.readFileSync(p);
  const stat = fs.statSync(p);
  return { path: p, name: path.basename(p), data: new Uint8Array(data), size: stat.size };
}

// ---------- IPC ----------
handleApp(ipcMain, 'app:get-pending-open', () => {
  rendererReady = true;
  const files = pendingOpen;
  pendingOpen = [];
  return files;
});

handleApp(ipcMain, 'app:platform', () => process.platform);

handleApp(ipcMain, 'dialog:open', async (_e, opts = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: opts.title || 'Open',
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters: opts.filters
  });
  if (res.canceled) return [];
  // Video and audio are streamed by the video editor from disk (electron/media.cjs), so only their paths are sent.
  const streamed = /\.(mp4|m4v|mov|webm|mkv|mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
  return res.filePaths.map((p) => (streamed.test(p) ? { path: p, name: path.basename(p), data: new Uint8Array(), size: fs.statSync(p).size } : readFileEntry(p)));
});

handleApp(ipcMain, 'dialog:save', async (_e, opts = {}) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: opts.title || 'Save',
    defaultPath:
      opts.defaultPath && !path.isAbsolute(opts.defaultPath)
        ? path.join(settings.get('files.defaultFolder', '') || app.getPath('documents'), opts.defaultPath)
        : opts.defaultPath,
    filters: opts.filters
  });
  return res.canceled ? null : res.filePath;
});

ipcMain.handle('file:read', appOnly((_e, p) => readFileEntry(p)));

ipcMain.handle('file:write', appOnly((_e, p, data) => {
  // Keep the previous contents in version history before replacing them.
  try {
    require('./history.cjs').snapshot(p);
  } catch (err) {
    log('history snapshot failed', err);
  }
  // Write to a temp file first so a crash mid-save never corrupts the original.
  const tmp = p + '.kea-tmp';
  const buf = Buffer.from(data);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(tmp, buf);
  // OneDrive and antivirus scanners can hold files briefly; retry before giving up.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, p);
      // (A document's kept AI conversation notes what it now holds, to find it again if it's moved outside Kea.)
      require('./docChats.cjs').saved(p, buf);
      return true;
    } catch (err) {
      if (attempt < 4) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
    }
  }
  try {
    fs.writeFileSync(p, buf);
    return true;
  } catch (err) {
    throw new Error(err.code === 'EBUSY' || err.code === 'EPERM' ? 'The file is open in another program. Close it there and try again.' : err.message);
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}));

// Renaming a file in place (a .txt turned into .md): never over another file.
ipcMain.handle('file:rename', appOnly((_e, from, to) => {
  if (fs.existsSync(to)) throw new Error(`${path.basename(to)} already exists in that folder.`);
  fs.renameSync(from, to);
  require('./docChats.cjs').renamed(from, to);
  return true;
}));

// The selection menu's Paste: the same as Ctrl+V in the focused editor (rich text and pictures included).
// A pipeline's teleprompter opened or closed (src/editors/flow/Teleprompter.tsx): the camera is allowed only while one is
// open in that window, and never after the window reloads or closes (audit L9).
const cameraWatched = new Set();
handleApp(ipcMain, 'media:camera', (e, on) => {
  const id = e.sender.id;
  if (!cameraWatched.has(id)) {
    cameraWatched.add(id);
    const forget = () => appPerms.forgetWindow(id);
    e.sender.once('destroyed', () => (forget(), cameraWatched.delete(id)));
    e.sender.on('did-navigate', forget);
  }
  return appPerms.setCamera(id, !!on);
});

handleApp(ipcMain, 'edit:paste', (e) => {
  e.sender.paste();
  return true;
});

handleApp(ipcMain, 'file:exists', (_e, p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
});

ipcMain.handle('shell:show-in-folder', appOnly((_e, p) => shell.showItemInFolder(p)));

handleApp(ipcMain, 'recent:get', () => readRecent());
handleApp(ipcMain, 'recent:add', (_e, p) => {
  const list = readRecent().filter((r) => r.path !== p);
  list.unshift({ path: p, name: path.basename(p), openedAt: Date.now() });
  writeRecent(list);
  return list;
});
handleApp(ipcMain, 'recent:remove', (_e, p) => {
  const list = readRecent().filter((r) => r.path !== p);
  writeRecent(list);
  return list;
});
handleApp(ipcMain, 'recent:clear', () => {
  writeRecent([]);
  return [];
});

// Print and Export to PDF draw the page in a hidden window that can load nothing but the page itself and pictures
// already inside it (data: and blob:): no web addresses, no files from this PC and no network shares (\\server\x,
// which would hand the user's Windows sign-in to that server). Two locks: the page's own Content-Security-Policy,
// and a session of its own that refuses every request except the page.
const PRINT_CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:";
const printPages = new Set();
// (Compared decoded and in one case: Chromium may spell the file's address a little differently.)
const pageKey = (u) => {
  try {
    return decodeURIComponent(u).toLowerCase();
  } catch {
    return String(u).toLowerCase();
  }
};
let printSession = null;
function printSessionGet() {
  if (printSession) return printSession;
  printSession = session.fromPartition('kea-print');
  printSession.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url;
    callback({ cancel: !(printPages.has(pageKey(u)) || u.startsWith('data:') || u.startsWith('blob:')) });
  });
  printSession.setPermissionRequestHandler((_wc, _p, callback) => callback(false));
  printSession.setPermissionCheckHandler(() => false);
  return printSession;
}
/** The page's HTML with the policy as its first <head> element (before anything it could load). */
// Printing is always on white paper, whatever theme Kea is in. This base comes first, so a page's own styles
// (a slide's background, a highlighted cell) still win; it only decides what a page that sets nothing looks like.
const PRINT_BASE = '<style>:root{color-scheme:light}html,body{background:#fff;color:#202124}</style>';
function withPrintCsp(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">${PRINT_BASE}`;
  const s = String(html);
  if (/<head(\s[^>]*)?>/i.test(s)) return s.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${meta}`);
  if (/<html(\s[^>]*)?>/i.test(s)) return s.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${meta}</head>`);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(s);
  return doctype ? `${doctype[0]}<head>${meta}</head>${s.slice(doctype[0].length)}` : `<head>${meta}</head>${s}`;
}
function withHiddenWindow(html, fn) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, session: printSessionGet() } });
    const tmp = path.join(app.getPath('temp'), `kea-print-${require('crypto').randomBytes(12).toString('hex')}.html`);
    fs.writeFileSync(tmp, withPrintCsp(html), 'utf8');
    const pageUrl = pathToFileURL(tmp).href;
    printPages.add(pageKey(pageUrl));
    // The page can't go anywhere else or open windows.
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.loadURL(pageUrl).catch(() => {});
    win.webContents.once('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame === false) return;
      reject(new Error(`The page to print didn’t load (${desc || code}).`));
      if (!win.isDestroyed()) win.destroy();
      printPages.delete(pageKey(pageUrl));
      fs.rm(tmp, () => {});
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        resolve(await fn(win));
      } catch (err) {
        reject(err);
      } finally {
        setTimeout(() => {
          if (!win.isDestroyed()) win.destroy();
          printPages.delete(pageKey(pageUrl));
          fs.rm(tmp, () => {});
        }, 500);
      }
    });
  });
}

ipcMain.handle('print:html', appOnly((_e, html, opts = {}) =>
  withHiddenWindow(
    html,
    (win) =>
      new Promise((resolve) => {
        // Documents lay out their own pages (with headers and footers), so they print edge to edge.
        win.webContents.print({ silent: false, printBackground: true, ...(opts.noMargins ? { margins: { marginType: 'none' } } : {}) }, (ok) => resolve(ok));
      })
  )
));

ipcMain.handle('export:pdf-from-html', appOnly((_e, html, opts = {}) =>
  withHiddenWindow(html, async (win) => {
    const buf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: opts.pageSize || 'Letter',
      preferCSSPageSize: true,
      ...(opts.noMargins ? { margins: { top: 0, bottom: 0, left: 0, right: 0 } } : {})
    });
    return new Uint8Array(buf);
  })
));

ipcMain.on('app:confirm-close', () => {
  allowClose = true;
  if (mainWindow) mainWindow.close();
});

ipcMain.on('app:set-title-overlay', (_e, color, symbolColor) => {
  if (!mainWindow) return;
  try {
    mainWindow.setBackgroundColor(color);
    if (process.platform === 'win32') mainWindow.setTitleBarOverlay({ color: '#00000000', symbolColor, height: 40 }); // over Kea's own title bar and background (0.101), not a solid block
  } catch {}
});

// ---------- Updates (GitHub Releases) ----------
let updater = null;
// The version downloaded and waiting to install, if any.
let downloaded = null;
// The updater's last word, for a window opened later (Kea started in the background, or the page reloaded).
let lastUpdate = { status: 'idle' };
/**
 * Look for a new version soon after Kea starts (also when it started in the background at sign-in, before any window),
 * then every few hours, in every mode, and download it unless the person turned that off. A downloaded update installs
 * by itself once Kea's window is closed (Kea in the notification area) and no scan is running, so every computer stays
 * on the same version without anyone being restarted mid-work; otherwise the title bar says "Restart to update".
 */
function updateLoop() {
  if (!canSelfUpdate()) return;
  // (A hidden copy running one shared-Claude job never updates or installs anything itself.)
  if (process.env.KEA_WORKER_JOB) return;
  const check = () => {
    if (settings.get('updates.autoCheck', true) === false) return;
    // (Already downloaded: nothing more to fetch until Kea restarts into it.)
    if (downloaded) return;
    const u = getUpdater();
    u.autoDownload = settings.get('updates.autoDownload', true) !== false;
    u.allowPrerelease = settings.get('updates.prerelease', false) === true;
    u.checkForUpdates().catch((err) => log('update check', err));
  };
  setTimeout(check, 20e3);
  setInterval(check, 4 * 3600e3);
  setInterval(() => {
    if (!downloaded || settings.get('updates.autoInstall', true) === false) return;
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) return;
    let busy = false;
    try {
      busy = !!require('./scholar/runner.cjs').status().running;
    } catch {}
    if (busy) return;
    log(`installing update ${downloaded} (Kea was in the background)`);
    allowClose = true;
    getUpdater().quitAndInstall(true, true);
  }, 5 * 60e3);
}
function getUpdater() {
  if (updater) return updater;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  const send = (state) => {
    lastUpdate = state;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', state);
  };
  // (Every check and its answer also go to update-health.json, so a feed that keeps failing or an update that keeps
  // waiting is said in the title bar and Settings > About instead of Kea going quietly stale: updateHealth.cjs.)
  const H = require('./updateHealth.cjs').health();
  autoUpdater.on('checking-for-update', () => (H.checking(), send({ status: 'checking' })));
  autoUpdater.on('update-available', (info) => (H.found(info.version), send({ status: 'available', version: info.version, notes: info.releaseNotes || '' })));
  autoUpdater.on('update-not-available', () => (H.ok(), send({ status: 'latest' })));
  autoUpdater.on('download-progress', (p) => send({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    downloaded = info.version;
    H.downloaded(info.version);
    send({ status: 'ready', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    log('updater error', err);
    H.failed(friendlyUpdateError(err));
    send({ status: 'error', message: friendlyUpdateError(err) });
  });
  updater = autoUpdater;
  return updater;
}

/**
 * Only an installed Kea can update itself: the installer leaves app-update.yml beside the app. A portable or unzipped
 * copy (or a test build) has none, so it says so in a sentence instead of failing with a file error.
 */
function canSelfUpdate() {
  if (!app.isPackaged) return false;
  try {
    return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

function friendlyUpdateError(err) {
  const msg = String((err && err.message) || err);
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|net::ERR/i.test(msg)) return "You're offline, or GitHub can't be reached. Kea tries again later.";
  if (/ENOENT|app-update\.yml/i.test(msg)) return "This copy of Kea can't update itself.";
  if (/404|latest\.yml/i.test(msg)) return 'No published releases were found yet.';
  return msg.split('\n')[0].slice(0, 200);
}

handleApp(ipcMain, 'app:version', () => app.getVersion());
// Whether Kea is staying up to date (updateHealth.cjs): the last checks, failures, a waiting update, and what the
// servers say (the newest Kea, or that this one is too old). Sent again whenever it changes.
handleApp(ipcMain, 'update:health', () => ({ ...require('./updateHealth.cjs').health().get(), canSelfUpdate: canSelfUpdate(), packaged: app.isPackaged }));
require('./updateHealth.cjs').health.onChange((h) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:health', { ...h, canSelfUpdate: canSelfUpdate(), packaged: app.isPackaged });
});
// (A downloaded update is always reported as ready, whatever was said after it.)
handleApp(ipcMain, 'update:status', () => (downloaded ? { status: 'ready', version: downloaded } : lastUpdate));
handleApp(ipcMain, 'update:check', async () => {
  if (!app.isPackaged) return { status: 'dev' };
  if (!canSelfUpdate()) return { status: 'manual' };
  try {
    const u = getUpdater();
    u.autoDownload = settings.get('updates.autoDownload', true) !== false;
    u.allowPrerelease = settings.get('updates.prerelease', false) === true;
    await u.checkForUpdates();
    return { status: 'started' };
  } catch (err) {
    return { status: 'error', message: friendlyUpdateError(err) };
  }
});
handleApp(ipcMain, 'update:download', async () => {
  try {
    await getUpdater().downloadUpdate();
    return true;
  } catch (err) {
    return false;
  }
});
ipcMain.on('update:install', () => {
  // The renderer has already asked about unsaved work.
  allowClose = true;
  log('installing update');
  // Silent install, then relaunch: no installer wizard to get stuck behind.
  setImmediate(() => getUpdater().quitAndInstall(true, true));
});
