// The connect flow in real Kea browser windows, against the local stand-in service (fixtures/fakeService.cjs: a
// website with sign-in, sign-up, an emailed code, a "prove you're human" check and an API keys page; its API for the
// key check; a sign-in provider). The engine is the scripted stand-in (fixtures/standinEngine.cjs): no AI, no real
// site, no real account, a throwaway data folder. fixtures/connectElectron.cjs plays the person for what only a
// person does.
//   node --test test/connect/connect-electron.test.mjs
// CONNECT_SHOTS=<folder> keeps a picture of the window at each step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const skip = !fs.existsSync(exe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;

function scenarios(names) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env };
    delete e.ELECTRON_RUN_AS_NODE;
    for (const k of ['KEA_CONNECT_STANDIN', 'KEA_CONNECT_FAKE_SITE', 'KEA_KEYCHECK_FAKE', 'CONNECT_SCRIPT', 'CONNECT_TRANSCRIPT']) delete e[k];
    const p = spawn(exe, [path.join(here, 'fixtures', 'connectElectron.cjs'), ...names], { cwd: root, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => (p.kill(), reject(new Error(`Electron didn’t finish in time.\n${out}\n${err.slice(-2000)}`))), 200_000);
    p.on('exit', () => {
      clearTimeout(t);
      const by = {};
      for (const l of out.split(/\r?\n/)) if (l.startsWith('@@ ')) by[JSON.parse(l.slice(3)).scenario] = JSON.parse(l.slice(3));
      if (by.error) return reject(new Error(by.error.error));
      resolve(by);
    });
  });
}
const waitedOn = (r) => r.waited.map((w) => w.text.replace(/^Waiting for you: /, ''));

let ran = null;
// (Four Electron copies at once, each with its own test site and data folder, to keep the wait short.)
const all = () => (ran ||= Promise.all([scenarios(['signup']), scenarios(['typed']), scenarios(['paid', 'ownai', 'oauth']), scenarios(['slow'])]).then((parts) => Object.assign({}, ...parts)));

test('no account: Kea makes one, the person only types the code and does the check, Kea makes the key and saves it', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).signup;
  assert.deepEqual(r.result, { ok: true, route: 'agent', connection: 'ElevenLabs key', words: 'ElevenLabs is connected and the key works.' });
  // The account: made with the one thing Kea asked for (the email) and a password Kea made, kept in the vault.
  assert.deepEqual(r.lines.filter((l) => l.startsWith('ask:')), ['ask: Which email should Kea open your ElevenLabs account with?']);
  assert.deepEqual(r.account, { made: true, name: 'Sam Rivera' });
  assert.equal(r.vault.length, 1);
  assert.equal(r.vault[0].username, 'sam@example.test');
  assert.equal(r.vault[0].made, true);
  assert.equal(r.vaultMatchesSite, true, 'the password in the vault is the one the site has');
  assert.equal(r.passwordLength, 20);
  // What the person did: said they have no account, typed the code, did the check. Each with its one thing outlined.
  assert.deepEqual(waitedOn(r), ['sign in to 127.0.0.1', 'type the code from your email', 'do the “prove you’re human” check']);
  assert.equal(r.waited[0].line.button, 'I have no account: make one');
  assert.match(r.waited[0].outlined, /^FORM:/);
  assert.equal(r.waited[1].outlined, 'INPUT:code');
  assert.equal(r.waited[1].line.kind, 'need');
  assert.match(r.waited[1].title, /^Kea needs you: type the code/);
  assert.equal(r.waited[2].outlined, 'DIV:h-captcha');
  // The key: the one the site made, checked with the service, saved encrypted for the service's own hosts.
  assert.equal(r.savedKeyIsTheSitesKey, true);
  assert.deepEqual(r.connections, [{ name: 'ElevenLabs key', kind: 'header', hosts: ['api.elevenlabs.io'] }]);
  assert.deepEqual(r.hits, ['signup', 'code', 'human', 'api']);
  // The engine never saw the password, the key or the code: nothing in anything it was given.
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.engineSawCode, false);
  // How it ran: its own tools only, no web tools, and its AI use under "connect:agent".
  assert.deepEqual(r.spec, { tools: 'own', web: false, feature: 'connect:agent', callFeature: 'connect:agent', offered: ['connect_open', 'connect_read', 'connect_click', 'connect_type', 'connect_sign_in', 'connect_sign_up', 'connect_hand_over', 'connect_save_key', 'connect_remember', 'connect_fail'], chat: true });
  assert.equal(r.calls.includes('connect_save_key'), true);
  // What worked is in the site's memory, without the key.
  assert.match(r.memory.body, /## What worked\n- Kea made the key saved as “ElevenLabs key” here on \d{4}-\d\d-\d\d\./);
  assert.match(r.memory.body, /## Where things are\n- Keys are made on the “API keys” page/);
  assert.equal(r.memory.urls[0].title, 'API keys');
  assert.equal(r.memoryHasSecret, false);
  assert.equal(r.windows, 0, 'its window is closed when it ends');
  // The lines the person saw, in order.
  assert.deepEqual(r.lines.filter((l) => l.startsWith('line:')), ['line: Opening ElevenLabs', 'line: Looking at 127.0.0.1', 'line: Making you an account', 'line: Making your ElevenLabs account (its password is in Kea’s vault)', 'line: Carrying on', 'line: Carrying on', 'line: Saving the key']);
});

test('signed out later: Kea signs in from the vault by itself, with nothing for the person to do', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).signin;
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.deepEqual(r.waited, []);
  assert.deepEqual(r.lines, ['line: Opening ElevenLabs', 'line: Looking at 127.0.0.1', 'line: Signing in to 127.0.0.1', 'line: Saving the key']);
  assert.equal(r.newKey, true);
  assert.equal(r.savedKeyIsTheNewKey, true, 'the new key replaced the old one under the same name');
  assert.equal(r.connections, 1);
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.memoryUsed, true, 'what worked last time is given to the run');
  assert.deepEqual(r.already, { ok: true, route: 'already', connection: 'ElevenLabs key', words: 'ElevenLabs is already connected.' });
});

test('an account the person has: they sign in once in the window, Kea keeps it and carries on', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).typed;
  assert.equal(r.result.ok, true, JSON.stringify(r));
  assert.deepEqual(waitedOn(r), ['sign in to 127.0.0.1']);
  assert.deepEqual(r.vault.map((v) => [v.site, v.username, !!v.made]), [['127.0.0.1', 'pat@example.test', false]]);
  assert.equal(r.vaultHasTyped, true);
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.saved, true);
});

test('a person slower than one wait: the wait is asked again until it is done, never failed', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).slow;
  assert.deepEqual(r.result, { ok: true, route: 'agent', connection: 'ElevenLabs key', words: 'ElevenLabs is connected and the key works.' });
  for (const tool of ['connect_sign_in', 'connect_sign_up', 'connect_hand_over']) assert.ok(r.notYet.includes(tool), `${tool} came back “not yet” at least once: ${r.notYet}`);
  assert.equal(r.failedCalls, 0);
  assert.equal(r.asks, 1, 'the email is asked for once, however long the answer takes');
  assert.equal(r.windows, 0);
});

test('Kea never pays; a shut window and Stop end it with plain words and nothing saved', { skip, timeout: 300_000 }, async () => {
  const r = await all();
  assert.deepEqual(r.paid.result, { ok: false, error: 'This service only gives API keys on a paid plan, and Kea never pays for one.' });
  assert.equal(r.paid.upgraded, false, 'the paid plan button was never pressed');
  assert.equal(r.paid.connections, 0);
  assert.deepEqual(r.shut.result, { ok: false, error: 'You closed the window, so Kea stopped.', stopped: true });
  assert.deepEqual(r.stop.result, { ok: false, error: 'Stopped.', stopped: true });
  for (const k of ['paid', 'shut', 'stop']) assert.equal(r[k].windows, 0, k);
  // On Kea's included AI nothing is opened.
  assert.equal(r.ownai.result.needs, 'own-ai');
  assert.equal(r.ownai.windows, 0);
  assert.deepEqual(r.ownai.lines, []);
});

test('a service’s own sign-in (OAuth): its page in a Kea window, signed in from the vault, the person presses Allow', { skip, timeout: 300_000 }, async () => {
  const r = await all();
  assert.deepEqual(r.oauth.result, { ok: true, saved: 'Fake Cloud', hasToken: true });
  assert.deepEqual(r.oauth.lines, ['line: Opening Fake Cloud’s sign-in', 'line: Signing in to 127.0.0.1', 'waiting: Waiting for you: press Allow to let Kea use Fake Cloud']);
  assert.equal(r.oauth.waited[0].outlined, 'BUTTON:answer', 'the Allow button is the one thing outlined');
  assert.deepEqual(r.oauth.hits.filter((h) => h.startsWith('oauth')), ['oauth-login', 'oauth-allow', 'oauth-token']);
  assert.equal(r.oauth.tokenWorks, true);
  assert.deepEqual(r.oauth.connections, [{ name: 'Fake Cloud', kind: 'oauth' }]);
  assert.equal(r.oauth.windows, 0);
  // Cancel, or shutting the window: plain words at once, nothing new saved.
  assert.deepEqual(r['oauth-denied'].result, { ok: false, error: 'You didn’t allow access, so nothing was saved.' });
  assert.equal(r['oauth-denied'].connections, 1);
  assert.deepEqual(r['oauth-shut'].result, { ok: false, error: 'You closed the sign-in window, so nothing was connected.' });
  assert.ok(r['oauth-shut'].ms < 30_000, `ended in ${r['oauth-shut'].ms} ms, not after the sign-in’s five minutes`);
});
