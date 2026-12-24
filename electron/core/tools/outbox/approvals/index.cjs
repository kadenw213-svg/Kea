// Approvals on the phone (2026-12-11): the generic channel any part of Kea uses to ask the person on their phone and
// wait for the answer. The pure rules (deciding once, seals, the phone's signatures) are in core.cjs.
//
// ---------- Module API (main process) ----------
//   const approvals = require('./approvals/index.cjs');
//   const { request, phone } = approvals.open({ kind, title, message, rows, urgent, reply, timeoutMin, onTimeout, source });
//     → request.id; phone: { ready, why } (why: 'no-cloud' | 'no-phone' when the phone can't get it yet: the PC still can)
//   approvals.wait(id) → Promise<request> once it's decided (request.status, request.decided: { by, decision, reply, answer })
//   approvals.onDecided(fn) → off()        every decision, whoever made it
//   approvals.cancel(id)                     the asker no longer needs it (a run stopped)
//   approvals.list() / approvals.phones()
// There is no approve() here for other modules: a decision comes only from the IPC below (a real click on the PC,
// userAction.cjs) or from the trusted phone app's signed answer.
//
// ---------- IPC (Kea's page) ----------
//   approvals:open(input) → { id, phone }       a step asks (the run's card shows on the PC too)
//   approvals:decide(id, { decision, reply?, answer? }) → { ok, request } | { ok: false, why, request }   real click only
//   approvals:list() → requests; approvals:phones() → { trusted, waiting }
//   approvals:trust-phone(code) / approvals:forget-phone(code)   real click only
//   event 'approvals:decided' (request), 'approvals:changed'
//
// ---------- The round trip ----------
// PC → phone: <Kea cloud>/Kea/<profile>/feed/approvals.json (phoneFeed.cjs leaves it alone; hubsync sends it up when it
// changes). The phone follows the change journal and the Android check (CheckWorker) notifies: urgent ones at once,
// others held through quiet hours (phone-notifications.md).
// Phone → PC: the phone's phone.json `approvals` (signed answers) and `approvalKey` (its public key), which Kea cloud
// brings down; this module looks at the file's time every few seconds (a local stat, no network) while anything waits.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core.cjs');
const { tracker } = require('./userAction.cjs');

const FEED_NAME = 'approvals.json';

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/**
 * The channel, with everything it touches handed in (the tests use scratch folders and a fake press):
 *   stateFile, keyFile: on this PC (userData); safe: Electron's safeStorage (or null: the key is kept as is);
 *   cloudDir(): <Kea cloud>/Kea/<profile> or null; user: the real-press tracker; send(channel, payload): to the page.
 */
function createApprovals({ stateFile, keyFile, safe = null, cloudDir = () => null, user = tracker, send = () => {}, now = Date.now, pollMs = 5000 } = {}) {
  const key = require('./key.cjs').loadKey(keyFile, safe);
  let saved = {};
  try {
    saved = JSON.parse(readText(stateFile) || '{}') || {};
  } catch {}
  const book = core.createBook({ key, state: saved, now });
  const save = () => {
    book.prune();
    writeAtomic(stateFile, JSON.stringify(book.state()));
  };

  const waiters = new Map();
  const listeners = new Set();
  const decidedNow = (r) => {
    if (!r) return;
    for (const fn of waiters.get(r.id) || []) fn(r);
    waiters.delete(r.id);
    for (const fn of [...listeners]) {
      try {
        fn(r);
      } catch {}
    }
    send('approvals:decided', r);
  };

  // ---------- The feed for the phone ----------
  let lastFeed = null;
  function publish() {
    const dir = cloudDir();
    if (!dir) return false;
    const text = JSON.stringify(book.feed());
    if (text === lastFeed) return true;
    const file = path.join(dir, 'feed', FEED_NAME);
    if (readText(file) !== text) writeAtomic(file, text);
    lastFeed = text;
    return true;
  }
  const changed = () => {
    save();
    try {
      publish();
    } catch {}
    send('approvals:changed', null);
  };

  // ---------- What the phone wrote ----------
  let phoneSeen = '';
  let seenKeys = [];
  function readPhone(force = false) {
    const dir = cloudDir();
    if (!dir) return { decided: [] };
    const file = path.join(dir, 'phone.json');
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return { decided: [] };
    }
    const sig = `${st.mtimeMs}:${st.size}`;
    if (!force && sig === phoneSeen) return { decided: [] };
    let phone;
    try {
      phone = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return { decided: [] }; // (half downloaded: looked at again next time)
    }
    phoneSeen = sig;
    const k = phone && phone.approvalKey ? book.phoneKeyState(phone.approvalKey) : null;
    const keysBefore = JSON.stringify(seenKeys);
    seenKeys = k ? [k] : [];
    const res = book.fromPhone(phone);
    if (res.decided.length) changed();
    else if (JSON.stringify(seenKeys) !== keysBefore) send('approvals:changed', null);
    for (const r of res.decided) decidedNow(r);
    return res;
  }

  // ---------- Timers ----------
  let timer = null;
  function tick() {
    const timedOut = book.expire();
    if (timedOut.length) {
      changed();
      for (const r of timedOut) decidedNow(r);
    }
    try {
      readPhone();
    } catch {}
    // (The feed file exists from the first tick, so the phone app shows Approvals and its code to trust before any
    // request; unchanged, it's not written again.)
    try {
      publish();
    } catch {}
  }
  function start() {
    if (timer) return;
    timer = setInterval(tick, pollMs);
    timer.unref?.();
  }
  const stop = () => (clearInterval(timer), (timer = null));

  function phoneReady() {
    if (!cloudDir()) return { ready: false, why: 'no-cloud' };
    if (!book.phones().length) return { ready: false, why: 'no-phone' };
    return { ready: true };
  }

  const api = {
    open(input = {}) {
      const request = book.open(input);
      changed();
      return { request, phone: phoneReady() };
    },
    wait(id) {
      const r = book.get(id);
      if (r && r.status !== 'waiting') return Promise.resolve(r);
      return new Promise((resolve) => waiters.set(id, [...(waiters.get(id) || []), resolve]));
    },
    onDecided(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    cancel(id) {
      const res = book.decide(id, { by: 'cancel' });
      if (res.ok) {
        changed();
        decidedNow(res.request);
      }
      return res;
    },
    /** A decision from the PC's own button: only with a real press just before it (userAction.cjs). */
    decideFromPc(id, d = {}) {
      user.require(d.decision === 'approve' ? 'Approve' : 'Reject');
      const res = book.decide(id, { by: 'pc', decision: d.decision, reply: d.reply, answer: d.answer, device: 'This PC' });
      if (res.ok) {
        changed();
        decidedNow(res.request);
      }
      return res;
    },
    trustPhone(code) {
      user.require('Trust this phone');
      readPhone(true);
      const k = seenKeys.find((x) => x.id === code);
      if (!k) throw new Error('Kea can’t see that phone’s code any more. Open Approvals on the phone and try again.');
      book.trustPhone(k);
      changed();
      return book.phones();
    },
    forgetPhone(code) {
      user.require('Forget this phone');
      book.forgetPhone(code);
      changed();
      return book.phones();
    },
    phones: () => ({ trusted: book.phones(), waiting: seenKeys.filter((k) => !k.trusted).map(({ id, name }) => ({ id, name })), ...phoneReady() }),
    list: () => book.list(),
    get: (id) => book.get(id),
    readPhone,
    publish,
    tick,
    start,
    stop,
    dropped: () => book.dropped()
  };
  return api;
}

// ---------- Kea's own channel ----------
let main = null;
function instance() {
  if (!main) {
    const { app, safeStorage, BrowserWindow } = require('electron');
    const ud = app.getPath('userData');
    main = createApprovals({
      stateFile: path.join(ud, 'phone-approvals.json'),
      keyFile: path.join(ud, 'approvals-key.bin'),
      safe: safeStorage,
      cloudDir: () => {
        try {
          return require('../../../packs/loader.cjs').ask('sync.target') || null;
        } catch {
          return null;
        }
      },
      send: (ch, payload) => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch, payload);
      }
    });
    main.start();
  }
  return main;
}

function register({ getWindow } = {}) {
  const { ipcMain, app } = require('electron');
  const { handleApp } = require('../../../ipc/ipcGuard.cjs');
  // (Real presses on Kea's windows: the proof an approval came from a person.)
  app.on('browser-window-created', (_e, w) => tracker.watch(w.webContents));
  const w = getWindow?.();
  if (w) tracker.watch(w.webContents);
  // (Started soon after launch, not on the page's first ask: the phone's answers and the feed file don't wait for it.)
  app.whenReady().then(() => setTimeout(() => {
    try {
      instance();
    } catch {}
  }, 3000).unref?.());
  const wrap = (fn) => async (...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e), ...(e?.notUser ? { notUser: true } : {}) };
    }
  };
  const obj = (x) => (x && typeof x === 'object' ? x : {});
  handleApp(ipcMain, 'approvals:open', wrap((_e, input) => {
    const { request, phone } = instance().open(obj(input));
    return { id: request.id, phone };
  }));
  handleApp(ipcMain, 'approvals:decide', wrap((_e, id, d) => instance().decideFromPc(String(id || ''), obj(d))));
  handleApp(ipcMain, 'approvals:cancel', wrap((_e, id) => instance().cancel(String(id || ''))));
  handleApp(ipcMain, 'approvals:get', wrap((_e, id) => instance().get(String(id || ''))));
  handleApp(ipcMain, 'approvals:list', wrap(() => instance().list()));
  handleApp(ipcMain, 'approvals:phones', wrap(() => {
    // (A fresh look at phone.json first: a local stat, so a phone that just sent its key shows at once.)
    try {
      instance().readPhone();
    } catch {}
    return instance().phones();
  }));
  handleApp(ipcMain, 'approvals:trust-phone', wrap((_e, code) => instance().trustPhone(String(code || ''))));
  handleApp(ipcMain, 'approvals:forget-phone', wrap((_e, code) => instance().forgetPhone(String(code || ''))));
}

module.exports = {
  createApprovals,
  register,
  FEED_NAME,
  open: (i) => instance().open(i),
  wait: (id) => instance().wait(id),
  onDecided: (fn) => instance().onDecided(fn),
  cancel: (id) => instance().cancel(id),
  // (For the outbox's one list, core/brain/index.cjs. Still only with a real press on Kea's window just before it:
  // decideFromPc checks, so nothing the AI or a pipeline can reach approves anything through it.)
  decideFromPc: (id, d) => instance().decideFromPc(id, d),
  list: () => instance().list(),
  phones: () => instance().phones(),
  get: (id) => instance().get(id)
};
