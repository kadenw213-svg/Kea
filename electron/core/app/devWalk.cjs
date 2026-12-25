// Developer aid, only in a development copy (dev.cjs DEV_HOOKS, window.cjs): KEA_WALK=<folder> lets the KEA_EVAL script take
// screenshots while it runs, so one launch can walk the whole app (scripts/walk.cjs).
//
// The page asks with console.debug('[walk:shot] <name>'); this saves <folder>/<name>.png and answers by calling
// window.__walkShot(name). <folder>/walk.json lists every screenshot in order, with the page's warnings and errors
// since the one before, and is rewritten after each, so a walk that stops part way still leaves its record. The script
// ends with console.debug('[walk:done] <json>'), its own summary, kept as `result` (`finished` is true once it has).
//
// A page in front of the person (docs/contracts/stage17.md): console.debug('[walk:page] <json>') with
//   { id, open: <address>, own?: 'class site' }  a web page in a window: the person's own (as School's class-site
//                                                window is) with `own`, else a Kea browser tab brought up
//   { id, shot: <name> }                         <folder>/<name>.png of the page in front, listed like the rest
//   { id, close: true }                          every page the walk opened is closed
// each answered by window.__walkPage(id, { ok, tab?, error? }).
'use strict';
const fs = require('fs');
const path = require('path');

const ASK = '[walk:shot] ';
const DONE = '[walk:done] ';
const PAGE = '[walk:page] ';
const safeName = (s) => String(s).replace(/[^\w.-]+/g, '-').slice(0, 80) || 'shot';

function attach(win, folder) {
  const wc = win.webContents;
  fs.mkdirSync(folder, { recursive: true });
  const shots = [];
  let problems = [];
  let queue = Promise.resolve();
  let result = null;
  const save = () => fs.writeFileSync(path.join(folder, 'walk.json'), JSON.stringify({ at: new Date().toISOString(), finished: !!result, result, shots }, null, 2));
  const shoot = async (asked, before) => {
    const name = safeName(asked);
    const rec = { name, file: `${name}.png`, problems: before };
    try {
      const img = await wc.capturePage();
      const size = img.getSize();
      fs.writeFileSync(path.join(folder, rec.file), img.toPNG());
      Object.assign(rec, size);
    } catch (err) {
      rec.error = String(err?.message || err);
    }
    shots.push(rec);
    save();
    console.log('[walk]', rec.name, rec.error ? `FAILED ${rec.error}` : `${rec.width}x${rec.height}`, rec.problems.length ? `(${rec.problems.length} page problems)` : '');
    await wc.executeJavaScript(`window.__walkShot && window.__walkShot(${JSON.stringify(asked)})`).catch(() => {});
  };
  // The pages the walk has open: the person's own windows it made, and the Kea browser tabs it brought up.
  const own = [];
  const keaTabs = [];
  const page = async (o, before) => {
    const browser = require('../logins/keaBrowser.cjs');
    if (o.open && o.own) {
      const { BrowserWindow } = require('electron');
      const w = new BrowserWindow({ show: true, width: 980, height: 760, title: 'Kea: class site', autoHideMenuBar: true, webPreferences: { partition: 'persist:walk-page', sandbox: true, contextIsolation: true, nodeIntegration: false } });
      own.push(w);
      await w.loadURL(String(o.open));
      return { ok: true, tab: require('../logins/frontPage.cjs').track(w, String(o.own)) };
    }
    if (o.open) {
      const p = await browser.open(String(o.open));
      keaTabs.push(p.tab);
      browser.show(p.tab);
      return { ok: true, tab: p.tab };
    }
    if (o.shot) {
      const front = browser.front();
      const w = front && browser.windowOf(front.tab);
      const name = safeName(o.shot);
      const rec = { name, file: `${name}.png`, problems: before, page: front ? front.url : '' };
      try {
        if (!w) throw new Error('no page is in front');
        const img = await w.webContents.capturePage();
        fs.writeFileSync(path.join(folder, rec.file), img.toPNG());
        Object.assign(rec, img.getSize());
      } catch (err) {
        rec.error = String(err?.message || err);
      }
      shots.push(rec);
      save();
      console.log('[walk]', rec.name, rec.error ? `FAILED ${rec.error}` : `${rec.width}x${rec.height}`, '(the page in front)');
      return { ok: !rec.error, error: rec.error };
    }
    if (o.close) {
      for (const w of own.splice(0)) if (!w.isDestroyed()) w.destroy();
      for (const t of keaTabs.splice(0)) browser.close(t);
      return { ok: true };
    }
    return { ok: false, error: 'nothing asked for' };
  };
  // (Newer Electron passes one details object; older ones passed the parts as arguments.)
  wc.on('console-message', (e, level, message) => {
    const d = e && typeof e.message === 'string' ? { level: { warning: 2, error: 3 }[e.level] ?? 0, message: e.message } : { level, message: String(message) };
    if (d.message.startsWith(ASK)) {
      const asked = d.message.slice(ASK.length).trim();
      // (What the page reported up to the moment it asked belongs to this screenshot.)
      const before = problems;
      problems = [];
      queue = queue.then(() => shoot(asked, before));
    } else if (d.message.startsWith(PAGE)) {
      const before = problems;
      let o = {};
      try {
        o = JSON.parse(d.message.slice(PAGE.length));
      } catch {}
      if (o.shot) problems = [];
      queue = queue.then(async () => {
        let r;
        try {
          r = await page(o, before);
        } catch (err) {
          r = { ok: false, error: String(err?.message || err) };
        }
        await wc.executeJavaScript(`window.__walkPage && window.__walkPage(${JSON.stringify(o.id)}, ${JSON.stringify(r)})`).catch(() => {});
      });
    } else if (d.message.startsWith(DONE)) {
      // (The script's own summary: what it couldn't open. Saved after the screenshots still in the queue.)
      queue = queue.then(() => {
        try {
          result = JSON.parse(d.message.slice(DONE.length));
        } catch {
          result = { failed: ['the walk script ended with a summary that could not be read'] };
        }
        save();
      });
    } else if (d.level >= 2) problems.push(d.message.slice(0, 400));
  });
  save();
}

module.exports = { attach };
