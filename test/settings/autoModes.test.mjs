// School and Work turn on by themselves from what's connected (src/lib/autoModesCore.ts); never off.
// Run: node --test test/settings/autoModes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoModePatch } from '../../src/lib/autoModesCore.ts';

const none = { sites: 0, courses: 0, keaClasses: 0, orgs: 0 };

test('documents only, then a class site is connected: School turns on', () => {
  const v = { 'modes.asked': true, 'modes.school': false, 'modes.personal': false, 'modes.work': false, 'scholar.enabled': false };
  assert.equal(autoModePatch(v, none), null, 'nothing connected: nothing changes');
  const p = autoModePatch(v, { ...none, sites: 1 });
  assert.equal(p['modes.school'], true);
  assert.equal(p['scholar.enabled'], true);
  assert.deepEqual(p['modes.autoSeen'], { school: 1 });
});

test('joining an organization turns Work on; a copy without Work leaves it', () => {
  const v = { 'modes.asked': true, 'modes.school': true, 'modes.work': false };
  assert.equal(autoModePatch(v, { ...none, orgs: 1 })['modes.work'], true);
  assert.equal(autoModePatch(v, { ...none, orgs: 1 }, false), null);
});

test('a part turned off by hand stays off for the same things, and comes back for something new', () => {
  const v = { 'modes.asked': true, 'modes.school': false, 'scholar.enabled': false, 'modes.autoSeen': { school: 2 } };
  assert.equal(autoModePatch(v, { ...none, sites: 1, courses: 1 }), null);
  assert.equal(autoModePatch(v, { ...none, sites: 1, courses: 1, keaClasses: 1 })['modes.school'], true);
});

test('never turns anything off, and already-on parts only update what was seen', () => {
  const v = { 'modes.asked': true, 'modes.school': true, 'modes.work': true };
  const p = autoModePatch(v, { ...none, courses: 3, orgs: 1 });
  assert.equal(p['modes.school'], undefined);
  assert.equal(p['modes.work'], undefined);
  assert.deepEqual(p['modes.autoSeen'], { school: 3, work: 1 });
  assert.equal(autoModePatch({ ...v, 'modes.autoSeen': { school: 3, work: 1 } }, none), null, 'fewer things later turns nothing off');
});

test('never asked: turning Work on keeps School as it was (on by default)', () => {
  const p = autoModePatch({}, { ...none, orgs: 1 });
  assert.equal(p['modes.asked'], true);
  assert.equal(p['modes.work'], true);
  assert.equal(p['modes.school'], true);
});
