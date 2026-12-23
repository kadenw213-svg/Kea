// The one engine choice (the rebuild's Stage 3): the data move from the older AI settings, the Claude API key becoming
// a connection, and use_tool's plain answer to a call without a tool name.
//   node --test test/engines/choice.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const move = require('../../electron/core/dataMoves/0003-one-engine.cjs');
const { moved } = move._test;

test('data move 3: each older “Run AI features on” becomes the same AI on the new settings', () => {
  // Kea's AI, never touched: nothing to write.
  assert.deepEqual(moved({}), {});
  assert.deepEqual(moved({ 'assistant.provider': 'kea', 'assistant.effort': 'high' }), { 'ai.engine': 'kea-account', 'ai.model': 'auto', 'ai.models': { 'claude-code': 'auto' }, 'ai.effort': 'high' });
  // The Claude plan: Automatic while Kea picked per message; the model itself when it didn't; Fable is kept either way.
  assert.equal(moved({ 'assistant.provider': 'plan' })['ai.engine'], 'claude-code');
  assert.equal(moved({ 'assistant.provider': 'plan', 'assistant.model': 'claude-sonnet-5-5' })['ai.model'], 'auto');
  assert.equal(moved({ 'assistant.provider': 'plan', 'assistant.model': 'claude-sonnet-5-5', 'assistant.funnel': false })['ai.model'], 'claude-sonnet-5-5');
  assert.equal(moved({ 'assistant.provider': 'plan', 'assistant.model': 'claude-fable-5-2' })['ai.model'], 'claude-fable-5-2');
  // From before Kea's own AI: "never fall back" with no choice made meant the person's own plan.
  assert.equal(moved({ 'claude.ownOnly': true })['ai.engine'], 'claude-code');
  // A Claude API key: that model on the key (Fable was never offered there).
  assert.deepEqual(moved({ 'assistant.provider': 'api', 'assistant.model': 'claude-fable-5-2' })['ai.model'], 'own:anthropic:claude-opus-5-5');
  assert.equal(moved({ 'assistant.provider': 'api', 'assistant.model': 'claude-haiku-5-5', 'assistant.funnel': false })['ai.model'], 'own:anthropic:claude-haiku-5-5');
  // Another AI ran everything.
  const own = moved({ 'assistant.provider': 'own', 'assistant.ownModel': 'own:c1:gpt-5' });
  assert.deepEqual([own['ai.engine'], own['ai.model'], own['ai.models'].api], ['api', 'own:c1:gpt-5', 'own:c1:gpt-5']);
  // Already on the new settings: left alone.
  assert.deepEqual(moved({ 'ai.engine': 'codex', 'assistant.provider': 'plan' }), {});
});

test('data move 3: the older keys leave settings.json and its backup, everything else stays', () => {
  const files = { 'settings.json': { 'assistant.provider': 'plan', 'assistant.model': 'claude-opus-5-5', 'assistant.funnel': false, 'assistant.effort': 'low', 'assistant.web': false, 'appearance.theme': 'dark' }, 'settings.json.bak': { 'assistant.provider': 'own', 'assistant.ownModel': 'own:c1:m' } };
  const out = move.run({ readJson: (f) => files[f] ?? null, writeJson: (f, v) => (files[f] = v) });
  assert.deepEqual(files['settings.json'], { 'assistant.web': false, 'appearance.theme': 'dark', 'ai.engine': 'claude-code', 'ai.model': 'claude-opus-5-5', 'ai.models': { 'claude-code': 'claude-opus-5-5' }, 'ai.effort': 'low' });
  assert.equal(files['settings.json.bak']['ai.model'], 'own:c1:m');
  assert.equal(files['settings.json.bak']['assistant.provider'], undefined);
  assert.deepEqual(out.removed.sort(), ['assistant.effort', 'assistant.funnel', 'assistant.model', 'assistant.provider']);
  // Run again: nothing left to do.
  const again = JSON.stringify(files);
  move.run({ readJson: (f) => files[f] ?? null, writeJson: (f, v) => (files[f] = v) });
  assert.equal(JSON.stringify(files), again);
  assert.deepEqual(move.touches(), ['settings.json', 'settings.json.bak']);
});

test('the Claude API key Kea kept by itself becomes a connection once, and its file goes only after that', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (request, ...rest) => (request === 'electron' ? { app: { getPath: () => os.tmpdir(), on() {}, isPackaged: false }, safeStorage: {} } : load(request, ...rest));
  let ownAi;
  try {
    ownAi = require('../../electron/core/engine/ownAi.cjs');
  } finally {
    Module._load = load;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-key-'));
  const file = path.join(dir, 'assistant-key.bin');
  const safe = { isEncryptionAvailable: () => true, decryptString: (b) => b.toString('utf8') };
  const saved = [];
  const st = { list: () => saved.map(({ key, ...c }) => c), get: (id) => saved.find((c) => c.id === id), save: (c) => (saved.push({ id: `c${saved.length + 1}`, ...c }), saved.at(-1)) };
  try {
    assert.equal(ownAi._test.adoptClaudeKey(st, file, safe), null, 'no file: nothing');
    fs.writeFileSync(file, 'sk-ant-test-key');
    // Windows' protection isn't there: the file stays for the next start.
    assert.equal(ownAi._test.adoptClaudeKey(st, file, { isEncryptionAvailable: () => false }), null);
    assert.ok(fs.existsSync(file));
    const c = ownAi._test.adoptClaudeKey(st, file, safe);
    assert.deepEqual([c.provider, c.key, c.name], ['anthropic', 'sk-ant-test-key', 'Claude API key']);
    assert.ok(!fs.existsSync(file));
    // The same key again (a copy of the file from another PC): no second connection.
    fs.writeFileSync(file, 'sk-ant-test-key');
    ownAi._test.adoptClaudeKey(st, file, safe);
    assert.equal(saved.length, 1);
    // No Kea Plus is needed for AI of your own.
    assert.equal(ownAi.ownAiAllowed(), true);
    assert.equal(ownAi.gateFor('own'), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('use_tool without a tool name says exactly what to send, and takes the names models reach for', async () => {
  const meta = require('../../electron/core/tools/builtin/meta.cjs');
  const use = meta.records({ tab: 't' }, []).find((r) => r.id === 'use_tool');
  const calls = [];
  const ctx = { scope: { tab: 't' }, call: async (name, input) => (calls.push([name, input]), { ok: true, text: 'ran' }) };
  const none = await use.run({ input: { a: 1 } }, ctx);
  assert.equal(none.ok, false);
  assert.match(none.text, /use_tool needs the name of the tool to run: \{"tool": "<tool name>", "input": \{…\}\}/);
  assert.equal(calls.length, 0);
  await use.run({ tool: 'read_document' }, ctx);
  await use.run({ name: 'read_document', arguments: { part: 2 } }, ctx);
  await use.run({ tool: 'read_document', input: '{"part":3}' }, ctx);
  assert.deepEqual(calls, [['read_document', {}], ['read_document', { part: 2 }], ['read_document', { part: 3 }]]);
  assert.match(use.description, /`tool` is always needed/);
  assert.equal(use.input_schema.required, undefined);
});
