// The account page's main-process side (electron/core/account/hub.cjs): a refused fresh Google sign-in on a route that asks for one
// (signing out other devices, deleting the account) never signs Kea out (a 401 there is that proof, not the sign-in),
// while a 401 anywhere else still does; "Download my data" puts the account's and the organizations' exports in one
// file; deleting the account sends a fresh Google sign-in (no password) and forgets the sign-in, the cached account and
// the work calendar copy. The password and two-step routes are gone from Kea.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } }; // a call from Kea's own page

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-security-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const handlers = {};
electron.ipcMain.handle = (name, fn) => (handlers[name] = fn);
// (No background work: what register() starts on timers never runs here.)
const timers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
globalThis.setTimeout = globalThis.setInterval = () => ({ unref() {} });
const hub = require('../../electron/core/account/hub.cjs');
hub.register();
Object.assign(globalThis, timers);
const proof = (email) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.sig`;
hub._account.setIdTokens(async (provider, hint) => proof(hint || 'ana@x.org'));

const token = path.join(dir, 'hub-session.bin');
const cache = path.join(dir, 'hub-account.json');
const work = path.join(dir, 'work-calendar.json');
// The Hub, as far as these routes go: path → [status, body].
let routes = {};
const asked = [];
electron.net.fetch = async (url, opts) => {
  const p = new URL(String(url)).pathname;
  asked.push({ p, body: opts?.body ? JSON.parse(opts.body) : undefined });
  const [status, body] = routes[p] || [404, { error: 'Not found.' }];
  return { ok: status < 300, status, json: async () => body };
};
beforeEach(() => {
  fs.writeFileSync(token, 'token-1');
  fs.writeFileSync(cache, JSON.stringify({ id: 'a1', email: 'ana@x.org', name: 'Ana' }));
  fs.writeFileSync(work, JSON.stringify({ account: 'a1', events: [{ id: 'shift:1' }] }));
  routes = {};
  asked.length = 0;
});

test('a refused fresh sign-in where the server asks for one keeps Kea signed in; no password routes are left', async () => {
  for (const name of ['hub:changePassword', 'hub:totpSetup', 'hub:totpEnable', 'hub:totpDisable', 'hub:backupCodes', 'hub:googleReset', 'hub:login', 'hub:create']) assert.equal(handlers[name], undefined, name);
  routes['/v1/me/sessions/sign-out-others'] = [401, { error: 'Continue with Google or Microsoft to confirm it’s you.', signInRequired: true }];
  routes['/v1/me/delete'] = [401, { error: 'Continue with Google or Microsoft to confirm it’s you.', signInRequired: true }];
  for (const [name, arg] of [['hub:signOutOthers', { provider: 'google' }], ['hub:deleteAccount', { confirm: 'DELETE', provider: 'google' }]]) {
    const r = await handlers[name](APP, arg);
    assert.equal(r.ok, false, name);
    assert.equal(r.status, 401, name);
    assert.ok(fs.existsSync(token), `${name} kept the sign-in`);
    assert.ok(fs.existsSync(cache), `${name} kept the account`);
  }
  // Anywhere else, a 401 means the sign-in ended.
  routes['/v1/me/sessions'] = [401, { error: 'Sign in again.' }];
  await handlers['hub:sessions'](APP, {});
  assert.ok(!fs.existsSync(token));
  assert.ok(!fs.existsSync(work), 'the work calendar copy goes with the sign-in');
});

test('Download my data: both exports in one file', async () => {
  routes['/v1/me/export'] = [200, { account: { email: 'ana@x.org' }, orgs: [{ org_id: 'o1' }] }];
  routes['/v1/orgs-export'] = [200, { memberships: [{ org: 'Pool' }], shifts: [{ date: '2026-12-01' }] }];
  let saved = null;
  const where = await hub._exportData({ save: async (name, text) => ((saved = { name, data: JSON.parse(text) }), 'C:/x.json') });
  assert.equal(where, 'C:/x.json');
  assert.match(saved.name, /^Kea account data \d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(saved.data.account.account.email, 'ana@x.org');
  assert.equal(saved.data.work.shifts[0].date, '2026-12-01');
  // Cancelled: nothing saved, no error.
  assert.equal(await hub._exportData({ save: async () => null }), null);
});

test('deleting the account sends the confirmation with a fresh Google sign-in and forgets everything about it here', async () => {
  routes['/v1/me/delete'] = [200, { ok: true, deleted: true }];
  // Not typed: nothing sent.
  let r = await handlers['hub:deleteAccount'](APP, { confirm: 'nope', provider: 'google' });
  assert.equal(r.ok, false);
  assert.equal(asked.length, 0);
  r = await handlers['hub:deleteAccount'](APP, { confirm: 'DELETE', provider: 'google' });
  assert.equal(r.ok, true);
  assert.equal(r.value.signedIn, false);
  assert.deepEqual(asked.find((a) => a.p === '/v1/me/delete').body, { confirm: 'DELETE', provider: 'google', idToken: proof('ana@x.org') });
  for (const f of [token, cache, work]) assert.ok(!fs.existsSync(f), f);
});

// Owner's choice (2026-12-08): no two-step codes. The owner turns two-step off with a Google sign-in in the browser
// (Kea account feature twoStepOff, KeaC 0.33); an older server is never sent a Google sign-in it would refuse.
test('turning two-step off: asks the server first, then sends a fresh Google sign-in (no code) and keeps Kea signed in', async () => {
  const org = require('../../electron/core/account/features.cjs');
  org._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'keac', features: ['google', 'plusRemote'] }];
  let r = await handlers['hub:twoStepOff'](APP, { provider: 'google' });
  assert.deepEqual([r.ok, r.status, r.data?.unsupported], [false, 409, true]);
  assert.ok(!asked.some((a) => a.p === '/v1/me/totp/disable'), 'an older server is never asked');
  org._resetFeatures();
  routes['/v1/health'] = [200, { ok: true, service: 'keac', features: ['google', 'plusRemote', 'plusReauth', 'twoStepOff'] }];
  // A refused proof (a 401 there is about the proof): Kea stays signed in.
  routes['/v1/me/totp/disable'] = [401, { error: 'That Google sign-in is too old. Try again.', signInRequired: true }];
  r = await handlers['hub:twoStepOff'](APP, { provider: 'google' });
  assert.deepEqual([r.ok, r.status], [false, 401]);
  assert.ok(fs.existsSync(token), 'kept the sign-in');
  routes['/v1/me/totp/disable'] = [200, { ok: true, totpEnabled: false }];
  routes['/v1/me'] = [200, { account: { id: 'a1', email: 'ana@x.org', displayName: 'Ana', owner: true, totpEnabled: false }, terms: { needsAgreement: false } }];
  r = await handlers['hub:twoStepOff'](APP, { provider: 'google' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const sent = asked.filter((a) => a.p === '/v1/me/totp/disable').at(-1).body;
  assert.deepEqual(Object.keys(sent).sort(), ['idToken', 'provider']);
  assert.equal(sent.provider, 'google');
  assert.equal(JSON.parse(Buffer.from(sent.idToken.split('.')[1], 'base64url')).email, 'ana@x.org', 'Google for this account’s email');
  assert.ok(fs.existsSync(token));
  // Signing in with Google again (for the payment settings) sends the same kind of proof.
  routes['/v1/me/reauth'] = [200, { ok: true, signedInAt: 1 }];
  assert.deepEqual(await hub.reauth({ provider: 'google' }), { ok: true, signedInAt: 1 });
  assert.deepEqual(Object.keys(asked.at(-1).body).sort(), ['idToken', 'provider']);
  org._resetFeatures();
});
