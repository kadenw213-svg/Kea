// The Calendar and Alerts are not School (owner, 2026-12-24; docs/contracts/stage14.md). School has one place, its
// own; its calendar and its inbox are pieces it draws in the core's Calendar and Alerts, which are tabs of their
// own. So with a test or a lesson open in School, going to the Calendar leaves it where it is, and School shows it
// again only when School is picked.
//   node --test packs/school/test/calendar/placesApart.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundleWith, src } from '../../../../test/stubBundle.mjs';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

test('School claims only its own place; its calendar and inbox are parts of the core’s places', () => {
  const m = JSON.parse(read('packs/school/pack.json'));
  assert.deepEqual(m.places.map((p) => p.id), ['school']);
  const entry = read('packs/school/ui/index.tsx');
  assert.match(entry, /'calendar\.view': lazy\(\(\) => import\('\.\/ScholarScreen'\)\.then\(\(m\) => \(\{ default: m\.SchoolCalendar \}\)\)\)/);
  assert.match(entry, /'alerts\.view': lazy\(\(\) => import\('\.\/ScholarScreen'\)\.then\(\(m\) => \(\{ default: m\.SchoolAlerts \}\)\)\)/);
  assert.match(entry, /badges: \{ alerts: fromStore\(useUnread, \(s\) => s\.n\) \}/);
  assert.doesNotMatch(entry, /openScholar\(\{ name: '(calendar|inbox)' \}\)/);
  // (The store has no calendar or inbox view to switch School's tab to.)
  assert.doesNotMatch(read('packs/school/ui/scholarStore.ts').split('export type ScholarView')[1].split('\n')[0], /'calendar'|'inbox'/);
  const screen = read('packs/school/ui/ScholarScreen.tsx');
  // The test or lesson is drawn in School's tab only, never in School's piece of the Calendar or Alerts.
  assert.match(screen, /const study = place \? null : studying;/);
  assert.match(screen, /export const SchoolCalendar = \(\) => <ScholarScreen place="calendar" \/>;/);
  assert.match(screen, /export const SchoolAlerts = \(\) => <ScholarScreen place="inbox" \/>;/);
});

test('a test open in School: the Calendar leaves it alone; School brings it back; a class picked elsewhere opens School', async () => {
  globalThis.window = globalThis.window || {};
  const M = await bundleWith(`export * from '${src('packs/school/ui/scholarStore.ts')}'; export { useTabs } from '${src('src/store.ts')}';`, {});
  const tabs = () => M.useTabs.getState();
  const active = () => tabs().tabs.find((t) => t.id === tabs().activeId).kind;

  M.openScholar({ name: 'class', courseId: 'bio' });
  assert.equal(active(), 'scholar');
  M.useScholar.setState({ study: 'exam-1' });
  assert.equal(active(), 'scholar');

  // The Calendar is picked (the core opens its own tab: test/core/places.test.mjs).
  tabs().addTab({ kind: 'calendar', name: 'Calendar', path: null, data: null });
  assert.equal(active(), 'calendar');
  assert.equal(M.useScholar.getState().study, 'exam-1', 'the test is still open in School');
  assert.deepEqual(M.useScholar.getState().view, { name: 'class', courseId: 'bio' });
  // (Things that change while the person is on the Calendar don't pull them back: a reload, the unread count.)
  M.useScholar.getState().set({ version: 5, inboxTick: 2 });
  assert.equal(active(), 'calendar');

  // School is picked: its tab, with the test.
  M.openScholar({ name: 'school' });
  assert.equal(active(), 'scholar');
  assert.equal(M.useScholar.getState().study, 'exam-1');
  // (School's start settling into the class looked at last is not a reason to come forward.)
  tabs().setActive(tabs().tabs.find((t) => t.kind === 'calendar').id);
  M.settleSchool({ name: 'class', courseId: 'bio' });
  assert.equal(active(), 'calendar');
  assert.deepEqual(M.useScholar.getState().view, { name: 'class', courseId: 'bio' });

  // From the Calendar: a class opened there, or studying started there, shows in School.
  M.useScholar.getState().set({ study: null });
  M.useScholar.getState().set({ view: { name: 'class', courseId: 'eng' } });
  assert.equal(active(), 'scholar');
  tabs().setActive(tabs().tabs.find((t) => t.kind === 'calendar').id);
  M.useScholar.setState({ study: 'cards-2' });
  assert.equal(active(), 'scholar');
  assert.equal(tabs().tabs.filter((t) => t.kind === 'scholar').length, 1);
});
