// Payroll's window (docs/contracts/stage13.md, section 4): the payroll vault (vault.cjs) in a window of its own, with
// its own browser session kept in memory only. Kea's main window, the AI and pipelines never see it.
//
// Finalizing a pay run happens here and nowhere else, and only after the person at this PC confirms it in a dialog
// Kea shows itself (the page can't answer it, and nothing but a click or a key press on this PC can). The vault then
// applies its own rule: it refuses unless the year's tax and labor tables are verified.
'use strict';
const fs = require('fs');
const path = require('path');
const { BrowserWindow, dialog, shell, nativeTheme, session } = require('electron');
const { isFinalize } = require('./gate.cjs');

const PARTITION = 'kea-work-payroll'; // (no "persist:": memory only)
const COOKIE = 'keas_session';
/** A file name for a saved export: no folders, nothing Windows can't save; a number added if it's taken. */
function exportPath(dir, name) {
  const clean = String(name || 'export').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^[.\s]+/, '').slice(0, 120) || 'export';
  const ext = path.extname(clean), base = clean.slice(0, clean.length - ext.length);
  let f = path.join(dir, clean);
  for (let i = 2; fs.existsSync(f) && i < 1000; i++) f = path.join(dir, `${base} (${i})${ext}`);
  return f;
}
function createPayrollWindow({ vaults, host, icon = null, log = () => {} }) {
  let win = null, orgOpen = null, hooked = false;
  const ses = () => session.fromPartition(PARTITION);

  function hook() {
    if (hooked) return;
    hooked = true;
    // Exports (W-2 data, bank files, reports) are saved in the organization's payroll folder, then shown there.
    ses().on('will-download', (_e, item) => {
      if (!orgOpen) return item.cancel();
      const dir = vaults.exportsDir(orgOpen);
      fs.mkdirSync(dir, { recursive: true });
      const target = exportPath(dir, item.getFilename());
      item.setSavePath(target);
      item.once('done', (_e2, state) => { if (state === 'completed') shell.showItemInFolder(target); });
    });
    // Finalize: asked here, by Kea, of the person at this PC. Anything else in this session goes straight through.
    ses().webRequest.onBeforeRequest({ urls: ['http://127.0.0.1/*'] }, (details, done) => {
      if (!isFinalize(details.method, details.url)) return done({});
      if (!win || details.webContentsId !== win.webContents.id) return done({ cancel: true });
      const name = orgOpen && host.has(orgOpen) ? host.org(orgOpen).row().name : 'this organization';
      dialog.showMessageBox(win, {
        type: 'warning', title: 'Finalize this pay run', message: `Finalize this pay run for ${name}?`,
        detail: 'A finalized pay run can’t be changed. It is what the bank file and each person’s pay stub are made from. Only finalize after you have checked every line.',
        buttons: ['Cancel', 'Finalize'], defaultId: 0, cancelId: 0, noLink: true,
      }).then((r) => { log('payroll finalize', r.response === 1 ? 'confirmed at this PC' : 'cancelled'); done({ cancel: r.response !== 1 }); }, () => done({ cancel: true }));
    });
  }

  /** The window, signed in with the session the vault just made. */
  async function show(orgId, { session: s, origin }) {
    hook();
    if (win) { const w = win; win = null; w.destroy(); }
    orgOpen = orgId;
    await ses().cookies.set({ url: origin, name: COOKIE, value: s.token, httpOnly: true, sameSite: 'strict' });
    win = new BrowserWindow({
      width: 1280, height: 860, minWidth: 420, minHeight: 560, title: `Payroll: ${host.org(orgId).row().name}`, backgroundColor: nativeTheme.shouldUseDarkColors ? '#131314' : '#f6f7f9',
      autoHideMenuBar: true, ...(icon ? { icon } : {}),
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, partition: PARTITION },
    });
    const w = win;
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin + '/')) e.preventDefault(); });
    w.on('page-title-updated', (e) => e.preventDefault());
    w.on('closed', () => {
      if (win === w) { win = null; orgOpen = null; }
      // Closed: the vault stops, so its key leaves memory.
      vaults.closed(orgId).catch(() => {});
    });
    await w.loadURL(`${origin}/payroll`);
    return { opened: true };
  }

  return {
    isOpen: () => !!win,
    /** Opens Payroll, or says what to ask the person for first: { need: 'setup' | 'unlock' }. */
    async open(orgId) {
      if (win && orgOpen === orgId) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return { opened: true }; }
      const r = await vaults.open(orgId);
      return r.need ? r : show(orgId, r);
    },
    setup: async (orgId, { passphrase }) => show(orgId, await vaults.setup(orgId, { passphrase })),
    unlock: async (orgId, { passphrase }) => show(orgId, await vaults.unlock(orgId, { passphrase })),
    /** The vault locked itself, or Work is turning off. */
    close() { if (win) { const w = win; win = null; orgOpen = null; w.destroy(); } },
  };
}

module.exports = { createPayrollWindow, exportPath };
