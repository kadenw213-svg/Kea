// Pipelines: Connections, the credentials store (Kea 0.133). API keys, tokens and passwords that pipeline steps use to
// call other services (an HTTP step's "Shopify key"). Modelled on google.cjs and mail.cjs, with three stricter rules
// (research 2026-12-04-pipelines-triggers.md §6.4):
//   - Everything is in one file, pipeline-credentials.bin, encrypted with Windows' own protection (safeStorage). When
//     that isn't available, credentials are refused: never kept in plain text.
//   - The page (renderer) can add, replace, list names and remove, but never read a secret back. Only the main process
//     uses one, through use() / apply(), when a step sends a request.
//   - Each credential is limited to the hosts it was made for (allowedHosts), so a changed URL in a pipeline can't send
//     the token anywhere else. A pipeline file names the credential only ("Shopify key"), never holds its value.
//
// For the HTTP fetcher (web blocks, main process):
//   const creds = require('./credentials.cjs');
//   const { url, headers } = creds.apply('Shopify key', 'https://shop.example.com/admin/api/orders.json', { Accept: 'application/json' });
//   // or the parts: creds.use('Shopify key', 'shop.example.com') → { headers: {...}, query: {...} }
// Both throw a plain sentence when the name is unknown, the host isn't allowed, or the store can't be read.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ('address', Kea 0.137: a secret web address, such as a Slack, Discord, Teams or Zapier webhook. The whole address is
// the secret: it's kept here, encrypted, and used only by the steps that post to it, through address() below.)
// ('oauth', Kea 0.138: "Sign in with a service", core/connect/oauth.cjs. Its secret is the sign-in setup and the tokens:
// { setup: { preset, authUrl, tokenUrl, clientId, clientSecret, scopes, ... }, tokens: { accessToken, refreshToken,
// expiresAt, scope } }. It's sent as a bearer token, renewed here when it runs out (fresh()), and limited to its hosts.)
// ('key', Kea 0.152: "Authorization: Key <key>", the way fal.ai and Higgsfield take theirs. Before, their keys were
// saved as Bearer, so a hand-built HTTP step sent "Bearer …" and the service refused it.)
const KINDS = ['bearer', 'key', 'header', 'basic', 'query', 'address', 'oauth'];
/** The sites whose keys go as "Key <key>" (a connection saved for them as Bearer before Kea 0.152 is sent that way). */
const KEY_AUTH_HOSTS = ['queue.fal.run', 'rest.fal.ai', 'fal.run', 'api.higgsfield.ai'];
const kindFor = (c, host) => (c.kind === 'bearer' && KEY_AUTH_HOSTS.includes(String(host || '').toLowerCase().replace(/:\d+$/, '')) ? 'key' : c.kind);
const NAME_MAX = 80;

/** "*.example.com" or "api.example.com" (any port) → a matcher. */
function hostAllowed(host, allowed) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!h) return false;
  return (allowed || []).some((a) => {
    const p = String(a || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/\.$/, '');
    if (!p) return false;
    // (A wildcard saved before Kea refused whole public suffixes, like "*.com", allows nothing now: audit L11.)
    if (p.startsWith('*.')) return oneSite(p.slice(2)) && h.endsWith(p.slice(1)) && h.length > p.length - 1;
    return h === p;
  });
}
/**
 * Whether a host (or the part after "*.") is one site, not a whole public suffix like "com", "co.uk" or "github.io"
 * (audit L11: "*.com" would send the key to every .com site). This PC's own addresses are fine for testing.
 */
function oneSite(host) {
  if (host === 'localhost' || require('net').isIP(host)) return true;
  try {
    return !!require('tldts-experimental').getDomain(host, { allowPrivateDomains: true });
  } catch {
    return host.split('.').length >= 2;
  }
}
/** "https://a.com/x, b.com" → ["a.com", "b.com"] (hosts only, lower case, no duplicates, never a whole public suffix). */
function cleanHosts(list) {
  const arr = Array.isArray(list) ? list : String(list || '').split(/[,\s]+/);
  return [
    ...new Set(
      arr
        .map((a) => String(a || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, ''))
        .filter((a) => /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(a) && oneSite(a.replace(/^\*\./, '')))
    )
  ].slice(0, 20);
}
/** A secret web address, checked: https (http only to this computer, for testing), no user name in it. Returns the URL. */
function checkAddress(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new Error('Paste the whole web address (it starts with https://).');
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('Kea only saves secure (https) web addresses.');
  if (u.username || u.password) throw new Error('That address has a user name or password in it. Paste the address the service gave you.');
  return u;
}
const hint = (secret, kind) => {
  if (kind === 'oauth') return secret?.tokens?.refreshToken || secret?.tokens?.accessToken ? 'signed in' : 'not signed in';
  if (kind === 'address') {
    try {
      const u = new URL(secret);
      return `${u.host}/…${u.href.slice(-4)}`;
    } catch {
      return '****';
    }
  }
  const s = typeof secret === 'string' ? secret : String(secret?.password || '');
  return s.length >= 8 ? `****${s.slice(-4)}` : '****';
};

/**
 * A credentials store on one file. `safe` is Electron's safeStorage (or a stand-in in tests): isEncryptionAvailable,
 * encryptString, decryptString.
 */
function makeStore({ file, safe, refresher = (setup, tokens) => require('./oauth.cjs').refresh(setup, tokens) }) {
  const usable = () => {
    try {
      return !!safe && safe.isEncryptionAvailable();
    } catch {
      return false;
    }
  };
  const refuse = () => {
    throw new Error('Windows’ protection for saved passwords isn’t available on this PC, so Kea won’t save connections here.');
  };
  function readAll() {
    if (!fs.existsSync(file())) return [];
    if (!usable()) refuse();
    try {
      const list = JSON.parse(safe.decryptString(fs.readFileSync(file())));
      return Array.isArray(list) ? list : [];
    } catch {
      throw new Error('Kea couldn’t read the saved connections on this PC (the file is damaged or from another Windows account).');
    }
  }
  function writeAll(list) {
    if (!usable()) refuse();
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safe.encryptString(JSON.stringify(list)));
    fs.renameSync(tmp, file());
  }
  /** Names and settings only: never a secret (the last 4 characters as a hint). */
  function list() {
    return readAll().map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      allowedHosts: c.allowedHosts,
      ...(c.headerName ? { headerName: c.headerName } : {}),
      ...(c.paramName ? { paramName: c.paramName } : {}),
      ...(c.kind === 'oauth' ? { oauth: { preset: c.secret?.setup?.preset || 'custom', scopes: c.secret?.setup?.scopes || '', builtIn: !!c.secret?.setup?.builtIn, authUrl: c.secret?.setup?.authUrl || '', tokenUrl: c.secret?.setup?.tokenUrl || '', clientId: c.secret?.setup?.builtIn ? '' : c.secret?.setup?.clientId || '', expiresAt: c.secret?.tokens?.expiresAt || 0, signInAgain: !!c.signInAgain } } : {}),
      hint: hint(c.secret, c.kind),
      updatedAt: c.updatedAt
    }));
  }
  /**
   * Add a credential, or change one (found by `id`, else by name). The secret may be left out when changing it, to
   * keep the old one. Returns the listed shape (no secret).
   */
  function set(input = {}) {
    const name = String(input.name || '').trim().slice(0, NAME_MAX);
    if (!name) throw new Error('Give the connection a name (for example “Shopify key”).');
    const kind = KINDS.includes(input.kind) ? input.kind : 'bearer';
    // (A secret web address is only ever sent to itself: its own host is the one allowed.)
    let address = null;
    if (kind === 'address' && typeof input.secret === 'string' && input.secret.trim()) address = checkAddress(input.secret);
    const allowedHosts = kind === 'address' ? (address ? [address.hostname.toLowerCase()] : null) : cleanHosts(input.allowedHosts);
    if (allowedHosts && !allowedHosts.length) throw new Error('Say which website it’s for (for example api.example.com or *.example.com, not a whole ending like *.com), so it’s never sent anywhere else.');
    const all = readAll();
    // (A change names the connection by id; a new one can't take a name that's in use.)
    const old = input.id ? all.find((c) => c.id === input.id) : null;
    if (input.id && !old) throw new Error('That connection isn’t on this PC any more.');
    if (all.some((c) => c !== old && c.name.toLowerCase() === name.toLowerCase())) throw new Error(`There’s already a connection called “${name}”.`);
    // (A sign-in connection is made by signing in (saveOAuth); here only its name and hosts change.)
    if (kind === 'oauth') {
      if (!old || old.kind !== 'oauth') throw new Error('Add a “Sign in with a service” connection with its Sign in button.');
      const entry = { ...old, name, allowedHosts: allowedHosts || old.allowedHosts, updatedAt: Date.now() };
      writeAll([...all.filter((c) => c !== old), entry]);
      return list().find((c) => c.id === entry.id);
    }
    let secret = input.secret;
    if (kind === 'basic') secret = secret && typeof secret === 'object' ? { user: String(secret.user || ''), password: String(secret.password || '') } : null;
    else if (kind === 'address') secret = address ? address.href : null;
    else secret = typeof secret === 'string' ? secret.trim() : null;
    const empty = !secret || (kind === 'basic' ? !secret.user && !secret.password : !secret);
    if (empty) {
      if (!old || old.kind !== kind) throw new Error(kind === 'basic' ? 'Type the user name and password.' : kind === 'address' ? 'Paste the web address the service gave you.' : 'Paste the key or token.');
      secret = old.secret;
    }
    const headerName = kind === 'header' ? String(input.headerName || old?.headerName || 'X-API-Key').trim().replace(/[^\w-]/g, '').slice(0, 60) || 'X-API-Key' : undefined;
    const paramName = kind === 'query' ? String(input.paramName || old?.paramName || 'key').trim().replace(/[^\w.-]/g, '').slice(0, 60) || 'key' : undefined;
    const entry = { id: old?.id || crypto.randomBytes(8).toString('hex'), name, kind, secret, allowedHosts: allowedHosts || old.allowedHosts, ...(headerName ? { headerName } : {}), ...(paramName ? { paramName } : {}), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() };
    writeAll([...all.filter((c) => c !== old), entry]);
    return list().find((c) => c.id === entry.id);
  }
  function remove(nameOrId) {
    const all = readAll();
    const k = String(nameOrId || '').toLowerCase();
    const left = all.filter((c) => c.id !== nameOrId && c.name.toLowerCase() !== k);
    if (left.length === all.length) return false;
    writeAll(left);
    return true;
  }
  /**
   * What to add to a request to `host` with this credential: { headers, query }. Main process only (never over IPC).
   * Throws when it's unknown or the host isn't one it was made for.
   */
  function use(name, host) {
    const c = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!c) throw new Error(`There’s no connection called “${name}” on this PC (Settings → Connections).`);
    if (c.kind === 'address') throw new Error(`“${c.name}” is a secret web address. Only the Post to Slack, Discord or Teams and Send to a webhook steps use it.`);
    if (!hostAllowed(host, c.allowedHosts)) throw new Error(`The connection “${c.name}” is only for ${c.allowedHosts.join(', ')}, so Kea didn’t send it to ${String(host || '').replace(/:\d+$/, '') || 'that address'}.`);
    if (c.kind === 'oauth') return { headers: { Authorization: `Bearer ${c.secret?.tokens?.accessToken || ''}` }, query: {} };
    if (c.kind === 'basic') return { headers: { Authorization: `Basic ${Buffer.from(`${c.secret.user}:${c.secret.password}`).toString('base64')}` }, query: {} };
    if (c.kind === 'header') return { headers: { [c.headerName || 'X-API-Key']: c.secret }, query: {} };
    if (c.kind === 'query') return { headers: {}, query: { [c.paramName || 'key']: c.secret } };
    if (kindFor(c, host) === 'key') return { headers: { Authorization: `Key ${c.secret}` }, query: {} };
    return { headers: { Authorization: `Bearer ${c.secret}` }, query: {} };
  }
  /** use() for a whole URL: returns { url (with any key added to the query), headers (the given ones plus its own) }. */
  function apply(name, url, headers = {}) {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('Kea only sends a connection’s key over a secure (https) address.');
    const add = use(name, u.host);
    for (const [k, v] of Object.entries(add.query)) u.searchParams.set(k, v);
    return { url: u.toString(), headers: { ...headers, ...add.headers } };
  }
  /** Replace any secret in a piece of text (an error message, a log line) with ****last4. */
  function mask(text) {
    let s = String(text ?? '');
    let all = [];
    try {
      all = readAll();
    } catch {}
    for (const c of all) for (const v of secretsOf(c)) if (v && v.length >= 4) s = s.split(v).join(v.length >= 8 ? `****${v.slice(-4)}` : '****');
    return s;
  }
  /**
   * The raw secret for a web step that applies it itself (electron/core/connect/credAdapter.cjs): a string, or
   * "user:password" for a basic sign-in. Only for a host the connection is allowed for; null otherwise. Main process only.
   */
  function getCredential(name, host) {
    try {
      use(name, host); // (throws when unknown or not allowed for this host)
    } catch {
      return null;
    }
    const c = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!c || c.kind === 'address') return null;
    if (c.kind === 'oauth') return String(c.secret?.tokens?.accessToken || '') || null;
    return c.kind === 'basic' ? `${c.secret.user}:${c.secret.password}` : String(c.secret || '') || null;
  }
  /**
   * A secret web address by its name: { url, host }. Main process only (the steps that post to it: core/connect/outbound.cjs).
   * Throws a plain sentence when there's none of that name or it's another kind of connection.
   */
  function address(name) {
    const c = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!c) throw new Error(`There’s no connection called “${name}” on this PC (Settings → Connections).`);
    if (c.kind !== 'address') throw new Error(`“${c.name}” isn’t a secret web address. Add the webhook address as a connection of the kind “Secret web address”.`);
    const u = checkAddress(c.secret);
    return { url: u.href, host: u.host };
  }
  /**
   * getCredential() with how the connection itself says its key is sent (audit H1: the Connection decides, not the
   * step): { value, kind, headerName?, paramName? }, or null. Main process only.
   */
  function connection(name, host) {
    const value = getCredential(name, host);
    if (!value) return null;
    const c = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    return { value, kind: c.kind === 'oauth' ? 'bearer' : kindFor(c, host), ...(c.headerName ? { headerName: c.headerName } : {}), ...(c.paramName ? { paramName: c.paramName } : {}) };
  }
  // ---------- Sign in with a service (oauth) ----------
  /**
   * Save a sign-in: a new connection, or new tokens for one (found by id, else by name). `setup` is oauth.cjs setupOf()'s
   * shape; `tokens` its signIn()'s. Returns the listed shape.
   */
  function saveOAuth({ id, name, allowedHosts, setup, tokens } = {}) {
    const nm = String(name || '').trim().slice(0, NAME_MAX);
    if (!nm) throw new Error('Give the connection a name (for example “Work Outlook”).');
    if (!setup || !tokens?.accessToken) throw new Error('The sign-in didn’t give Kea a token.');
    const hosts = cleanHosts(allowedHosts);
    if (!hosts.length) throw new Error('Say which website it’s for (for example graph.microsoft.com), so the sign-in is never sent anywhere else.');
    const all = readAll();
    const old = id ? all.find((c) => c.id === id) : all.find((c) => c.name.toLowerCase() === nm.toLowerCase() && c.kind === 'oauth');
    if (id && !old) throw new Error('That connection isn’t on this PC any more.');
    if (all.some((c) => c !== old && c.name.toLowerCase() === nm.toLowerCase())) throw new Error(`There’s already a connection called “${nm}”.`);
    const entry = { id: old?.id || crypto.randomBytes(8).toString('hex'), name: nm, kind: 'oauth', secret: { setup, tokens }, allowedHosts: hosts, createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() };
    writeAll([...all.filter((c) => c !== old), entry]);
    return list().find((c) => c.id === entry.id);
  }
  /** A sign-in connection's setup (with its secret), to sign in again. Main process only. */
  function oauthSetup(nameOrId) {
    const k = String(nameOrId || '').toLowerCase();
    const c = readAll().find((x) => x.kind === 'oauth' && (x.id === nameOrId || x.name.toLowerCase() === k));
    return c ? { id: c.id, name: c.name, allowedHosts: c.allowedHosts, setup: c.secret?.setup } : null;
  }
  const renewing = new Map();
  /**
   * connection(), with a sign-in renewed first when its access token runs out within a minute: { value, kind, ... } or
   * null when there's no such connection for this host. A renewal the service refuses throws in plain words (and the
   * connection is marked "sign in again" in the list). Main process only.
   */
  async function fresh(name, host, { force = false } = {}) {
    const c0 = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!c0 || c0.kind !== 'oauth') return connection(name, host);
    if (!hostAllowed(host, c0.allowedHosts)) return null;
    const t = c0.secret?.tokens || {};
    // (Kea 0.150: `force` renews even a token that hasn't run out by its clock: the service refused it (401), so it
    // ended early. Only when there's a refresh token; otherwise the old token is given back and the caller says so.)
    if (force && !t.refreshToken) return { value: t.accessToken || '', kind: 'bearer' };
    if (!force && t.accessToken && (!t.expiresAt || t.expiresAt - 60e3 > Date.now())) return { value: t.accessToken, kind: 'bearer' };
    if (!renewing.has(c0.id))
      renewing.set(
        c0.id,
        (async () => {
          try {
            const tokens = await refresher(c0.secret.setup, t);
            const all = readAll();
            const c = all.find((x) => x.id === c0.id);
            if (c) {
              c.secret = { ...c.secret, tokens };
              delete c.signInAgain;
              writeAll(all);
            }
            return tokens;
          } catch (e) {
            if (e?.signInAgain) {
              const all = readAll();
              const c = all.find((x) => x.id === c0.id);
              if (c) (c.signInAgain = true), writeAll(all);
            }
            throw Object.assign(new Error(`“${c0.name}”: ${e?.message || e}`), { oauth: true });
          } finally {
            renewing.delete(c0.id);
          }
        })()
      );
    const tokens = await renewing.get(c0.id);
    return { value: tokens.accessToken, kind: 'bearer' };
  }
  /**
   * Paste a key, Kea does the rest (Kea 0.143, core/connect/keyServices.cjs): find the service from the key's shape (or
   * the one the person picked), check it with the service's free call, and save it under the name steps look for
   * ("ElevenLabs key"), limited to that service's hosts. A key the service refuses is not saved. A connection of that
   * name already here is replaced (the same service, a new key); a chat webhook gets a free name ("Slack channel 2").
   * input: { secret, service?, name?, check? (default true) }. Resolves { credential, service, checked, note }.
   */
  async function quickAdd(input = {}, { checkKey = require('./keyServices.cjs').check } = {}) {
    const ks = require('./keyServices.cjs');
    const secret = String(input.secret || '').trim();
    if (!secret) throw new Error('Paste the key first.');
    let svc = input.service ? ks.byId(String(input.service)) : null;
    if (!svc) {
      const r = ks.recognize(secret);
      if (r.kind === 'mcp') throw Object.assign(new Error('That’s an MCP server’s address. Add it under “Tools from an MCP server”.'), { mcp: true });
      const sure = r.candidates.filter((c) => c.sure);
      if (sure.length !== 1) throw Object.assign(new Error(r.candidates.length ? 'Which service is this key for? Pick it from the list.' : 'Kea doesn’t recognize this key. Pick the service it’s for.'), { pick: r.candidates.map((c) => c.id) });
      svc = ks.byId(sure[0].id);
    }
    if (svc.kind === 'address') {
      const all = readAll();
      let name = String(input.name || '').trim() || svc.connName;
      if (!input.name) for (let i = 2; all.some((c) => c.name.toLowerCase() === name.toLowerCase()); i++) name = `${svc.connName} ${i}`;
      // (Kea 0.150: a new address for one already saved under that name replaces it: the doctor's "Paste a new key".)
      const same = input.name ? all.find((c) => c.name.toLowerCase() === name.toLowerCase() && c.kind === 'address') : null;
      const credential = set({ ...(same ? { id: same.id } : {}), name, kind: 'address', secret });
      return { credential, service: svc.id, checked: false, note: `Saved as “${credential.name}”. Kea doesn’t test it, since that would post a message.` };
    }
    let checked = false;
    let note = '';
    if (input.check !== false) {
      const r = await checkKey(svc.id, secret);
      if (r.rejected) throw new Error(r.words);
      checked = !!r.ok;
      if (!r.ok) note = r.words;
    }
    const name = String(input.name || '').trim() || svc.connName;
    const old = readAll().find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (old && old.kind === 'oauth') throw new Error(`There’s already a sign-in connection called “${name}”. Give this key another name.`);
    const credential = set({ ...(old ? { id: old.id } : {}), name, kind: svc.kind, secret, allowedHosts: svc.hosts, ...(svc.headerName ? { headerName: svc.headerName } : {}) });
    return { credential, service: svc.id, checked, note: note || (checked ? `${svc.name} accepted the key.` : '') };
  }
  /**
   * A key for a service Kea has no entry for (Kea 0.150, "Connect in place" on an HTTP step or a saved API): saved under
   * the name the step names, for the one site the step calls, sent the way the step says. A key that has the shape of a
   * service Kea knows is saved for that service instead (its own hosts and check), so it can't be pointed elsewhere.
   * input: { name, secret, host, kind ('bearer' | 'header' | 'query' | 'basic'), headerName?, paramName? }.
   */
  async function addForSite(input = {}, deps = {}) {
    const ks = require('./keyServices.cjs');
    const secret = String(input.secret || '').trim();
    const name = String(input.name || '').trim();
    if (!secret) throw new Error('Paste the key first.');
    if (!name) throw new Error('Give the connection a name.');
    const r = ks.recognize(secret);
    const sure = r.candidates.filter((c) => c.sure);
    if (sure.length === 1 && ks.byId(sure[0].id).kind !== 'address') {
      const svc = ks.byId(sure[0].id);
      const host = String(input.host || '').toLowerCase();
      if (!host || hostAllowed(host, svc.hosts)) return quickAdd({ secret, service: svc.id, name }, deps);
      // (Kea 0.167.1, audit: a key Kea recognises is only ever sent to its own service, whatever site was asked for.)
      throw new Error(`This looks like a ${svc.name} key. Kea only sends it to ${svc.name} (${svc.hosts.slice(0, 2).join(', ')}), not to ${host}.`);
    }
    const host = cleanHosts([input.host])[0];
    if (!host) throw new Error('Type the step’s address first, so Kea knows which site the key is for.');
    const kind = ['bearer', 'key', 'header', 'query', 'basic'].includes(input.kind) ? input.kind : 'bearer';
    const old = readAll().find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (old && old.kind === 'oauth') throw new Error(`There’s already a sign-in connection called “${name}”. Give this key another name.`);
    const value = kind === 'basic' ? { user: secret.split(':')[0], password: secret.split(':').slice(1).join(':') } : secret;
    const credential = set({ ...(old ? { id: old.id } : {}), name, kind, secret: value, allowedHosts: [host], ...(input.headerName ? { headerName: input.headerName } : {}), ...(input.paramName ? { paramName: input.paramName } : {}) });
    return { credential, service: '', checked: false, note: `Saved for ${host} only. Kea checks it the first time the step runs.` };
  }
  /** A connection's secret for the doctor's checks (main process only, never over IPC). */
  function secretOf(id) {
    const c = readAll().find((x) => x.id === id);
    return c ? c.secret : null;
  }
  return { list, set, remove, use, apply, mask, getCredential, address, connection, saveOAuth, oauthSetup, fresh, quickAdd, addForSite, secretOf, available: usable };
}
/** Every secret value a connection holds (for masking). */
function secretsOf(c) {
  if (c.kind === 'basic') return [c.secret?.password];
  if (c.kind === 'oauth') return [c.secret?.tokens?.accessToken, c.secret?.tokens?.refreshToken, c.secret?.setup?.clientSecret];
  return [c.secret];
}

// ---------- Kea's own store (the main process) ----------
let store = null;
function main() {
  if (!store) {
    const { app, safeStorage } = require('electron');
    store = makeStore({ file: () => path.join(app.getPath('userData'), 'pipeline-credentials.bin'), safe: safeStorage });
  }
  return store;
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const wrap = (fn) => async (...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  // (Write-only from the page: there is no handler that returns a secret.)
  handleApp(ipcMain, 'credentials:list', wrap(() => main().list()));
  handleApp(ipcMain, 'credentials:set', wrap((_e, input) => main().set(input && typeof input === 'object' ? input : {})));
  handleApp(
    ipcMain,
    'credentials:remove',
    wrap((_e, name) => {
      // (Audit 2026-12-11 H4: the Name is looked up first, so an id removes the AI connections made from it too.)
      const c = main().list().find((x) => x.id === name || x.name.toLowerCase() === String(name || '').trim().toLowerCase());
      const removed = main().remove(String(name || ''));
      if (removed && c) require('../engine/ownAi.cjs').forgetCredential(c.name);
      return removed;
    })
  );
  // (Kea 0.143, paste any key: what a pasted text is, the services list, and check-and-save. The key comes in and only
  // plain words go back. A refused key's error carries `pick` when Kea needs the person to say which service it is.)
  const ks = () => require('./keyServices.cjs');
  handleApp(ipcMain, 'credentials:services', wrap(() => ks().publicList()));
  handleApp(ipcMain, 'credentials:recognize', wrap((_e, text) => ks().recognize(String(text || '').slice(0, 4000))));
  // (An MCP server by its address: its tools, signing in through the browser when the server asks. core/connect/mcpAuth.cjs.)
  handleApp(ipcMain, 'credentials:mcp-known', wrap(() => require('./mcpAuth.cjs').KNOWN_SERVERS));
  handleApp(ipcMain, 'credentials:mcp-connect', async (_e, input) => {
    try {
      const a = input && typeof input === 'object' ? input : {};
      // (When the server asks for a sign-in, its page opens in a Kea window that Kea looks after: connectFlow.cjs.)
      const value = await signedIn(String(a.name || '').trim() || hostLabel(a.url), (open) => mcpConnect(a, open));
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: main().mask(String(e?.message || e)), ...(e?.needsKey ? { needsKey: true } : {}) };
    }
  });
  handleApp(ipcMain, 'credentials:quick-add', async (_e, input) => {
    try {
      const value = await main().quickAdd(input && typeof input === 'object' ? input : {});
      // (Kea 0.147: a recognized AI provider's key also becomes one of "Your own AI" connections, so every AI step's
      // "Which AI" offers its models at once: ownAi.cjs adoptKey.)
      try {
        const own = require('../engine/ownAi.cjs').adopt(value.service, String(input?.secret || ''), value.credential?.name || '');
        if (own.note) value.note = [value.note, own.note].filter(Boolean).join(' ');
        if (own.added) value.ownAi = { id: own.connection.id, name: own.connection.name };
      } catch {}
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: main().mask(String(e?.message || e)), ...(e?.pick ? { pick: e.pick } : {}), ...(e?.mcp ? { mcp: true } : {}) };
    }
  });
  // (Kea 0.150: a key for a site Kea has no entry for, saved from "Connect" right in a step: only for that site.)
  handleApp(ipcMain, 'credentials:add-for-site', async (_e, input) => {
    try {
      return { ok: true, value: await main().addForSite(input && typeof input === 'object' ? input : {}) };
    } catch (e) {
      return { ok: false, error: main().mask(String(e?.message || e)) };
    }
  });
  // (Kea 0.150: the MCP servers and saved APIs, kept in the profile folder instead of the window's storage.)
  const cs = () => require('./connStore.cjs');
  handleApp(ipcMain, 'credentials:store-get', wrap((_e, kind) => cs().get(String(kind || ''))));
  handleApp(ipcMain, 'credentials:store-put', wrap((_e, kind, list) => cs().put(String(kind || ''), list)));
  // (Kea 0.150: the connection doctor tests every saved connection; only names and words come back.)
  handleApp(ipcMain, 'credentials:doctor', wrap(async (_e, only) => {
    const ks = require('./keyServices.cjs');
    let ownAi = null;
    try {
      ownAi = require('../engine/ownAi.cjs').call;
    } catch {}
    return require('./doctor.cjs').runDoctor({
      store: main(),
      keyServices: ks,
      presets: require('./oauth.cjs').PRESETS,
      request: require('./net.cjs').request,
      mcpServers: cs().get('mcpServers').list,
      listTools: (a) => require('./mcpClient.cjs').listTools(a),
      ownAi,
      checkBase: ks.checkBase(),
      ...(only && typeof only === 'object' ? { only: { name: String(only.name || '').slice(0, 200), url: String(only.url || '').slice(0, 2000) } } : {})
    });
  }));
  // (Sign in with a service: the presets, and signing in, which opens the browser and saves the tokens here.)
  const oauthClients = () => require('../account/oauthClients.cjs').clients();
  // (2026-12-11: YouTube signs in with Kea's own Google "Desktop app" client, with its non-confidential secret.)
  const builtInId = (which) => {
    if (which === 'microsoft') return oauthClients().microsoft.id;
    if (which === 'google') {
      const g = oauthClients().google;
      return g.id ? { id: g.id, secret: g.secret || '' } : '';
    }
    return '';
  };
  handleApp(ipcMain, 'credentials:oauth-presets', wrap(() => require('./oauth.cjs').presetList((w) => !!builtInId(w))));
  handleApp(ipcMain, 'credentials:oauth-connect', wrap(async (_e, input) => {
    // (A build without the Google client asks the Kea account server for it first: oauthClients.ensure().)
    await require('../account/oauthClients.cjs').ensure().catch(() => {});
    const a = input && typeof input === 'object' ? input : {};
    const label = String(a.name || '').trim() || (require('./oauth.cjs').PRESETS[a.preset] || {}).label || 'the service';
    return signedIn(label.replace(/ \(.*\)$/, ''), (open) => connectOAuth(a, builtInId, open));
  }));
}
const hostLabel = (u) => {
  try {
    return new URL(String(u)).hostname.replace(/^(mcp|api)\./, '');
  } catch {
    return 'the server';
  }
};
/** How a sign-in's page is opened. Kea's own checks (a development copy, KEA_FAKE_OAUTH_OPEN=1) visit it themselves. */
const fakeOpen = () => {
  const { app } = require('electron');
  return !app.isPackaged && process.env.KEA_FAKE_OAUTH_OPEN === '1' ? (u) => fetch(u, { redirect: 'follow' }).then((r) => r.text()) : null;
};
/** Run a sign-in with its page in a Kea window Kea looks after (connectFlow.cjs), closed when it ends. */
const signedIn = (label, fn) => (fakeOpen() ? fn(fakeOpen()) : require('./connectFlow.cjs').withSignIn(label, () => {}, fn));
/** An MCP server by its address: its tools, signing in through `open` when the server asks (mcpAuth.cjs). */
function mcpConnect(input, open) {
  const oauth = require('./oauth.cjs');
  const mcpAuth = require('./mcpAuth.cjs');
  return mcpAuth.connect(input && typeof input === 'object' ? input : {}, {
    listTools: (a) => require('./mcpClient.cjs').listTools(a),
    auth: mcpAuth.makeAuth({ request: require('./net.cjs').request }),
    signIn: (setup, o) => oauth.signIn(setup, { ...o, open: fakeOpen() || open }),
    store: main()
  });
}

/**
 * Sign in and save (Settings → Connections → Service for pipelines → Sign in with a service). `input`: { id?, name, preset,
 * clientId?, clientSecret?, authUrl?, tokenUrl?, scopes?, allowedHosts? }. With `id` and nothing else changed, it
 * signs in again with the saved setup.
 */
async function connectOAuth(input, builtInId, open) {
  const oauth = require('./oauth.cjs');
  const old = input.id ? main().oauthSetup(input.id) : null;
  const setup = old && !input.preset ? old.setup : oauth.setupOf({ ...(old?.setup || {}), ...input, clientSecret: input.clientSecret || (old?.setup?.clientSecret ?? '') }, builtInId);
  const preset = oauth.PRESETS[setup.preset] || {};
  const hosts = cleanHosts(input.allowedHosts && String(input.allowedHosts).trim() ? input.allowedHosts : old?.allowedHosts || preset.hosts || []);
  // (`open`: the sign-in's page in a Kea window, connectFlow.cjs. Kea's own checks visit the address themselves, for
  // a fake provider on this PC that answers straight away.)
  const tokens = await oauth.signIn(setup, { open: fakeOpen() || open || ((u) => require('electron').shell.openExternal(u)) });
  return main().saveOAuth({ id: old?.id, name: input.name || old?.name, allowedHosts: hosts, setup, tokens });
}

module.exports = {
  register,
  list: () => main().list(),
  use: (name, host) => main().use(name, host),
  apply: (name, url, headers) => main().apply(name, url, headers),
  mask: (text) => main().mask(text),
  // (Not over IPC: the web steps' adapter in the main process.)
  getCredential: (name, host) => main().getCredential(name, host),
  // (Your own AI, audit 2026-12-11 H4: an AI connection names a Connection and uses its key, main process only.)
  secretOf: (id) => main().secretOf(id),
  set: (input) => main().set(input),
  address: (name) => main().address(name),
  connection: (name, host) => main().connection(name, host),
  fresh: (name, host) => main().fresh(name, host),
  // (The connect flow, main process only: connectFlow.cjs, connectAgent.cjs.)
  quickAdd: (input) => main().quickAdd(input),
  addForSite: (input) => main().addForSite(input),
  connectOAuth,
  mcpConnect,
  _test: { makeStore, hostAllowed, cleanHosts, oneSite, main }
};
