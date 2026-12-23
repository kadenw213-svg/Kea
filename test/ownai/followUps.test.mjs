// A chat's run on Claude Code takes more messages from the person while it works (adapter.send, spec.followUps):
// the run's input stays open until every message has its answer, and a run without followUps is one message as before.
// With a stand-in Claude Code (fake-claude-follow.cjs) and no AI.
//   node --test test/ownai/followUps.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-followups-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
process.env.KEA_FOLLOW_GRACE_MS = '250';

const settings = require('../../electron/core/settings.cjs');
const claudeCode = require('../../electron/core/engine/claudeCode.cjs');
const control = require('../../electron/core/tools/server.cjs');
const adapter = require('../../electron/core/engine/adapter.cjs');

const LOG = path.join(dir, 'follow.jsonl');
claudeCode.findClaude = async () => [process.execPath, path.join(import.meta.dirname, 'fake-claude-follow.cjs')];
control.openRun = async () => ({ url: 'http://127.0.0.1:1/mcp', token: 't', close() {} });
const log = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const until = async (f, ms = 8000) => {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const said = (text) => [{ type: 'text', text }];
const chat = (text, extra = {}) => ({ engine: 'claude-code', chat: 'tab-1', content: said(text), model: 'claude-opus-5-5', effort: 'medium', system: 'You help.', tools: 'all', followUps: true, ...extra });
const go = (spec) => {
  const run = adapter.start(spec);
  const events = [];
  run.on((ev) => events.push(ev));
  return { run, events };
};
before(() => settings.set({ 'assistant.provider': 'plan' }));
beforeEach(() => {
  fs.rmSync(LOG, { force: true });
  process.env.FAKE_FOLLOW_LOG = LOG;
  delete process.env.FAKE_FOLLOW_MODE;
  delete process.env.FAKE_FOLLOW_MS;
});
after(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

test('the engine says it takes follow-up messages', () => {
  assert.equal(adapter.capabilities('claude-code').followUps, true);
  assert.equal(adapter.send('no-such-run', said('hello')), false);
});

test('a message sent while the run works is answered in the same run: two answers, one session, usage added up', async () => {
  const { run, events } = go(chat('Fill the table'));
  await until(() => log().some((x) => x.ev === 'message'));
  assert.equal(adapter.send(run.id, said('Also make the header bold')), true);
  assert.equal(adapter.send(run.id, 'not a message'), false, 'only message content');
  const r = await run.done;
  const l = log();
  assert.deepEqual(l.filter((x) => x.ev === 'message').map((x) => x.text), ['Fill the table', 'Also make the header bold']);
  assert.equal(new Set(l.map((x) => x.pid)).size, 1, 'one Claude Code for both');
  assert.deepEqual(l.filter((x) => x.ev === 'result').map((x) => x.texts), [['Fill the table'], ['Also make the header bold']]);
  assert.deepEqual(l.map((x) => x.ev).slice(-2), ['result', 'stdin closed'], 'its input closes once every message is answered');
  assert.equal(events.filter((e) => e.type === 'done').length, 2);
  assert.deepEqual(events.filter((e) => e.type === 'message').map((e) => e.text), ['Answer 1 to: Fill the table', 'Answer 2 to: Also make the header bold']);
  assert.equal(r.text, 'Answer 2 to: Also make the header bold');
  assert.equal(r.session, `sess-${l[0].pid}`);
  assert.deepEqual(r.usage, { input: 22, output: 10, cached: 4, cacheWrite: 2 });
  assert.equal(r.turns, 2);
  assert.equal(adapter.send(run.id, said('too late')), false, 'a finished run takes nothing: the chat starts a new run with it');
});

test('a message Claude Code read into the answer under way: one answer, and the run still ends', async () => {
  process.env.FAKE_FOLLOW_MODE = 'absorb';
  const { run, events } = go(chat('Fill the table'));
  await until(() => log().some((x) => x.ev === 'message'));
  assert.equal(adapter.send(run.id, said('in blue')), true);
  const t0 = Date.now();
  const r = await run.done;
  assert.equal(r.text, 'Answer 1 to: Fill the table + in blue');
  assert.equal(events.filter((e) => e.type === 'done').length, 1);
  assert.ok(Date.now() - t0 < 4000, 'it is not left waiting for an answer that will not come');
  assert.equal(log().filter((x) => x.ev === 'stdin closed').length, 1);
});

test('no follow-up sent: the run ends with its answer, as before', async () => {
  const { run } = go(chat('Just this'));
  const r = await run.done;
  assert.equal(r.text, 'Answer 1 to: Just this');
  assert.equal(r.turns, 1);
  assert.deepEqual(log().map((x) => x.ev), ['start', 'message', 'result', 'stdin closed']);
});

test('a run that isn’t a chat with the person (no followUps) is one message: its input closes at once and nothing more goes in', async () => {
  const { run } = go(chat('Sort these', { followUps: undefined, chat: 'pipeline:r1:n1', tools: 'own' }));
  await until(() => log().some((x) => x.ev === 'stdin closed'));
  assert.equal(log().some((x) => x.ev === 'result'), false, 'closed before the answer, not after it');
  assert.equal(adapter.send(run.id, said('and this')), false);
  const r = await run.done;
  assert.equal(r.text, 'Answer 1 to: Sort these');
});

test('Stop ends a run that is open to more messages', async () => {
  process.env.FAKE_FOLLOW_MODE = 'hang';
  const { run, events } = go(chat('Never answered'));
  await until(() => log().some((x) => x.ev === 'message'));
  assert.equal(adapter.send(run.id, said('still there?')), true);
  run.stop();
  const r = await run.done;
  assert.equal(r.stopped, true);
  assert.equal(events.at(-1).type, 'stopped');
  assert.equal(adapter.send(run.id, said('after stop')), false);
});
