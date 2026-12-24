// The Personal pack (docs/contracts/stage14.md): what its manifest claims, the tool a chat keeps the person's own
// events with, where the events are kept when School is on, off and on again, and links and quick notes as lines of
// two notes in Home's vault.
//   node --test packs/personal/test/pack.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../../../test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const P = require('../main/personalEvents.cjs');
const { records } = require('../main/tools.cjs');
const here = (p) => path.join(process.cwd(), 'packs/personal', p);
const read = (p) => fs.readFileSync(here(p), 'utf8').replace(/\r\n/g, '\n');

/** A scratch PC: where School's study folder would be (school: whether School says so), this pack's own folder. */
function pc(school) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-personal-'));
  const state = { school, changed: 0 };
  P._test.deps.studyDir = () => (state.school ? path.join(dir, 'study') : '');
  P._test.deps.ownDir = () => path.join(dir, 'own');
  P._test.deps.localDir = () => path.join(dir, 'local');
  P._test.deps.changed = () => state.changed++;
  return { dir, state };
}

test('the manifest: no place and no screen of its own; a tool, a prompt, its settings, dated items', () => {
  const m = require('../../../electron/core/packs/manifest.cjs').read(here(''));
  assert.equal(m.id, 'personal');
  assert.deepEqual([m.places, m.screens, m.homeCards], [[], [], []], 'Personal adds to the core’s places; it has none');
  assert.equal(m.workspace, null);
  assert.deepEqual(m.tools, ['personal']);
  assert.deepEqual(m.settings, { sections: ['personal'], keys: ['personal.'] });
  assert.equal(m.dates, true);
  assert.ok(fs.existsSync(here(m.prompts[0].file)));
  // (What the window entry fills: the Calendar's "add", the event form, opening an event by name, rows in the bar.)
  const entry = read('ui/index.tsx');
  for (const part of ["'calendar.add': AddEventButton", "'app.dialogs': PersonalEventDialog", 'opens: { event:', 'finds(q)', "after: 'home'"]) assert.ok(entry.includes(part), part);
  // (Its tool is registered as a family, the way the loader takes them.)
  assert.match(read('main/pack.cjs'), /ctx\.tools\.add\('personal', require\('\.\/tools\.cjs'\)\.records\(\{ events \}\)\);/);
  // (Its dated items open the event's own form, not a place.)
  assert.match(read('main/pack.cjs'), /open: \{ place: 'event', args: \{ id: String\(it\.personalId \|\| it\.id\)/);
});

test('the tool: add, list, change and remove an event; what is wrong is said, nothing is saved', async () => {
  const { state } = pc(false);
  const [tool] = records({ events: P });
  assert.equal(tool.id, 'personal_event');
  assert.equal(tool.effect, 'write-local');
  const added = await tool.run({ action: 'add', title: 'Dentist', date: '2026-12-29', start: '15:00', end: '15:45' });
  assert.equal(added.ok, true);
  assert.deepEqual({ ...added.event, id: '' }, { id: '', title: 'Dentist', date: '2026-12-29', start: '15:00', end: '15:45' });
  const day = await tool.run({ action: 'add', title: 'Rent', date: '2027-01-01', repeat: 'monthly' });
  assert.deepEqual({ ...day.event, id: '' }, { id: '', title: 'Rent', date: '2027-01-01', repeat: 'monthly' }, 'no start: all day');
  assert.equal(state.changed, 2, 'the calendars are told of each');
  assert.deepEqual((await tool.run({})).events.map((e) => e.title).sort(), ['Dentist', 'Rent']);
  assert.deepEqual((await tool.run({ action: 'list', query: 'dent' })).events.map((e) => e.title), ['Dentist']);
  const moved = await tool.run({ action: 'change', id: added.event.id, date: '2026-12-30', start: '' });
  assert.deepEqual(moved.event, { id: added.event.id, title: 'Dentist', date: '2026-12-30' }, 'moved, and all day now');
  assert.equal((await tool.run({ action: 'add', date: '2026-12-30' })).ok, false);
  assert.match((await tool.run({ action: 'add', date: '2026-12-30' })).error, /name/);
  assert.equal((await tool.run({ action: 'change', id: 'nope', title: 'x' })).ok, false);
  assert.equal((await tool.run({ action: 'remove', id: added.event.id })).ok, true);
  assert.deepEqual((await tool.run({})).events.map((e) => e.title), ['Rent']);
  assert.deepEqual(P.calendarItems({ from: '2027-01-01', to: '2027-02-01' }).map((i) => [i.title, i.date]), [['Rent', '2027-01-01'], ['Rent', '2027-02-01']]);
});

test('School off, on and off again: the events stay on the Calendar', () => {
  const { dir, state } = pc(false);
  // School was never on: this pack's own folder.
  P.save({ title: 'Before School', date: '2026-12-25', allDay: true });
  assert.ok(fs.existsSync(path.join(dir, 'own', 'personal-events.json')));
  // School is turned on: the synced study folder, with what was kept here joined in once.
  state.school = true;
  assert.deepEqual(P.read().events.map((e) => e.title), ['Before School']);
  assert.ok(fs.existsSync(path.join(dir, 'study', 'personal-events.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'own', 'personal-events.json')) && fs.existsSync(path.join(dir, 'own', 'personal-events.json.joined')), 'joined once');
  P.save({ title: 'With School', date: '2026-12-26', allDay: true });
  // School is turned off: no one says where the study folder is, and the events are still read from it.
  state.school = false;
  assert.deepEqual(P.read().events.map((e) => e.title).sort(), ['Before School', 'With School']);
  P.save({ title: 'After School', date: '2026-12-27', allDay: true });
  state.school = true;
  assert.deepEqual(P.read().events.map((e) => e.title).sort(), ['After School', 'Before School', 'With School']);
  // (School's data deleted while it is off: the pack's own folder again, empty, without failing.)
  state.school = false;
  fs.rmSync(path.join(dir, 'study'), { recursive: true });
  assert.deepEqual(P.read().events, []);
});

test('links and quick notes: what the bar offers for what is typed, and the lines the notes hold', async () => {
  const notes = new Map();
  globalThis.__notes = notes;
  const M = await bundleWith(`export * from '${src('packs/personal/ui/quick.ts')}';`, {
    'src/core/packs/api/vault': `
      const notes = globalThis.__notes;
      export const vault = {
        notes: async () => [...notes.values()].map((n) => ({ id: n.id, title: n.title })),
        note: async ({ note }) => notes.get(note),
        writeNote: async ({ note, title, body }) => { const id = note || title.toLowerCase().replace(/\\s+/g, '-'); notes.set(id, { id, title: title || notes.get(id).title, body }); return notes.get(id); }
      };`
  });
  assert.deepEqual(M.parseLinkText('https://example.com/pay'), { title: 'example.com', url: 'https://example.com/pay' });
  assert.deepEqual(M.parseLinkText('My bank www.bank.example/login'), { title: 'My bank', url: 'https://www.bank.example/login' });
  assert.equal(M.parseLinkText('no address here'), null);
  assert.equal(M.noteIn('note: gate code 4312'), 'gate code 4312');
  assert.equal(M.noteIn('Note buy milk'), 'buy milk');
  assert.equal(M.noteIn('notes about pools'), '', 'only "note …" saves a note');
  assert.equal(M.noteIn('note'), '');
  globalThis.window = { api: {} };
  await M.saveLink({ title: 'My bank', url: 'https://www.bank.example/login' });
  await M.saveLink({ title: 'Enroll', url: 'https://school.example/enroll' });
  await M.saveNote('gate code 4312');
  await M.saveNote('buy\n milk');
  assert.equal(notes.get('links').body, '- [My bank](https://www.bank.example/login)\n- [Enroll](https://school.example/enroll)');
  assert.equal(notes.get('quick-notes').body, '- gate code 4312\n- buy milk');
  assert.deepEqual(M.useLinks.getState().links, [{ title: 'My bank', url: 'https://www.bank.example/login' }, { title: 'Enroll', url: 'https://school.example/enroll' }]);
  // (A line the person or the AI wrote by hand in the note counts the same; other text doesn't.)
  assert.deepEqual(M.linksIn('Some words\n* [Pool](https://pool.example)\n- not a link\n- [bad](ftp://x)'), [{ title: 'Pool', url: 'https://pool.example' }]);
  delete globalThis.window;
  delete globalThis.__notes;
});

test('the briefing’s preferences come from Personal’s settings, asked by name', () => {
  assert.match(read('main/pack.cjs'), /ctx\.provide\('briefing\.prefs', \(\) => \(\{\n\s+show: api\.settings\.get\('personal\.briefing\.show', true\) !== false,\n\s+days: Number\(api\.settings\.get\('personal\.briefing\.days', 7\)\) \|\| 7,\n\s+ran: api\.settings\.get\('personal\.briefing\.ran', true\) !== false/);
  const keys = [...read('ui/settings.ts').matchAll(/key: '([\w.]+)'/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['personal.briefing.show', 'personal.briefing.days', 'personal.briefing.ran']);
});
