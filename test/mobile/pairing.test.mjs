// Kea on the phone, Kea 0.136: "Sign in with your computer" (mobile/src/account.ts pairStart / pairWait / pairCancel)
// and the sign-in screen that never traps anyone (mobile/src/ui/Welcome.tsx: the update card with its Install button,
// and "Not now"). Against a stand-in phone (the native side keeps a sign-in's token, as Hub.java does) and a stand-in
// Kea account server that pairs like KeaC's server/pairing.mjs. No real server is reached.
//   node --test test/mobile/pairing.test.mjs
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../mobile/src');
const storage = new Map();
globalThis.localStorage = { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => void storage.set(k, String(v)), removeItem: (k) => void storage.delete(k), clear: () => storage.clear() };

// ---------- the stand-in server ----------
const server = {
  features: ['google', 'microsoft', 'oauthCreate', 'devicePairing'],
  up: true,
  latest: '0.135.1',
  pairings: new Map(),
  sessions: new Map(),
  calls: [],
  // What the computer does, when a test says so.
  approve(email, { needsTerms = false } = {}) {
    const p = [...this.pairings.values()].filter((x) => x.status === 'pending').at(-1);
    Object.assign(p, { status: 'approved', email, needsTerms });
  },
  handle(method, p, body, token) {
    if (p === '/v1/health') return [200, { ok: true, service: 'keac', features: this.features, latest: { kea: this.latest } }];
    if (p === '/v1/sign-in-clients') return [404, { error: 'This Kea account server has no sign-in clients set up.' }];
    if (p === '/v1/pair/start') {
      if (!this.features.includes('devicePairing')) return [404, { error: 'Not found.' }];
      const id = crypto.randomUUID(), secret = crypto.randomBytes(32).toString('hex');
      this.pairings.set(id, { id, secret, body, status: 'pending', polls: 0 });
      return [201, { id, code: 'K7MQ-2X9P', secret, link: 'kea://pair?c=K7MQ2X9P', expiresAt: 1, expiresIn: 600, wait: 0 }];
    }
    if (p === '/v1/pair/claim') {
      if (!this.features.includes('pairOffer')) return [404, { error: 'Not found.' }];
      if (body.code !== 'K7MQ2X9P') return [404, { error: 'No computer is showing that code.', wrongCode: true }];
      const id = crypto.randomUUID(), secret = crypto.randomBytes(32).toString('hex');
      this.pairings.set(id, { id, secret, body, status: 'pending', polls: 0 });
      return [201, { id, secret, wait: 0, expiresAt: Date.now() + 600_000 }];
    }
    let m = /^\/v1\/pair\/([^/]+)\/(poll|cancel)$/.exec(p);
    if (m) {
      const x = this.pairings.get(decodeURIComponent(m[1]));
      if (!x || body.secret !== x.secret) return [404, { error: 'Not found.' }];
      if (m[2] === 'cancel') return (x.status = 'cancelled'), [200, { ok: true }];
      x.polls++;
      if (x.onPoll) x.onPoll(x);
      if (x.status === 'denied') return [403, { error: 'That code was turned down on the computer.', denied: true }];
      if (x.status === 'expired' || x.status === 'cancelled' || x.status === 'done') return [410, { error: 'That code ran out. Get a new one.', expired: true }];
      if (x.status === 'pending') return [200, { status: 'pending', expiresAt: 1 }];
      x.status = 'done';
      const t = crypto.randomBytes(8).toString('hex');
      this.sessions.set(t, x.email);
      const account = { id: `acc-${x.email}`, email: x.email, displayName: x.email.split('@')[0] };
      return [200, { status: 'approved', token: t, me: account, account, terms: { current: 2, accepted: x.needsTerms ? 1 : 2, needsAgreement: x.needsTerms } }];
    }
    if (p === '/v1/me') {
      const e = this.sessions.get(token);
      return e ? [200, { account: { id: `acc-${e}`, email: e, displayName: e.split('@')[0] } }] : [401, { error: 'Sign in again.' }];
    }
    return [404, { error: 'Not found.' }];
  }
};
// ---------- the stand-in phone (Hub.java keeps a sign-in's token and takes it out of the answer) ----------
const phone = {
  url: 'https://keac.example',
  token: '',
  email: '',
  accounts: '',
  info: { version: '0.136.0', build: 1, manufacturer: 'Google', model: 'Pixel 8', deviceName: 'Sam’s phone' },
  downloaded: [],
  async hubState() { return { url: this.url, signedIn: !!this.token, email: this.email, root: '' }; },
  async hubSetUrl({ url }) { this.url = url; },
  async hubForget() { this.token = this.email = ''; },
  async hubRequest(o) {
    server.calls.push({ method: o.method, path: o.path, keepToken: !!o.keepToken, readMs: o.readMs, auth: o.auth, body: o.body ? JSON.parse(o.body) : undefined });
    if (!server.up) throw new Error('timeout');
    const [status, body] = server.handle(o.method, o.path, o.body ? JSON.parse(o.body) : {}, o.auth ? this.token : '');
    const out = { ...body };
    if (o.keepToken && status < 300 && out.token) {
      this.token = out.token;
      this.email = (out.account || out.me?.account)?.email || '';
      delete out.token;
    }
    return { status, body: JSON.stringify(out), version: '' };
  },
  async accountsRead() { return { text: this.accounts }; },
  async accountsWrite({ text }) { this.accounts = text; },
  async appInfo() { return this.info; },
  async addListener() { return { remove() {} }; },
  async takeOauth() { return {}; },
  async downloadUpdate({ url }) { this.downloaded.push(url); return { path: '/x.apk', version: server.latest }; },
  async installUpdate() { this.installed = true; return { started: true }; },
  open: async () => {}
};
globalThis.__keaMock = phone;
globalThis.navigator ??= { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv)' };

let M;
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-phone-pair-entry-${process.pid}.tsx`);
  fs.writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(src, 'account.ts'))};`,
    `export { checkForUpdate, installUpdate, updateView, useUpdate, noteOwnVersion } from ${JSON.stringify(path.join(src, 'update.ts'))};`,
    `export { Welcome, welcomeSkipped } from ${JSON.stringify(path.join(src, 'ui/Welcome.tsx'))};`,
    `export { createElement } from 'react';`,
    `export { renderToStaticMarkup } from 'react-dom/server';`
  ].join('\n'));
  const out = entry.replace(/\.tsx$/, '.cjs');
  const stub = { name: 'kea-stub', setup: (b) => b.onResolve({ filter: /^(\.\.?\/)+kea$/ }, () => ({ path: path.join(here, 'keaStub.mjs') })) };
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent', nodePaths: [path.resolve(here, '../../node_modules')], plugins: [stub], loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' } });
  M = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
  await new Promise((r) => setTimeout(r, 20));
});
beforeEach(async () => {
  phone.token = phone.email = phone.accounts = '';
  server.up = true;
  server.features = ['google', 'microsoft', 'oauthCreate', 'devicePairing'];
  server.pairings.clear();
  server.calls.length = 0;
});

test('the server can pair: the status says so; the code request carries the phone’s name and model, and no session', async () => {
  const s = await M.status();
  assert.equal(s.state, 'none');
  assert.equal(s.pairing, true);
  const p = await M.pairStart();
  assert.equal(p.code, 'K7MQ-2X9P');
  assert.equal(p.link, 'kea://pair?c=K7MQ2X9P');
  assert.ok(p.expiresAt > Date.now() + 590_000 && p.expiresAt <= Date.now() + 600_000, 'by this phone’s clock');
  const call = server.calls.find((c) => c.path === '/v1/pair/start');
  assert.deepEqual([call.method, call.auth, call.body], ['POST', false, { name: 'Sam’s phone', model: 'Google Pixel 8' }]);
});

test('approved on the computer: the phone signs in, the token kept natively (never in the web code), the account here', async () => {
  const p = await M.pairStart();
  const x = server.pairings.get(p.id);
  x.onPoll = (y) => y.polls === 3 && server.approve('sam@example.com');
  const s = await M.pairWait(p, { retryMs: 1 });
  assert.equal(s.state, 'online');
  assert.equal(s.account.email, 'sam@example.com');
  assert.equal(s.needsTerms, false);
  assert.equal(phone.email, 'sam@example.com');
  assert.match(phone.token, /^[0-9a-f]{16}$/);
  const polls = server.calls.filter((c) => c.path.endsWith('/poll'));
  assert.equal(polls.length, 3);
  assert.ok(polls.every((c) => c.keepToken && c.auth === false && c.body.secret === p.secret), 'polls carry the secret; the native side keeps the token');
  // Signed in like any sign-in: requests now carry the session.
  assert.equal((await M.status()).state, 'online');
});

test('new terms after pairing: the phone is told to ask (needsTerms), like a Google sign-in', async () => {
  const p = await M.pairStart();
  server.approve('terry@example.com', { needsTerms: true });
  const s = await M.pairWait(p, { retryMs: 1 });
  assert.equal(s.needsTerms, true);
});

test('turned down, ran out, cancelled: plain errors; offline for a while just keeps waiting', async () => {
  let p = await M.pairStart();
  server.pairings.get(p.id).status = 'denied';
  await assert.rejects(M.pairWait(p, { retryMs: 1 }), (e) => e.status === 403 && e.data.denied && /turned down/.test(e.message));
  p = await M.pairStart();
  server.pairings.get(p.id).status = 'expired';
  await assert.rejects(M.pairWait(p, { retryMs: 1 }), (e) => e.status === 410 && e.data.expired);
  // Ran out by the phone's own clock: no more asking.
  p = { ...(await M.pairStart()), expiresAt: Date.now() - 10_000 };
  const n = server.calls.length;
  await assert.rejects(M.pairWait(p, { retryMs: 1 }), (e) => e.status === 410);
  assert.equal(server.calls.length, n);
  // Cancel: the server forgets it, and a waiting loop stops.
  p = await M.pairStart();
  let stop = false;
  server.pairings.get(p.id).onPoll = (y) => y.polls === 2 && (stop = true);
  await assert.rejects(M.pairWait(p, { retryMs: 1, stop: () => stop }), (e) => e.status === 499 && e.data.cancelled);
  await M.pairCancel(p);
  assert.equal(server.pairings.get(p.id).status, 'cancelled');
  // Offline in the middle: tries again, then signs in once it's back.
  p = await M.pairStart();
  server.pairings.get(p.id).onPoll = (y) => {
    if (y.polls === 1) server.up = false;
    if (y.polls === 2) server.approve('olive@example.com');
  };
  setTimeout(() => (server.up = true), 30);
  const s = await M.pairWait(p, { retryMs: 10 });
  assert.equal(s.account.email, 'olive@example.com');
});

test('the account signed in here before (signed out online) is the only one the phone asks for', async () => {
  const p = await M.pairStart();
  server.approve('sam@example.com');
  await M.pairWait(p, { retryMs: 1 });
  await phone.hubForget(); // the session ended; the account stays on the phone (linked)
  assert.equal((await M.local()).state, 'linked');
  server.calls.length = 0;
  await M.pairStart();
  assert.equal(server.calls.find((c) => c.path === '/v1/pair/start').body.email, 'sam@example.com');
});

test('an older account server: no pairing in the status, and a plain refusal (the Google sign-in stays as it was)', async () => {
  server.features = ['google', 'microsoft'];
  await M.setAdvancedUrl('');
  const s = await M.status();
  assert.equal(s.pairing, false);
  await assert.rejects(M.pairStart(), (e) => e.status === 501 && e.data.unsupported && !/KeaC|Claude/.test(e.message));
  assert.ok(!server.calls.some((c) => c.path === '/v1/pair/start'), 'nothing asked of a server that can’t');
  server.up = false;
  await M.setAdvancedUrl('');
  await assert.rejects(M.pairStart(), (e) => e.status === 0 && e.data.unreachable);
});

test('the sign-in screen: the version, the update with its Install button, Sign in with your computer, and Not now', async () => {
  const signedOut = { state: 'none', url: 'https://keac.example', advancedUrl: '', defaultUrl: '', account: null, known: [], providers: { google: false, microsoft: false }, pending: null, signedIn: false, reachable: true, checked: true, microsoftOnServer: true, pairing: true };
  const render = (s) => M.renderToStaticMarkup(M.createElement(M.Welcome, { s, onDone() {}, onSkip() {} }));
  phone.info.version = '0.123.0';
  // The phone the owner had: 0.123.0, the account server says 0.135.1 is out. Opening Kea downloads it.
  await M.checkForUpdate(true);
  assert.deepEqual(phone.downloaded, ['https://github.com/kadenw213-svg/Kea/releases/download/v0.135.1/Kea-Android.apk']);
  let html = render(signedOut);
  assert.match(html, /Kea 0\.123\.0 on this phone/);
  assert.match(html, /Kea 0\.135\.1 is downloaded and ready to install/);
  assert.match(html, />(<svg[^>]*>.*?<\/svg>)? ?Install<\/button>/);
  assert.match(html, /Sign in with your computer/);
  assert.match(html, /Not now: use Kea without signing in/);
  assert.doesNotMatch(html, /isn’t set up on your Kea account server/, 'with pairing there is something to sign in with');
  assert.doesNotMatch(html, /KeaC|Claude/);
  await M.installUpdate();
  assert.equal(phone.installed, true);
  // An older server (no pairing, no phone Google client): the old words, and still the update and Not now.
  html = render({ ...signedOut, pairing: false });
  assert.match(html, /isn’t set up on your Kea account server/);
  assert.doesNotMatch(html, /Sign in with your computer/);
  assert.match(html, /Install<\/button>/);
  assert.match(html, /Not now/);
  // Google set up on the phone too: both ways to sign in.
  // (Kea 0.138: Google set up too: Google is the button, the computer a quiet link under it.)
  html = render({ ...signedOut, providers: { google: true, microsoft: false } });
  assert.match(html, /Use my computer instead/);
  assert.match(html, /Sign in with Google/);
});

test('Kea 0.138: the phone scans the computer’s code (or it’s typed), then the computer approves; no QR on the phone', async () => {
  server.features = ['google', 'microsoft', 'oauthCreate', 'devicePairing', 'pairOffer'];
  await M.setAdvancedUrl('');
  assert.equal((await M.status()).pairOffer, true);
  // A phone's own kea://pair?c= link, or junk, is not the computer's code: nothing is sent.
  await assert.rejects(M.pairClaim('kea://pair?c=K7MQ2X9P'), (e) => e.status === 400 && e.data.wrongCode);
  await assert.rejects(M.pairClaim('hello'), (e) => e.status === 400);
  assert.ok(!server.calls.some((c) => c.path === '/v1/pair/claim'));
  for (const input of ['kea://pair?o=K7MQ2X9P', 'k7mq-2x9p']) {
    const p = await M.pairClaim(input);
    assert.equal(p.code, 'K7MQ-2X9P');
    const call = server.calls.filter((c) => c.path === '/v1/pair/claim').at(-1);
    assert.deepEqual([call.auth, call.body], [false, { code: 'K7MQ2X9P', name: 'Sam’s phone', model: 'Google Pixel 8' }]);
    server.approve('sam@example.com');
    const s = await M.pairWait(p, { retryMs: 1 });
    assert.equal(s.account.email, 'sam@example.com');
    await phone.hubForget();
  }
  await assert.rejects(M.pairClaim('ABCD-EFGH'), (e) => e.status === 404 && e.data.wrongCode);
  // An older server: a plain refusal pointing to Google.
  server.features = ['google', 'devicePairing'];
  await M.setAdvancedUrl('');
  await assert.rejects(M.pairClaim('K7MQ-2X9P'), (e) => e.status === 501 && /Google/.test(e.message));
});

test('the sign-in screen with Google set up: Google first, “Use my computer instead” under it, and never a QR', async () => {
  const s = { state: 'none', url: 'https://keac.example', advancedUrl: '', defaultUrl: '', account: null, known: [], providers: { google: true, microsoft: false }, pending: null, signedIn: false, reachable: true, checked: true, microsoftOnServer: true, pairing: true, pairOffer: true };
  const html = M.renderToStaticMarkup(M.createElement(M.Welcome, { s, onDone() {}, onSkip() {} }));
  assert.ok(html.indexOf('Sign in with Google') < html.indexOf('Use my computer instead') && html.includes('Use my computer instead'));
  assert.doesNotMatch(html, /QR code/);
});

test('the update card says something in every state', () => {
  const n = { version: '0.123.0', latest: {}, tooOld: {} };
  const v = (s, notes = n) => M.updateView(s, notes);
  assert.deepEqual(v({ status: 'ready', version: '0.123.0', next: '0.135.1' }), { title: 'Kea 0.123.0 on this phone', available: true, action: 'install', label: 'Install', line: 'Kea 0.135.1 is downloaded and ready to install.' });
  assert.match(v({ status: 'ready', version: '0.123.0', next: '0.135.1', needsPermission: true }).line, /Allow Kea to install updates/);
  assert.deepEqual([v({ status: 'downloading', version: '0.123.0', next: '0.135.1', percent: 40 }).line, v({ status: 'downloading', version: '0.123.0', next: '0.135.1', percent: 40 }).action], ['Downloading Kea 0.135.1… 40%', null]);
  assert.equal(v({ status: 'checking', version: '0.123.0' }).action, null);
  // Updates set to manual (or the download failed): a newer Kea the account server knows of has a Download button.
  const said = { ...n, latest: { account: { version: '0.135.1', at: 1 } } };
  assert.deepEqual([v({ status: 'idle', version: '0.123.0' }, said).action, v({ status: 'idle', version: '0.123.0' }, said).line], ['download', 'Kea 0.135.1 is out.']);
  const refused = { ...n, tooOld: { account: { error: 'Update Kea to keep using your Kea account.', minVersion: '0.130.0', updateUrl: null, at: 1 } } };
  assert.equal(v({ status: 'idle', version: '0.123.0' }, refused).line, 'Update Kea to keep using your Kea account.');
  assert.deepEqual([v({ status: 'current', version: '0.136.0' }, { ...n, version: '0.136.0' }).line, v({ status: 'current', version: '0.136.0' }, { ...n, version: '0.136.0' }).action], ['Up to date.', 'check']);
  assert.deepEqual([v({ status: 'idle', version: '0.123.0', error: 'GitHub is limiting update checks on this network right now. Kea tries again later.' }).label], ['Try again']);
  assert.equal(v({ status: 'idle', version: '' }, { version: '', latest: {}, tooOld: {} }).title, 'Kea on this phone');
});
