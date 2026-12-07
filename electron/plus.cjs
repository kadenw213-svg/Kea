// Kea Plus in Kea (the rules are in plusCore.cjs): asks the Kea account server whether this account has Plus, keeps the
// last answer in the profile (plus.json: no secrets, only the account id and its Plus status), opens Stripe's own pages
// in the browser to pay or to manage it, waits for a payment, and tells the window when anything changes
// ('plus:changed').
//
// Asked: at start, every 3 hours, after a sign-in (hub.cjs passes on every /v1/me it gets), when the Kea Plus page is
// open, and every few seconds while a payment is being waited for (at once when Kea's window gets focus back from the
// browser).
//
// The server (Kea account, docs/protocol.md): /v1/health features list "plus" when it sells it; GET /v1/plus →
// { available, price, plus: { active, status, since, renews, endsAt, owner? } }; POST /v1/plus/checkout → { url }
// (409 { alreadyPlus }, 503 not available yet); POST /v1/plus/portal → { url }; GET /v1/me has plus too.
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('./plusCore.cjs');

const REFRESH_MS = 3 * 3600e3;
const WAIT = { every: 4000, limit: 15 * 60_000 };

// (Tests swap these for stand-ins.)
const deps = {
  hub: () => require('./hub.cjs'),
  features: () => require('./hubOrg.cjs').accountFeatures(),
  unreachable: () => require('./hubOrg.cjs').accountUnreachable(),
  file: () => path.join(require('electron').app.getPath('userData'), 'plus.json'),
  open: (url) => {
    const { app, shell } = require('electron');
    // (Kea's own screenshot checks, in a development copy only: KEA_FAKE_PLUS_OPEN=1 notes the page instead of opening
    // the browser.)
    if (!app.isPackaged && process.env.KEA_FAKE_PLUS_OPEN === '1') return void console.log('[plus] would open', url);
    return shell.openExternal(url);
  },
  broadcast: (state) => {
    const { BrowserWindow } = require('electron');
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('plus:changed', state);
  },
  claudePlan: () => require('./ownAi.cjs').claudePlanAllowed(),
  worker: () => !!process.env.KEA_WORKER_JOB,
  now: () => Date.now(),
  timers: { set: setTimeout, clear: clearTimeout },
};

// ---------- What Kea kept ----------
let cache; // undefined: not read yet
function readCache() {
  if (cache !== undefined) return cache;
  try {
    const c = JSON.parse(fs.readFileSync(deps.file(), 'utf8'));
    cache = c && typeof c === 'object' && typeof c.accountId === 'string' ? c : null;
  } catch {
    cache = null;
  }
  return cache;
}
function save(next) {
  cache = next;
  try {
    const f = deps.file();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(next, null, 1));
    fs.renameSync(`${f}.tmp`, f);
  } catch {}
}

/** The signed-in account as Kea last saw it ({ id, owner }), or null. */
function account() {
  try {
    const c = deps.hub().cached();
    return c?.id ? { id: String(c.id), owner: c.owner === true } : null;
  } catch {
    return null;
  }
}
function signedIn() {
  try {
    return !!deps.hub().signedIn();
  } catch {
    return false;
  }
}

/** The gate now (sync: read from the profile, never the network). */
function gateNow() {
  return core.gate({ worker: deps.worker(), signedIn: signedIn(), account: account(), cache: readCache() });
}
/** Whether this person may use AI of their own right now (ownAi.cjs ownAiAllowed). Never throws. */
function allowed() {
  try {
    return gateNow().allowed;
  } catch {
    return false;
  }
}

// ---------- What the window sees ----------
let unreachable = false;
let problem = '';
let waiter = null;
let lastWait = null; // how the last wait ended: 'active' | 'timeout' | 'cancelled'
function state() {
  const g = gateNow();
  const a = account();
  const c = readCache();
  const mine = c && a && c.accountId === a.id ? c : null;
  let claudePlan = true;
  try {
    claudePlan = deps.claudePlan() !== false;
  } catch {}
  return {
    signedIn: signedIn() && !!a,
    allowed: g.allowed,
    why: g.why,
    claudePlan,
    owner: !!a?.owner || !!mine?.owner,
    // null: Kea hasn't heard from the server yet for this account.
    serverHasPlus: mine ? mine.serverHasPlus : null,
    available: mine ? !!mine.available : null,
    price: mine?.price || '$5 a month',
    active: !!a?.owner || !!mine?.active || !!mine?.owner,
    status: a?.owner ? 'owner' : mine?.status || 'none',
    since: mine?.since ?? null,
    renews: mine?.renews ?? null,
    endsAt: mine?.endsAt ?? null,
    checkedAt: mine?.checkedAt ?? null,
    unreachable,
    problem,
    waiting: waiter ? { startedAt: waiter.startedAt, until: waiter.until } : null,
    lastWait,
  };
}
let lastSent = '';
function emit() {
  const s = state();
  const j = JSON.stringify({ ...s, checkedAt: 0 });
  if (j !== lastSent) {
    lastSent = j;
    try {
      deps.broadcast(s);
    } catch {}
  }
  return s;
}

// ---------- Asking the server ----------
let refreshing = null;
/** Asks the Kea account server (never throws): what this account's Plus is, and whether the server sells it. */
function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    let h;
    try {
      h = deps.hub();
    } catch {
      return state();
    }
    const a = account();
    if (!signedIn() || !a) return emit();
    let feats = [];
    try {
      feats = (await deps.features()) || [];
    } catch {}
    let off = false;
    try {
      off = !!deps.unreachable();
    } catch {}
    if (off) {
      unreachable = true;
      return emit();
    }
    if (!feats.includes('plus')) {
      // (An older Kea account server: it can't sell Plus, so own AI stays as it was before Plus.)
      unreachable = false;
      problem = '';
      save(core.noFeature(a.id, deps.now()));
      return emit();
    }
    try {
      const r = await h.req('GET', '/v1/plus');
      unreachable = false;
      problem = '';
      save(core.fromPlusAnswer(a.id, r, deps.now()));
    } catch (e) {
      // Offline or the server not answering: what Kea last saw stays (honor system). Signed out online (401): the gate
      // sees that itself.
      if (e?.status === 0) unreachable = true;
      else if (e?.status !== 401) problem = String(e?.message || e);
    }
    return emit();
  })().finally(() => (refreshing = null));
  return refreshing;
}

/** hub.cjs passes on every GET /v1/me it gets: a server that sells Plus says the account's Plus in it. */
function seenMe(me) {
  try {
    const id = me?.account?.id ? String(me.account.id) : null;
    if (!id) return;
    const prev = readCache();
    const next = core.fromMe(prev, id, me, deps.now());
    if (next !== prev) save(next);
    // (Nothing known yet for this account, after a sign-in or on a new PC: ask the server properly.)
    // (Only inside Kea itself: the account tests run hub.cjs in plain Node and count the server's requests.)
    else if ((!prev || prev.accountId !== id) && process.versions.electron) setTimeout(() => refresh(), 0);
    emit();
  } catch {}
}

// ---------- Paying, managing, waiting ----------
const err = (message, status = null, data = null) => Object.assign(new Error(message), { status, data });
function needSignIn() {
  if (!signedIn() || !account()) throw err('Sign in to your Kea account first (Settings → Accounts & cloud → Kea account).', 401);
}

function startWaiting() {
  waiter?.cancel();
  lastWait = null;
  const w = core.makeWaiter({
    ...WAIT,
    now: deps.now,
    timers: deps.timers,
    check: async () => (await refresh()).active,
    onEnd: (why) => {
      if (waiter === w) waiter = null;
      lastWait = why;
      emit();
    },
  });
  waiter = w;
  emit();
}

/**
 * "Get Kea Plus": Stripe Checkout in the browser, then waits for the payment. { opened } | { already } (the account has
 * Plus already) | { unavailable } (the server doesn't sell it yet).
 */
async function checkout() {
  needSignIn();
  let r;
  try {
    r = await deps.hub().req('POST', '/v1/plus/checkout', {});
  } catch (e) {
    if (e?.status === 409) {
      await refresh();
      return { already: true, state: emit() };
    }
    if (e?.status === 503 || e?.status === 404) {
      const a = account();
      const c = readCache();
      if (a) save({ ...(c && c.accountId === a.id ? c : core.noFeature(a.id, deps.now())), available: false, ...(e.status === 503 ? { serverHasPlus: true } : {}) });
      return { unavailable: true, state: emit() };
    }
    throw e;
  }
  const url = core.stripeUrl(r?.url, 'checkout');
  if (!url) throw err('The Kea account server sent a payment page Kea doesn’t recognise, so Kea didn’t open it. Nothing was charged. Try again later.');
  await deps.open(url);
  startWaiting();
  return { opened: true, state: state() };
}

/** "Manage or cancel": Stripe's billing page in the browser. */
async function portal() {
  needSignIn();
  const r = await deps.hub().req('POST', '/v1/plus/portal', {});
  const url = core.stripeUrl(r?.url, 'portal');
  if (!url) throw err('The Kea account server sent a billing page Kea doesn’t recognise, so Kea didn’t open it. Try again later.');
  await deps.open(url);
  return { opened: true };
}

function cancelWait() {
  waiter?.cancel();
  return state();
}
/** Kea's window got focus back (from the browser, after paying): check now. */
function nudge() {
  waiter?.nudge();
}

// ---------- IPC ----------
const wrap = (fn) => async (_e, arg) => {
  try {
    return { ok: true, value: await fn(arg || {}) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e), status: e?.status ?? null, data: e?.data ?? null };
  }
};
let timer = null;
function register() {
  const { app, ipcMain } = require('electron');
  const { handleApp } = require('./ipcGuard.cjs');
  handleApp(ipcMain, 'plus:status', wrap((a) => (a.refresh ? refresh() : state())));
  handleApp(ipcMain, 'plus:checkout', wrap(() => checkout()));
  handleApp(ipcMain, 'plus:portal', wrap(() => portal()));
  handleApp(ipcMain, 'plus:cancelWait', wrap(() => cancelWait()));
  if (deps.worker()) return;
  app.on('browser-window-focus', nudge);
  setTimeout(() => refresh(), 2000).unref?.();
  timer = setInterval(() => refresh(), REFRESH_MS);
  timer.unref?.();
}

module.exports = {
  register,
  allowed,
  state,
  refresh,
  seenMe,
  checkout,
  portal,
  cancelWait,
  nudge,
  _test: {
    deps,
    WAIT,
    reset: () => {
      waiter?.cancel();
      waiter = null;
      lastWait = null;
      cache = undefined;
      unreachable = false;
      problem = '';
      lastSent = '';
      refreshing = null;
    },
  },
};
