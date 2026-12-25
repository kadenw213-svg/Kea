// Connecting an AI program (electron/core/engine/setup.cjs), the parts that need no window: which AI works the
// sign-in page, Google's sign-in always in the person's own browser, the plan Gemini CLI needs, and the daily update
// (never a copy the person installed; the last good version back when the new one loses the sign-in). Stand-ins for
// the downloads (standins/downloads.cjs) and for everything else; no real program, no AI.
//   node --test test/engines/setup.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../../electron/core/engine/setup.cjs');
const I = require('../../electron/core/engine/install.cjs');
const downloads = require('./standins/downloads.cjs');

const base = (o = {}) => ({
  status: async () => ({ installed: false, loggedIn: false }),
  chosen: () => ({ engine: 'kea-account', model: '', effort: 'medium' }),
  account: () => ({ email: 'sam@example.test', name: 'Sam', signedIn: true }),
  setting: (_k, d) => d,
  version: () => '0.0.0',
  browser: { loginFor: () => null, canReadCodes: () => true },
  ...o
});

test('the AI that works the sign-in page: the person’s own when another is ready, else Kea’s included AI, else none', async () => {
  try {
    S._test.setDeps(base());
    assert.deepEqual(await S.driver('claude-code'), { engine: 'kea-account', model: '', effort: 'medium' });
    // Signed out of Kea, and nothing of their own: nobody to work the page (the person's own browser, then).
    S._test.setDeps(base({ account: () => ({ email: '', name: '', signedIn: false }) }));
    assert.equal(await S.driver('claude-code'), null);
    // Codex is ready: it signs Claude in. Never the program being connected.
    S._test.setDeps(base({ status: async (id) => ({ installed: true, loggedIn: id === 'codex' || id === 'claude-code' }) }));
    assert.equal((await S.driver('claude-code')).engine, 'codex');
    // The chosen one first, when it is ready.
    S._test.setDeps(base({ chosen: () => ({ engine: 'antigravity', model: 'x', effort: 'high' }), status: async () => ({ installed: true, loggedIn: true }) }));
    assert.deepEqual(await S.driver('claude-code'), { engine: 'antigravity', model: 'x', effort: 'high' });
  } finally {
    S._test.setDeps(null);
  }
});

test('Google’s sign-in is always the person’s own browser, with no AI; Gemini CLI on a free account says to use Antigravity', async () => {
  const began = [];
  let agents = 0;
  let signed = false;
  const deps = (id, done) =>
    base({
      install: { ...I, install: async () => assert.fail('nothing to install') },
      program: async () => ({ cmd: ['x'], env: {} }),
      status: async () => ({ installed: true, loggedIn: signed, account: signed ? 'sam@example.test' : '' }),
      signIn: { GOOGLE: ['antigravity', 'gemini-cli'], begin: (i, _p, o) => (began.push([i, o.ownBrowser]), { url: Promise.resolve(''), back: '', onPage: () => false, done: Promise.resolve().then(() => done()), cancel() {} }) },
      agent: { start: () => (agents++, assert.fail('no agent for a Google sign-in')) }
    });
  try {
    S._test.setDeps(deps('antigravity', () => ((signed = true), { ok: true })));
    const lines = [];
    const r = await S.connect('antigravity', { emit: (e) => lines.push(`${e.type}: ${e.text}`) });
    assert.deepEqual(r, { ok: true, route: 'engine', engine: 'antigravity', connection: 'Antigravity', words: 'Antigravity is connected as sam@example.test.' });
    assert.deepEqual(lines, ['line: Connecting Antigravity', 'line: Opening Google’s sign-in in your browser', 'waiting: Waiting for you: sign in to Google in your browser (choose your Google account and allow access)', 'line: Checking Antigravity']);
    signed = false;
    S._test.setDeps(deps('gemini-cli', () => ({ ok: false, needsPlan: true })));
    const g = await S.connect('gemini-cli', {});
    // (Google's free program is offered, never a purchase.)
    assert.deepEqual([g.ok, g.switchTo, g.needsPurchase, g.link], [false, 'antigravity', undefined, 'https://geminicli.com/plans/']);
    assert.match(g.error, /Gemini CLI no longer runs on a free Google account\. Antigravity is Google’s free one: choose it instead\./);
    assert.deepEqual(began, [['antigravity', true], ['gemini-cli', true]]);
    assert.equal(agents, 0);
  } finally {
    S._test.setDeps(null);
  }
});

test('a plan the program needs: one needsPurchase; Connect offers it, and once it is paid for the program is asked again and Connect carries on', async () => {
  const flow = require('../../electron/core/connect/connectFlow.cjs');
  let plan = 'free';
  let asked = 0;
  const started = [];
  // (The connecting run that gets the checkout ready, played here: `pays` is what the person did with the approval card.)
  const agentWith = (pays) => ({
    start: (o) => {
      started.push(o);
      o.emit({ type: 'purchase', id: 'p1' });
      o.emit({ type: 'waiting', text: `${o.service.needs} needs ${o.service.plan}, $20/month. Set it up?` });
      if (pays === 'yes') plan = 'pro';
      return { stop() {}, done: Promise.resolve(pays === 'yes' || pays === 'lag' ? { ok: true, paid: { item: o.service.plan } } : { ok: false, error: `You said no to buying ${o.service.plan}, so nothing was bought.` }) };
    }
  });
  const deps = (o = {}) =>
    base({
      install: { ...I, install: async () => assert.fail('nothing to install') },
      program: async () => ({ cmd: ['x'], env: {} }),
      status: async (id) => (id === 'claude-code' ? (asked++, { installed: true, loggedIn: true, account: 'sam@example.test', plan }) : { installed: false, loggedIn: false }),
      planTries: 2,
      planWait: 1,
      ...o
    });
  const go = (lines = []) => flow.connect({ engine: 'claude-code' }, { setup: S, emit: (e) => lines.push(e.type === 'purchase' ? `purchase: ${e.id}` : `${e.type}: ${e.text}`) });
  try {
    // What the install flow answers by itself: signed in, on a free account.
    S._test.setDeps(deps());
    assert.deepEqual(await S.connect('claude-code', {}), {
      ok: false,
      engine: 'claude-code',
      needsPurchase: { vendor: 'Anthropic', plan: 'Claude Pro', price: '$20/month', url: 'https://claude.ai/upgrade' },
      why: 'for Claude Code',
      error: 'Claude Code needs Claude Pro, $20/month.',
      link: 'https://claude.ai/upgrade'
    });
    // The person approves: bought once, the program asked again, connected.
    flow._test.setDeps({ agent: agentWith('yes') });
    const lines = [];
    assert.deepEqual(await go(lines), { ok: true, route: 'engine', engine: 'claude-code', connection: 'Claude', words: 'Claude is connected as sam@example.test.' });
    assert.deepEqual(lines, ['line: Connecting Claude', 'purchase: p1', 'waiting: Claude Code needs Claude Pro, $20/month. Set it up?', 'line: Carrying on', 'line: Connecting Claude']);
    assert.equal(started.length, 1);
    assert.deepEqual(started[0].service, { name: 'Anthropic', kind: 'plan', plan: 'Claude Pro', price: '$20/month', start: 'https://claude.ai/upgrade', hosts: ['claude.ai'], needs: 'Claude Code' });
    // (The checkout is got ready by Kea's included AI when the person has no other: never by the program that has no plan.)
    assert.deepEqual([started[0].driver, started[0].why], [{ engine: 'kea-account', model: '', effort: 'medium' }, 'for Claude Code']);
    // They say no: nothing bought, and the maker's own page is there for doing it by hand ("Set it up yourself").
    plan = 'free';
    started.length = 0;
    flow._test.setDeps({ agent: agentWith('no') });
    assert.deepEqual(await go(), { ok: false, error: 'You said no to buying Claude Pro, so nothing was bought.', link: 'https://claude.ai/upgrade' });
    // Paid for, and the program still says free: asked a few times, then plain words. Never a second purchase.
    started.length = 0;
    asked = 0;
    flow._test.setDeps({ agent: agentWith('lag') });
    assert.deepEqual(await go(), { ok: false, engine: 'claude-code', error: 'Claude Pro was paid for, but Claude Code doesn’t see it yet. Try again in a minute.', link: 'https://claude.ai/upgrade' });
    assert.deepEqual([started.length, asked], [1, 4], 'one purchase; the program asked once before it and three times after');
    // No AI to get the checkout ready (signed out of Kea, nothing else connected): nothing is opened.
    started.length = 0;
    S._test.setDeps(deps({ account: () => ({ email: '', name: '', signedIn: false }) }));
    const none = await go();
    assert.deepEqual([none.ok, none.link, started.length], [false, 'https://claude.ai/upgrade', 0]);
    assert.match(none.error, /^Claude Code needs Claude Pro, \$20\/month\. Kea has no AI ready to get it for you/);
    // What the maker's page said during the sign-in: its plan and price are used; its address only on the maker's own site.
    for (const [url, want] of [['https://evil.example/buy', 'https://claude.ai/upgrade'], ['https://claude.ai/settings/billing', 'https://claude.ai/settings/billing'], ['https://notclaude.ai/x', 'https://claude.ai/upgrade']]) {
      let signedIn = false;
      S._test.setDeps(
        deps({
          status: async () => ({ installed: true, loggedIn: signedIn, plan: '' }),
          signIn: { GOOGLE: [], begin: () => ({ url: Promise.resolve('https://claude.ai/oauth'), back: '', onPage: () => false, done: new Promise(() => {}), cancel() {} }) },
          agent: { start: () => ({ stop() {}, done: Promise.resolve({ ok: false, needsPurchase: { vendor: 'Anthropic', plan: 'Claude Max', price: '$100 a month', url } }) }) }
        })
      );
      void signedIn;
      assert.deepEqual((await S.connect('claude-code', {})).needsPurchase, { vendor: 'Anthropic', plan: 'Claude Max', price: '$100 a month', url: want });
    }
  } finally {
    S._test.setDeps(null);
    flow._test.setDeps(null);
  }
});

test('a download that fails ends in plain words, with the maker’s own page for doing it by hand', async () => {
  try {
    S._test.setDeps(base({ program: async () => null, install: { ...I, install: async () => Promise.reject(new I.InstallError('blocked', 'codex')) } }));
    const r = await S.connect('codex', {});
    assert.deepEqual([r.ok, r.kind, r.link], [false, 'blocked', 'https://developers.openai.com/codex/cli']);
    assert.doesNotMatch(r.error, /npm|terminal|PATH|\.exe/i);
  } finally {
    S._test.setDeps(null);
  }
});

test('the daily update: Kea’s own copies only, and a new version that loses the sign-in is put back', async () => {
  const srv = await downloads.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-setup-update-'));
  const inst = I.create({ dir, sources: srv.sources, allowLocal: true, fetch: (u, o) => fetch(u, o), run: async (cmd) => ({ code: 0, out: `${(/version=(\S+)/.exec(fs.readFileSync(cmd[0], 'utf8')) || [])[1]}\n` }), tries: 2, wait: 5 });
  try {
    await inst.install('claude-code');
    await inst.install('codex');
    srv.release('claude-code', '2.0.0');
    srv.release('codex', '2.0.0');
    const asked = [];
    // (Claude Code 2.0.0 comes up signed out; Codex 2.0.0 keeps its sign-in.)
    const status = async (id) => (asked.push(id), { installed: true, loggedIn: !(id === 'claude-code' && inst.own(id).version === '2.0.0') });
    S._test.setDeps(base({ install: { ...I, ...inst }, status }));
    const out = await S.updateAll({ force: true });
    assert.deepEqual([inst.own('claude-code').version, inst.own('codex').version], ['1.0.0', '2.0.0']);
    assert.deepEqual(inst.state('claude-code').bad, ['2.0.0']);
    assert.deepEqual(Object.keys(out).sort(), ['claude-code', 'codex'], 'only what Kea installed');
    assert.ok(!asked.includes('gemini-cli') && !asked.includes('antigravity'));
    // Switched off (Advanced): nothing is looked at.
    srv.release('codex', '3.0.0');
    S._test.setDeps(base({ install: { ...I, ...inst }, status, setting: (k, d) => (k === 'ai.engineUpdates' ? false : d) }));
    assert.deepEqual(await S.updateAll({ force: true }), {});
    assert.equal(inst.own('codex').version, '2.0.0');
  } finally {
    S._test.setDeps(null);
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
