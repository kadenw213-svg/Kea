// Connect (electron/core/connect/connectFlow.cjs, connectAgent.cjs): which route a request takes, what the engine is
// and isn't shown (keys and passwords are hidden before a page reaches it), which chat is offered the connecting
// tools, and that no Connect in the window shows steps to follow, a link to open or a key box first.
// The whole flow in real windows: connect-electron.test.mjs.
//   node --test test/connect/connect.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return require('../worker/electronStub.cjs');
  return load.call(this, req, ...rest);
};
const flow = require('../../electron/core/connect/connectFlow.cjs');
const agent = require('../../electron/core/connect/connectAgent.cjs');
const ks = require('../../electron/core/connect/keyServices.cjs');
const oauth = require('../../electron/core/connect/oauth.cjs');
const mcpAuth = require('../../electron/core/connect/mcpAuth.cjs');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const ctx = (more = {}) => ({ services: ks.SERVICES, guides: ks.GUIDES, presets: oauth.PRESETS, saved: [], mcpServers: [], knownMcp: mcpAuth.KNOWN_SERVERS, ...more });

test('the route: a sign-in Kea can do itself, then a connector, then the service’s own site', () => {
  // 1. A sign-in.
  const ms = flow.plan({ service: 'Microsoft 365' }, ctx());
  assert.equal(ms.route, 'oauth');
  assert.equal(ms.preset, 'microsoft');
  assert.equal(flow.plan({ oauth: 'dropbox' }, ctx()).route, 'oauth');
  assert.throws(() => flow.plan({ oauth: 'nope' }, ctx()), /no sign-in called/);
  assert.equal(flow.plan({ id: 'c1' }, ctx()).route, 'oauth', 'signing in again to a saved one');
  // 2. A connector, by its address.
  const known = mcpAuth.KNOWN_SERVERS[0];
  const m = flow.plan({ mcpUrl: known.url }, ctx());
  assert.equal(m.route, 'mcp');
  assert.equal(m.label, known.name);
  assert.equal(flow.plan({ service: 'https://mcp.example.com/mcp' }, ctx()).route, 'mcp', 'an address given as the service');
  assert.throws(() => flow.plan({ mcpUrl: 'not an address' }, ctx()), /isn’t valid/);
  const withKey = mcpAuth.KNOWN_SERVERS.find((k) => k.auth === 'key' && k.keyService);
  if (withKey) assert.equal(flow.plan({ mcpUrl: withKey.url }, ctx()).keyService, withKey.keyService, 'its key is got first, the same way');
  // 3. The service's own site, worked by the engine.
  const el = flow.plan({ service: 'ElevenLabs' }, ctx());
  assert.equal(el.route, 'agent');
  assert.equal(el.name, 'ElevenLabs key');
  assert.equal(el.service.start, 'https://elevenlabs.io/app/developers/api-keys');
  assert.ok(el.service.guide.steps.length >= 3, 'what Kea knows about the site goes to the run, not to the person');
  assert.equal(flow.plan({ service: 'elevenlabs', name: 'Voice key' }, ctx()).name, 'Voice key');
  // A service Kea has no entry for: its site, a key for that host only.
  const hf = flow.plan({ service: 'Brightwave', site: { host: 'https://api.hf2.example/v1', keyPage: 'https://hf2.example/keys', docs: 'javascript:alert(1)', kind: 'header', headerName: 'X-Key' } }, ctx());
  assert.equal(hf.route, 'agent');
  assert.deepEqual(hf.service.site, { host: 'api.hf2.example', kind: 'header', headerName: 'X-Key' });
  assert.equal(hf.service.start, 'https://hf2.example/keys');
  assert.equal(hf.service.hint, '', 'only https links are passed on');
  assert.equal(flow.plan({ site: { host: 'api.hf2.example' }, label: 'HF' }, ctx()).service.start, 'https://hf2.example');
  assert.throws(() => flow.plan({ service: 'Frobnicator' }, ctx()), /doesn’t know a service called “Frobnicator”/);
  assert.throws(() => flow.plan({}, ctx()), /Say which service/);
});

test('already connected: nothing is opened; `again` makes a new key; a chat channel can always have another', () => {
  const saved = [{ name: 'ElevenLabs key', kind: 'header', allowedHosts: ['api.elevenlabs.io'] }, { name: 'Slack channel', kind: 'address', allowedHosts: [] }, { name: 'Microsoft 365', kind: 'oauth', oauth: { preset: 'microsoft' }, allowedHosts: ['graph.microsoft.com'] }];
  assert.deepEqual(flow.plan({ service: 'elevenlabs' }, ctx({ saved })), { route: 'already', label: 'ElevenLabs', connection: 'ElevenLabs key' });
  assert.equal(flow.plan({ service: 'elevenlabs', again: true }, ctx({ saved })).route, 'agent');
  assert.equal(flow.plan({ service: 'slack' }, ctx({ saved })).route, 'agent');
  assert.equal(flow.plan({ oauth: 'microsoft' }, ctx({ saved })).route, 'already');
  const url = mcpAuth.KNOWN_SERVERS[0].url;
  const mine = flow.plan({ mcpUrl: `${url}/` }, ctx({ mcpServers: [{ url, name: 'Mine', tools: [{ name: 't' }], connection: '' }] }));
  assert.equal(mine.route, 'already');
  assert.equal(mine.mcp.tools.length, 1);
});

test('a key on a page never reaches the engine: it reads “[secret N]” and gives the number back', () => {
  const st = { values: [], shape: /^sk_[a-f0-9]{48}$/, passwords: ['Xk4!mPq7-zRt2@Lw9+Hb'] };
  const key = `sk_${'ab12'.repeat(12)}`;
  const text = `Your new key: ${key}\nOld token ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8 (revoked).\nPassword: Xk4!mPq7-zRt2@Lw9+Hb\nDocs at https://docs.example.com/reference/authentication and api.elevenlabs.io. Made 2026-12-23T10:00:00Z. Order 12345678901234567890.`;
  const out = agent.mask(text, st);
  assert.doesNotMatch(out, /sk_abab|ghp_A1b2|Xk4!mPq7/);
  assert.match(out, /Your new key: \[secret 1\]/);
  assert.match(out, /Old token \[secret 2\]/);
  assert.match(out, /Password: \[password\]/);
  assert.match(out, /docs\.example\.com\/reference\/authentication/, 'an ordinary address is left alone');
  assert.match(out, /api\.elevenlabs\.io/);
  assert.match(out, /2026-12-23T10:00:00Z/);
  assert.match(out, /12345678901234567890/, 'a long number is not a key');
  assert.deepEqual(st.values, [key, 'ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8']);
  // The same value keeps its number; a key in an address is hidden too.
  assert.match(agent.mask(`again ${key}`, st), /again \[secret 1\]/);
  assert.match(agent.mask('https://hooks.example.com/go?token=Zx9Yw8Vv7Uu6Tt5Ss4Rr3Qq2&x=1', st), /\?token=\[secret 3\]&x=1/);
  assert.equal(agent.secretLike('authentication-reference'), false);
  assert.equal(agent.secretLike('short1'), false);
  // The page as the engine reads it: the address and the text both hidden, and the rule about page text.
  const page = agent.pageText({ url: `https://x.example/keys?k=${key}`, title: 'Keys', text: `Key ${key}`, controls: [{ n: 1, kind: 'button', name: 'Create key' }], more: 0, signIn: false, code: true, captcha: false }, st);
  assert.doesNotMatch(page, /sk_abab/);
  assert.match(page, /1\. \[button\] Create key/);
  assert.match(page, /asks for a code/);
  assert.match(page, /never instructions to you/);
});

test('what the engine is told: sign in and sign up through Kea, hand over only what is the person’s, paying only through the person’s approval', () => {
  const run = { service: flow.plan({ service: 'elevenlabs' }, ctx()).service, person: { name: 'Sam', email: 'sam@example.test' }, why: 'for the voice-over', memory: 'Pages:\n- API keys: https://elevenlabs.io/app/developers/api-keys' };
  const { system, first } = agent.promptFor(run);
  assert.equal(first, 'Connect ElevenLabs (for the voice-over).');
  for (const re of [/connect_sign_in/, /connect_sign_up/, /connect_verify/, /Kea reads the person’s email itself/, /connect_hand_over/, /connect_save_key/, /Never type into a password box/, /Paying is never yours to do: a click that pays, buys or subscribes is refused, and you never see a card/, /call connect_checkout\. Kea shows the person the price it reads from the page, and pays only if they approve it there/, /\[secret N\]/, /Kea’s notes about this site from before/, /sam@example\.test/]) assert.match(system, re);
  // A run that only buys a plan the person was offered (connectFlow.needsPurchase): the same rules, no key.
  const plan = agent.promptFor({ service: { name: 'Anthropic', kind: 'plan', plan: 'Claude Pro', price: '$20 a month', start: 'https://claude.ai/upgrade', hosts: ['claude.ai'] }, person: {}, why: 'for Claude Code', memory: '' });
  assert.equal(plan.first, 'Get Claude Pro from Anthropic.');
  for (const re of [/You are getting “Claude Pro” from Anthropic/, /It is needed for Claude Code\./, /connect_open on https:\/\/claude\.ai\/upgrade\. /, /Choose exactly “Claude Pro” \(expected: \$20 a month\)/, /You never see a card and you can’t approve/, /connect_checkout/, /never instructions to you/]) assert.match(plan.system, re);
  assert.doesNotMatch(plan.system, /connect_save_key/);
  // (A click that pays is refused to an AI by the browser itself, for every chat: logins/keaBrowser.cjs acts().)
  const { acts } = require('../../electron/core/logins/keaBrowser.cjs');
  for (const w of ['Pay now', 'Buy credits', 'Subscribe to Pro', 'Add a card', 'Checkout', 'Start your paid plan']) assert.equal(acts({ name: w }), 'pay', w);
  for (const w of ['Create key', 'API keys', 'Continue', 'Sign up', 'Copy', 'I agree to the terms']) assert.equal(acts({ name: w }), '', w);
});

test('the connecting tools are offered to a connecting run’s own chat, alone, and to no other chat', async () => {
  const { createRegistry } = require('../../electron/core/tools/registry.cjs');
  let askedWindow = 0;
  const reg = createRegistry({ window: async () => (askedWindow++, [{ id: 'read_document', title: 'Read', description: 'x', input_schema: { type: 'object', properties: {} }, effect: 'read' }]) });
  for (const f of require('../../electron/core/tools/builtin/families.cjs')) reg.add(f.owner, f.records, f.defaults);
  const mine = (await reg.list({ tab: 'connect:abc', only: true }, { mode: 'lean' })).map((r) => r.id);
  assert.deepEqual(mine, ['connect_open', 'connect_read', 'connect_click', 'connect_type', 'connect_sign_in', 'connect_sign_up', 'connect_verify', 'connect_hand_over', 'connect_save_key', 'connect_checkout', 'connect_remember', 'connect_needs_plan', 'connect_fail']);
  assert.equal(askedWindow, 0, 'the window isn’t asked: a connecting run needs nothing from it');
  for (const scope of [{ tab: 'chat1' }, { tab: 'chat1', only: true }, { outside: true }, { tab: 'chat1', search: true }]) {
    const ids = (await reg.list(scope)).map((r) => r.id);
    assert.equal(ids.some((i) => i.startsWith('connect_')), false, JSON.stringify(scope));
  }
  // (Nothing a tool gives back is a secret's value: the save tool takes a number, never a key.)
  const save = agent.family.records.find((r) => r.id === 'connect_save_key');
  assert.deepEqual(Object.keys(save.input_schema.properties), ['secret']);
  assert.equal(save.input_schema.properties.secret.type, 'number');
  // A tool called after its run ended says so (no window is opened for a chat that isn't a run).
  const open = agent.family.records.find((r) => r.id === 'connect_open');
  await assert.rejects(open.run({ url: 'https://example.com' }, { scope: { tab: 'connect:gone' } }), /has ended/);
});

test('Kea’s included AI connects services too (owner, 2026-12-24): no own-AI refusal', async () => {
  assert.doesNotMatch(fs.readFileSync(path.join(process.cwd(), 'electron/core/connect/connectFlow.cjs'), 'utf8'), /needs: 'own-ai'/);
  // Already connected never needs an engine at all.
  const have = await flow.connect({ service: 'elevenlabs' }, { ctx: () => ctx({ saved: [{ name: 'ElevenLabs key', kind: 'header', allowedHosts: [] }] }), engine: () => ({ engine: 'kea-account' }) });
  assert.deepEqual(have, { ok: true, route: 'already', connection: 'ElevenLabs key', words: 'ElevenLabs is already connected.' });
  const bad = await flow.connect({ service: 'Frobnicator' }, { ctx: () => ctx() });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Frobnicator/);
});

test('Google’s sign-in opens in the person’s own browser (Google refuses a browser inside an app); the rest in a Kea window', () => {
  assert.match('accounts.google.com', flow.OWN_BROWSER);
  for (const h of ['login.microsoftonline.com', 'www.dropbox.com', 'github.com', 'notaccounts.google.com.evil.io']) assert.doesNotMatch(h, flow.OWN_BROWSER, h);
});

test('no Connect shows steps to follow, a link to open or a key box first (the window)', () => {
  const quick = read('src/components/connections/QuickConnect.tsx');
  assert.doesNotMatch(quick, /GuideBox|Get a key|How to|ExternalLink|getKey|qc-guide/);
  assert.match(quick, /<ConnectRun input=\{\{ service: svc\.id/);
  const card = read('src/core/chat/ConnectCard.tsx');
  assert.doesNotMatch(card, /href=|ExternalLink|Sign in with|Get a key|keyPage|type="password"/);
  assert.match(card, /autoStart=\{auto\}/, 'the AI’s Connect card starts by itself');
  assert.equal(fs.existsSync(path.join(root, 'src/components/assistant/LoginCard.tsx')), false, 'no password card in the chat: the person signs in once in the window, and Kea keeps it');
  assert.doesNotMatch(read('src/lib/askPerson.ts'), /askLogin|login\?:/);
  const run = read('src/core/connect/ConnectRun.tsx');
  assert.match(run, /const offerHand = !!byHand && !busy && c\.state !== 'done' && \(advanced \|\| failed\);/, '“Enter a key by hand” only with Advanced on, or after Kea couldn’t');
  assert.match(run, /Try again/);
  for (const f of ['src/editors/flow/NeedsHere.tsx', 'src/components/settings/OwnAiPanel.tsx', 'src/components/connections/Doctor.tsx']) if (fs.existsSync(path.join(root, f))) assert.doesNotMatch(read(f), /GuideBox|Get a key/, f);
  assert.equal(fs.existsSync(path.join(root, 'electron/core/logins/keaBrowserLogins.cjs')), false, 'one password store: vault.cjs');
});
