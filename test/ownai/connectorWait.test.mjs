// The person's own connectors join Claude Code a moment after it starts. A run that uses them holds its first message
// until they are in (claudeCodeEngine.cjs), so the first thing Claude is told is not that they are missing: in the
// real-engine check of Stage 2 a chat carried on answered "the Gmail connector has disconnected" without looking, and
// a new chat searched Kea's own tools for the calendar and found nothing. With a stand-in Claude Code and no AI.
//   node --test test/ownai/connectorWait.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-connector-wait-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
process.env.KEA_CONNECTOR_WAIT_MS = '1200';
process.env.KEA_FOLLOW_GRACE_MS = '250';
process.env.KEA_CONNECTOR_FIRST_MS = '400';

const settings = require('../../electron/core/settings.cjs');
const claudeCode = require('../../electron/core/engine/claudeCode.cjs');
const control = require('../../electron/core/tools/server.cjs');
const adapter = require('../../electron/core/engine/adapter.cjs');
const connectors = require('../../electron/core/connect/claudeConnectors.cjs');

const LOG = path.join(dir, 'follow.jsonl');
const CACHE = path.join(dir, 'claude-connectors.json');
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
const GMAIL = { name: 'claude.ai Gmail', status: 'connected' };
const LINEAR = { name: 'claude.ai Linear', status: 'needs-auth' };
const lastRun = (servers) => fs.writeFileSync(CACHE, JSON.stringify({ servers, at: Date.now() }));
const at = (ev) => log().find((x) => x.ev === ev).at;

before(() => settings.set({ 'assistant.provider': 'plan' }));
beforeEach(() => {
  fs.rmSync(LOG, { force: true });
  fs.rmSync(CACHE, { force: true });
  process.env.FAKE_FOLLOW_LOG = LOG;
  for (const k of ['FAKE_FOLLOW_MODE', 'FAKE_FOLLOW_SERVERS', 'FAKE_FOLLOW_SERVERS_MS', 'FAKE_FOLLOW_DEAF']) delete process.env[k];
});
after(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

test('connectors on the last run: the message waits until they have joined, and is then answered', async () => {
  lastRun([GMAIL, LINEAR]);
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL, LINEAR]);
  process.env.FAKE_FOLLOW_SERVERS_MS = '450';
  const r = await adapter.start(chat('What is in my inbox?')).done;
  assert.equal(r.text, 'Answer 1 to: What is in my inbox?');
  const got = log().find((x) => x.ev === 'message');
  assert.deepEqual(got.servers, ['connected', 'needs-auth'], 'nothing was still joining when the message arrived (one that needs a sign-in is not waited for)');
  assert.ok(got.at - at('start') >= 400, `held for ${got.at - at('start')} ms`);
  assert.ok(got.at - at('start') < 1100, 'and sent as soon as they were in, not at the end of the wait');
  assert.deepEqual(log().filter((x) => x.ev === 'message').map((x) => x.text), ['What is in my inbox?'], 'the question about servers is not a message');
});

test('a message sent while the first is held goes in after it', async () => {
  lastRun([GMAIL]);
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  process.env.FAKE_FOLLOW_SERVERS_MS = '450';
  const run = adapter.start(chat('First'));
  await until(() => log().some((x) => x.ev === 'start'));
  assert.equal(adapter.send(run.id, said('Second')), true);
  assert.equal(log().some((x) => x.ev === 'message'), false, 'neither has gone in yet');
  const r = await run.done;
  assert.deepEqual(log().filter((x) => x.ev === 'message').map((x) => x.text), ['First', 'Second']);
  assert.equal(r.turns, 2);
});

test('no connectors on the last run: nothing waits; what Claude Code has is learned for the next run', async () => {
  lastRun([]);
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  assert.deepEqual(connectors.expected(), []);
  const r = await adapter.start(chat('Hello')).done;
  assert.equal(r.text, 'Answer 1 to: Hello');
  assert.ok(log().find((x) => x.ev === 'message').at - at('start') < 600, 'sent at once, as before');
  assert.deepEqual(connectors.expected(), ['claude.ai Gmail'], 'asked once after the answer');
  assert.deepEqual(JSON.parse(fs.readFileSync(CACHE, 'utf8')).servers, [GMAIL]);
});

test('the first run on this PC: it waits a moment to see whether connectors show up, and then for them to join', async () => {
  assert.equal(connectors.expected(), null, 'nobody knows yet');
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  // (They join 250 ms in: well inside the 1 s look even on a busy PC, where starting the program alone can take most of it.)
  process.env.FAKE_FOLLOW_SERVERS_MS = '250';
  const r = await adapter.start(chat('What is in my inbox?')).done;
  assert.equal(r.text, 'Answer 1 to: What is in my inbox?');
  const got = log().find((x) => x.ev === 'message');
  assert.deepEqual(got.servers, ['connected'], 'it had joined when the message arrived');
  assert.ok(got.at - at('start') >= 200, `held for ${got.at - at('start')} ms, past the short look, until it had joined`);
  assert.deepEqual(connectors.expected(), ['claude.ai Gmail']);
  // (No connectors at all: the message goes after the short look, not the whole wait.)
  fs.rmSync(CACHE, { force: true });
  fs.rmSync(LOG, { force: true });
  delete process.env.FAKE_FOLLOW_SERVERS;
  await adapter.start(chat('Hello')).done;
  const waited = log().find((x) => x.ev === 'message').at - at('start');
  assert.ok(waited < 900, `waited ${waited} ms (the short look counts from when the program was started)`);
  assert.deepEqual(connectors.expected(), [], 'and the next run knows there are none');
});

test('a connector that never joins, or is gone: the message goes at the end of the wait', async () => {
  lastRun([GMAIL, { name: 'claude.ai Notion', status: 'connected' }]);
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  const t0 = Date.now();
  const r = await adapter.start(chat('Hello')).done;
  assert.equal(r.text, 'Answer 1 to: Hello');
  const waited = log().find((x) => x.ev === 'message').at - at('start');
  assert.ok(waited >= 700 && Date.now() - t0 < 4000, `waited ${waited} ms`);
  assert.deepEqual(connectors.expected(), ['claude.ai Gmail'], 'what it really has is kept, so the next run does not wait for the one that is gone');
});

test('a Claude Code that does not answer the question: the message still goes, and Stop works while it is held', async () => {
  lastRun([GMAIL]);
  // (It lists its servers when it starts on a message, as every Claude Code does: only the question goes unanswered.)
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  process.env.FAKE_FOLLOW_DEAF = '1';
  const r = await adapter.start(chat('Hello')).done;
  assert.equal(r.text, 'Answer 1 to: Hello');
  assert.deepEqual(connectors.expected(), ['claude.ai Gmail'], 'the next run waits again');
  fs.rmSync(LOG, { force: true });
  const run = adapter.start(chat('Never sent'));
  await until(() => log().some((x) => x.ev === 'start'));
  run.stop();
  const stopped = await run.done;
  assert.equal(stopped.stopped, true);
  assert.equal(log().some((x) => x.ev === 'message'), false);
});

test('a run without the person’s connectors (a pipeline step’s chat, or switched off) never waits or asks', async () => {
  lastRun([GMAIL]);
  process.env.FAKE_FOLLOW_SERVERS = JSON.stringify([GMAIL]);
  process.env.FAKE_FOLLOW_SERVERS_MS = '5000';
  const r = await adapter.start(chat('Sort these', { followUps: undefined, chat: 'pipeline:r1:n1', tools: 'own' })).done;
  assert.equal(r.text, 'Answer 1 to: Sort these');
  assert.ok(log().find((x) => x.ev === 'message').at - at('start') < 600);
  settings.set({ 'assistant.connectors': false });
  try {
    fs.rmSync(LOG, { force: true });
    await adapter.start(chat('Hello')).done;
    assert.ok(log().find((x) => x.ev === 'message').at - at('start') < 600);
  } finally {
    settings.set({ 'assistant.connectors': true });
  }
});
