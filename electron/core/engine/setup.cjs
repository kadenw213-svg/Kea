// Connecting one of the AI programs Kea runs on (Claude Code, Codex, Gemini CLI, Antigravity CLI): one Connect, and
// Kea does the rest. It is a route of the one connect flow (core/connect/connectFlow.cjs, input { engine }), so it
// shows in the same card as every other Connect: a short line of what Kea is doing, and the result.
//
//   1. The program: Kea's own copy (install.cjs), else a copy the person installed. Neither there: Kea installs it,
//      silently, into its own folder.
//   2. Signed in already (the program says so): done.
//   3. Signing in. The program's own sign-in is started in the background (signIn.cjs) and gives a page.
//      - Claude and ChatGPT: the page opens in a Kea browser window that stays out of sight, and an AI works it with
//        the connect tools (connectAgent.cjs): the person's email, the code or link from their mailbox, the saved
//        password when there is one, a new free account when they have none, and the program's own "Authorize".
//        The AI is the person's own when another is ready, else Kea's included AI, whose one job this is. The window
//        comes up only for what only the person can do (a "prove you're human" check).
//      - No mailbox Kea can read and no saved sign-in, or no AI to work the page, or the run got stuck: the page
//        opens in the person's own browser, where they are usually signed in already (one or two clicks), and the
//        program hears the answer by itself.
//      - Google's (Antigravity, Gemini CLI): always the person's own browser. Google refuses a sign-in inside an app.
//   4. The program is asked again whether it is signed in. A plan the program needs and the account doesn't have:
//      the result carries `needsPurchase: { vendor, plan, price, url }` (docs/contracts/stage15.md, section 10).
//      connectFlow.connect offers that plan with the approval card ("Claude Code needs Claude Pro, $20/month. Set it
//      up?"), buys it only on the person's own Approve, and runs this once more (`o.bought`): the program is asked
//      again, and with the plan there the connecting carries on. A second purchase is never offered in one Connect.
//
// Also here: keeping Kea's own copies up to date (once a day at most, quietly, the last good version put back when a
// new one fails the engine's own check), and never a copy the person installed.
'use strict';
const path = require('path');

const META = {
  'claude-code': { label: 'Claude', program: 'Claude Code', vendor: 'Anthropic', hosts: ['claude.ai', 'claude.com', 'anthropic.com'], plan: { vendor: 'Anthropic', plan: 'Claude Pro', price: '$20/month', url: 'https://claude.ai/upgrade' } },
  // (ChatGPT's Free and Go plans include Codex, with small limits: OpenAI's help centre, checked 2026-12-24.)
  codex: { label: 'Codex', program: 'Codex', vendor: 'ChatGPT', hosts: ['openai.com', 'chatgpt.com'], plan: { vendor: 'OpenAI', plan: 'ChatGPT Plus', price: '$20/month', url: 'https://chatgpt.com/#pricing' } },
  // (Google stopped serving free and Google One accounts on Gemini CLI on 2026-06-18: those use Antigravity.)
  'gemini-cli': { label: 'Gemini CLI', program: 'Gemini CLI', vendor: 'Google', hosts: ['google.com'], plan: null, switchTo: 'antigravity', needs: 'Gemini CLI no longer runs on a free Google account. Antigravity is Google’s free one: choose it instead.', link: 'https://geminicli.com/plans/' },
  antigravity: { label: 'Antigravity', program: 'Antigravity', vendor: 'Google', hosts: ['google.com'], plan: null }
};
const IDS = Object.keys(META);

let deps = null;
function defaults() {
  return {
    // (Asked for when first used: the tests run this file in plain Node, with their own.)
    get install() {
      return require('./install.cjs');
    },
    get signIn() {
      return require('./signIn.cjs');
    },
    get agent() {
      return require('../connect/connectAgent.cjs');
    },
    get browser() {
      return require('../logins/keaBrowser.cjs');
    },
    /** The engine's program as it would be started: { cmd, env } or null. */
    async program(id) {
      const I = require('./install.cjs');
      if (id === 'claude-code') {
        const f = await require('./claudeCodeEngine.cjs').findClaude();
        return f ? { cmd: [f], env: I.ownEnv('claude-code', f) } : null;
      }
      if (id === 'gemini-cli') return require('./geminiEngine.cjs').find();
      const cmd = await require(id === 'codex' ? './codexEngine.cjs' : './antigravityEngine.cjs').find();
      return cmd ? { cmd, env: {} } : null;
    },
    status: (id) => require('./adapter.cjs').status(id),
    openOutside: (u) => require('electron').shell.openExternal(u),
    chosen: () => require('./engineChoice.cjs').chosen(),
    /** The person's Kea account: the email Kea signs in or makes the account with, and whether the included AI can run. */
    account() {
      try {
        const hub = require('../account/hub.cjs');
        const me = hub.cached() || {};
        return { email: String(me.email || ''), name: String(me.name || ''), signedIn: !!hub.signedIn() };
      } catch {
        return { email: '', name: '', signedIn: false };
      }
    },
    setting: (k, d) => {
      try {
        return require('../settings.cjs').get(k, d);
      } catch {
        return d;
      }
    },
    version: () => {
      try {
        return require('electron').app.getVersion();
      } catch {
        return '0';
      }
    }
  };
}
const D = () => (deps ||= defaults());
/** The defaults with some replaced (the rest are still asked for only when used). */
const withDeps = (x) => Object.defineProperties(defaults(), Object.getOwnPropertyDescriptors(x));

const pct = (p) => (p.total ? ` (${Math.min(99, Math.round((100 * p.got) / p.total))}%)` : '');
/** The Connect line for a step of an install. */
function installLine(meta, p) {
  if (p.step === 'download') return `Getting ${meta.program}${pct(p)}`;
  if (p.step === 'check') return `Checking ${meta.program} against ${meta.vendor === 'ChatGPT' ? 'OpenAI' : meta.vendor}’s checksum`;
  if (p.step === 'unpack' || p.step === 'try') return `Setting ${meta.program} up`;
  return `Getting ${meta.program}`;
}

/**
 * The AI that works the sign-in page: the person's own when one other than `id` is ready (the chosen one first),
 * else Kea's included AI when they are signed in to Kea, else null.
 */
async function driver(id) {
  const d = D();
  const c = d.chosen();
  const ready = async (e) => {
    if (e === id || e === 'kea-account') return false;
    if (e === 'api') return !!c.model && c.engine === 'api';
    try {
      const st = await d.status(e);
      return !!st && st.installed && st.loggedIn;
    } catch {
      return false;
    }
  };
  if (await ready(c.engine)) return c;
  for (const e of IDS) if (await ready(e)) return { engine: e, model: '', effort: 'medium' };
  return d.account().signedIn ? { engine: 'kea-account', model: '', effort: 'medium' } : null;
}

const running = new Map(); // engine id -> the connect under way

/**
 * Connect an engine. `o`: { emit(event), onStop(fn), ask, bought? (the plan was just paid for: never offer one
 * again) }. → what connectFlow.connect answers:
 *   { ok: true, route: 'engine', connection, words, engine }
 *   { ok: false, error, kind?, link?, needsPurchase?, why?, switchTo?, stopped? }
 */
async function connect(id, o = {}) {
  const meta = META[id];
  if (!meta) return { ok: false, error: `Kea has no AI called “${id}”.` };
  if (running.has(id)) return running.get(id);
  const p = run(id, meta, o).finally(() => running.delete(id));
  running.set(id, p);
  return p;
}
async function run(id, meta, o) {
  const d = D();
  const emit = (ev) => {
    try {
      o.emit && o.emit(ev);
    } catch {}
  };
  const line = (text) => emit({ type: 'line', text });
  let stopped = false;
  let stopNow = () => {};
  if (o.onStop)
    o.onStop(() => {
      stopped = true;
      stopNow();
    });
  const done = (st) => ({ ok: true, route: 'engine', engine: id, connection: meta.label, words: `${meta.label} is connected${st && st.account ? ` as ${st.account}` : ''}.` });
  /** A plan is needed. `seen`: what the maker's page said ({ plan, price, url }); its address counts only on the maker's own site. */
  const purchase = (seen = {}) => {
    // (A program with a free one beside it: that is offered, not a purchase.)
    if (!meta.plan) return { ok: false, engine: id, error: meta.needs || `${meta.program} needs a paid plan.`, ...(meta.switchTo ? { switchTo: meta.switchTo } : {}), ...(meta.link ? { link: meta.link } : {}) };
    let host = '';
    try {
      host = new URL(String(seen.url || '')).hostname.toLowerCase();
    } catch {}
    const need = { ...meta.plan, ...(seen.plan ? { plan: seen.plan } : {}), ...(seen.price ? { price: seen.price } : {}), ...(host && meta.hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? { url: seen.url } : {}) };
    const words = `${meta.program} needs ${need.plan}${need.price ? `, ${need.price}` : ''}.`;
    // (Paid for a moment ago and the program still doesn't see it: said plainly, and nothing more is offered.)
    if (o.bought) return { ok: false, engine: id, error: `${need.plan} was paid for, but ${meta.program} doesn’t see it yet. Try again in a minute.`, link: need.url };
    return { ok: false, engine: id, needsPurchase: need, why: `for ${meta.program}`, error: words, link: need.url };
  };

  // 1. The program.
  line(`Connecting ${meta.label}`);
  let program = await d.program(id);
  if (!program) {
    try {
      await d.install.install(id, { onProgress: (p) => line(installLine(meta, p)) });
    } catch (e) {
      return { ok: false, engine: id, error: String((e && e.message) || e), ...(e && e.kind ? { kind: e.kind } : {}), ...(e && e.link ? { link: e.link } : {}) };
    }
    program = await d.program(id);
    if (!program) return { ok: false, engine: id, error: `${meta.program} was set up but Kea can’t find it. Try again.`, link: d.install.ENGINES[id].link };
  }
  if (stopped) return { ok: false, engine: id, error: 'Stopped.', stopped: true };

  // 2. Signed in already?
  const check = async () => {
    try {
      return (await d.status(id)) || { installed: true, loggedIn: true };
    } catch {
      return { installed: true, loggedIn: false };
    }
  };
  const planMissing = (s) => id === 'claude-code' && s.loggedIn && String(s.plan || '').toLowerCase() === 'free';
  /** The program asked again; after a purchase a few times over, while the maker's side catches up. */
  const checked = async () => {
    let s = await check();
    for (let i = 0; o.bought && planMissing(s) && i < (d.planTries ?? 5) && !stopped; i++) {
      await new Promise((r) => setTimeout(r, d.planWait ?? 3000));
      s = await check();
    }
    return s;
  };
  let st = await checked();
  if (st.loggedIn) return planMissing(st) ? purchase() : done(st);

  // 3. Signing in.
  const person = d.account();
  const google = d.signIn.GOOGLE.includes(id);
  const home = (program.env && program.env.GEMINI_CLI_HOME) || '';
  const begin = (ownBrowser) => d.signIn.begin(id, program, { email: person.email, ownBrowser, home, version: d.version(), allowLocal: !!o.allowLocal });
  /** The person's own browser: the program hears the answer by itself. */
  const inOwnBrowser = async (login, url) => {
    if (url && d.openOutside) await d.openOutside(url);
    emit({ type: 'waiting', text: `Waiting for you: sign in to ${meta.vendor} in your browser${google ? ' (choose your Google account and allow access)' : ''}` });
    stopNow = () => login.cancel();
    return login.done;
  };
  let out;
  let bought = null;
  const who = google ? null : await driver(id);
  const saved = !google && meta.hosts.some((h) => !!d.browser.loginFor(`https://${h}/`));
  const auto = !google && !!who && (saved || d.browser.canReadCodes()) && d.setting('ai.signInForMe', true) !== false;
  if (!auto) {
    line(`Opening ${meta.vendor}’s sign-in in your browser`);
    // (Claude Code opens the person's browser itself; Codex gives the address for Kea to open.)
    const login = begin(true);
    stopNow = () => login.cancel();
    out = await inOwnBrowser(login, id === 'codex' ? await login.url : '');
  } else {
    line(`Signing in to ${meta.vendor}`);
    let login = begin(false);
    stopNow = () => login.cancel();
    const url = await login.url;
    if (!url) out = await login.done;
    else {
      const agent = d.agent.start({
        service: { id, name: meta.vendor, program: meta.program, kind: 'signin', connName: meta.label, hosts: meta.hosts, start: url, shape: null, guide: null },
        driver: who,
        signIn: { until: login.done, onPage: (pg) => login.onPage(pg), back: login.back, quiet: true },
        emit,
        ask: o.ask
      });
      stopNow = () => {
        agent.stop('Stopped.');
        login.cancel();
      };
      const a = await agent.done;
      if (a.ok) out = { ok: true };
      else if (a.needsPurchase) {
        bought = a.needsPurchase;
        login.cancel();
        out = { ok: false, needsPlan: true };
      } else if (a.stopped || stopped) {
        login.cancel();
        out = { ok: false, error: a.error || 'Stopped.' };
      } else {
        // Stuck: the person gets the screen instead of more of the AI's time.
        login.cancel();
        await login.done;
        line(`Kea couldn’t finish ${meta.vendor}’s sign-in by itself. Opening it in your browser`);
        login = begin(true);
        stopNow = () => login.cancel();
        out = await inOwnBrowser(login, id === 'codex' ? await login.url : '');
      }
    }
  }
  if (stopped) return { ok: false, engine: id, error: 'Stopped.', stopped: true };

  // 4. The program says.
  line(`Checking ${meta.label}`);
  st = await checked();
  if (bought || out.needsPlan || planMissing(st)) return purchase(bought || {});
  if (st.loggedIn) return done(st);
  return { ok: false, engine: id, error: out.error ? `${meta.vendor}’s sign-in didn’t finish: ${out.error}` : `${meta.vendor}’s sign-in didn’t finish. Try again.` };
}

// ---------- Keeping Kea's own copies up to date ----------
let updating = null;
/** Look for a newer version of each program Kea installed (at most once a day each). → what happened, per program. */
function updateAll({ force = false } = {}) {
  if (updating) return updating;
  const d = D();
  updating = (async () => {
    const out = {};
    if (d.setting('ai.engineUpdates', true) === false) return out;
    for (const id of [...IDS, 'node']) {
      if (!d.install.own(id)) continue;
      // (Antigravity keeps itself up to date: Google's program has no switch for that. Kea leaves it to it.)
      if (id === 'antigravity') continue;
      const before = id === 'node' || id === 'gemini-cli' ? null : await d.status(id).catch(() => null);
      out[id] = await d.install.update(id, {
        force,
        // The engine's own check, on the new version: it starts, and a sign-in that was there is still there.
        check: async () => {
          if (id === 'node') return true;
          const now = await d.status(id).catch(() => null);
          return !!now && now.installed && (!before || !before.loggedIn || now.loggedIn);
        }
      });
    }
    return out;
  })().finally(() => (updating = null));
  return updating;
}

function register() {
  const { app } = require('electron');
  // (Kea's own checks, in a development copy only: KEA_SETUP_STANDIN names a module whose deps() stand in for the
  // downloads, the programs and their status, so the whole flow is walked with nothing real.)
  if (!app.isPackaged && process.env.KEA_SETUP_STANDIN) deps = withDeps(require(process.env.KEA_SETUP_STANDIN).deps());
  // (Not at start-up: a few minutes in, then now and then. Each program is looked at once a day at most.)
  const first = setTimeout(() => void updateAll().catch(() => {}), 4 * 60_000);
  const every = setInterval(() => void updateAll().catch(() => {}), 6 * 3600_000);
  first.unref?.();
  every.unref?.();
  app.on('before-quit', () => {
    clearTimeout(first);
    clearInterval(every);
  });
}

module.exports = { connect, updateAll, register, driver, installLine, META, IDS, _test: { setDeps: (x) => (deps = x ? withDeps(x) : null), running } };
