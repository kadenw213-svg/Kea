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
  // (This copy runs as the hidden worker, or as Kea's own screenshot checks in a development copy: KEA_FAKE_PLUS_ON=1.
  // Only for skipping the background asking; the own-AI gate needs more, see workerOk below.)
  worker: () => !!process.env.KEA_WORKER_JOB || fakePlusOn(),
  now: () => Date.now(),
  timers: { set: setTimeout, clear: clearTimeout },
};

// Kea's own screenshot checks, in a development copy only: KEA_FAKE_PLUS_ON=1 opens the own-AI paths without an account.
function fakePlusOn() {
  try {
    return !require('electron').app.isPackaged && process.env.KEA_FAKE_PLUS_ON === '1';
  } catch {
    return false;
  }
}
// The hidden worker copy (the shared-Claude queue on the owner's PC) may use the own-AI paths: it runs on the owner's
// Claude. Audit 2026-12-11 L3: KEA_WORKER_JOB is only an environment variable anyone can set, so on its own it opens
// nothing. The worker proves itself when the owner console answers it (scholar/remote.cjs), which takes the owner key
// file the owner's Kea hands it; only then does the gate count it.
let workerProof = false;
/** Called by the worker once the owner console accepted it. */
function workerProven() {
  if (process.env.KEA_WORKER_JOB) workerProof = true;
}
const workerOk = () => (!!process.env.KEA_WORKER_JOB && workerProof) || fakePlusOn();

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
  return core.gate({ worker: workerOk(), signedIn: signedIn(), account: account(), cache: readCache() });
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

// ---------- Payments setup (the owner's account only) ----------
// The owner sets up Kea Plus payments from Kea on any PC (Kea account feature "plusRemote", docs/protocol.md section 10
// in KeaC): GET /v1/owner/plus shows how it stands. On a server with "plusReauth" (KeaC 0.33) a change needs a Google
// sign-in in the last 15 minutes: the server answers 403 { reauthRequired } otherwise, and the page signs in with Google
// again (ownerReauth) and sends the change once more. An older server takes a two-step code with every change instead
// (the page then shows the code box). The Stripe secret key goes
// from the window straight through here to the Kea account server, where it's kept encrypted: Kea never writes it to
// its settings, its profile or any log, and drops it as soon as the request is sent. A server that isn't the owner's
// answers 404, which Kea shows as "not available".
const OWNER_FEATURE = 'plusRemote';
const REAUTH_FEATURE = 'plusReauth';
const KEY_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,250}$/;
const CODE_RE = /^[A-Za-z0-9-]{6,24}$/;
const hide = (text, secrets) => secrets.reduce((t, s) => (s ? t.split(s).join('[hidden]') : t), String(text || '')).replace(/\b(sk|rk)_(test|live)_[A-Za-z0-9*]+/g, '[key]').replace(/\bwhsec_[A-Za-z0-9*]+/g, '[secret]');

function needOwner() {
  needSignIn();
  if (!account()?.owner) throw err('Payments setup is only for the owner’s Kea account.', 404);
}
async function ownerFeatures() {
  let feats = [];
  try {
    feats = (await deps.features()) || [];
  } catch {}
  return feats;
}
async function ownerFeature() {
  return (await ownerFeatures()).includes(OWNER_FEATURE);
}
/** The server asks for a recent Google sign-in instead of two-step codes (KeaC 0.33). */
async function reauthServer() {
  return (await ownerFeatures()).includes(REAUTH_FEATURE);
}
/** Only what the page shows (never anything else the server might add). */
function ownerView(v) {
  const o = v && typeof v === 'object' ? v : {};
  const w = o.webhook || {};
  const pr = o.price || {};
  const po = o.portal || {};
  const str = (x) => (typeof x === 'string' ? x : null);
  const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
  return {
    setUp: !!o.setUp,
    available: !!o.available,
    checkout: o.checkout !== false,
    keySet: !!o.keySet,
    mode: o.mode === 'live' ? 'live' : o.mode === 'test' ? 'test' : null,
    stripeAccount: str(o.stripeAccount),
    checkedAt: num(o.checkedAt),
    price: { text: str(pr.text) || '$5 a month', id: str(pr.id), found: str(pr.found), override: str(pr.override) },
    webhook: { url: str(w.url), secretSet: !!w.secretSet, auto: !!w.auto, problem: str(w.problem), lastEventAt: num(w.lastEventAt), lastEventType: str(w.lastEventType) },
    portal: { known: !!o.portal, ready: !!po.ready, isDefault: !!po.isDefault, problem: str(po.problem) },
    quotaBytes: num(o.quotaBytes),
    defaultQuotaBytes: num(o.defaultQuotaBytes),
    counts: { active: num(o.counts?.active) ?? 0, all: num(o.counts?.all) ?? 0 },
    members: (Array.isArray(o.members) ? o.members : []).slice(0, 1000).map((m) => ({
      id: String(m?.id ?? ''),
      name: str(m?.name),
      email: str(m?.email),
      deleted: !!m?.deleted,
      active: !!m?.active,
      status: str(m?.status) || 'none',
      since: str(m?.since),
      renews: str(m?.renews),
      endsAt: str(m?.endsAt),
    })),
  };
}
/** How payments stand: { supported: false } on a server without the feature, else { supported: true, view }. */
async function ownerStatus() {
  needOwner();
  const feats = await ownerFeatures();
  if (!feats.includes(OWNER_FEATURE)) return { supported: false };
  return { supported: true, reauth: feats.includes(REAUTH_FEATURE), view: ownerView(await deps.hub().req('GET', '/v1/owner/plus')) };
}
function needCode(a) {
  const code = typeof a?.code === 'string' ? a.code.replace(/\s+/g, '') : '';
  if (!code) throw err('Enter the 6-digit code from your authenticator app (or one of your backup codes).', 400, { codeRequired: true });
  if (!CODE_RE.test(code)) throw err('That doesn’t look like a two-step code: 6 digits from your authenticator app, or a backup code.', 400, { codeWrong: true });
  return code;
}
/**
 * The code an older server needs with a change, or null on a server that asks for a recent Google sign-in instead
 * (plusReauth: no code is sent; a code typed anyway is dropped).
 */
async function codeFor(a) {
  return (await reauthServer()) ? null : needCode(a);
}
/** A change, sent to the server (with the code an older server needs); the answer is the new view. Nothing in `secrets` is ever repeated back. */
async function ownerSend(p, body, secrets = []) {
  try {
    // (reauth comes back with every answer, as ownerStatus gives it: without it the page fell back to asking for a code.)
    const view = ownerView(await deps.hub().req('POST', p, body));
    return { supported: true, reauth: await reauthServer(), view };
  } catch (e) {
    // (plusReauth: the last Google sign-in is over 15 minutes old. The page offers "Sign in with Google again".)
    if (e?.data?.reauthRequired) throw err('Sign in with Google again to change payment settings.', 403, { reauthRequired: true });
    throw err(hide(e?.message || e, secrets), e?.status ?? null, e?.data && typeof e.data === 'object' ? JSON.parse(hide(JSON.stringify(e.data), secrets)) : null);
  }
}
/** "Add or replace the Stripe secret key": { key, code? }. */
async function ownerSetKey(a) {
  needOwner();
  // (KeaC 0.32.1 took the first key, while none was saved, without a code; any other time an older server answers
  // codeRequired, shown in the panel like any missing code. A plusReauth server takes no code at all.)
  const reauth = await reauthServer();
  const code = reauth || (a?.first && !String(a?.code || '').trim()) ? '' : needCode(a);
  const key = typeof a?.key === 'string' ? a.key.trim() : '';
  if (!KEY_RE.test(key)) throw err('Paste the Stripe secret key: it starts with sk_live_, sk_test_, rk_live_ or rk_test_.', 400);
  return ownerSend('/v1/owner/plus/key', code ? { key, code } : { key }, [key]);
}
/** The checkout switch and Advanced (price id of your own, the Plus storage size): { checkout?, priceId?, quotaGb?, code }. */
async function ownerSettings(a) {
  needOwner();
  const code = await codeFor(a);
  const body = code ? { code } : {};
  if (typeof a.checkout === 'boolean') body.checkout = a.checkout;
  if ('priceId' in a) body.priceId = a.priceId == null || a.priceId === '' ? null : String(a.priceId).trim();
  if (a.quotaGb != null) {
    const g = Number(a.quotaGb);
    if (!Number.isFinite(g) || g < 0) throw err('The Plus storage size is a number of GB.', 400);
    body.quotaGb = g;
  }
  if (Object.keys(body).length === (code ? 1 : 0)) throw err('Nothing to change.', 400);
  return ownerSend('/v1/owner/plus/settings', body);
}
async function ownerWebhook(a) {
  needOwner();
  const code = await codeFor(a);
  return ownerSend('/v1/owner/plus/webhook', code ? { code } : {});
}
async function ownerForget(a) {
  needOwner();
  const code = await codeFor(a);
  return ownerSend('/v1/owner/plus/forget', code ? { code } : {});
}
/** "Sign in with Google again": Google sign-in in the browser, sent to the server (POST /v1/me/reauth); changes work for 15 minutes. */
async function ownerReauth() {
  needOwner();
  await deps.hub().reauth({ provider: 'google' });
  return { ok: true };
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
  // (Payments setup: the owner only. The key in plus:ownerKey is passed on and dropped, never kept or logged.)
  handleApp(ipcMain, 'plus:owner', wrap((a) => ownerStatus(a)));
  handleApp(ipcMain, 'plus:ownerKey', wrap((a) => ownerSetKey(a)));
  handleApp(ipcMain, 'plus:ownerSettings', wrap((a) => ownerSettings(a)));
  handleApp(ipcMain, 'plus:ownerWebhook', wrap((a) => ownerWebhook(a)));
  handleApp(ipcMain, 'plus:ownerForget', wrap((a) => ownerForget(a)));
  handleApp(ipcMain, 'plus:ownerReauth', wrap(() => ownerReauth()));
  if (deps.worker()) return;
  app.on('browser-window-focus', nudge);
  setTimeout(() => refresh(), 2000).unref?.();
  timer = setInterval(() => refresh(), REFRESH_MS);
  timer.unref?.();
}

module.exports = {
  register,
  allowed,
  workerProven,
  state,
  refresh,
  seenMe,
  checkout,
  portal,
  cancelWait,
  nudge,
  ownerStatus,
  ownerSetKey,
  ownerSettings,
  ownerWebhook,
  ownerForget,
  ownerReauth,
  _test: {
    deps,
    WAIT,
    reset: () => {
      workerProof = false;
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
