// Kea connecting an AI program by itself (electron/core/engine/setup.cjs through the one connect flow): it installs
// the program, signs in at the maker's site in a hidden Kea browser window (the person's email, the code from their
// mailbox, a new account when they have none), approves the program's own request, and says when a paid plan is
// needed. Everything outside Kea is a stand-in (fixtures/setupElectron.cjs says which): no real program, no real
// maker's site, no real account, no AI.
//   node --test test/engines/setup-electron.test.mjs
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
    for (const k of ['ELECTRON_RUN_AS_NODE', 'KEA_CONNECT_STANDIN', 'KEA_CONNECT_FAKE_SITE', 'KEA_FAKE_MAIL_CODES', 'CONNECT_SCRIPT', 'CONNECT_TRANSCRIPT', 'KEA_ENGINES_DIR', 'BROWSER']) delete e[k];
    const p = spawn(exe, [path.join(here, 'fixtures', 'setupElectron.cjs'), ...names], { cwd: root, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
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
let ran = null;
const all = () => (ran ||= Promise.all([scenarios(['claude', 'again', 'own']), scenarios(['codex', 'stuck']), scenarios(['plan'])]).then((parts) => Object.assign({}, ...parts)));
const INSTALL = ['line: Connecting Claude', 'line: Getting Claude Code', 'line: Checking Claude Code against Anthropic’s checksum', 'line: Setting Claude Code up'];

test('Claude: Kea installs Claude Code, signs in with the emailed code, authorizes, and hands the program its code', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).claude;
  assert.deepEqual(r.result, { ok: true, route: 'engine', engine: 'claude-code', connection: 'Claude', words: 'Claude is connected as sam@example.test.' });
  // What the person saw: a few plain lines, nothing to do, and no window.
  assert.deepEqual(r.lines, [...INSTALL, 'line: Signing in to Anthropic', 'line: Entering the code', 'line: Checking Claude']);
  assert.equal(r.visible, 0, 'no window was shown');
  assert.equal(r.outside, 0, 'the person’s own browser was not opened');
  assert.deepEqual([r.installed, r.downloads], ['1.0.0', 1]);
  assert.deepEqual(r.hits, ['vendor-login', 'vendor-code', 'vendor-authorize', 'vendor-redeem']);
  assert.deepEqual(r.signedIn, { loggedIn: true, email: 'sam@example.test', plan: 'pro' });
  // The AI that worked the page: Kea's included AI (no AI of the person's own yet), recorded as setup, and it never
  // saw the emailed code or the code for the program.
  assert.deepEqual([r.engine, r.feature], [['kea-account'], ['setup:engine']]);
  assert.deepEqual(r.tools, ['connect_open', 'connect_type', 'connect_click', 'connect_verify', 'connect_click', 'connect_read']);
  assert.deepEqual([r.sawMailCode, r.sawProgramCode], [false, false]);
});

test('Codex with no ChatGPT account: the account is made with the person’s email, and the sign-in comes back to the program', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).codex;
  assert.deepEqual(r.result, { ok: true, route: 'engine', engine: 'codex', connection: 'Codex', words: 'Codex is connected as sam@example.test.' });
  assert.equal(r.accountMade, true);
  assert.deepEqual(r.hits, ['vendor-account-made', 'vendor-code', 'vendor-authorize', 'vendor-redeem']);
  assert.deepEqual([r.visible, r.outside, r.sawMailCode], [0, 0, false]);
  assert.deepEqual(r.lines.slice(-3), ['line: Signing in to ChatGPT', 'line: Entering the code', 'line: Checking Codex']);
});

test('a plan is needed: everything else is done, and the result is one needsPurchase; Kea never presses a pay button', { skip, timeout: 300_000 }, async () => {
  const { plan, planPage } = await all();
  // Signed in on a free account: the program says so afterwards.
  assert.deepEqual(plan.result, {
    ok: false,
    engine: 'claude-code',
    needsPurchase: { vendor: 'Anthropic', plan: 'Claude Pro or Max', price: 'from $20 a month', url: 'https://claude.ai/upgrade' },
    error: 'You’re signed in, and Claude Code is set up. Claude Code runs only on a paid Claude plan (Pro or Max).'
  });
  assert.equal(plan.signedIn.loggedIn, true);
  // The maker's page says it first: the engine's press on "Subscribe" is refused, and it reports the plan as the page has it.
  assert.equal(planPage.refused, true);
  assert.ok(!planPage.hits.includes('vendor-PAID'), 'nothing was paid');
  assert.deepEqual(planPage.tools.slice(-2), ['connect_click', 'connect_needs_plan']);
  assert.equal(planPage.result.ok, false);
  assert.deepEqual([planPage.result.needsPurchase.vendor, planPage.result.needsPurchase.plan, planPage.result.needsPurchase.price], ['Anthropic', 'Anthropic Pro', '$20 a month']);
  assert.match(planPage.result.needsPurchase.url, /^https:\/\/127\.0\.0\.1:\d+\/vendor\/claude\/authorize$/);
});

test('no mailbox Kea can read, or a run that gets stuck: the sign-in opens in the person’s own browser instead', { skip, timeout: 300_000 }, async () => {
  const { own, stuck } = await all();
  assert.equal(own.result.ok, true);
  assert.deepEqual(own.lines.slice(-3), ['line: Opening Anthropic’s sign-in in your browser', 'waiting: Waiting for you: sign in to Anthropic in your browser', 'line: Checking Claude']);
  assert.deepEqual([own.outside, own.tools.length, own.engine.length], [1, 0, 0], 'no AI ran');
  assert.equal(stuck.result.ok, true);
  assert.deepEqual(stuck.tools, ['connect_open', 'connect_fail']);
  assert.deepEqual(stuck.lines.slice(-4), ['line: Signing in to Anthropic', 'line: Kea couldn’t finish Anthropic’s sign-in by itself. Opening it in your browser', 'waiting: Waiting for you: sign in to Anthropic in your browser', 'line: Checking Claude']);
});

test('already installed and signed in: nothing is downloaded and no sign-in starts', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).again;
  assert.deepEqual([r.result.ok, r.lines, r.downloads, r.hits], [true, ['line: Connecting Claude'], 0, []]);
});
