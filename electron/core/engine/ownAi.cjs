// "Your own AI" (Kea 0.137): connections to AI the person pays for or runs themselves (Settings → AI → Your own AI),
// and the gate for every own-AI path. The providers and how to talk to them are in ownAiProviders.cjs (pure, tested).
//
// The connections are kept like pipeline Connections (credentials.cjs): one file, ai-connections.bin, encrypted with
// Windows' own protection (safeStorage); without it nothing is saved, never in plain text. The page can add, change,
// list (names, settings and the key's last 4 characters) and remove, but never read a key back. Keys are used only
// here, in the request to the provider's own address, and are never logged or put in an error message.
//
// These connections never use Kea's AI (the Kea account's credits) or anyone's Claude plan: each request goes from this
// PC straight to the provider (or the person's own server) with the person's own key.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./ownAiProviders.cjs');
const { findConn, splitRef, portableBrain } = require('./aiRef.cjs');

// ---------- No gate ----------
/**
 * Kea Plus ($5 a month) is the supporter badge and 10 GB of Kea cloud. Since the rebuild's Stage 3 (owner, 2026-12-22:
 * "any engine runs all of Kea", "nothing behind a paywall") connecting and using AI of your own needs no Kea Plus:
 * any API key, a model on this PC, your own Claude plan, Codex, Gemini or Antigravity. The one place the short
 * explainer is written:
 */
const KEA_PLUS_TEXT = 'Kea Plus — $5 a month — gives you a supporter badge and 10 GB of Kea cloud, and supports Kea. Every AI works without it: Kea’s own, and any AI of your own.';

/** Whether this person may connect and use AI of their own: always (it was part of Kea Plus until Stage 3). */
const ownAiAllowed = () => true;

/**
 * Whether the "your own Claude plan" path may be used. It works only through Anthropic's supported sign-in (their own
 * Claude Code, signed in by the person), and it can be switched off without a Kea release if Anthropic's policy
 * changes: the Kea account server lists the feature "noClaudePlan" (GET /v1/health features), read in the background.
 */
const CLAUDE_PLAN_DEFAULT = true;
let planOff = false;
let planChecked = 0;
function claudePlanAllowed() {
  // (Only inside Kea itself: plain Node, as in the tests, never asks the account server.)
  if (process.versions.electron && Date.now() - planChecked > 10 * 60_000) {
    planChecked = Date.now();
    try {
      require('../account/features.cjs')
        .accountFeatures()
        .then((list) => {
          if (Array.isArray(list) && list.length) planOff = list.includes('noClaudePlan');
        })
        .catch(() => {});
    } catch {}
  }
  return CLAUDE_PLAN_DEFAULT && !planOff;
}

/**
 * Why a path can't be used right now, or '' when it can. `path`: 'own' (these connections), 'api' (own Anthropic key),
 * 'plan' (own Claude plan).
 */
function gateFor(which) {
  if (which === 'plan' && !claudePlanAllowed()) return 'Using your own Claude plan in Kea is switched off for now. Choose another AI in Settings → AI.';
  return '';
}

// ---------- The store ----------
const MAX_CONNECTIONS = 40;
const MAX_CUSTOM = 30;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v, lo, hi) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Math.max(lo, Math.min(hi, Number(v))));

/** A connection as the page sees it: never the key. */
function publicOf(c) {
  const p = P.PROVIDERS[c.provider] || {};
  return {
    id: c.id,
    provider: c.provider,
    providerLabel: p.label || c.provider,
    type: P.typeOf(c.provider),
    name: c.name,
    baseUrl: c.baseUrl || '',
    defaultBase: p.base || '',
    local: !!p.local,
    hasKey: !!c.key,
    hint: P.hintOf(c.key),
    // (Audit 2026-12-11 H4: the saved connection in Settings → Connections whose key this uses, when it uses one.)
    ...(c.credential ? { credential: c.credential } : {}),
    model: c.model || '',
    customModels: c.customModels || [],
    org: c.org || '',
    project: c.project || '',
    timeout: c.timeout ?? null,
    maxTokens: c.maxTokens ?? null,
    temperature: c.temperature ?? null,
    updatedAt: c.updatedAt
  };
}

/** The providers for the page: label, key needs, default address, fallback models. */
function providerList() {
  return Object.entries(P.PROVIDERS).map(([id, p]) => ({ id, label: p.label, type: P.typeOf(id), key: p.key, local: !!p.local, base: p.base, keyHelp: p.keyHelp, org: !!p.org, models: p.models }));
}

/**
 * A store on one file. `safe`: Electron's safeStorage or a stand-in (isEncryptionAvailable, encryptString, decryptString).
 * `creds` (audit 2026-12-11 H4): the Connections store, by name: { secret(name) → the key or null, replace(name, key) }.
 * A connection made from a key pasted in Settings → Connections holds no key of its own: it names that Connection
 * (`credential`), so replacing or removing the key there changes it here too. Without `creds` (old tests) such a
 * connection has no key.
 */
function makeStore({ file, safe, creds = null }) {
  const usable = () => {
    try {
      return !!safe && safe.isEncryptionAvailable();
    } catch {
      return false;
    }
  };
  const refuse = () => {
    throw new Error('Windows’ protection for saved passwords isn’t available on this PC, so Kea won’t save AI connections here.');
  };
  function readAll() {
    if (!fs.existsSync(file())) return [];
    if (!usable()) refuse();
    try {
      const list = JSON.parse(safe.decryptString(fs.readFileSync(file())));
      return Array.isArray(list) ? list : [];
    } catch {
      throw new Error('Kea couldn’t read the saved AI connections on this PC (the file is damaged or from another Windows account).');
    }
  }
  function writeAll(list) {
    if (!usable()) refuse();
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safe.encryptString(JSON.stringify(list)));
    fs.renameSync(tmp, file());
  }
  /** The connection with its key: its own, or the one in the Connection it names. */
  const keyed = (c) => {
    if (!c || !c.credential) return c;
    let key = '';
    try {
      key = String((creds && creds.secret(c.credential)) || '');
    } catch {}
    return { ...c, key };
  };
  const list = () => readAll().map((c) => publicOf(keyed(c)));
  /** The whole connection, key included (this process only). */
  const get = (id) => keyed(readAll().find((c) => c.id === id) || null);
  /**
   * The connection a step names (Kea 0.147): its id, or a provider ("own:openai:gpt-6.2-sol", as the pipeline AI
   * builder and shared pipelines write it): the first connection of that provider.
   */
  // (Kea 0.155: or a provider with a connection's name, "openai@Work%20key", as choices carried from another PC name it,
  // preferring the connection that lists the model: aiRef.cjs.)
  const resolve = (ref, model) => keyed(findConn(readAll(), ref, model, (p) => !!P.PROVIDERS[p]) || null);
  /**
   * Add a connection, or change one (by id). A key left out (or empty) when changing keeps the old one; `clearKey`
   * removes it. Returns the public shape.
   */
  function save(input) {
    const all = readAll();
    const old = input.id ? all.find((c) => c.id === input.id) : null;
    const provider = old?.provider || str(input.provider, 30);
    const p = P.PROVIDERS[provider];
    if (!p) throw new Error('Choose which AI this is.');
    const baseRaw = input.baseUrl !== undefined ? str(input.baseUrl, 500) : old?.baseUrl || '';
    const baseUrl = baseRaw ? P.cleanBase(provider, baseRaw) : '';
    if (!baseUrl && !p.base) throw new Error('Type the service’s address (for example https://api.example.com/v1).');
    // (A connection that names a Connection keeps naming it; a new key typed here replaces the key in that Connection,
    // so both uses change together. clearKey ends the link.)
    const credential = input.clearKey ? '' : input.credential !== undefined ? str(input.credential, 120) : old?.credential || '';
    const typed = input.clearKey ? '' : str(input.key, 4000);
    if (/\s/.test(typed)) throw new Error('That key has spaces in it. Copy it again from the provider’s website.');
    if (credential && typed) {
      if (!creds) throw new Error('Kea can’t change that key here. Replace it in Settings → Connections.');
      creds.replace(credential, typed);
    }
    const key = credential ? '' : typed || (old?.credential ? '' : old?.key) || '';
    const haveKey = key || (credential && keyed({ credential }).key);
    if (p.key === 'yes' && !haveKey) throw new Error(credential ? `The connection “${credential}” in Settings → Connections has no key. Add it there.` : `Paste your ${p.label} API key${p.keyHelp ? ` (from ${p.keyHelp})` : ''}.`);
    const c = {
      ...(old || { id: crypto.randomBytes(6).toString('hex'), createdAt: new Date().toISOString() }),
      provider,
      name: str(input.name, 60) || old?.name || p.label,
      baseUrl: baseUrl === p.base ? '' : baseUrl,
      key,
      credential,
      model: input.model !== undefined ? str(input.model, 200) : old?.model || '',
      customModels: Array.isArray(input.customModels) ? [...new Set(input.customModels.map((m) => str(m, 200)).filter(Boolean))].slice(0, MAX_CUSTOM) : old?.customModels || [],
      org: input.org !== undefined ? str(input.org, 100) : old?.org || '',
      project: input.project !== undefined ? str(input.project, 100) : old?.project || '',
      timeout: input.timeout !== undefined ? num(input.timeout, 5, 1800) : old?.timeout,
      maxTokens: input.maxTokens !== undefined ? num(input.maxTokens, 16, 200000) : old?.maxTokens,
      temperature: input.temperature !== undefined ? num(input.temperature, 0, 2) : old?.temperature,
      updatedAt: new Date().toISOString()
    };
    if (!old && all.length >= MAX_CONNECTIONS) throw new Error(`Kea keeps at most ${MAX_CONNECTIONS} AI connections. Remove one first.`);
    if (!c.credential) delete c.credential;
    writeAll(old ? all.map((x) => (x.id === old.id ? c : x)) : [...all, c]);
    return publicOf(keyed(c));
  }
  /** Remember a model name typed by hand. */
  function addModel(id, model) {
    const all = readAll();
    const c = all.find((x) => x.id === id);
    const m = str(model, 200);
    if (!c || !m) return null;
    if (!(c.customModels || []).includes(m)) c.customModels = [...(c.customModels || []), m].slice(-MAX_CUSTOM);
    writeAll(all);
    return publicOf(c);
  }
  function remove(id) {
    const all = readAll();
    const next = all.filter((c) => c.id !== id);
    if (next.length === all.length) return false;
    writeAll(next);
    return true;
  }
  /** The Connection `name` was removed in Settings → Connections: the AI connections made from it go too. */
  function forgetCredential(name) {
    const k = str(name, 120).toLowerCase();
    if (!k || !fs.existsSync(file())) return [];
    const all = readAll();
    const gone = all.filter((c) => (c.credential || '').toLowerCase() === k);
    if (gone.length) writeAll(all.filter((c) => !gone.includes(c)));
    return gone.map((c) => c.id);
  }
  /**
   * Once, for connections saved before the link (0.147-0.152 copied the key): one whose key is exactly the key in a
   * Connection (`candidates`: [{ name, secret }]) names that Connection instead and drops its copy. A key that differs
   * (changed in one place since) is left as it is: it isn't a copy any more.
   */
  function linkCopies(candidates) {
    if (!fs.existsSync(file())) return 0;
    const all = readAll();
    let n = 0;
    for (const c of all) {
      if (c.credential || !c.key) continue;
      const hit = (candidates || []).find((x) => x && typeof x.secret === 'string' && x.secret === c.key);
      if (!hit) continue;
      c.credential = hit.name;
      c.key = '';
      n++;
    }
    if (n) writeAll(all);
    return n;
  }
  return { list, get, resolve, save, addModel, remove, forgetCredential, linkCopies, available: usable };
}

/**
 * A key pasted in Settings → Connections (or a step's "Connect …") that Kea recognized as an AI provider's
 * (core/connect/keyServices.cjs) is also added here, so pipeline steps can pick its models at once. A connection with the
 * same key is left as it is.
 * Resolves { added, connection?, note }.
 */
const SERVICE_TO_PROVIDER = { anthropic: 'anthropic', openai: 'openai', gemini: 'gemini', xai: 'xai', mistral: 'mistral', deepseek: 'deepseek', openrouter: 'openrouter', groq: 'groq' };
// (Audit 2026-12-11 H4: `credential` is the Connection's name. The new AI connection names it instead of keeping a
// second copy of the key; one that already copied this key is switched to name it.)
function adoptKey(store, service, secret, credential = '') {
  const provider = SERVICE_TO_PROVIDER[String(service || '')];
  const key = String(secret || '').trim();
  if (!provider || !key) return { added: false, note: '' };
  const label = P.PROVIDERS[provider].label;
  const cred = String(credential || '').trim();
  try {
    const same = store.list().find((c) => c.provider === provider && ((cred && (c.credential || '').toLowerCase() === cred.toLowerCase()) || store.get(c.id)?.key === key));
    if (same) {
      if (cred && !same.credential) return { added: false, connection: store.save({ id: same.id, credential: cred }), note: '' };
      return { added: false, connection: same, note: '' };
    }
    const c = store.save(cred ? { provider, credential: cred, name: label } : { provider, key, name: label });
    modelCache.delete(c.id);
    return { added: true, connection: c, note: `Its models are now in every AI step’s “Which AI”.` };
  } catch (e) {
    return { added: false, note: String(e?.message || e) };
  }
}

// ---------- Model ids ----------
/** "own:<connection id>:<model>" → { conn, model } (a model name may have ":" in it, like "llama3.2:3b"). */
function parseModelId(id) {
  const s = String(id || '');
  if (!s.startsWith('own:')) return null;
  const rest = s.slice(4);
  const i = rest.indexOf(':');
  if (i < 1 || i === rest.length - 1) return null;
  return { conn: rest.slice(0, i), model: rest.slice(i + 1) };
}

/** A step names a connection that isn't on this PC: what to do, in words. */
function goneText(ref) {
  const p = P.PROVIDERS[splitRef(ref).provider];
  return p ? `This step uses ${p.label}, which isn’t connected on this PC. Open the step and press “Connect ${p.label.replace(/ \(on this PC\)$/, '')}” under Which AI, or pick another AI for it.` : 'The AI connection this step uses was removed. Pick another AI for the step under Which AI, or connect it again in Settings → Connections.';
}

// ---------- What the page asks for ----------
const modelCache = new Map(); // connection id → { at, result }
const running = new Map(); // request id → AbortController

/**
 * One operation from the page (the 'ownai' channel). Never returns a key. Errors come back as { error, code }.
 * `deps`: { store, fetch } (tests pass stand-ins).
 */
async function op(name, args, deps) {
  const store = deps.store;
  const a = args && typeof args === 'object' ? args : {};
  const opts = { fetch: deps.fetch };
  try {
    switch (name) {
      case 'list':
        return { connections: store.list(), providers: providerList(), allowed: ownAiAllowed(), claudePlan: claudePlanAllowed(), plusText: KEA_PLUS_TEXT, available: store.available() };
      case 'save': {
        const g = gateFor('own');
        if (g) return { error: g, code: 'plus' };
        const c = store.save(a);
        modelCache.delete(c.id);
        return { connection: c };
      }
      case 'remove':
        modelCache.delete(String(a.id || ''));
        return { removed: store.remove(String(a.id || '')) };
      case 'addModel':
        return { connection: store.addModel(String(a.id || ''), a.model) };
      case 'models': {
        const c = store.get(String(a.id || ''));
        if (!c) return { error: 'That connection was removed.', code: 'gone' };
        const hit = modelCache.get(c.id);
        if (hit && !a.refresh && Date.now() - hit.at < 10 * 60_000) return hit.result;
        const result = await P.listModels(c, opts);
        if (result.live) modelCache.set(c.id, { at: Date.now(), result });
        return result;
      }
      case 'test': {
        const g = gateFor('own');
        if (g) return { ok: false, error: g, code: 'plus' };
        // (A connection being set up is tested before it's saved: its fields, with the saved key when none is typed.)
        const saved = a.id ? store.get(String(a.id)) : null;
        const provider = saved?.provider || String(a.provider || '');
        if (!P.PROVIDERS[provider]) return { ok: false, error: 'Choose which AI this is.' };
        const conn = { ...(saved || {}), provider, ...(a.baseUrl !== undefined ? { baseUrl: String(a.baseUrl || '') } : {}), ...(a.key ? { key: String(a.key).trim() } : {}), ...(a.model !== undefined ? { model: String(a.model || '') } : {}), ...(a.org !== undefined ? { org: a.org } : {}), ...(a.project !== undefined ? { project: a.project } : {}), ...(a.timeout ? { timeout: a.timeout } : {}) };
        if (P.PROVIDERS[provider].key === 'yes' && !conn.key) return { ok: false, error: `Paste your ${P.PROVIDERS[provider].label} API key first.`, code: 'key' };
        try {
          conn.baseUrl = conn.baseUrl ? P.cleanBase(provider, conn.baseUrl) : '';
        } catch (e) {
          return { ok: false, error: e.message, code: 'address' };
        }
        return await P.testConnection(conn, opts);
      }
      case 'complete': {
        const g = gateFor('own');
        if (g) return { error: g, code: 'plus' };
        const ref = parseModelId(a.model);
        if (!ref) return { error: 'That isn’t one of your own AI models.', code: 'model' };
        const c = store.resolve(ref.conn, ref.model);
        if (!c) return { error: goneText(ref.conn), code: 'gone' };
        const ctl = new AbortController();
        const id = String(a.id || '');
        if (id) running.set(id, ctl);
        try {
          const began = Date.now();
          const r = await P.complete(c, { model: ref.model, system: a.system, prompt: a.prompt, schema: a.schema, maxTokens: a.maxTokens, effort: a.effort }, { ...opts, signal: ctl.signal });
          // (2026-12-14: kept for the per-call report under the caller's feature name, counts only. `opts.record` is
          // Kea's own usage tally; a test's store has none.)
          try {
            opts.record?.({ route: 'api', kind: 'other', feature: typeof a.feature === 'string' ? a.feature : 'own:complete', conv: typeof a.conv === 'string' ? a.conv : undefined, model: String(ref.model).replace(/[^A-Za-z0-9.-]+/g, '-'), input: r.usage?.input, output: r.usage?.output, ms: Date.now() - began, stop: 'end_turn', effort: a.effort });
          } catch {}
          return { ...r, provider: c.provider, connection: c.name };
        } catch (e) {
          if (ctl.signal.aborted) return { error: '', stopped: true };
          return { error: P.scrub(e.message, c.key), code: e.code || null };
        } finally {
          if (id) running.delete(id);
        }
      }
      case 'stop':
        running.get(String(a.id || ''))?.abort();
        return { ok: true };
      case 'gate':
        return { allowed: ownAiAllowed(), claudePlan: claudePlanAllowed(), plusText: KEA_PLUS_TEXT };
      default:
        return { error: 'Unknown request.' };
    }
  } catch (e) {
    return { error: String(e?.message || e), code: e?.code || null };
  }
}

/**
 * One turn of a conversation with tools on one of the person's own connections (Kea 0.147): the AI step in Kea's
 * editors, the Web agent, any step whose "Which AI" is one of their own models. `req` is assistant:send's request in
 * Anthropic's shape with `model` "own:<connection or provider>:<model>". `emit` passes streamed text on. Resolves the
 * answer in the same shape ({ content, stop_reason, usage, model }) or { error, code } in plain words (never the key).
 */
async function chatTurn(req, { store, fetch: f = globalThis.fetch, emit, signal, sleep } = {}) {
  // (An engine that is a program on this PC, "own:@codex:…": one run through the adapter, engineChat.cjs. It is the
  // person's own program and sign-in, offered to everyone like the engine itself: no Kea Plus check.)
  if (require('./engineChat.cjs').parse(req?.model)) return require('./engineChat.cjs').chat(req, { emit, signal });
  const g = gateFor('own');
  if (g) return { error: g, code: 'plus' };
  const ref = parseModelId(req?.model);
  if (!ref) return { error: 'That isn’t one of your own AI models.', code: 'model' };
  let c;
  try {
    c = store.resolve(ref.conn, ref.model);
  } catch (e) {
    return { error: String(e?.message || e), code: 'store' };
  }
  if (!c) return { error: goneText(ref.conn), code: 'gone' };
  try {
    const r = await P.chat(c, { model: ref.model, system: req.system, messages: req.messages, tools: req.tools, maxTokens: req.maxTokens, effort: req.effort }, { fetch: f, emit, signal, sleep, onRetry: (x) => emit?.({ type: 'retry', ...x }) });
    return { ...r, model: `own:${c.id}:${ref.model}`, provider: c.provider, connection: c.name };
  } catch (e) {
    if (signal?.aborted || e.code === 'stopped') return { error: '', stopped: true };
    return { error: P.scrub(e.message, c.key), code: e.code || null };
  }
}

// ---------- Kea's own store (the main process) ----------
let store = null;
/** The Connections store (credentials.cjs), by name, for connections made from a key pasted there. */
const credsOf = () => {
  const C = () => require('../connect/credentials.cjs');
  const find = (name) => C().list().find((c) => c.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;
  return {
    secret(name) {
      const c = find(name);
      const v = c ? C().secretOf(c.id) : null;
      return typeof v === 'string' ? v : null;
    },
    replace(name, key) {
      const c = find(name);
      if (!c) throw new Error(`The connection “${name}” isn’t in Settings → Connections any more.`);
      C().set({ id: c.id, name: c.name, kind: c.kind, secret: key, allowedHosts: c.allowedHosts, headerName: c.headerName, paramName: c.paramName });
    },
    all() {
      return C()
        .list()
        .filter((c) => !['oauth', 'address', 'basic'].includes(c.kind))
        .map((c) => ({ name: c.name, secret: C().secretOf(c.id) }));
    }
  };
};
function main() {
  if (!store) {
    const { app, safeStorage } = require('electron');
    const creds = credsOf();
    store = makeStore({ file: () => path.join(app.getPath('userData'), 'ai-connections.bin'), safe: safeStorage, creds });
    // (Once per start, cheap: connections that copied a key before 0.153 now name its Connection.)
    try {
      store.linkCopies(creds.all());
    } catch {}
    try {
      adoptClaudeKey(store, path.join(app.getPath('userData'), 'assistant-key.bin'), safeStorage);
    } catch {}
  }
  return store;
}

/**
 * The Claude API key Kea kept by itself before the one engine choice (the rebuild's Stage 3: "your own Claude API
 * key", assistant-key.bin) becomes a connection under Your own AI, once: "Claude API key", unless a Claude connection
 * with that key is there already. The old file is removed only after the connection is saved; when it can't be read
 * or saved (Windows' protection missing) it stays where it is for the next start. → the connection, or null.
 */
function adoptClaudeKey(st, file, safe) {
  if (!fs.existsSync(file)) return null;
  if (!safe || !safe.isEncryptionAvailable()) return null;
  let key = '';
  try {
    key = String(safe.decryptString(fs.readFileSync(file)) || '').trim();
  } catch {
    return null;
  }
  let conn = null;
  if (key && !/\s/.test(key)) {
    const same = st.list().find((x) => x.provider === 'anthropic' && st.get(x.id)?.key === key);
    conn = same || st.save({ provider: 'anthropic', key, name: 'Claude API key' });
  }
  fs.rmSync(file, { force: true });
  return conn;
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'ownai', (_e, name, args) => op(String(name || ''), args, { store: main(), fetch: globalThis.fetch, record: (c) => require('../governor/usageTally.cjs').addCall(c) }));
}

/** One turn on a connection for School's own-AI route (ownRoute.cjs), on Kea's own store. */
const chat = (req, o = {}) => chatTurn(req, { ...o, store: main() });
/** A recognized AI key from Connections, on Kea's own store. */
const adopt = (service, secret, credential) => adoptKey(main(), service, secret, credential);
/** A Connection was removed in Settings → Connections: the AI connections that name it go too. */
const forgetCredential = (name) => {
  try {
    const ids = main().forgetCredential(name);
    for (const id of ids) modelCache.delete(id);
    return ids;
  } catch {
    return [];
  }
};

/** One of the page's requests, from the main process (Kea 0.150: the connection doctor lists each connection's models). */
const call = (name, args) => op(String(name || ''), args, { store: main(), fetch: globalThis.fetch, record: (c) => require('../governor/usageTally.cjs').addCall(c) });
/** The connection an own brain ("own:<ref>:<model>") names on this PC, key included (this process only), or null. */
const connFor = (brain) => {
  const engine = require('./engineChat.cjs').connection(brain);
  if (engine) return engine;
  const r = parseModelId(brain);
  try {
    return r ? main().resolve(r.conn, r.model) : null;
  } catch {
    return null;
  }
};
/** A brain in the PC-independent form (aiRef.cjs), from this PC's connections; anything else as it is. */
const portable = (raw) => {
  try {
    return portableBrain(raw, main().list(), (p) => P.PROVIDERS[p]?.label || '');
  } catch {
    return raw;
  }
};

/** This PC's AI connections as the page sees them (no keys), and one operation on Kea's own store (op above). */
const list = () => main().list();
const run = (name, args) => op(name, args, { store: main(), fetch: globalThis.fetch });

module.exports = { register, list, run, ownAiAllowed, claudePlanAllowed, gateFor, KEA_PLUS_TEXT, parseModelId, chat, adopt, forgetCredential, call, connFor, portable, _test: { adoptClaudeKey, setStore: (st) => (store = st), chatTurn, adoptKey, goneText, makeStore, op, publicOf, setPlanOff: (v) => (planOff = !!v), setGate: () => {} } };
