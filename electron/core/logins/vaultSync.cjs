// The password store between the person's PCs (vault.cjs), through the Kea account, end to end encrypted.
//
// - What the Kea account server keeps is one small file in the person's Kea storage, "passwords/store.bin": the whole
//   list encrypted on this PC (AES-256-GCM). The server stores and hands back those bytes and nothing else. It never
//   gets the key, the code the key is made from, a site, a user name or a password.
// - The key is made on the PC, from a sync code (scrypt). A Kea account signs in with Google or Microsoft and has no
//   password of its own, so there is nothing the server doesn't already know to make a key from: the first PC makes
//   the code, and the person types it once on each other PC (Settings → AI & tools → Advanced). Until then that PC
//   keeps its own store and sends nothing.
// - Two PCs agree by merging (vault.cjs merge): the line that changed last wins, a removal included. A write uses the
//   file's version (If-Match), so two PCs writing at once never overwrite each other: the second merges and tries again.
// - Payment cards (cards.cjs) are lines of the same list, so they travel sealed in the same file. A Kea from before
//   cards leaves them out of what it writes; this one's next pass puts them back from its own store.
// - It uses the file routes every Kea account server has had since KeaC 0.3, outside "kea/", so the file sync
//   (account/hubsync.cjs) never touches it and no server change is needed.
//
// The parts up to createSync have no Electron in them: the tests use them as they are.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REMOTE = 'passwords/store.bin';
const AAD = Buffer.from('kea-passwords-v1');
// (No look-alike characters: the person types it on another PC.)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

/** A new sync code: six groups of four ("K7QF-2MXD-…"), 120 bits from the system's random source. */
function newCode() {
  const out = [];
  for (let i = 0; i < 24; i++) out.push(ALPHABET[crypto.randomInt(ALPHABET.length)]);
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}
/** A code as typed: spaces, dashes and case don't matter. '' when it isn't one (24 characters of the code's alphabet). */
function cleanCode(code) {
  const c = String(code || '').toUpperCase().replace(/[\s-]/g, '');
  return c.length === 24 && [...c].every((ch) => ALPHABET.includes(ch)) ? c : '';
}
/** The key for a code and a salt (both stay on the PC; the salt alone travels, with the file). */
const keyFrom = (code, salt) => crypto.scryptSync(cleanCode(code), salt, 32, SCRYPT);

/** The list as the bytes the server keeps. */
function seal(list, key, salt) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(Buffer.from(JSON.stringify(list), 'utf8')), c.final()]);
  return Buffer.from(JSON.stringify({ kea: 'passwords', v: 1, salt: salt.toString('base64'), nonce: nonce.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }), 'utf8');
}
/** What a stored file says without the key: its salt. null when it isn't one of these files. */
function envelope(buf) {
  try {
    const e = JSON.parse(Buffer.from(buf).toString('utf8'));
    if (e && e.kea === 'passwords' && e.v === 1 && e.salt && e.nonce && e.tag && e.data) return e;
  } catch {}
  return null;
}
/** The list inside a stored file. Throws { wrongKey: true } when the key isn't the one it was sealed with. */
function open(buf, key) {
  const e = envelope(buf);
  if (!e) throw new Error('That isn’t a Kea password file.');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(e.nonce, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(e.tag, 'base64'));
    const list = JSON.parse(Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    throw Object.assign(new Error('The sync code on this PC doesn’t open the passwords kept in your Kea account.'), { wrongKey: true });
  }
}

/**
 * The sync on one PC.
 *   o.store      the password store (vault.cjs makeStore)
 *   o.client     () → { get(path) → { data, version } | null, put(path, data, { ifMatch?, ifNoneMatch? }) → { version } }
 *                or null when no one is signed in. A put that lost a race throws { status: 412 }.
 *   o.state      { read() → object | null, write(object) }: this PC's code, key and salt, kept protected (never synced)
 *   o.on         () → whether syncing is switched on (Settings; default yes)
 *   o.log
 * → { pass(), status(), code(), useCode(code), forget(), poke() }
 */
function createSync(o) {
  const log = o.log || (() => {});
  let running = null;
  let again = false;
  let last = { state: 'off', at: 0, error: '' };
  const mine = () => o.state.read() || {};
  const keyOf = (st) => (st.key ? Buffer.from(st.key, 'base64') : null);

  async function once() {
    if (!o.on()) return (last = { state: 'off', at: Date.now(), error: '' });
    const client = o.client();
    if (!client) return (last = { state: 'signed-out', at: Date.now(), error: '' });
    if (!o.store.available()) return (last = { state: 'off', at: Date.now(), error: 'Windows can’t protect saved passwords on this PC right now.' });
    for (let attempt = 0; attempt < 4; attempt++) {
      let st = mine();
      const remote = await client.get(REMOTE);
      if (remote && !envelope(remote.data)) throw new Error('The passwords file in your Kea account isn’t one Kea wrote.');
      if (remote && !st.key) return (last = { state: 'needs-code', at: Date.now(), error: '' });
      if (!st.key) {
        // The first PC: its code, its salt, its key.
        const code = newCode();
        const salt = crypto.randomBytes(16);
        st = { code, salt: salt.toString('base64'), key: keyFrom(code, salt).toString('base64') };
        o.state.write(st);
      }
      const key = keyOf(st);
      let theirs = [];
      if (remote) {
        try {
          theirs = open(remote.data, key);
        } catch (e) {
          if (!e.wrongKey) throw e;
          // (Another PC started over with a new code: this one's key is for the old file.)
          o.state.write({});
          return (last = { state: 'needs-code', at: Date.now(), error: '' });
        }
      }
      o.store.mergeIn(theirs);
      const all = o.store.snapshot();
      // (A card is told apart by its own id: it has no site.)
      const flat = (l) => JSON.stringify(l.map((x) => [x.card ? `card:${x.card}` : x.site, String(x.username || '').toLowerCase(), x.gone || x.updated || x.saved || '']).sort());
      if (remote && flat(all) === flat(theirs)) return (last = { state: 'on', at: Date.now(), error: '' });
      try {
        // (The salt is the file's own, so every PC with the code makes the same key.)
        await client.put(REMOTE, seal(all, key, Buffer.from(remote ? envelope(remote.data).salt : st.salt, 'base64')), remote ? { ifMatch: remote.version } : { ifNoneMatch: true });
        return (last = { state: 'on', at: Date.now(), error: '' });
      } catch (e) {
        if (e && e.status === 412) continue; // another PC wrote first: merge with what it wrote
        throw e;
      }
    }
    throw new Error('Your other PCs kept changing the passwords file; Kea tries again shortly.');
  }

  /** One pass; never throws. Passes asked for while one runs are folded into one more. */
  function pass() {
    if (running) {
      again = true;
      return running;
    }
    running = once()
      .catch((e) => {
        last = { state: last.state === 'needs-code' ? 'needs-code' : 'error', at: Date.now(), error: String((e && e.message) || e).slice(0, 300) };
        log('password sync', last.error);
        return last;
      })
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          pass();
        }
      });
    return running;
  }

  /** Type the first PC's code on this one. → { ok } or { ok: false, error }. */
  async function useCode(code) {
    const c = cleanCode(code);
    if (!c) return { ok: false, error: 'That isn’t a sync code: it is 24 letters and digits, in six groups of four.' };
    const client = o.client();
    if (!client) return { ok: false, error: 'Sign in to your Kea account first.' };
    let remote;
    try {
      remote = await client.get(REMOTE);
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
    if (!remote || !envelope(remote.data)) return { ok: false, error: 'Your Kea account has no saved passwords yet, so there’s nothing for a code to open.' };
    const salt = Buffer.from(envelope(remote.data).salt, 'base64');
    const key = keyFrom(c, salt);
    try {
      open(remote.data, key);
    } catch {
      return { ok: false, error: 'That code doesn’t open your saved passwords. Check it against the one your other PC shows.' };
    }
    o.state.write({ code: c.replace(/(.{4})(?=.)/g, '$1-'), salt: salt.toString('base64'), key: key.toString('base64') });
    const r = await pass();
    return r.state === 'on' ? { ok: true } : { ok: false, error: r.error || 'The passwords couldn’t be synced just now.' };
  }

  return {
    pass,
    useCode,
    /** { state: 'on' | 'off' | 'signed-out' | 'needs-code' | 'error', error, at, hasCode } (never the code or the key). */
    status: () => ({ ...last, hasCode: !!mine().code }),
    /** This PC's code, for the person to type on another PC (the window shows it only when they ask). */
    code: () => String(mine().code || ''),
    /** Stop syncing from this PC and forget its code (what is saved here stays). */
    forget: () => (o.state.write({}), (last = { state: 'needs-code', at: Date.now(), error: '' })),
    REMOTE
  };
}

/**
 * The Kea account server's file routes, for the one file. `o.base` the server's address, `o.token()` the sign-in's
 * token, `o.fetch`, `o.headers` (what every Kea call carries). → the client createSync takes.
 */
function httpClient(o) {
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const call = async (init) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20_000);
    try {
      return await o.fetch(`${o.base}/v1/files/${enc(REMOTE)}`, { ...init, headers: { authorization: `Bearer ${o.token()}`, ...(o.headers || {}), ...(init.headers || {}) }, signal: ctl.signal });
    } finally {
      clearTimeout(t);
    }
  };
  const fail = async (r) => {
    const j = await r.json().catch(() => ({}));
    throw Object.assign(new Error(j.error || `Your Kea account server said ${r.status}.`), { status: r.status });
  };
  return {
    async get() {
      const r = await call({ method: 'GET' });
      if (r.status === 404) return null;
      if (!r.ok) await fail(r);
      return { data: Buffer.from(await r.arrayBuffer()), version: String(r.headers.get('etag') || '').replace(/"/g, '') };
    },
    async put(_p, data, { ifMatch, ifNoneMatch } = {}) {
      const r = await call({ method: 'PUT', body: data, headers: { 'content-type': 'application/octet-stream', ...(ifMatch ? { 'if-match': `"${ifMatch}"` } : {}), ...(ifNoneMatch ? { 'if-none-match': '*' } : {}) } });
      if (!r.ok) await fail(r);
      return r.json().catch(() => ({}));
    }
  };
}

// ---------- Electron side ----------
let sync = null;
function main() {
  if (sync) return sync;
  const { app, safeStorage, net } = require('electron');
  const settings = require('../settings.cjs');
  const file = () => path.join(app.getPath('userData'), 'logins-sync.bin');
  const hub = () => require('../account/hub.cjs');
  const client = () => {
    const h = hub();
    if (!h.signedIn()) return null;
    return httpClient({ base: h.url(), token: () => h._token(), fetch: (u, init) => net.fetch(u, init), headers: { 'x-kea': '1', 'x-kea-client': `Kea/${app.getVersion()}` } });
  };
  sync = createSync({
    store: require('./vault.cjs').main(),
    client,
    on: () => settings.get('logins.sync', true) !== false,
    state: {
      read() {
        try {
          return JSON.parse(safeStorage.decryptString(fs.readFileSync(file())));
        } catch {
          return null;
        }
      },
      write(v) {
        if (!v || !Object.keys(v).length) return fs.rmSync(file(), { force: true });
        if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows can’t protect the sync code on this PC right now.');
        fs.writeFileSync(file(), safeStorage.encryptString(JSON.stringify(v)));
      }
    },
    log: (...a) => console.error(...a)
  });
  return sync;
}

/** Start syncing on this PC: now, when the store changes, and every ten minutes (another PC's changes). */
function start() {
  const s = main();
  let timer = null;
  const soon = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => s.pass(), ms);
    timer.unref?.();
  };
  require('./vault.cjs').main().onChange(() => soon(3000));
  soon(15_000);
  const every = setInterval(() => s.pass(), 10 * 60_000);
  every.unref?.();
  return s;
}

module.exports = { main, start, createSync, httpClient, newCode, cleanCode, keyFrom, seal, open, envelope, REMOTE };
