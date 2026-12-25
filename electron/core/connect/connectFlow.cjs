// Connect: the one way Kea connects a service, from every Connect button and the AI's connect_service. The person
// presses Connect (or asks for something that needs the service) and Kea does the setup itself, in a Kea browser
// window they can watch. No steps to follow, no address to open, no key to copy.
//
// The route is picked by the access order (Kea Suite plans/kea/rethink/build-plan.md, Stage 7 and 8):
//   1. a sign-in the service offers programs (OAuth) with a client Kea has: Kea opens the consent page itself in a
//      Kea window, signs in with the saved sign-in when there is one, outlines the Allow button for the person's one
//      click, and catches the answer on this PC;
//   2. a connector (an MCP server): its tools are read; when it asks for a sign-in, the same window as in 1; when it
//      asks for a key of a service Kea knows, route 3 gets it first;
//   3. otherwise the agentic run (connectAgent.cjs): the chosen engine works the service's own site in the window,
//      Kea signs in or opens an account from the password vault, hands over only a code, a check or a consent, and
//      saves the key encrypted.
// An AI program Kea runs on (Claude Code, Codex, Gemini CLI, Antigravity: input { engine }) is connected by
// engine/setup.cjs, as one more route of the same run (route 'engine'): Kea installs the program, signs it in and
// answers `needsPurchase` when the account has no plan the program runs on. The plan is then offered like any other
// purchase a connection needs (below), and once it is paid for the program is asked again and the run carries on.
// Before those: a connector a pack brought that says the request is its own (School's class site) is linked by the
// pack, in the same run (route 'pack'). The core asks each connector; it names no pack.
// Whatever the route, the caller gets short lines as it goes ({ type: 'line' | 'waiting' }) and one result:
//   { ok: true, route, connection, words, mcp? }   or   { ok: false, error, stopped?, needs?, link?, switchTo? }
// A purchase a connection needs (owner, 2026-12-25; docs/contracts/stage15.md, section 10): a route, a pack's
// connector or the install flow answers `needsPurchase: { vendor, plan, price, url }` ("Claude Code needs Claude
// Pro"). `needsPurchase()` here gets that plan's checkout ready in a Kea window and shows the person the approval
// card ({ type: 'purchase', id }, drawn by the caller: src/core/pay/PurchaseCard.tsx), under one line that asks
// ("Claude Code needs Claude Pro, $20/month. Set it up?", with the price Kea read from the checkout page). It is
// bought only by their own press on Approve; then the connecting carries on (`connect` runs the route once more,
// and never offers a second purchase). Said no, or it couldn't be bought: the result carries `link` (the maker's
// own page), which the Connect card shows as "Set it up yourself" with Advanced on.
// The agentic run works on every engine, Kea's included AI too (owner, 2026-12-24).
'use strict';
const crypto = require('crypto');

// (Sign-in pages that refuse a browser inside an app outright: these open in the person's own browser, as before.
// The answer still comes back to Kea by itself.)
const OWN_BROWSER = /(^|\.)accounts\.google\.com$/i;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9.]+/g, '');

/** The service a request names, from Kea's table: by id, by name, or by how its name starts. */
function findService(services, raw) {
  const low = norm(raw);
  if (!low) return null;
  return services.find((s) => s.id === low) || services.find((s) => norm(s.name) === low) || services.find((s) => norm(s.name).startsWith(low) || low.startsWith(s.id)) || null;
}
/** The site a host belongs to ("api.example.com" → "example.com"), for the page to start on. */
function siteOf(host) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  try {
    return require('tldts-experimental').getDomain(h, { allowPrivateDomains: true }) || h;
  } catch {
    return h;
  }
}
// (Where making a webhook address starts for the chat services: the app itself, not a help article.)
const START = { discord: 'https://discord.com/channels/@me', teams: 'https://teams.microsoft.com', zapier: 'https://zapier.com/app/zaps', slack: 'https://api.slack.com/apps' };

/**
 * Which route a request takes (pure). `input`: { service?, mcpUrl?, oauth?, id?, site?, label?, name?, again? }.
 * `ctx`: { services (keyServices SERVICES), guides, presets (oauth PRESETS), builtIn(which) → bool, saved
 * (credentials list()), mcpServers ([{ url, name, tools }]), knownMcp (mcpAuth KNOWN_SERVERS) }.
 * → { route: 'already' | 'oauth' | 'mcp' | 'agent', label, ... } or throws the words for the person.
 */
function plan(input = {}, ctx) {
  const saved = ctx.saved || [];
  const has = (name) => saved.find((c) => c.name.toLowerCase() === String(name || '').toLowerCase());
  const raw = String(input.service || '').trim();
  // 1. A sign-in Kea can do by itself.
  let preset = String(input.oauth || '').trim();
  if (!preset && !input.mcpUrl && !input.site && /microsoft|outlook|office|m365|365/.test(norm(raw))) preset = 'microsoft';
  if (preset || input.id) {
    const p = ctx.presets[preset] || {};
    if (preset && !ctx.presets[preset]) throw new Error(`Kea has no sign-in called “${preset}”.`);
    if (!input.id && !input.again && p.hosts) {
      const mine = saved.find((c) => c.kind === 'oauth' && (c.oauth?.preset === preset || (p.hosts || []).some((h) => c.allowedHosts.includes(h))));
      if (mine) return { route: 'already', label: p.label || mine.name, connection: mine.name };
    }
    return { route: 'oauth', preset, id: input.id || '', label: (p.label || input.label || raw || 'the service').replace(/ \(.*\)$/, ''), name: input.name || p.label?.replace(/ \(.*\)$/, '') || '' };
  }
  // 2. A connector.
  const url = String(input.mcpUrl || (/^https?:\/\//i.test(raw) ? raw : '')).trim();
  if (url) {
    let host = '';
    try {
      host = new URL(url).host;
    } catch {
      throw new Error('That address isn’t valid.');
    }
    const same = (a) => String(a || '').replace(/\/+$/, '').toLowerCase() === url.replace(/\/+$/, '').toLowerCase();
    const known = (ctx.knownMcp || []).find((k) => same(k.url));
    const mine = (ctx.mcpServers || []).find((m) => same(m.url));
    if (mine && !input.again) return { route: 'already', label: mine.name || host, connection: mine.connection || '', mcp: { url: mine.url, name: mine.name, tools: mine.tools || [] } };
    return { route: 'mcp', url, label: input.label || known?.name || host, name: input.name || known?.name || '', keyService: known?.auth === 'key' ? known.keyService || '' : '' };
  }
  // 3. The service's own site.
  const svc = findService(ctx.services, raw);
  if (svc) {
    const name = String(input.name || '').trim() || svc.connName;
    const mine = has(name);
    if (mine && svc.kind !== 'address' && !input.again) return { route: 'already', label: svc.name, connection: mine.name };
    return {
      route: 'agent',
      label: svc.name.replace(/ \(.*\)$/, ''),
      name,
      service: { id: svc.id, name: svc.name.replace(/ \(.*\)$/, ''), kind: svc.kind, connName: svc.connName, hosts: svc.hosts || [], start: START[svc.id] || svc.getKey || `https://${siteOf((svc.hosts || [])[0])}`, shape: svc.shape || null, guide: (ctx.guides || {})[svc.id] || null }
    };
  }
  const site = input.site && typeof input.site === 'object' ? input.site : null;
  const host = String(site?.host || '').trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
  if (site && /^[a-z0-9.-]+\.[a-z0-9-]{2,}(:\d+)?$/.test(host)) {
    const label = String(input.label || raw || siteOf(host)).slice(0, 60);
    const name = (String(input.name || '').trim() || `${label} API key`).slice(0, 80);
    const mine = has(name);
    if (mine && !input.again) return { route: 'already', label, connection: mine.name };
    const kind = ['header', 'query', 'key', 'basic'].includes(site.kind) ? site.kind : 'bearer';
    const page = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u).slice(0, 400) : '');
    return {
      route: 'agent',
      label,
      name,
      service: {
        name: label,
        kind,
        connName: name,
        hosts: [host],
        start: page(site.keyPage) || `https://${siteOf(host)}`,
        shape: null,
        guide: null,
        hint: page(site.docs) ? `its API docs are at ${page(site.docs)}` : '',
        site: { host, kind, ...(kind === 'header' ? { headerName: String(site.headerName || 'X-API-Key').slice(0, 60) } : {}), ...(kind === 'query' ? { paramName: String(site.paramName || 'api_key').slice(0, 60) } : {}) }
      }
    };
  }
  if (!raw) throw new Error('Say which service to connect.');
  throw new Error(`Kea doesn’t know a service called “${raw}” yet. Give the address of its API (the site its key is sent to) and Kea sets it up from there.`);
}

// ---------- The sign-in window (routes 1 and 2) ----------
let deps = null;
const defaults = () => ({
  browser: require('../logins/keaBrowser.cjs'),
  oauth: require('./oauth.cjs'),
  openOutside: (u) => require('electron').shell.openExternal(u),
  agent: require('./connectAgent.cjs')
});
const D = () => (deps ||= defaults());

/**
 * A sign-in's page in a Kea window, looked after until the sign-in ends: `open(url)` is what oauth.signIn is given.
 * Kea signs in with the saved sign-in when the page asks for one, and outlines what is left for the person (a first
 * sign-in, a code, a check, the Allow button). The person shutting the window ends the sign-in.
 * → { open, close }. `say(event)`: the lines for the caller.
 */
function signInWindow(label, say = () => {}) {
  const d = D();
  const b = d.browser;
  let tab = null;
  let over = false;
  let unblock = () => {};
  let outside = false;
  const line = (text) => say({ type: 'line', text });
  async function watch() {
    let last = '';
    let triedSignIn = '';
    while (!over && tab != null && b.windowOf(tab)) {
      if (b.shutByPerson(tab)) {
        d.oauth.cancel('You closed the sign-in window, so nothing was connected.');
        return;
      }
      await new Promise((r) => setTimeout(r, 800));
      if (over) return;
      let p;
      try {
        p = await b.read(tab);
      } catch {
        continue;
      }
      const site = b.siteOf(p.url);
      if (p.signIn && !p.code && !p.captcha && b.loginFor(p.url) && triedSignIn !== p.url) {
        // (Once a page: a saved password the site refuses is left for the person to put right.)
        triedSignIn = p.url;
        line(`Signing in to ${site}`);
        b.setStrip(tab, { text: `Connecting ${label}: signing in` });
        await b.signIn(tab).catch(() => {});
        continue;
      }
      const need = p.captcha ? ['captcha', 'do the “prove you’re human” check'] : p.code ? ['code', 'type the code the site sent you'] : p.signIn ? ['signin', `sign in to ${site}. Kea will remember it`] : ['consent', `press Allow to let Kea use ${label}`];
      const key = `${p.url}|${need[0]}`;
      if (key === last) continue;
      last = key;
      const found = await b.outline(tab, need[0]);
      if (need[0] === 'consent' && !found) {
        b.setStrip(tab, { text: `Connecting ${label}` });
        continue;
      }
      b.setStrip(tab, { need: need[1] });
      say({ type: 'waiting', text: `Waiting for you: ${need[1]}` });
    }
  }
  return {
    async open(url) {
      const u = new URL(url);
      if (OWN_BROWSER.test(u.hostname)) {
        outside = true;
        line(`Opening ${label}’s sign-in in your browser`);
        say({ type: 'waiting', text: `Waiting for you: choose your account and allow access in your browser` });
        return d.openOutside(url);
      }
      const back = u.searchParams.get('redirect_uri') || '';
      unblock = b.allowBack(back.endsWith('/') ? back : `${back}/`);
      line(`Opening ${label}’s sign-in`);
      const p = await b.open(url);
      tab = p.tab;
      b.setStrip(tab, { text: `Connecting ${label}` });
      b.show(tab);
      watch().catch(() => {});
    },
    close() {
      over = true;
      unblock();
      if (tab != null && !outside) {
        try {
          b.close(tab);
        } catch {}
      }
    }
  };
}
/** Run a sign-in (`fn(open)` → its promise) with its window, closed when it ends either way. */
async function withSignIn(label, say, fn) {
  const w = signInWindow(label, say);
  try {
    return await fn((u) => w.open(u));
  } finally {
    w.close();
  }
}

// ---------- Running ----------
const running = new Map(); // run id -> { stop, asks: Map }
// (Kea's own checks and the app's harness, never an installed Kea: every service's site is a stand-in on this PC,
// at /site/<service id>/ (test/connect/fixtures/fakeService.cjs). The key check has the same, KEA_KEYCHECK_FAKE.)
const fakeSite = () => {
  let packaged = false;
  try {
    packaged = !!require('electron').app?.isPackaged;
  } catch {}
  const b = process.env.KEA_CONNECT_FAKE_SITE || '';
  return !packaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(b) ? b : '';
};

/** A purchase offer made safe: plain words, and an https address to start at. null when it isn't one. */
function cleanOffer(need) {
  const n = need && typeof need === 'object' ? need : {};
  const words = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const url = words(n.url, 500);
  const local = fakeSite() && url.startsWith(`${fakeSite()}/`);
  if (!words(n.vendor, 60) || !words(n.plan, 80) || !(/^https:\/\//i.test(url) || local)) return null;
  return { vendor: words(n.vendor, 60), plan: words(n.plan, 80), price: words(n.price, 40), url };
}
/**
 * The receiving end of `needsPurchase({ vendor, plan, price, url })`: something the person asked Kea to connect
 * needs a paid plan first. Kea gets that plan's checkout ready (the connecting run, with the chosen engine) and
 * shows the approval card; only the person's own press on Approve buys it.
 *   o.emit(event)   { type: 'line' | 'waiting', text } and { type: 'purchase', id } (the card to draw)
 *   o.why           what it is for, in a few words ("for Claude Code"): the card's line then asks "Claude Code needs
 *                   <plan>, <the price read from the page>. Set it up?"
 *   o.driver        the AI that gets the checkout ready ({ engine, model, effort }; default: the chosen one)
 *   o.onStop(fn)    hands back how to stop it
 * → { ok: true, bought: plan } or { ok: false, error, declined?, stopped? }. Never throws.
 */
async function needsPurchase(need, o = {}) {
  const offer = cleanOffer(need);
  if (!offer) return { ok: false, error: 'Kea wasn’t told what to buy or where, so nothing was bought.' };
  try {
    let host = '';
    try {
      host = new URL(offer.url).hostname;
    } catch {}
    const needs = /^for \S/.test(String(o.why || '')) ? String(o.why).replace(/^for /, '').slice(0, 60) : '';
    const run = D().agent.start({ service: { name: offer.vendor, kind: 'plan', plan: offer.plan, price: offer.price, start: offer.url, hosts: [host], needs }, why: o.why, emit: o.emit, ask: o.ask, ...(o.driver ? { driver: o.driver } : {}) });
    o.onStop && o.onStop(() => run.stop('Stopped.'));
    const out = await run.done;
    if (out.ok && out.paid) return { ok: true, bought: offer.plan };
    return { ok: false, error: out.error || `Kea couldn’t get ${offer.plan}.`, ...(out.stopped ? { stopped: true } : {}), ...(/said no/.test(out.error || '') ? { declined: true } : {}) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).replace(/^Error: /, '') };
  }
}

/**
 * Connect a service. `o`: { emit(event), ask(question) → Promise<string | null>, id? }.
 * Never throws: the result says what happened in plain words. When what is being connected needs a paid plan
 * (`needsPurchase` in a route's answer), the plan is offered with the approval card, and once it is bought the
 * route runs once more.
 */
async function connect(input = {}, o = {}) {
  const first = await connectOnce(input, o);
  if (!first || !first.needsPurchase || o.bought) return first;
  const state = { stop: () => {}, stopped: false };
  const id = String(o.id || crypto.randomUUID());
  // (What only this side needs is not the caller's: the result says what happened, and where to do it by hand.)
  const by = first.link ? { link: first.link } : {};
  running.set(`${id}:buy`, state);
  try {
    // An AI program's plan: the program itself can't get its own checkout ready. The person's other AI does when
    // one is ready, else Kea's included AI (engine/setup.cjs driver), whose job setting up is.
    let driver = null;
    if (input.engine) {
      driver = await (o.setup || require('../engine/setup.cjs')).driver(String(input.engine)).catch(() => null);
      if (!driver) return { ok: false, error: `${first.error} Kea has no AI ready to get it for you: sign in to your Kea account, or get the plan yourself and press Try again.`, ...by };
    }
    const got = await needsPurchase(first.needsPurchase, { emit: o.emit, ask: o.ask, why: first.why || input.why, ...(driver ? { driver } : {}), onStop: (fn) => ((state.stop = fn), state.stopped && fn()) });
    if (!got.ok) return { ok: false, error: got.error, ...(got.stopped || state.stopped ? { stopped: true } : {}), ...by };
  } finally {
    running.delete(`${id}:buy`);
  }
  try {
    o.emit && o.emit({ type: 'line', text: 'Carrying on' });
  } catch {}
  return connectOnce(input, { ...o, id, bought: true });
}
async function connectOnce(input = {}, o = {}) {
  const id = String(o.id || crypto.randomUUID());
  const emit = (ev) => {
    try {
      o.emit && o.emit(ev);
    } catch {}
  };
  const line = (text) => emit({ type: 'line', text });
  const state = { stop: () => {}, stopped: false };
  running.set(id, state);
  const ctx = () => {
    const ks = require('./keyServices.cjs');
    const oauthClients = () => require('../account/oauthClients.cjs').clients();
    return {
      services: ks.SERVICES,
      guides: ks.GUIDES,
      presets: D().oauth.PRESETS,
      saved: require('./credentials.cjs').list(),
      mcpServers: require('./connStore.cjs').get('mcpServers').list,
      knownMcp: require('./mcpAuth.cjs').KNOWN_SERVERS,
      builtInId: (which) => {
        if (which === 'microsoft') return oauthClients().microsoft.id;
        if (which === 'google') {
          const g = oauthClients().google;
          return g.id ? { id: g.id, secret: g.secret || '' } : '';
        }
        return '';
      }
    };
  };
  try {
    // An AI program Kea runs on: installed, signed in and checked by Kea itself (engine/setup.cjs).
    if (input.engine) {
      const out = await (o.setup || require('../engine/setup.cjs')).connect(String(input.engine), { emit, bought: !!o.bought, onStop: (fn) => ((state.stop = fn), state.stopped && fn()), allowLocal: !!fakeSite() });
      // (Kea's own checks: the maker's plan page is the stand-in shop's.)
      if (out && out.needsPurchase && fakeSite()) out.needsPurchase = { ...out.needsPurchase, url: `${fakeSite()}/site/${String(input.engine) === 'codex' ? 'chatgpt' : 'claude'}/plans` };
      // (One Connect offers one purchase at most.)
      if (out && out.needsPurchase && o.bought) delete out.needsPurchase;
      return out;
    }
    // A connector a pack brought (School's class site): the pack links it its own way, as one more route of the
    // same run, with the same lines and the same answer. The core names no pack: it asks each connector.
    const packs = (o.packConnectors || (() => require('../packs/loader.cjs').connectors()))();
    const brought = packs.find((k) => {
      try {
        return typeof k.connect === 'function' && !!k.matches?.(input);
      } catch {
        return false;
      }
    });
    if (brought) {
      const out = (await brought.connect(input, { emit, line, onStop: (fn) => ((state.stop = fn), state.stopped && fn()) })) || {};
      const label = out.label || brought.label || 'It';
      if (out.ok) return { ok: true, route: 'pack', connection: out.connection || label, words: out.words || `${label} is connected.` };
      // (It needs a paid plan first: offered with the approval card, then this runs again.)
      if (out.needsPurchase && !o.bought && cleanOffer(out.needsPurchase)) return { ok: false, error: out.error || `${label} needs ${cleanOffer(out.needsPurchase).plan}.`, needsPurchase: cleanOffer(out.needsPurchase), why: `for ${label}` };
      return { ok: false, error: out.error || `Kea couldn’t connect ${label}.`, ...(out.stopped || state.stopped ? { stopped: true } : {}) };
    }
    const c = (o.ctx || ctx)();
    const p = plan(input, c);
    if (p.route === 'agent' && p.service.id && fakeSite()) p.service.start = `${fakeSite()}/site/${p.service.id}/`;
    if (p.route === 'already') return { ok: true, route: 'already', connection: p.connection, words: `${p.label} is already connected.`, ...(p.mcp ? { mcp: p.mcp } : {}) };

    if (p.route === 'oauth') {
      const creds = require('./credentials.cjs');
      await require('../account/oauthClients.cjs').ensure().catch(() => {});
      state.stop = () => D().oauth.cancel('Stopped.');
      const saved = await withSignIn(p.label, emit, (open) => creds.connectOAuth({ ...(p.id ? { id: p.id } : { preset: p.preset, name: p.name }), ...(input.clientId ? { clientId: input.clientId, clientSecret: input.clientSecret } : {}) }, c.builtInId, open));
      return { ok: true, route: 'oauth', connection: saved.name, words: `${p.label} is connected.` };
    }

    if (p.route === 'mcp') {
      const creds = require('./credentials.cjs');
      let connection = String(input.connection || '').trim();
      // (A connector that takes a key of a service Kea knows: the key is got first, the same way as any other.)
      if (!connection && !input.key && p.keyService) {
        const got = await connect({ service: p.keyService, why: input.why }, { ...o, id: `${id}:key` });
        if (!got.ok) return got;
        connection = got.connection;
      }
      line(`Reading ${p.label}’s tools`);
      state.stop = () => D().oauth.cancel('Stopped.');
      const value = await withSignIn(p.label, emit, (open) => creds.mcpConnect({ url: p.url, ...(p.name ? { name: p.name } : {}), ...(input.key ? { key: input.key } : {}), ...(connection ? { connection } : {}), ...(input.allowLocal ? { allowLocal: true } : {}) }, open));
      return { ok: true, route: 'mcp', connection: value.connection, words: `${p.label}: ${value.tools.length} tool${value.tools.length === 1 ? '' : 's'} ready.`, mcp: { url: value.url, name: p.name || value.server?.name || p.label, tools: value.tools, connection: value.connection } };
    }

    // The agentic run.
    const d = D();
    const engine = (o.engine || (() => require('../engine/engineChoice.cjs').chosen()))();
    // (Every engine runs it, Kea's included AI too: owner, 2026-12-24, "Kea should be able to connect all services itself".)
    const asks = (state.asks = new Map());
    const ask = (question) =>
      new Promise((resolve) => {
        const askId = crypto.randomUUID();
        asks.set(askId, resolve);
        emit({ type: 'ask', ask: askId, question: String(question || '').slice(0, 300) });
      });
    const run = d.agent.start({ service: p.service, name: p.name, why: input.why, emit, ask });
    state.stop = () => {
      for (const r of asks.values()) r(null);
      run.stop('Stopped.');
    };
    if (state.stopped) state.stop();
    const out = await run.done;
    if (out.ok) return { ok: true, route: 'agent', connection: out.connection, words: `${p.label} is connected${out.checked ? ' and the key works' : ''}.${out.note && !out.checked ? ` ${out.note}` : ''}` };
    return { ok: false, error: out.error || `Kea couldn’t connect ${p.label}.`, ...(out.stopped ? { stopped: true } : {}) };
  } catch (e) {
    let words = String((e && e.message) || e).replace(/^Error: /, '');
    try {
      words = require('./credentials.cjs').mask(words);
    } catch {}
    return { ok: false, error: words, ...(state.stopped ? { stopped: true } : {}), ...(e && e.needsKey ? { needsKey: true } : {}) };
  } finally {
    running.delete(id);
  }
}
function stop(id) {
  for (const [k, s] of running) {
    if (k === id || k.startsWith(`${id}:`)) {
      s.stopped = true;
      try {
        s.stop();
      } catch {}
    }
  }
  return true;
}
function answer(id, askId, value) {
  for (const [k, s] of running) {
    if ((k === id || k.startsWith(`${id}:`)) && s.asks && s.asks.has(askId)) {
      const r = s.asks.get(askId);
      s.asks.delete(askId);
      r(value == null ? null : String(value).slice(0, 400));
      return true;
    }
  }
  return false;
}

function register() {
  const { app, ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  // (Kea's own checks, in a development copy only: KEA_CONNECT_STANDIN names a module that stands in for the engine,
  // { start(spec) → run }, so the whole flow runs against a local test site with no AI.)
  if (!app.isPackaged && process.env.KEA_CONNECT_STANDIN) {
    const standIn = require(process.env.KEA_CONNECT_STANDIN);
    require('./connectAgent.cjs')._test.setDeps({ adapter: standIn, engine: () => ({ engine: 'stand-in', model: '', effort: '' }), ...(standIn.deps || {}) });
  }
  const standIn = () => !app.isPackaged && !!process.env.KEA_CONNECT_STANDIN;
  handleApp(ipcMain, 'connect:run', (e, id, input) =>
    connect(input && typeof input === 'object' ? input : {}, {
      id: String(id || ''),
      anyEngine: standIn(),
      emit: (ev) => {
        if (!e.sender.isDestroyed()) e.sender.send('connect:event', { id: String(id || ''), ev });
      }
    })
  );
  handleApp(ipcMain, 'connect:stop', (_e, id) => stop(String(id || '')));
  handleApp(ipcMain, 'connect:answer', (_e, id, askId, value) => answer(String(id || ''), String(askId || ''), value));
}

module.exports = { register, connect, needsPurchase, cleanOffer, stop, answer, plan, findService, siteOf, signInWindow, withSignIn, OWN_BROWSER, _test: { setDeps: (x) => (deps = x ? { ...defaults(), ...x } : null), running } };
