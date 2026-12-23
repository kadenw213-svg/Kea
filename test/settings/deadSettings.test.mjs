// Every setting in the schema (src/core/settings/sections/) is read by some code. A setting nothing reads is a switch that
// does nothing: delete it with the code it belonged to. What counts as a read: test/settings/settingsUse.cjs.
//   node --test test/settings/deadSettings.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { settingsUse } = require('./settingsUse.cjs');

// Settings that nothing read when this test was added (Kea 0.195.0, rebuild Stage 0): none.
// This list may only shrink. Never add a key to make the test pass: read the setting, or delete it.
const DEAD_TODAY = [];

let use;
before(async () => {
  use = await settingsUse();
});

test('the schema loads and has settings', () => {
  assert.ok(use.keys.length > 50, `only ${use.keys.length} settings found: the schema didn't load`);
  assert.equal(new Set(use.keys).size, use.keys.length, 'a setting key is declared twice');
});

test('every setting is read somewhere in code', () => {
  const fresh = use.dead.filter((k) => !DEAD_TODAY.includes(k));
  assert.deepEqual(fresh, [], `No code reads these settings (the key appears only in the schema or in Settings search):\n${fresh.map((k) => `  ${k}  (section ${use.sections[k]})`).join('\n')}\nRead each one where it should take effect, or delete it from src/core/settings/index.ts and src/core/settings/search.ts.`);
});

test('the list of dead settings only shrinks', () => {
  const stale = DEAD_TODAY.filter((k) => !use.dead.includes(k));
  assert.deepEqual(stale, [], `These are in DEAD_TODAY but are now read or gone from the schema; take them off the list: ${stale.join(', ')}`);
});
