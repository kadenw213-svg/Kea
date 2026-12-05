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
const KINDS = ['bearer', 'header', 'basic', 'query', 'address'];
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
function makeStore({ file, safe }) {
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
    return readAll().map((c) => ({ id: c.id, name: c.name, kind: c.kind, allowedHosts: c.allowedHosts, ...(c.headerName ? { headerName: c.headerName } : {}), ...(c.paramName ? { paramName: c.paramName } : {}), hint: hint(c.secret, c.kind), updatedAt: c.updatedAt }));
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
    if (!c) throw new Error(`There’s no connection called “${name}” on this PC (Settings → Pipelines → Connections).`);
    if (c.kind === 'address') throw new Error(`“${c.name}” is a secret web address. Only the Post to Slack, Discord or Teams and Send to a webhook steps use it.`);
    if (!hostAllowed(host, c.allowedHosts)) throw new Error(`The connection “${c.name}” is only for ${c.allowedHosts.join(', ')}, so Kea didn’t send it to ${String(host || '').replace(/:\d+$/, '') || 'that address'}.`);
    if (c.kind === 'basic') return { headers: { Authorization: `Basic ${Buffer.from(`${c.secret.user}:${c.secret.password}`).toString('base64')}` }, query: {} };
    if (c.kind === 'header') return { headers: { [c.headerName || 'X-API-Key']: c.secret }, query: {} };
    if (c.kind === 'query') return { headers: {}, query: { [c.paramName || 'key']: c.secret } };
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
    for (const c of all) for (const v of c.kind === 'basic' ? [c.secret.password] : [c.secret]) if (v && v.length >= 4) s = s.split(v).join(hint(v));
    return s;
  }
  /**
   * The raw secret for a web step that applies it itself (electron/pipelines/credAdapter.cjs): a string, or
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
    return c.kind === 'basic' ? `${c.secret.user}:${c.secret.password}` : String(c.secret || '') || null;
  }
  /**
   * A secret web address by its name: { url, host }. Main process only (the steps that post to it: pipelines/outbound.cjs).
   * Throws a plain sentence when there's none of that name or it's another kind of connection.
   */
  function address(name) {
    const c = readAll().find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!c) throw new Error(`There’s no connection called “${name}” on this PC (Settings → Pipelines → Connections).`);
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
    return { value, kind: c.kind, ...(c.headerName ? { headerName: c.headerName } : {}), ...(c.paramName ? { paramName: c.paramName } : {}) };
  }
  return { list, set, remove, use, apply, mask, getCredential, address, connection, available: usable };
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
  const { handleApp } = require('./ipcGuard.cjs');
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
  handleApp(ipcMain, 'credentials:remove', wrap((_e, name) => main().remove(String(name || ''))));
  handleApp(ipcMain, 'credentials:available', () => main().available());
}

module.exports = {
  register,
  list: () => main().list(),
  use: (name, host) => main().use(name, host),
  apply: (name, url, headers) => main().apply(name, url, headers),
  mask: (text) => main().mask(text),
  // (Not over IPC: the web steps' adapter in the main process.)
  getCredential: (name, host) => main().getCredential(name, host),
  address: (name) => main().address(name),
  connection: (name, host) => main().connection(name, host),
  _test: { makeStore, hostAllowed, cleanHosts, oneSite }
};
