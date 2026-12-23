// Developer aid, only in a development copy (dev.cjs DEV_HOOKS, window.cjs): KEA_WALK=<folder> lets the KEA_EVAL script take
// screenshots while it runs, so one launch can walk the whole app (scripts/walk.cjs).
//
// The page asks with console.debug('[walk:shot] <name>'); this saves <folder>/<name>.png and answers by calling
// window.__walkShot(name). <folder>/walk.json lists every screenshot in order, with the page's warnings and errors
// since the one before, and is rewritten after each, so a walk that stops part way still leaves its record. The script
// ends with console.debug('[walk:done] <json>'), its own summary, kept as `result` (`finished` is true once it has).
'use strict';
const fs = require('fs');
const path = require('path');

const ASK = '[walk:shot] ';
const DONE = '[walk:done] ';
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
  // (Newer Electron passes one details object; older ones passed the parts as arguments.)
  wc.on('console-message', (e, level, message) => {
    const d = e && typeof e.message === 'string' ? { level: { warning: 2, error: 3 }[e.level] ?? 0, message: e.message } : { level, message: String(message) };
    if (d.message.startsWith(ASK)) {
      const asked = d.message.slice(ASK.length).trim();
      // (What the page reported up to the moment it asked belongs to this screenshot.)
      const before = problems;
      problems = [];
      queue = queue.then(() => shoot(asked, before));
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
