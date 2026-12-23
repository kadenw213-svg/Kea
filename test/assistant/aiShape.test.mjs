// What an AI request is made of (electron/core/engine/aiShape.cjs, Kea 0.126): sizes by part for calls on the person's own key,
// measured the same way as KeaC measures the relay's calls (server/lib/aiShape.mjs, checked when KeaC is beside Kea).
//   node --test test/assistant/aiShape.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { shapeOf, compactShape } = require('../../electron/core/engine/aiShape.cjs');

const body = {
  system: 'S'.repeat(900),
  tools: [{ name: 'read_project_file', description: 'd'.repeat(200), input_schema: { type: 'object' } }],
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'What is in this folder?' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read_project_file', input: { path: 'a.md' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(60000) }] }
  ]
};

test('the parts of a request are measured, without its text', () => {
  const s = compactShape(shapeOf(body));
  assert.equal(s.system, 900);
  assert.equal(s.toolCount, 1);
  assert.deepEqual(s.byTool.read_project_file, { results: 1, chars: 60000, biggest: 60000 });
  assert.equal(s.lastUserText, 23);
  assert.ok(!JSON.stringify(s).includes('folder'));
});

test('KeaC measures the same way (when the KeaC repo is beside this one)', async (t) => {
  const keac = path.join(process.env.KEAC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'KeaC'), 'server', 'lib', 'aiShape.mjs');
  if (!fs.existsSync(keac)) return t.skip('KeaC isn’t beside Kea here (or set KEAC_DIR)');
  const mod = await import(pathToFileURL(keac).href);
  assert.deepEqual(mod.compactShape(mod.shapeOf(body)), compactShape(shapeOf(body)));
});
