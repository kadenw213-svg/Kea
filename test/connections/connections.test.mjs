// Connections (src/lib/connections.ts): what each connection's state is from what the window knows, the Connected and
// Add a connection lists, and searching them. Bundled for Node the way the app bundles it.
//   node --test test/connections/connections.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let C;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-connections-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/lib/connections.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  C = require(out);
  fs.rmSync(out, { force: true });
});

const signedOut = () => ({
  ...C.NO_FACTS,
  account: { state: 'none', email: null, signedIn: false, reachable: true, canSignIn: true },
  sync: { kind: 'kea', label: 'Kea cloud', locked: true },
  plus: { allowed: false, claudePlan: true },
  plan: { loggedIn: false, email: '' },
  ownAi: [],
  google: { configured: true, drive: false, contacts: false, mail: false, email: null },
  gcal: { connected: false, email: null, error: null },
  calLink: { enabled: false, signedIn: false },
  drives: [
    { id: 'onedrive', label: 'OneDrive', installed: true, accounts: [] },
    { id: 'dropbox', label: 'Dropbox', installed: false, accounts: [] }
  ],
  sites: [],
  orgs: [],
  phones: [],
  pipe: [],
  control: { enabled: false, clients: 0 }
});
const signedIn = () => ({
  ...signedOut(),
  account: { state: 'online', email: 'sam@example.com', signedIn: true, reachable: true, canSignIn: true },
  sync: { kind: 'kea', label: 'Kea cloud', locked: false, available: true },
  plus: { allowed: true, claudePlan: true }
});
const byKey = (items, k) => items.find((i) => i.key === k);

test('a new person: only Kea-account-free things are offered, the rest say they need an account', () => {
  const items = C.connectionItems(signedOut());
  const { connected, available } = C.splitConnections(items);
  assert.equal(byKey(items, 'kea-account').state, 'off');
  assert.equal(byKey(items, 'ai-kea').state, 'needs-account');
  assert.equal(byKey(items, 'phone').state, 'needs-account');
  assert.equal(byKey(items, 'ai-own').state, 'needs-plus', 'own AI is Kea Plus');
  assert.equal(byKey(items, 'ai-plan').state, 'needs-plus', 'own Claude plan is Kea Plus');
  // Kea cloud waiting for the account online is a connected place with a problem, not a broken screen.
  assert.equal(byKey(items, 'sync').state, 'problem');
  assert.deepEqual(connected.map((i) => i.key), ['sync']);
  assert.ok(available.some((i) => i.key === 'google'));
  assert.ok(available.some((i) => i.key === 'drive:onedrive') && available.some((i) => i.key === 'drive:dropbox'));
  assert.ok(!available.some((i) => i.key === 'ai-claude-key' || i.key === 'ai-connectors'), 'only-when-connected entries are never offered');
});

test('signed in with Google, a phone, a class site, an own AI and a pipeline sign-in: all under Connected', () => {
  const f = {
    ...signedIn(),
    google: { configured: true, drive: true, contacts: true, mail: true, email: 'sam@gmail.com' },
    gcal: { connected: true, email: 'sam@gmail.com', error: null },
    phones: [{ name: 'Pixel 9' }],
    sites: [{ id: 's1', label: 'Front Range CC', home: 'https://frcc.desire2learn.com', lastCheck: { ok: true, label: 'today' } }, { id: 's2', label: 'Unused', home: '', lastCheck: null }],
    ownAi: [{ id: 'c1', name: 'My OpenAI', provider: 'OpenAI' }],
    pipe: [{ id: 'p1', name: 'HubSpot', kind: 'oauth', signInAgain: false }, { id: 'p2', name: 'Zoom', kind: 'oauth', signInAgain: true }],
    drives: [{ id: 'onedrive', label: 'OneDrive', installed: true, accounts: [{ label: 'Personal' }] }],
    control: { enabled: true, clients: 2 }
  };
  const items = C.connectionItems(f);
  const { connected, available } = C.splitConnections(items);
  const keys = connected.map((i) => i.key);
  for (const k of ['kea-account', 'sync', 'ai-kea', 'ai-own:c1', 'google', 'gcal', 'drive:onedrive', 'site:s1', 'phone', 'pipe:p1', 'pipe:p2', 'control']) assert.ok(keys.includes(k), `${k} connected`);
  assert.ok(!keys.includes('site:s2'), 'a class site never set up is not a connection');
  assert.equal(byKey(items, 'pipe:p2').state, 'problem', 'a sign-in the service refused needs a look');
  assert.match(byKey(items, 'kea-account').detail, /sam@example\.com/);
  assert.match(byKey(items, 'control').detail, /2 apps/);
  // Kinds you can have several of stay offered ("Add another").
  for (const k of ['ai-own', 'site', 'pipe', 'org']) assert.ok(available.some((i) => i.key === k), `${k} can be added again`);
  assert.ok(!available.some((i) => i.key === 'google'), 'Google fully connected is not offered again');
  assert.deepEqual(C.connectionCounts(items), { connected: connected.length, problems: 1 });
});

test('Google with only some parts, or a Google-less copy of Kea', () => {
  const part = C.connectionItems({ ...signedIn(), google: { configured: true, drive: true, contacts: false, mail: false, email: null } });
  assert.equal(byKey(part, 'google').state, 'problem');
  assert.match(byKey(part, 'google').detail, /Drive/);
  const none = C.connectionItems({ ...signedIn(), google: { configured: false, drive: false, contacts: false, mail: false, email: null }, gcal: null });
  assert.equal(byKey(none, 'google').state, 'unavailable');
  assert.equal(byKey(none, 'gcal').state, 'unavailable');
});

test('own Claude plan follows Kea Plus: used, waiting, switched off', () => {
  const on = C.connectionItems({ ...signedIn(), aiChoice: 'plan', aiRoute: 'plan', plan: { loggedIn: true, email: 'sam@x.com' } });
  assert.equal(byKey(on, 'ai-plan').state, 'on');
  const waits = C.connectionItems({ ...signedIn(), aiChoice: 'plan', aiRoute: 'kea', plus: { allowed: false, claudePlan: true } });
  assert.equal(byKey(waits, 'ai-plan').state, 'problem', 'chosen without Plus: shown as connected, waiting');
  assert.match(byKey(waits, 'ai-kea').detail, /until Kea Plus/);
  const off = C.connectionItems({ ...signedIn(), plus: { allowed: true, claudePlan: false } });
  assert.equal(byKey(off, 'ai-plan').state, 'unavailable');
  const own = C.connectionItems({ ...signedIn(), plus: { allowed: false, claudePlan: true }, ownAi: [{ id: 'c1', name: 'Mine', provider: 'OpenAI' }] });
  assert.equal(byKey(own, 'ai-own:c1').state, 'problem', 'saved own AI without Plus waits');
});

test('nothing known yet: everything is loading, nothing offered or connected', () => {
  const items = C.connectionItems(C.NO_FACTS);
  const { connected, available } = C.splitConnections(items);
  assert.equal(connected.length, 0);
  // (Only the off-by-default switches without a lookup can be offered.)
  assert.ok(available.every((i) => i.state !== 'loading'));
});

test('search finds by name, by what it does and by the words people use', () => {
  const items = C.connectionItems(signedIn());
  const top = (q) => C.searchConnections(items, q).map((i) => i.key);
  assert.equal(top('google')[0], 'google', 'name first');
  assert.ok(top('canvas').includes('site'), 'an LMS name finds Class site');
  assert.ok(top('chatgpt').includes('ai-own'));
  assert.ok(top('onedrive').includes('drive:onedrive'));
  assert.ok(top('phone').includes('phone'));
  assert.ok(top('slack').includes('pipe'));
  assert.ok(top('google drive').includes('google'), 'several words, all must match');
  assert.deepEqual(top('zzzz'), []);
  assert.equal(C.searchConnections(items, '  ').length, items.length, 'empty: everything');
  assert.ok(top('Kea’s').includes('ai-kea'), 'curly apostrophes match');
});

test('the tour walks the key ones, each a real catalog entry', () => {
  for (const k of C.TOUR_KEYS) assert.ok(C.CATALOG.some((d) => d.id === k), k);
  for (const d of C.CATALOG) {
    assert.ok(C.CATEGORY_ORDER.includes(d.category), `${d.id} category`);
    assert.doesNotMatch(`${d.name} ${d.blurb}`, /KeaC|Claude Code/, `${d.id}: plain names only`);
  }
});
