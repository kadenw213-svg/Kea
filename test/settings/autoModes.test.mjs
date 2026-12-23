// Work turns on by itself when an organization is joined (src/lib/autoModesCore.ts); never off. (School is a pack: on
// unless the person turns it off, and its own switch: test/core/packs.test.mjs.)
// Run: node --test test/settings/autoModes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoModePatch } from '../../src/lib/autoModesCore.ts';

test('joining an organization turns Work on; a copy without Work leaves it', () => {
  const v = { 'modes.asked': true, 'modes.work': false };
  assert.equal(autoModePatch(v, { orgs: 0 }), null, 'nothing joined: nothing changes');
  const p = autoModePatch(v, { orgs: 1 });
  assert.equal(p['modes.work'], true);
  assert.deepEqual(p['modes.autoSeen'], { work: 1 });
  assert.equal(autoModePatch(v, { orgs: 1 }, false), null);
});

test('Work turned off by hand stays off for the same organization, and comes back for a new one', () => {
  const v = { 'modes.asked': true, 'modes.work': false, 'modes.autoSeen': { work: 1 } };
  assert.equal(autoModePatch(v, { orgs: 1 }), null);
  assert.equal(autoModePatch(v, { orgs: 2 })['modes.work'], true);
});

test('never turns anything off, and Work already on only updates what was seen', () => {
  const v = { 'modes.asked': true, 'modes.work': true };
  const p = autoModePatch(v, { orgs: 1 });
  assert.equal(p['modes.work'], undefined);
  assert.deepEqual(p['modes.autoSeen'], { work: 1 });
  assert.equal(autoModePatch({ ...v, 'modes.autoSeen': { work: 1 } }, { orgs: 0 }), null, 'fewer later turns nothing off');
  // (What an older Kea had seen for School is kept beside it.)
  assert.deepEqual(autoModePatch({ 'modes.autoSeen': { school: 3 } }, { orgs: 1 })['modes.autoSeen'], { school: 3, work: 1 });
});
