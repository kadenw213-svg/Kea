// Voice everywhere (docs/contracts/stage19.md). The microphone, the speech model and the chat are in Kea's own window
// (src/core/voice); this is what reaches the other windows:
// - the keys: the key held to talk and Ctrl+Alt+V, read in every window Kea has open, whatever page it shows;
// - the voice button in every window Kea opens beside its own (chip.cjs);
// - what voice is doing now, passed from Kea's window to those buttons.
'use strict';
const path = require('path');
const { app, ipcMain, BrowserWindow } = require('electron');
const { handleApp } = require('../ipc/ipcGuard.cjs');
const settings = require('../settings.cjs');
const { createKeys, labelOf, DEFAULT_KEY } = require('./hotkey.cjs');
const chip = require('./chip.cjs');

let getWindow = () => null;
let wakeWindow = null;
let log = () => {};
let state = { on: false, status: 'off', mode: 'talk', holding: false };
let readyId = 0; // the webContents of Kea's window once its voice code is listening
let queued = null; // a "turn voice on" asked for while Kea's window was closed
const chips = new Map(); // window id → { win, view }
const skipped = new WeakSet();
const hotkey = () => String(settings.get('voice.hotkey', DEFAULT_KEY));

const mainWin = () => {
  const w = getWindow();
  return w && !w.isDestroyed() ? w : null;
};
const ready = () => {
  const w = mainWin();
  return !!w && w.webContents.id === readyId;
};

/** A command for the voice code in Kea's window. Only "turn it on or off" waits for a window that isn't there yet. */
function send(cmd) {
  if (ready()) return void mainWin().webContents.send('voice:cmd', cmd);
  if (cmd.type !== 'toggle') return;
  queued = { cmd, at: Date.now() };
  if (!mainWin() && wakeWindow) {
    try {
      wakeWindow();
    } catch (e) {
      log('voice: opening Kea’s window', String(e?.message || e));
    }
  }
}

const keys = createKeys({
  key: hotkey,
  on: {
    down: () => send({ type: 'hold', down: true }),
    up: () => send({ type: 'hold', down: false }),
    cancel: () => send({ type: 'hold', down: false, cancel: true }),
    toggle: () => send({ type: 'toggle' })
  }
});

// ---------- The button in the other windows ----------
const shown = () => ({ on: !!state.on, look: chip.look(state), title: chip.titleOf(state, labelOf(hotkey())) });
function pushChips() {
  const s = shown();
  for (const { view } of chips.values()) {
    try {
      if (!view.webContents.isDestroyed()) view.webContents.send('voiceChip:state', s);
    } catch {}
  }
}
const theme = () => require('../app/theme.cjs').themeNow();
const pageOf = () => `data:text/html;charset=utf-8,${encodeURIComponent(chip.html(theme().c))}`;

function place(win, view) {
  try {
    const [w, h] = win.getContentSize();
    view.setBounds(chip.boundsIn(w, h));
  } catch {}
}

/** Put the button in a window Kea opened. Kea's own window has it in its header; a window never shown needs none. */
function attach(win) {
  if (!win || win.isDestroyed() || chips.has(win.id) || skipped.has(win) || win === mainWin()) return;
  const { WebContentsView } = require('electron');
  let view;
  try {
    view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'chipPreload.cjs'), partition: 'kea-voice-button', sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
    view.setBackgroundColor('#00000000');
    win.contentView.addChildView(view);
  } catch (e) {
    return void log('voice: the button couldn’t be added to a window', String(e?.message || e));
  }
  const id = win.id;
  chips.set(id, { win, view });
  const wc = view.webContents;
  // (The button's page goes nowhere and opens nothing.)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  place(win, view);
  const again = () => place(win, view);
  for (const ev of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize', 'restore']) win.on(ev, again);
  win.once('closed', () => {
    chips.delete(id);
    // (A view's page isn't closed with its window.)
    try {
      if (!wc.isDestroyed()) wc.close();
    } catch {}
  });
  wc.loadURL(pageOf()).catch(() => {});
}

/** A window that gets no button (a presentation on the audience's screen). */
function skip(win) {
  if (!win) return;
  skipped.add(win);
  const c = chips.get(win.id);
  if (!c) return;
  chips.delete(win.id);
  try {
    win.contentView.removeChildView(c.view);
    c.view.webContents.close();
  } catch {}
}

function watchWindow(win) {
  const add = () => setImmediate(() => attach(win));
  win.on('show', add);
  // (Kea's own window closed: voice is off until a new one says otherwise.)
  const id = win.webContents.id;
  win.webContents.once('destroyed', () => {
    if (id !== readyId) return;
    readyId = 0;
    state = { on: false, status: 'off', mode: 'talk', holding: false };
    pushChips();
  });
  // (A window made visible from the start.)
  setImmediate(() => {
    try {
      if (!win.isDestroyed() && win.isVisible()) attach(win);
    } catch {}
  });
}

function watchKeys(wc) {
  wc.on('before-input-event', (e, input) => {
    if (keys.input(input)) e.preventDefault();
  });
  wc.on('blur', () => keys.blur());
}

function register(opts = {}) {
  getWindow = opts.getWindow || getWindow;
  wakeWindow = opts.wakeWindow || null;
  log = opts.log || log;

  // Kea's window: its voice code is listening (asked again after every reload), and what voice is doing now.
  handleApp(ipcMain, 'voice:hello', (e) => {
    readyId = e.sender.id;
    const q = queued;
    queued = null;
    // (Asked for from another window while Kea's own was closed: only while it is still fresh.)
    if (q && Date.now() - q.at < 20_000) setImmediate(() => send(q.cmd));
    return { key: hotkey(), keyLabel: labelOf(hotkey()) };
  });
  handleApp(ipcMain, 'voice:state', (_e, s) => {
    const o = s && typeof s === 'object' ? s : {};
    state = { on: !!o.on, status: String(o.status || 'off').slice(0, 20), mode: o.mode === 'type' ? 'type' : 'talk', holding: !!o.holding };
    pushChips();
    return true;
  });
  // Voice needs the person in Kea's own window (the one-time download, a microphone that isn't allowed).
  handleApp(ipcMain, 'voice:front', () => {
    const w = mainWin();
    if (!w) return false;
    require('../app/window.cjs').bringToFront(w);
    return true;
  });

  // The buttons: only the pages this file made may talk on these channels.
  const mine = (e) => [...chips.values()].some((c) => !c.view.webContents.isDestroyed() && c.view.webContents.id === e.sender.id);
  ipcMain.on('voiceChip:hello', (e) => {
    if (mine(e)) e.sender.send('voiceChip:state', shown());
  });
  ipcMain.on('voiceChip:toggle', (e) => {
    if (mine(e)) send({ type: 'toggle', away: true });
  });

  app.on('web-contents-created', (_e, wc) => watchKeys(wc));
  app.on('browser-window-created', (_e, win) => watchWindow(win));
  // (Windows and pages that were there before this ran.)
  for (const w of BrowserWindow.getAllWindows()) {
    watchWindow(w);
  }
  try {
    for (const wc of require('electron').webContents.getAllWebContents()) watchKeys(wc);
  } catch {}

  // The look and the key's name follow Settings.
  let was = `${theme().id}|${hotkey()}`;
  settings.onChange(() => {
    const now = `${theme().id}|${hotkey()}`;
    if (now === was) return;
    const themeChanged = now.split('|')[0] !== was.split('|')[0];
    was = now;
    if (themeChanged) for (const { view } of chips.values()) view.webContents.loadURL(pageOf()).catch(() => {});
    else pushChips();
  });
}

module.exports = { register, skip, _test: { chips, send, keys, state: () => state } };
