// Kea Plus, the rules (no Electron here, so the tests can run them in plain Node). The part that talks to the Kea
// account server, keeps the last answer and tells the window is plus.cjs.
//
// Kea Plus ($5 a month, owner's decision 2026-12-07) is: connecting AI of your own (any provider's API key, local
// models, your own Anthropic key or Claude plan), the supporter badge, and 10 GB of Kea cloud instead of 5 GB. Kea's
// own AI stays free for everyone, and nothing else is ever behind it.
//
// The gate for your own AI (ownAi.cjs ownAiAllowed):
//   - The hidden worker copy of Kea (the shared-Claude scan queue on the owner's PC) always may: it runs on the owner's
//     Claude.
//   - Not signed in to a Kea account: no.
//   - The owner's account: always.
//   - A Kea account server that doesn't sell Plus (its /v1/health features don't list "plus": an older server), or one
//     that says it can't sell it yet (GET /v1/plus available: false, or 503 to a checkout): yes, as before Plus existed,
//     so nobody is cut off by a server that can't sell it.
//   - Otherwise the last answer Kea saw for this account. Honor system: once Kea has seen Plus active, being offline or
//     the server not answering never turns it off; only the server answering that Plus isn't active does.
'use strict';

/** Plus states the server can send (GET /v1/plus, GET /v1/me). */
const STATUSES = new Set(['active', 'trialing', 'past_due', 'canceled', 'none', 'owner']);

/** Whether a { active, status } from the server means Plus is on. */
function isActive(p) {
  if (!p || typeof p !== 'object') return false;
  return p.active === true || p.status === 'owner';
}

/** A date the server sent (ms, seconds or ISO text) as ms, or null. */
function when(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
}
/** The plus object the server sent, kept to what Kea uses. */
function cleanPlus(p) {
  const status = STATUSES.has(p?.status) ? p.status : isActive(p) ? 'active' : 'none';
  return { active: isActive(p), status, since: when(p?.since), renews: when(p?.renews), endsAt: when(p?.endsAt), owner: p?.owner === true || status === 'owner' };
}

/** What Kea keeps after GET /v1/plus answered for this account. */
function fromPlusAnswer(accountId, r, now = Date.now()) {
  return {
    accountId,
    serverHasPlus: true,
    available: r?.available !== false,
    price: typeof r?.price === 'string' && r.price.trim() ? r.price.trim().slice(0, 40) : null,
    ...cleanPlus(r?.plus),
    checkedAt: now,
  };
}
/** What Kea keeps when the server answered but doesn't sell Plus (no "plus" in its features). */
function noFeature(accountId, now = Date.now()) {
  return { accountId, serverHasPlus: false, available: false, price: null, active: false, status: 'none', since: null, renews: null, endsAt: null, owner: false, checkedAt: now };
}
/**
 * GET /v1/me with a plus object (a server that sells Plus): the status part, on top of what Kea had (price and
 * availability stay). Without one, nothing changes: an older server's /v1/me says nothing about Plus.
 */
function fromMe(prev, accountId, me, now = Date.now()) {
  const p = me?.plus ?? me?.account?.plus;
  if (!p || typeof p !== 'object') return prev;
  const base = prev && prev.accountId === accountId ? prev : { accountId, available: true, price: null };
  return { ...base, accountId, serverHasPlus: true, ...cleanPlus({ ...p, since: p.since ?? base.since }), checkedAt: now };
}

/**
 * Whether own AI may be used. `account`: the signed-in Kea account Kea last saw ({ id, owner }), or null. `cache`:
 * what Kea kept from the server (any account's; only this account's counts).
 */
function gate({ worker = false, signedIn = false, account = null, cache = null } = {}) {
  if (worker) return { allowed: true, why: 'worker' };
  if (!signedIn || !account?.id) return { allowed: false, why: 'signedOut' };
  if (account.owner === true) return { allowed: true, why: 'owner' };
  const c = cache && cache.accountId === account.id ? cache : null;
  if (!c) return { allowed: false, why: 'unknown' };
  if (c.active || c.owner) return { allowed: true, why: c.owner ? 'owner' : 'active' };
  if (c.serverHasPlus === false) return { allowed: true, why: 'oldServer' };
  if (c.available === false) return { allowed: true, why: 'notSold' };
  return { allowed: false, why: 'notActive' };
}

/**
 * Only Stripe's own pages are opened in the browser: https, exactly checkout.stripe.com (to pay) or
 * billing.stripe.com (to manage or cancel), no name or password in the address, the usual port.
 */
const STRIPE_HOSTS = { checkout: 'checkout.stripe.com', portal: 'billing.stripe.com' };
function stripeUrl(raw, kind) {
  const host = STRIPE_HOSTS[kind];
  if (!host || typeof raw !== 'string' || raw.length > 4000) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== host || u.username || u.password || (u.port && u.port !== '443')) return null;
  return u.toString();
}

/**
 * Waiting for a payment: `check()` (resolves true once Plus is on) every `every` ms, until it's on, `limit` ms have
 * gone by (15 minutes), or the person cancels. `nudge()` checks at once (the window got focus back from the browser).
 * `onEnd(why)`: 'active' | 'timeout' | 'cancelled'. Timers are passed in so the tests can run the clock.
 */
function makeWaiter({ check, every = 4000, limit = 15 * 60_000, onEnd = () => {}, now = () => Date.now(), timers = { set: setTimeout, clear: clearTimeout } }) {
  const startedAt = now();
  let timer = null;
  let ended = null;
  let busy = false;
  const end = (why) => {
    if (ended) return;
    ended = why;
    if (timer) timers.clear(timer);
    timer = null;
    onEnd(why);
  };
  const schedule = () => {
    if (ended) return;
    if (timer) timers.clear(timer);
    timer = timers.set(tick, every);
  };
  async function tick() {
    timer = null;
    if (ended) return;
    if (now() - startedAt >= limit) return end('timeout');
    if (busy) return schedule();
    busy = true;
    let on = false;
    try {
      on = !!(await check());
    } catch {}
    busy = false;
    if (ended) return;
    if (on) return end('active');
    if (now() - startedAt >= limit) return end('timeout');
    schedule();
  }
  schedule();
  return {
    startedAt,
    until: startedAt + limit,
    cancel: () => end('cancelled'),
    nudge: () => {
      if (!ended && !busy) {
        if (timer) timers.clear(timer);
        timer = null;
        tick();
      }
    },
    ended: () => ended,
  };
}

module.exports = { STATUSES, isActive, when, cleanPlus, fromPlusAnswer, noFeature, fromMe, gate, stripeUrl, makeWaiter };
