// A chat's run on a Claude Code that says, with each answer, how many of the person's messages still wait for a turn
// of their own (queued_turn_count; Claude Code 2.1.357 does). A message it read into the answer under way leaves none
// waiting, so the run ends with that answer and not after the wait for a turn that will not come (the real-engine
// check of Stage 2: the chat stayed "working" for 3 seconds after such an answer). With a stand-in Claude Code and no AI.
//   node --test test/ownai/followUpsQueued.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-followups-queued-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
// (The wait as it is in the app: a run that ends well inside it did not wait for it.)
process.env.KEA_FOLLOW_GRACE_MS = '3000';
process.env.FAKE_FOLLOW_QUEUED = '1';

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
const chat = (text) => ({ engine: 'claude-code', chat: 'tab-1', content: said(text), model: 'claude-opus-5-5', effort: 'medium', system: 'You help.', tools: 'all', followUps: true });
before(() => settings.set({ 'assistant.provider': 'plan' }));
beforeEach(() => {
  fs.rmSync(LOG, { force: true });
  process.env.FAKE_FOLLOW_LOG = LOG;
  delete process.env.FAKE_FOLLOW_MODE;
});
after(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

test('a message read into the answer under way: the run ends with that answer, without the wait', async () => {
  process.env.FAKE_FOLLOW_MODE = 'absorb';
  const run = adapter.start(chat('Fill the table'));
  await until(() => log().some((x) => x.ev === 'message'));
  assert.equal(adapter.send(run.id, said('in blue')), true);
  const r = await run.done;
  assert.equal(r.text, 'Answer 1 to: Fill the table + in blue');
  const l = log();
  const answered = l.find((x) => x.ev === 'result').at;
  const closed = l.find((x) => x.ev === 'stdin closed').at;
  assert.ok(closed - answered < 1500, `its input closed ${closed - answered} ms after the answer (the wait is 3000)`);
  assert.equal(adapter.send(run.id, said('too late')), false);
});

test('a message still waiting for its own turn is answered in the same run', async () => {
  const run = adapter.start(chat('Fill the table'));
  const events = [];
  run.on((ev) => events.push(ev));
  await until(() => log().some((x) => x.ev === 'message'));
  assert.equal(adapter.send(run.id, said('Also make the header bold')), true);
  const r = await run.done;
  const l = log();
  assert.deepEqual(l.filter((x) => x.ev === 'result').map((x) => x.texts), [['Fill the table'], ['Also make the header bold']]);
  assert.equal(new Set(l.map((x) => x.pid)).size, 1, 'one Claude Code for both');
  assert.equal(events.filter((e) => e.type === 'done').length, 2);
  assert.equal(r.text, 'Answer 2 to: Also make the header bold');
  assert.deepEqual(l.map((x) => x.ev).slice(-2), ['result', 'stdin closed']);
});
