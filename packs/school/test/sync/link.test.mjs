// Linking a class site is a Connect, and its sign-in is kept in Kea's one password vault (the rebuild's Stage 9).
//   node --test packs/school/test/sync/link.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-school-link-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false, 'privacy.shareUsage': false }));
// (Windows' own protection, stood in for: "encrypted" text is marked so a plain file is never mistaken for one.)
let protectedNow = true;
electron.safeStorage.isEncryptionAvailable = () => protectedNow;
electron.safeStorage.encryptString = (s) => Buffer.from(`enc:${s}`);
electron.safeStorage.decryptString = (b) => String(b).replace(/^enc:/, '');

const flow = require('../../../../electron/core/connect/connectFlow.cjs');
const vault = require('../../../../electron/core/logins/vault.cjs');
const profiles = require('../../main/profiles.cjs');
const browser = require('../../main/browser.cjs');
const link = require('../../main/sync/link.cjs');

test('a Connect request for a class site is School’s: by name, with the address from its own field, the site, or the words', () => {
  for (const service of ['my class site', 'school site', 'D2L', 'Brightspace', 'Canvas', 'course website', 'my school login']) assert.equal(link.matches({ service }), true, service);
  for (const service of ['OpenAI', 'Slack', 'Google Classroom', 'class notes app']) assert.equal(link.matches({ service }), false, service);
  assert.equal(link.matches({ service: 'Canvas', mcpUrl: 'https://mcp.example.com' }), false, 'a connector is a connector');
  assert.equal(link.matches({ connector: 'class-site' }), true);
  assert.equal(link.addressIn({ address: 'https://learn.example.edu/d2l/home' }), 'https://learn.example.edu/d2l/home');
  assert.equal(link.addressIn({ service: 'my class site https://learn.example.edu/d2l/home.' }), 'https://learn.example.edu/d2l/home');
  assert.equal(link.addressIn({ site: { host: 'school.instructure.com' } }), 'https://school.instructure.com');
  assert.equal(link.addressIn({ service: 'class site http://learn.example.edu' }), '', 'never a plain http address');
});

test('the core’s connect run hands it to the pack that brought the connector, with the same lines and answer; nothing else changes route', async () => {
  const lines = [];
  const seen = [];
  const packConnectors = () => [
    { id: 'other', label: 'Other', matches: () => false, connect: async () => ({ ok: true }) },
    { id: 'class-site', label: 'Your class site', matches: (i) => link.matches(i), connect: async (input, run) => (seen.push(input), run.line('Opening learn.example.edu'), { ok: true, connection: 'Class site', words: 'Your class site (learn.example.edu) is linked.' }) }
  ];
  const r = await flow.connect({ service: 'my class site', address: 'https://learn.example.edu/d2l/home' }, { packConnectors, emit: (e) => lines.push(e) });
  assert.deepEqual(r, { ok: true, route: 'pack', connection: 'Class site', words: 'Your class site (learn.example.edu) is linked.' });
  assert.deepEqual(lines, [{ type: 'line', text: 'Opening learn.example.edu' }]);
  assert.equal(seen[0].address, 'https://learn.example.edu/d2l/home');
  const failed = await flow.connect({ service: 'canvas' }, { packConnectors: () => [{ id: 'class-site', label: 'Your class site', matches: () => true, connect: async () => ({ ok: false, error: 'Give your class site’s address.' }) }] });
  assert.deepEqual(failed, { ok: false, error: 'Give your class site’s address.' });
  // A service that is not a pack's goes the way it always did (here: one Kea doesn't know, said plainly).
  const other = await flow.connect({ service: 'Nonesuch Service' }, { packConnectors, ctx: () => ({ services: [], guides: {}, presets: {}, saved: [], mcpServers: [], knownMcp: [] }) });
  assert.equal(other.ok, false);
  assert.match(other.error, /doesn’t know a service called “Nonesuch Service”/);
});

test('linking: the address is saved, Kea signs in, and the class sync starts; an unfinished sign-in and a second site say what to do', async () => {
  const calls = [];
  let info = { home: '', host: '', remembers: false };
  let signedIn = false;
  link._test.deps.browser = () => ({
    schoolInfo: () => info,
    setHome: (home, platform) => (calls.push(['setHome', home, platform || '']), (info = { home, host: new URL(home).host, remembers: false })),
    status: async () => ({ setUp: !!info.home, signedIn, home: info.home }),
    signIn: async (remember) => (calls.push(['signIn', remember]), { signedIn: true })
  });
  link._test.deps.live = () => ({ syncNow: async (o) => (calls.push(['sync', o.only]), {}) });
  const said = [];
  assert.match((await link.connect({ service: 'my class site' })).error, /Give your class site’s address/);
  const r = await link.connect({ service: 'my class site', address: 'https://learn.example.edu/d2l/home' }, { line: (t) => said.push(t), emit: (e) => said.push(e.text) });
  assert.deepEqual(r, { ok: true, connection: 'Class site', words: 'Your class site (learn.example.edu) is linked. Kea is reading your classes.' });
  assert.deepEqual(calls, [['setHome', 'https://learn.example.edu/d2l/home', ''], ['signIn', true], ['sync', profiles.home()]]);
  assert.equal(said[0], 'Opening learn.example.edu');
  assert.match(said[1], /Sign in to learn\.example\.edu in the window Kea opened\. Kea keeps the sign-in in its password vault/);
  signedIn = true;
  assert.match((await link.connect({ service: 'class site' })).words, /is linked and signed in/);
  assert.match((await link.connect({ service: 'class site', address: 'https://other.example.edu' })).error, /Kea is linked to learn\.example\.edu already/);
  assert.deepEqual(await link.status(), { connected: true, setUp: true, site: 'learn.example.edu' });
});

test('the class site’s sign-in is in Kea’s password vault: school.bin keeps the host and user name, never the password', () => {
  const file = path.join(profiles.paths().dir, 'school.bin');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A sign-in an older Kea kept by itself, with its password.
  const old = { home: 'https://learn.example.edu/d2l/home', schoolLoginHost: 'sso.example.edu', logins: { 'sso.example.edu': { host: 'sso.example.edu', user: 'student1', pass: 'correct horse', userField: 'j_username', passField: 'j_password' }, localhost: { host: 'localhost', user: 'dev', pass: 'local-only' } } };
  fs.writeFileSync(file, electron.safeStorage.encryptString(JSON.stringify(old)));
  assert.equal(browser.adoptLogins(), 1);
  const kept = JSON.parse(electron.safeStorage.decryptString(fs.readFileSync(file)));
  assert.deepEqual(kept.logins['sso.example.edu'], { host: 'sso.example.edu', user: 'student1', userField: 'j_username', passField: 'j_password', vault: true });
  assert.ok(!fs.readFileSync(file, 'utf8').includes('correct horse'));
  // (A host the vault won't take, not a site's name: left exactly as it was, so it still signs in.)
  assert.deepEqual(kept.logins.localhost, old.logins.localhost);
  assert.deepEqual(vault.main().list().map((x) => [x.site, x.username]), [['sso.example.edu', 'student1']]);
  assert.equal(vault.main().secretFor('sso.example.edu', 'student1').password, 'correct horse');
  assert.equal(vault.main().secretFor('sso.example.edu', 'someone-else'), null);
  assert.equal(browser.adoptLogins(), 0, 'once');
  const info = browser.schoolInfo();
  assert.deepEqual([info.remembers, info.loginHost, info.loginHosts], [true, 'sso.example.edu', ['sso.example.edu', 'localhost']]);
  // Forgetting the sign-in takes it out of the vault too.
  browser.forgetLogin();
  assert.deepEqual(vault.main().list(), []);
  assert.equal(browser.schoolInfo().remembers, false);
});

test('when Windows can’t protect a password, nothing moves and the sign-in is kept as before', () => {
  const file = path.join(profiles.paths().dir, 'school.bin');
  protectedNow = false;
  try {
    const old = { home: 'https://learn.example.edu/d2l/home', logins: { 'learn.example.edu': { host: 'learn.example.edu', user: 'student1', pass: 'pw' } } };
    fs.writeFileSync(file, JSON.stringify(old));
    assert.equal(browser.adoptLogins(), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).logins, old.logins);
  } finally {
    protectedNow = true;
  }
});
