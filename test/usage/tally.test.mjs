// What Kea counts for a run on the person's own Claude (electron/core/governor/usageTally.cjs), from Claude Code's `result` event.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-tally-'));
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'electron') return { app: { getPath: () => dir, getVersion: () => 'test' }, ipcMain: { handle() {} } };
  if (name === '../ipc/ipcGuard.cjs') return { handleApp() {} };
  if (name === '../settings.cjs') return { get: (_k, d) => d };
  return load.call(this, name, ...rest);
};
const tally = require('../../electron/core/governor/usageTally.cjs');
after(() => (Module._load = load));
beforeEach(() => {
  tally._test.reset();
  tally._test.resetCalls();
});

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';
const one = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 };
const totals = (n) => ({ inputTokens: 1000 * n, outputTokens: 100 * n, cacheReadInputTokens: 2000 * n, cacheCreationInputTokens: 300 * n });
const result = (session_id, n) => ({ type: 'result', subtype: 'success', session_id, usage: one, modelUsage: { [OPUS]: totals(n) } });

test('follow-up messages of one session count only their own tokens (Claude Code reports running totals)', () => {
  for (let i = 1; i <= 4; i++) tally.recordResult('assistant.doc', result('s1', i), [], OPUS);
  const s = tally.summary(1).total;
  assert.deepEqual([s.input, s.output, s.cacheRead, s.cacheWrite], [4000, 400, 8000, 1200]);
  assert.deepEqual(tally._test.calls().map((c) => c.output), [100, 100, 100, 100]);
});

test('a Claude Code that reports only the message’s own numbers is counted as it says', () => {
  for (let i = 1; i <= 3; i++) tally.recordResult('assistant.doc', result('s2', 1), [], OPUS);
  assert.equal(tally.summary(1).total.output, 300);
});

test('each model keeps its own tokens and price; calls, tools and shape go with the one that did the work', () => {
  const ev = {
    type: 'result',
    subtype: 'success',
    session_id: 's3',
    modelUsage: {
      [HAIKU]: { inputTokens: 1862, outputTokens: 300 },
      [OPUS]: { inputTokens: 20, outputTokens: 15777, cacheReadInputTokens: 3909592, cacheCreationInputTokens: 351515 }
    }
  };
  tally.recordResult('pipeline', ev, ['WebSearch'], OPUS, { shape: { system: 10 } });
  const calls = tally._test.calls();
  assert.deepEqual(calls.map((c) => [c.model, c.output, c.toolCalls, !!c.shape]), [
    [OPUS, 15777, 1, true],
    [HAIKU, 300, 0, false]
  ]);
  const rows = Object.fromEntries(tally.rows().map((r) => [r.model, r]));
  assert.equal(rows[OPUS].calls, 1);
  assert.deepEqual(rows[OPUS].toolCalls, { WebSearch: 1 });
  assert.equal(rows[HAIKU].calls, 0);
});
