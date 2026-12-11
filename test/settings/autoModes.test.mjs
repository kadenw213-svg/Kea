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

test('an old "Personal" answer is folded into School once, so Kea classes and Hand in show (H5)', () => {
  const v = { 'modes.asked': true, 'modes.personal': true, 'modes.school': false, 'modes.work': false, 'scholar.enabled': true };
  const p = autoModePatch(v, none);
  assert.equal(p['modes.school'], true, 'School on');
  assert.equal(p['scholar.enabled'], true);
  assert.equal(p['modes.personal'], false, 'Personal cleared');
  // Then connecting something later still works off modes.school alone, and hiding School by hand sticks.
  const after = { ...v, ...p };
  assert.equal(autoModePatch(after, none), null, 'folded once');
  const hidden = { ...after, 'modes.school': false, 'scholar.enabled': false, 'modes.autoSeen': { school: 1 } };
  assert.equal(autoModePatch(hidden, { ...none, courses: 1 }), null, 'hidden by hand stays hidden');
  assert.equal(autoModePatch(hidden, { ...none, courses: 1, keaClasses: 1 })['modes.school'], true, 'a new Kea class turns School on');
});

test('Personal plus School: only Personal is cleared', () => {
  const p = autoModePatch({ 'modes.asked': true, 'modes.personal': true, 'modes.school': true }, none);
  assert.deepEqual(p, { 'modes.personal': false });
});
