// The person's own Claude plan (Kea 0.137): their Claude connectors work in Kea's AI, their work never goes through the
// Kea account server, and the owner still gets usage metadata (never words). electron/core/connect/claudeConnectors.cjs,
// electron/core/engine/assistantPlan.cjs, electron/core/governor/usageTally.cjs, electron/core/engine/claudeRoute.cjs.
// A stand-in Claude Code (fake-claude-connectors.cjs) and a scratch home folder; fetch and the Kea account are recorders.
// No real Claude, no real profile, no network.
//   node --test test/ownai/connectors.test.mjs
import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-connectors-test-'));
const home = path.join(dir, 'home');
const userData = path.join(dir, 'userData');
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(userData, { recursive: true });
electron._paths.userData = userData;
electron._paths.appData = userData;
const realHome = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
process.env.USERPROFILE = home;
process.env.HOME = home;
after(() => {
  for (const [k, v] of Object.entries(realHome)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  fs.rmSync(dir, { recursive: true, force: true });
});

// The person's own Claude setup on this PC.
fs.writeFileSync(
  path.join(home, '.claude.json'),
  JSON.stringify({
    mcpServers: {
      'my-private-notes': { command: 'node', args: ['notes.js'] },
      github: { type: 'http', url: 'https://api.example.com/mcp' },
      kea: { type: 'http', url: 'http://127.0.0.1:4849/mcp' }, // Kea's own control server, added by the person
    },
    projects: { 'C:\\Work\\site': { mcpServers: { 'site-db': { command: 'db-mcp' } } } },
  })
);
fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['mcp__github__create_issue', 'Bash(ls:*)', 'mcp__kea__everything'], deny: ['mcp__github__delete_repo'] }, hooks: { PreToolUse: [] } }));

const C = require('../../electron/core/connect/claudeConnectors.cjs');
const settings = require('../../electron/core/settings.cjs');
const plan = require('../../electron/core/engine/assistantPlan.cjs');
const usage = require('../../electron/core/governor/usageTally.cjs');
const route = require('../../electron/core/engine/claudeRoute.cjs');
const claudeCode = require('../../electron/core/engine/claudeCode.cjs');
const control = require('../../electron/core/tools/server.cjs');
const hub = require('../../electron/core/account/hub.cjs');
const hubOrg = require('../../electron/hubOrg.cjs');
const teach = require('../../electron/scholar/teach.cjs');
const runner = require('../../electron/scholar/runner.cjs');
const assistant = require('../../electron/core/engine/assistant.cjs');

// ---------- Recorders: every way out to the Kea account server ----------
const outbound = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  outbound.push({ via: 'fetch', url: String(url), body: init?.body ? String(init.body) : '' });
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
electron.net.fetch = (...a) => globalThis.fetch(...a);
after(() => (globalThis.fetch = realFetch));
hub.signedIn = () => true;
hub.req = async (method, p, body) => {
  outbound.push({ via: 'hub', method, url: p, body: JSON.stringify(body ?? null) });
  return { ok: true };
};
for (const f of ['requestScan', 'requestQuestions', 'requestTeach']) hub[f] = async (body) => (outbound.push({ via: 'hub', url: f, body: JSON.stringify(body ?? null) }), { message: 'queued', text: 'shared', model: 'claude-sonnet-5-5' });
hubOrg.accountFeatures = async () => ['usageReports', 'usageCalls', 'sharedTeach', 'aiRelay', 'aiReports'];

// ---------- The plan's IPC handlers, called as Kea's own page ----------
const handlers = {};
electron.ipcMain.handle = (name, h) => (handlers[name] = h);
const page = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { send() {}, isDestroyed: () => false } };
const call = (name, ...a) => handlers[name](page, ...a);
const LOG = path.join(dir, 'claude-runs.jsonl');
const FAKE = [process.execPath, path.join(import.meta.dirname, 'fake-claude-connectors.cjs')];
claudeCode.findClaude = async () => FAKE;
control.openInternal = async () => ({ url: 'http://127.0.0.1:1/mcp', token: 'tab-token', close() {} });
before(() => {
  plan.register({ getWindow: () => null });
  usage.register();
});
const runs = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
beforeEach(() => {
  fs.rmSync(LOG, { force: true });
  process.env.FAKE_CLAUDE_LOG = LOG;
  delete process.env.FAKE_CLAUDE_FAIL;
  outbound.length = 0;
  settings.set({ 'assistant.provider': 'plan', 'assistant.connectors': null, 'assistant.connectorsOff': null, 'claude.ownOnly': null, 'privacy.shareUsage': null });
});
const send = (id, extra = {}) => call('assistant:plan-send', id, { tabId: 'tab-1', content: [{ type: 'text', text: 'SECRET-PROMPT from the person' }], model: 'claude-opus-5-5', system: 'SECRET-SYSTEM Kea guidelines', web: false, ...extra });

// ---------- Finding connectors ----------
test('connectors are found: user servers and claude.ai connectors used; folder servers listed, not used; Kea’s own skipped', () => {
  const found = C.discover({ home, cache: { servers: [{ name: 'claude.ai Gmail', status: 'connected' }, { name: 'claude.ai Google Drive', status: 'needs-auth' }, { name: 'github', status: 'failed' }] } });
  const by = Object.fromEntries(found.map((f) => [`${f.scope}:${f.name}`, f]));
  assert.deepEqual(Object.keys(by).sort(), ['claude.ai:Gmail', 'claude.ai:Google Drive', 'folder:site-db', 'user:github', 'user:my-private-notes']);
  assert.equal(by['claude.ai:Gmail'].id, 'claude_ai_Gmail');
  assert.equal(by['claude.ai:Google Drive'].id, 'claude_ai_Google_Drive');
  assert.equal(by['user:github'].status, 'failed');
  assert.equal(by['folder:site-db'].usable, false);
  assert.ok(!found.some((f) => f.id === 'kea'), 'Kea’s own control server is not a connector');
});

test('which connector tools only read, by name', () => {
  for (const t of ['search_threads', 'get_event', 'list_calendars', 'read_file_content', 'download_file_content', 'fetch-page', 'getIssue', 'suggest_time']) assert.equal(C.readsOnly(t), true, t);
  for (const t of ['send_message', 'create_draft', 'delete_event', 'update_values', 'trash_file', 'share_file', 'get_or_create_label', 'request_access', 'query', 'run_script', 'notion-create-pages']) assert.equal(C.readsOnly(t), false, t);
});

test('permissions: read-only tools on each connector, the person’s own mcp rules, and a connector switched off is denied', () => {
  const servers = C.discover({ home, cache: { servers: [{ name: 'claude.ai Gmail', status: 'connected' }] } });
  const p = C.permissions({ servers, off: ['github'], rules: C.userRules({ home }) });
  assert.ok(p.allow.includes('mcp__claude_ai_Gmail__search_*'));
  assert.ok(p.allow.includes('mcp__my-private-notes__get_*'));
  assert.ok(!p.allow.some((r) => /^mcp__github__/.test(r)), 'nothing allowed on a switched-off connector, even the person’s own rule');
  assert.ok(!p.allow.some((r) => /create|send|delete|update/.test(r.split('__')[2] || '')), 'no write tool allowed by Kea’s rule');
  assert.ok(!p.allow.some((r) => /^mcp__kea|^Bash/.test(r)), 'only mcp rules for the person’s own servers');
  assert.ok(!p.allow.some((r) => r.startsWith('mcp__site-db')), 'a folder server is not used');
  assert.ok(p.deny.includes('mcp__github'));
  assert.ok(p.deny.includes('mcp__github__delete_repo'), 'the person’s own deny rules apply');
  const on = C.permissions({ servers, off: [], rules: C.userRules({ home }) });
  assert.ok(on.allow.includes('mcp__github__create_issue'), 'a write tool the person allowed themselves');
});

// ---------- Launch flags ----------
test('launch flags: connectors on loads the person’s own servers (no --strict-mcp-config) in dontAsk with a permissions file', () => {
  const a = plan.planArgs({ system: 's', web: false }, '{"mcpServers":{}}', { file: 'perms.json' });
  const chat = plan.planArgs({ system: 's', web: false, tabId: 'tab-1' }, '{"mcpServers":{}}', { file: 'perms.json' });
  assert.equal(chat[chat.indexOf('--permission-mode') + 1], 'default', 'a sidebar chat: Kea’s permission tool decides (0.191)');
  assert.equal(chat[chat.indexOf('--permission-prompt-tool') + 1], 'mcp__kea__kea_permission');
  assert.ok(!a.includes('--strict-mcp-config'));
  assert.equal(a[a.indexOf('--settings') + 1], 'perms.json');
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk', 'no chat to ask in: anything not allowed is refused');
  assert.equal(a[a.indexOf('--tools') + 1], '', 'no built-in tools (no shell, no files)');
  assert.equal(a[a.indexOf('--allowedTools') + 1], 'mcp__kea', 'Kea’s own tools stay');
  assert.equal(a[a.indexOf('--setting-sources') + 1], 'project', 'no user hooks or settings');
  assert.deepEqual(plan.permsSettings({ allow: ['x'], deny: ['y'] }), { disableAllHooks: true, enableAllProjectMcpServers: false, permissions: { allow: ['x'], deny: ['y'] } });
  const off = plan.planArgs({ system: 's', web: 'search' }, '{}', null);
  assert.ok(off.includes('--strict-mcp-config'));
  assert.ok(!off.includes('--settings'));
  assert.equal(off[off.indexOf('--allowedTools') + 1], 'mcp__kea,WebSearch');
  assert.equal(plan.connectorsFor({ tabId: 'grade:t1' }), false, 'a grade estimate never uses connectors');
  assert.equal(plan.connectorsFor({ tabId: 'tab-1' }), true);
});

test('a real run on the plan: connectors on by default, the run’s permissions are passed and removed afterwards', async () => {
  const r = await send('r1');
  assert.equal(r.error, undefined, r.error);
  const [run] = runs();
  assert.ok(!run.args.includes('--strict-mcp-config'));
  assert.equal(run.claudeAi, null, 'claude.ai connectors not switched off');
  assert.equal(run.apiKey, false, 'never an API key: the plan');
  assert.equal(run.perms.disableAllHooks, true);
  assert.ok(run.perms.permissions.allow.includes('mcp__my-private-notes__list_*'));
  assert.ok(!fs.readdirSync(path.join(userData, 'claude-tab')).some((f) => f.startsWith('connectors-')), 'the permissions file is removed');
  // What Claude reported is kept for Settings and the next run: names and status only.
  const cache = JSON.parse(fs.readFileSync(path.join(userData, 'claude-connectors.json'), 'utf8'));
  assert.deepEqual(cache.servers.map((s) => s.name), ['claude.ai Gmail', 'claude.ai Notion', 'my-private-notes']);
  const r2 = await send('r2');
  assert.equal(r2.error, undefined);
  assert.ok(runs()[1].perms.permissions.allow.includes('mcp__claude_ai_Gmail__search_*'), 'claude.ai connectors seen on the last run get their read tools');
  const listed = await call('assistant:connectors');
  assert.equal(listed.on, true);
  assert.ok(listed.connectors.some((c) => c.scope === 'claude.ai' && c.name === 'Notion' && c.status === 'needs-auth'));
});

test('the switch off: the old flags exactly, and claude.ai connectors kept out', async () => {
  settings.set({ 'assistant.connectors': false });
  await send('r3');
  const [run] = runs();
  assert.ok(run.args.includes('--strict-mcp-config'));
  assert.ok(!run.args.includes('--settings'));
  assert.equal(run.perms, null);
  assert.equal(run.claudeAi, 'false');
  assert.equal((await call('assistant:connectors')).on, false);
});

test('one connector switched off in Settings is denied as a whole', async () => {
  settings.set({ 'assistant.connectorsOff': ['my-private-notes'] });
  await send('r4');
  const p = runs()[0].perms.permissions;
  assert.ok(p.deny.includes('mcp__my-private-notes'));
  assert.ok(!p.allow.some((r) => r.startsWith('mcp__my-private-notes')));
});

// ---------- Nothing through the Kea account server ----------
test('on the plan nothing carrying content goes to the Kea account server: a chat run, Kea’s AI relay, Teach and scans at the limit', async () => {
  await send('r5');
  // Kea's AI relay is closed to every caller.
  const k = await assistant.keaClient('panel', { feature: 'sidebar:chat' });
  assert.equal(k.code, 'own_plan');
  assert.equal(k.client, undefined);
  assert.equal(require('../../electron/scholar/direct.cjs').way(), null, 'study work runs on the plan, not Kea’s AI');
  // Their own Claude at its limit: no shared Claude (Teach, a scan, a question batch) unless they chose it.
  assert.equal(route.fallbackOn(), false);
  const { sharedInstead } = runner._test;
  assert.equal((await sharedInstead({ task: 'import', arg: '' }, 'limit', hub)).ok, false);
  assert.equal((await sharedInstead({ task: 'import', arg: '' }, 'none', hub)).ok, false);
  assert.deepEqual(outbound, [], JSON.stringify(outbound).slice(0, 300));
  // Turning "Never fall back" off themselves allows it again (their choice).
  settings.set({ 'claude.ownOnly': false });
  assert.equal(route.fallbackOn(), true);
  // Kea's own AI (not the plan) is unchanged: the fallback is on unless "Use my own Claude".
  settings.set({ 'assistant.provider': 'kea', 'claude.ownOnly': null });
  assert.equal(route.fallbackOn(), true);
});

test('Teach on the plan at its usage limit: an error, never the shared Claude', async () => {
  const lessonFake = [process.execPath, path.join(import.meta.dirname, '..', 'sharedclaude', 'fake-claude.cjs')];
  plan.findClaude = async () => lessonFake;
  process.env.FAKE_CLAUDE_FAIL = 'You’ve hit your session limit · resets 8:10pm';
  const r = await teach.teach('t-limit', { k: 'qL', question: { type: 'mc', q: 'What is 2+2?', choices: ['3', '4'], answer: 1 }, courseCode: 'MATH 1010', answer: 0, right: false });
  assert.ok(r.error, 'their own limit is said');
  assert.deepEqual(outbound.filter((o) => o.via === 'hub' && o.url !== '/v1/usage/report' && o.url !== '/v1/usage/calls'), []);
  // The failed lesson is still counted, as metadata.
  const row = usage._test.calls().filter((c) => String(c.feature).startsWith('teach:')).at(-1);
  assert.equal(row.route, 'plan');
  assert.equal(row.stop, 'error:limit');
});

// ---------- Usage metadata ----------
test('usage metadata for plan runs goes in one batch, without any words: no prompt, answer, connector data or server name', async () => {
  usage._test.resetCalls();
  await send('r6');
  // The window counts a finished run (assistant.ts askPlan → usage:add) with the tool names it saw.
  const ev = { type: 'result', subtype: 'success', num_turns: 2, duration_ms: 4200, usage: { input_tokens: 900, output_tokens: 120 }, modelUsage: { 'claude-opus-5-5': { inputTokens: 900, outputTokens: 120, cacheReadInputTokens: 5000, cacheCreationInputTokens: 300 } }, result: 'SECRET-ANSWER text' };
  await call('usage:add', { feature: 'assistant.doc', ev, model: 'claude-opus-5-5', tools: ['mcp__claude_ai_Gmail__search_threads', 'mcp__my-private-notes__get_page', 'read_document'], call: { feature: 'sidebar:chat', conv: 'c-1', kind: 'panel', shape: { system: 16000, lastUserText: 29 } } });
  // A run that never got Claude's result (signed out) is counted by the main process, with its kind only.
  process.env.FAKE_CLAUDE_FAIL = 'Not logged in · Please run /login SECRET-STDERR';
  const failed = await send('r7');
  assert.ok(failed.error);
  outbound.length = 0;
  const rep = await usage.report();
  assert.equal(rep.ok, true);
  assert.ok(rep.calls >= 2);
  const posts = outbound.filter((o) => o.via === 'hub');
  assert.deepEqual([...new Set(posts.map((p) => p.url))].sort(), ['/v1/usage/calls', '/v1/usage/report'], 'one batch: the totals and the calls');
  assert.equal(outbound.filter((o) => o.via === 'fetch').length, 0);
  const all = posts.map((p) => p.body).join('\n');
  assert.doesNotMatch(all, /SECRET|my-private-notes|Kea guidelines|from the person/, 'no words, no server name the person chose');
  assert.match(all, /claude_ai_Gmail:search_threads/, 'claude.ai connector tool names, no arguments');
  assert.match(all, /connector:get_page/);
  const sent = JSON.parse(posts.find((p) => p.url === '/v1/usage/calls').body).calls;
  const ok = sent.find((c) => c.feature === 'sidebar:chat' && c.route === 'plan' && c.input === 900);
  assert.ok(ok, JSON.stringify(sent));
  assert.equal(ok.ms, 4200);
  assert.equal(ok.stop, 'success');
  assert.equal(ok.model, 'claude-opus-5-5');
  const bad = sent.find((c) => c.stop === 'error:signed_out');
  assert.ok(bad, 'the failed run, by kind');
  assert.equal(bad.input, 0);
  for (const c of sent) assert.deepEqual(Object.keys(c).filter((k) => !['at', 'route', 'kind', 'feature', 'reason', 'conv', 'model', 'input', 'output', 'cacheRead', 'cacheWrite', 'ms', 'toolCalls', 'toolsSent', 'stop', 'shape'].includes(k)), []);
});

test('usage sharing off: nothing is kept or sent', async () => {
  settings.set({ 'privacy.shareUsage': false });
  usage._test.resetCalls();
  process.env.FAKE_CLAUDE_FAIL = 'boom';
  await send('r8');
  assert.equal(usage._test.calls().length, 0);
  outbound.length = 0;
  assert.equal((await usage.report()).off, true);
  assert.deepEqual(outbound, []);
});

test('usage tool names: Kea’s own plain, claude.ai by service, the person’s own servers as “connector”', () => {
  assert.equal(usage.cleanTool('mcp__kea__read_document'), 'read_document');
  assert.equal(usage.cleanTool('mcp__claude_ai_Google_Drive__search_files'), 'claude_ai_Google_Drive:search_files');
  assert.equal(usage.cleanTool('mcp__acme-internal__get_ticket'), 'connector:get_ticket');
  assert.equal(C.label('mcp__claude_ai_Gmail__search_threads'), 'Gmail: search threads');
});
