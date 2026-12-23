// Settings → Account → Sign in a phone (Kea 0.136; the account server's devicePairing, server/pairing.mjs in KeaC): the
// approve screen's logic (src/core/account/pairing.ts: the code typed, pasted or scanned as a kea://pair link, the phone's name
// and model, the problems said plainly) and its main-process side (electron/core/account/hub.cjs: shown only when the server can do
// it and this computer is signed in online; check, approve and deny send the code; one paired phone signed out alone).
//   node --test test/pairing/pairing.test.mjs
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } };

let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-pairing-lib-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.join(root, 'src/core/account/pairing.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
});

test('the code: typed in any case with spaces or dashes, pasted, or scanned as the phone’s kea://pair link', () => {
  assert.equal(P.normPairCode('abcd-efgh'), 'ABCDEFGH');
  assert.equal(P.normPairCode(' AB CD EF GH '), 'ABCDEFGH');
  assert.equal(P.normPairCode('kea://pair?c=K7MQ2X9P'), 'K7MQ2X9P');
  assert.equal(P.normPairCode('KEA://PAIR?v=1&c=k7mq-2x9p'), 'K7MQ2X9P');
  // Letters a code never has (0, O, 1, I, L), too short or long, or another link: not a code.
  for (const bad of ['ABCD-EFG0', 'ABCD-EFGO', 'ABCD-EFG1', 'ABCDEFGI', 'ABCDEFGL', 'ABCDEFG', 'ABCDEFGHJ', '', 'kea://join?s=x&c=ABCDEFGH', 'kea://pair?c=%E0%A4%A']) assert.equal(P.normPairCode(bad), '', bad);
  assert.equal(P.showPairCode('ABCDEFGH'), 'ABCD-EFGH');
});

test('the box as someone types: two groups as it grows, impossible letters dropped, Next only once it’s whole', () => {
  assert.deepEqual(P.typedPairCode('ab'), { shown: 'AB', ready: false });
  assert.deepEqual(P.typedPairCode('abcd'), { shown: 'ABCD', ready: false });
  assert.deepEqual(P.typedPairCode('abcde'), { shown: 'ABCD-E', ready: false });
  assert.deepEqual(P.typedPairCode('ABCD-E0O1F'), { shown: 'ABCD-EF', ready: false });
  assert.deepEqual(P.typedPairCode('abcdefgh'), { shown: 'ABCD-EFGH', ready: true });
  assert.deepEqual(P.typedPairCode('kea://pair?c=K7MQ2X9P'), { shown: 'K7MQ-2X9P', ready: true });
  assert.equal(P.typedPairCode('ABCDEFGHJKMN').shown, 'ABCD-EFGH', 'never longer than a code');
});

test('which phone asked: its name and model, the Kea version, and words when it said nothing', () => {
  assert.equal(P.deviceLabel({ name: 'Sam’s phone', model: 'Google Pixel 8' }), 'Sam’s phone (Google Pixel 8)');
  assert.equal(P.deviceLabel({ name: 'Pixel 8', model: 'pixel 8' }), 'Pixel 8');
  assert.equal(P.deviceLabel({ name: null, model: 'Samsung SM-S918U' }), 'Samsung SM-S918U');
  assert.equal(P.deviceLabel({ name: '', model: '' }), 'A phone');
  assert.equal(P.deviceLabel(null), 'A phone');
  assert.equal(P.clientLabel('Kea-Phone/0.136.0'), 'Kea 0.136.0 for Android');
  assert.equal(P.clientLabel('Kea/0.136.0'), 'Kea 0.136.0');
  assert.equal(P.clientLabel(null), '');
  // What the phone sends about itself (from the app, or its browser's words when the app is older).
  assert.deepEqual(P.phoneDescription({ manufacturer: 'Google', model: 'Pixel 8', deviceName: 'Sam’s phone' }), { name: 'Sam’s phone', model: 'Google Pixel 8' });
  assert.deepEqual(P.phoneDescription({ manufacturer: 'samsung', model: 'SM-S918U' }), { name: '', model: 'Samsung SM-S918U' });
  assert.deepEqual(P.phoneDescription({ manufacturer: 'Google', model: 'Google Pixel 8' }), { name: '', model: 'Google Pixel 8' });
  assert.deepEqual(P.phoneDescription({}, 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36'), { name: '', model: 'Pixel 7' });
  assert.deepEqual(P.phoneDescription({}, 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36'), { name: 'Android phone', model: '' });
  assert.equal(P.pairingOn({ features: ['google', 'devicePairing'] }), true);
  assert.equal(P.pairingOn({ features: ['google'] }), false);
  assert.equal(P.pairingOn({}), false);
  assert.equal(P.pairingOn(null), false);
});

test('problems in plain words: wrong or used codes, the lock, offline', () => {
  assert.match(P.pairProblem({ status: 404, error: 'x', data: { wrongCode: true } }), /No phone is waiting with that code/);
  assert.match(P.pairProblem({ status: 410, error: 'x', data: { expired: true } }), /ran out or was already used/);
  assert.equal(P.pairProblem({ status: 429, error: 'Too many wrong codes. Try again in 15 minutes.', data: { locked: true } }), 'Too many wrong codes. Try again in 15 minutes.');
  assert.match(P.pairProblem({ status: 0, error: 'offline' }), /Can’t reach your Kea account/);
  assert.equal(P.pairProblem({ status: 403, error: 'That phone is asking to sign in to a different Kea account.', data: { otherAccount: true } }), 'That phone is asking to sign in to a different Kea account.');
  for (const t of ['x', 'y']) assert.doesNotMatch(P.pairProblem({ status: 500, error: '', data: {} }) + t, /KeaC|Claude/);
});

// ---------- the main-process side ----------
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pairing-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const handlers = {};
electron.ipcMain.handle = (name, fn) => (handlers[name] = fn);
const timers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
globalThis.setTimeout = globalThis.setInterval = () => ({ unref() {} });
const hub = require('../../electron/core/account/hub.cjs');
hub.register();
Object.assign(globalThis, timers);
const acctFeatures = require('../../electron/core/account/features.cjs');
const token = path.join(dir, 'hub-session.bin');
const cache = path.join(dir, 'hub-account.json');
let routes = {};
const asked = [];
electron.net.fetch = async (url, opts) => {
  const p = new URL(String(url)).pathname;
  asked.push({ p, method: opts?.method || 'GET', body: opts?.body ? JSON.parse(opts.body) : undefined });
  const [status, body] = routes[p] || [404, { error: 'Not found.' }];
  return { ok: status < 300, status, json: async () => body };
};
beforeEach(() => {
  fs.writeFileSync(token, 'token-1');
  fs.writeFileSync(cache, JSON.stringify({ id: 'a1', email: 'ana@x.org', name: 'Ana' }));
  routes = { '/v1/health': [200, { ok: true, service: 'keac', features: ['google', 'devicePairing'] }] };
  asked.length = 0;
  acctFeatures._resetFeatures();
});

test('Sign in a phone shows only when the server can do it and this computer is signed in online', async () => {
  assert.deepEqual((await handlers['hub:pairInfo'](APP, {})).value, { available: true });
  acctFeatures._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'keac', features: ['google'] }];
  assert.deepEqual((await handlers['hub:pairInfo'](APP, {})).value, { available: false }, 'an older server: nothing shown');
  acctFeatures._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'kea-hub' }];
  assert.deepEqual((await handlers['hub:pairInfo'](APP, {})).value, { available: false }, 'a Kea Hub 0.5 says no features');
  fs.rmSync(token);
  acctFeatures._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'keac', features: ['devicePairing'] }];
  assert.deepEqual((await handlers['hub:pairInfo'](APP, {})).value, { available: false }, 'signed out online: nothing to approve with');
});

test('check, approve and deny send the code with this computer’s sign-in; the server’s refusals come back as they are', async () => {
  routes['/v1/pair/check'] = [200, { pairing: { device: { name: 'Sam’s phone', model: 'Google Pixel 8', client: 'Kea-Phone/0.136.0' }, createdAt: 1, expiresAt: 2 } }];
  routes['/v1/pair/approve'] = [200, { approved: true, device: { name: 'Sam’s phone' } }];
  routes['/v1/pair/deny'] = [200, { denied: true }];
  assert.equal((await handlers['hub:pairCheck'](APP, { code: 'ABCDEFGH' })).value.pairing.device.model, 'Google Pixel 8');
  assert.equal((await handlers['hub:pairApprove'](APP, { code: 'ABCDEFGH' })).value.approved, true);
  assert.equal((await handlers['hub:pairDeny'](APP, { code: 'ABCDEFGH' })).value.denied, true);
  assert.deepEqual(asked.filter((a) => a.p.startsWith('/v1/pair/')).map((a) => [a.method, a.p, a.body.code]), [['POST', '/v1/pair/check', 'ABCDEFGH'], ['POST', '/v1/pair/approve', 'ABCDEFGH'], ['POST', '/v1/pair/deny', 'ABCDEFGH']]);
  routes['/v1/pair/approve'] = [429, { error: 'Too many wrong codes. Try again in 15 minutes.', locked: true, retryAfter: 900 }];
  const r = await handlers['hub:pairApprove'](APP, { code: 'ABCDEFGH' });
  assert.deepEqual([r.ok, r.status, r.data.locked, P.pairProblem(r)], [false, 429, true, 'Too many wrong codes. Try again in 15 minutes.']);
  assert.ok(fs.existsSync(token), 'a refusal never signs Kea out');
});

test('one paired phone signed out by its id; anything else isn’t sent', async () => {
  routes['/v1/me/sessions/0123456789ab/sign-out'] = [200, { signedOut: true }];
  assert.equal((await handlers['hub:signOutDevice'](APP, { id: '0123456789ab' })).value.signedOut, true);
  for (const id of ['', '../me', '0123456789abc', 'ZZZZZZZZZZZZ']) {
    const r = await handlers['hub:signOutDevice'](APP, { id });
    assert.equal(r.ok, false, id);
  }
  assert.equal(asked.filter((a) => a.p.includes('/sign-out')).length, 1);
});

// ---------- Kea 0.138: this computer shows the code, the phone scans it (the account server's pairOffer) ----------
test('the computer’s code: kea://pair?o= links and typed codes are one; a phone’s own link isn’t', () => {
  assert.equal(P.normOfferCode('kea://pair?o=K7MQ2X9P'), 'K7MQ2X9P');
  assert.equal(P.normOfferCode('k7mq-2x9p'), 'K7MQ2X9P');
  assert.equal(P.normOfferCode('kea://pair?c=K7MQ2X9P'), '');
  assert.equal(P.offerLink('K7MQ-2X9P'), 'kea://pair?o=K7MQ2X9P');
  assert.equal(P.pairOfferOn({ features: ['pairOffer'] }), true);
  assert.equal(P.pairOfferOn({ features: ['devicePairing'] }), false);
});

test('show a code, wait for the phone, approve or turn down: with this computer’s sign-in; odd ids aren’t sent', async () => {
  assert.deepEqual((await handlers['hub:pairOfferInfo'](APP, {})).value, { offer: false }, 'an older server: the typed box only');
  acctFeatures._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'keac', features: ['devicePairing', 'pairOffer'] }];
  assert.deepEqual((await handlers['hub:pairOfferInfo'](APP, {})).value, { offer: true });
  const id = '0f8e2c1a-1111-4222-8333-444455556666';
  routes['/v1/pair/offer'] = [201, { id, code: 'K7MQ-2X9P', link: 'kea://pair?o=K7MQ2X9P', expiresAt: 1, expiresIn: 600, wait: 25 }];
  routes[`/v1/pair/offer/${id}/wait`] = [200, { status: 'claimed', device: { name: 'Sam’s phone', model: 'Google Pixel 8', client: 'Kea-Phone/0.138.0' } }];
  routes[`/v1/pair/offer/${id}/approve`] = [200, { approved: true }];
  routes[`/v1/pair/offer/${id}/deny`] = [200, { denied: true }];
  routes[`/v1/pair/offer/${id}/cancel`] = [200, { ok: true }];
  assert.equal((await handlers['hub:pairOffer'](APP, {})).value.link, 'kea://pair?o=K7MQ2X9P');
  assert.equal((await handlers['hub:pairOfferWait'](APP, { id, wait: 99 })).value.device.model, 'Google Pixel 8');
  assert.equal((await handlers['hub:pairOfferDecide'](APP, { id, yes: true })).value.approved, true);
  assert.equal((await handlers['hub:pairOfferDecide'](APP, { id, yes: false })).value.denied, true);
  assert.equal((await handlers['hub:pairOfferCancel'](APP, { id })).value.ok, true);
  assert.equal(asked.find((a) => a.p.endsWith('/wait')).body.wait, 25, 'the wait is capped');
  for (const bad of ['', '../me', 'x'.repeat(36)]) assert.equal((await handlers['hub:pairOfferDecide'](APP, { id: bad, yes: true })).ok, false);
  assert.equal(asked.filter((a) => a.p.endsWith('/approve')).length, 1);
});
