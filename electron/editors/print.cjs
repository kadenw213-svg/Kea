// Print and Export to PDF draw the page in a hidden window that can load nothing but the page itself and pictures
// already inside it (data: and blob:): no web addresses, no files from this PC and no network shares (\\server\x,
// which would hand the user's Windows sign-in to that server). Two locks: the page's own Content-Security-Policy,
// and a session of its own that refuses every request except the page.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { appOnly } = require('../core/ipc/ipcGuard.cjs');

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
