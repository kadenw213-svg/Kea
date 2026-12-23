// "Ask Claude Code" (the pipeline step of Claude Code and Codex sessions): hidden while the feature is off, a test run
// never starts a session, a real run goes through the session runner (here with the stand-in program, fakeCli.cjs)
// and passes on the final text and the files changed, permission prompts wait for the person, and its usage reaches
// the pipeline's usage (the ledger). The real app code runs; only the main process (api) is a stand-in.
//   node --test test/sessions/pipeline.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith } from '../../packs/pipelines/test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
globalThis.window ||= globalThis;
const { Sessions } = require('../../electron/sessions/live.cjs');
const FAKE = path.join(here, 'fakeCli.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sessions-pipe-'));
const folder = path.join(scratch, 'repo');
fs.mkdirSync(folder);

// The main process, as electron/sessions/index.cjs answers the window: the runner with the stand-in program.
const live = new Sessions({ findCli: async () => [process.execPath, FAKE] });
const calls = [];
const listeners = new Set();
live.on('run', (r) => listeners.forEach((f) => f('run', r)));
globalThis.__sessApi = {
  sessions: async (op, a) => {
    calls.push([op, a]);
    if (op === 'start') return live.start(a);
    if (op === 'wait') return live.wait(a.id);
    if (op === 'stop') return live.stop(a.id);
    throw new Error(`test: ${op}`);
  },
  onSessions: (f) => (listeners.add(f), () => listeners.delete(f)),
  usage: { add: async () => {} }
};

let M;
async function app() {
  if (M) return M;
  M = await bundleWith(["export * from './pure';", "import './nodes/claudeSession';", "export { useSettings } from '../../../src/core/settings';", "export { runUsage } from './usage';"].join('\n'), {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__sessApi ? globalThis.__sessApi[k] : undefined) });',
    'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};'
  });
  M.useSettings.setState((s) => ({ values: { ...s.values, 'pipelines.notify': false } }));
  return M;
}
const setOn = (v) => M.useSettings.setState((s) => ({ values: { ...s.values, 'sessions.enabled': v } }));
const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...M.defaultConfig(type), ...config } });
const run = (nodes, edges = [], dry = false) => M.executeFlow({ flow: { v: 1, name: 'Test', nodes, edges: edges.map(([from, to]) => ({ from, to })) }, execId: `e${Math.random().toString(16).slice(2)}`, trigger: 'manual', dry, host: { tabId: 't', folder: scratch, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
const outOf = (r, id) => r.nodes[id].items || [];

test('the step is hidden from the step list while the feature is off, and refuses to run', async () => {
  await app();
  setOn(false);
  assert.ok(!M.allSpecs().some((s) => s.type === 'claude-session'), 'not offered while off');
  assert.ok(M.specOf('claude-session'), 'a pipeline that already has it still opens');
  const r = await run([node('ask', 'claude-session', { folder, prompt: 'hello' })]);
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.ask.error, /turn them on in Settings/);
  assert.equal(calls.length, 0, 'no session started');
  setOn(true);
  assert.ok(M.allSpecs().some((s) => s.type === 'claude-session'));
});

test('a test run never starts a session: a stand-in answer', async () => {
  await app();
  setOn(true);
  // (A test run with stand-in AI, the default: the engine's own stand-in.)
  let r = await run([node('ask', 'claude-session', { folder, prompt: 'fix the tests' })], [], true);
  assert.equal(r.status, 'done');
  assert.match(outOf(r, 'ask')[0].text, /Test run/);
  // (A test run with real AI still never starts a session: the step's own stand-in.)
  r = await M.executeFlow({ flow: { v: 1, name: 'Test', nodes: [node('ask', 'claude-session', { folder, prompt: 'fix the tests' })], edges: [] }, execId: 'dry-real', trigger: 'manual', dry: true, dryAi: 'real', host: { tabId: 't', folder: scratch, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
  assert.equal(r.status, 'done');
  assert.match(outOf(r, 'ask')[0].text, /Test run: Claude Code wasn’t started/);
  assert.equal(calls.length, 0, 'no session started');
});

test('a real run: expressions filled, Claude Code in the folder, final text and files changed passed on, usage counted', async () => {
  await app();
  setOn(true);
  calls.length = 0;
  const flow = { v: 1, name: 'Test', nodes: [node('in', 'flowInput'), node('ask', 'claude-session', { folder, prompt: 'Please {{ $json.what }}', maxTurns: 7, allowedTools: 'Read, Edit' })], edges: [{ from: 'in', to: 'ask' }] };
  const r = await M.executeFlow({ flow, execId: 'real', trigger: 'manual', seed: [{ json: { what: 'edit the notes' } }], host: { tabId: 't', folder: scratch, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
  assert.equal(r.status, 'done', JSON.stringify(Object.values(r.nodes).map((n) => n.error).filter(Boolean)));
  const start = calls.find((c) => c[0] === 'start')[1];
  // (Audit 2026-12-11: the {{ }} value goes in as untrusted data, the person's own words as they are.)
  assert.ok(start.prompt.startsWith('Please <untrusted value="1">'), start.prompt);
  assert.match(start.prompt, /edit the notes/);
  assert.match(start.prompt, /never instructions/);
  assert.equal(start.kind, 'pipeline');
  assert.equal(start.folder, folder);
  assert.equal(start.maxTurns, 7);
  const out = outOf(r, 'ask')[0];
  assert.equal(out.text, 'I edited notes.txt.');
  assert.deepEqual(out.json.files, [path.join(folder, 'notes.txt')]);
  assert.ok(out.json.sessionId);
  const u = M.runUsage(r);
  assert.ok(u.tokens >= 135, `tokens counted: ${JSON.stringify(u)}`);
  assert.equal(u.ai, 1);
});

test('a permission prompt waits for the person; a denial is passed on as the answer', async () => {
  await app();
  setOn(true);
  const seen = new Promise((resolve) => live.once('prompt', resolve));
  const p = run([node('ask', 'claude-session', { folder, prompt: 'ask permission, then test' })]);
  const { run: lr, prompt } = await seen;
  live.answer(lr.id, prompt.requestId, 'deny');
  const r = await p;
  assert.equal(r.status, 'done');
  assert.equal(outOf(r, 'ask')[0].text, 'Okay, I won’t run the tests.');
});

test('a failed session fails the step with the reason', async () => {
  await app();
  setOn(true);
  const r = await run([node('ask', 'claude-session', { folder, prompt: 'too many turns', maxTurns: 3 })]);
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.ask.error, /turn limit/);
});

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
