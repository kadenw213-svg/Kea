// Data moves (electron/core/dataMoves.cjs): numbered, run once each in order, recorded in migrations.json, with a copy
// of what each touches taken first; a move that fails is undone and tried again; and the moves Kea ships, run on the
// stored profiles from Kea 0.195 (test/profileFixture.mjs).
//   node --test test/core/dataMoves.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FIXTURES, about, changes, missing, openProfile, snapshot } from '../profileFixture.mjs';

const require = createRequire(import.meta.url);
const M = require('../../electron/core/dataMoves.cjs');

const scratch = (files = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-moves-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  }
  return dir;
};
const json = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const at = (iso) => () => new Date(iso);
const rename = { id: 1, name: 'rename-notes', about: 'Notes move into a folder.', touches: () => ['notes.json', 'notes'], run: (c) => (c.writeJson('notes/all.json', c.readJson('notes.json')), c.remove('notes.json'), { moved: 1 }) };
const stamp = { id: 2, name: 'stamp', about: 'Adds a mark.', touches: () => ['settings.json'], run: (c) => c.writeJson('settings.json', { ...c.readJson('settings.json', {}), stamped: true }) };

test('moves run once each, in order; what ran is recorded; a copy of what each touched is kept first', () => {
  const dir = scratch({ 'notes.json': { a: 1 }, 'settings.json': { theme: 'dark' }, 'other.txt': 'left alone' });
  const r = M.run({ profile: dir, moves: [rename, stamp], app: '9.9.9', now: at('2027-01-05T10:00:00') });
  assert.deepEqual(r, { ran: ['0001-rename-notes', '0002-stamp'], failed: null, newer: [] });
  assert.deepEqual(json(dir, 'notes/all.json'), { a: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'notes.json')), false);
  assert.deepEqual(json(dir, 'settings.json'), { theme: 'dark', stamped: true });
  const rec = json(dir, 'migrations.json');
  assert.deepEqual(rec.moves.map((m) => [m.id, m.name, m.app, m.backup, m.result]), [
    [1, 'rename-notes', '9.9.9', 'backups/2027-01-05/0001-rename-notes', { moved: 1 }],
    [2, 'stamp', '9.9.9', 'backups/2027-01-05/0002-stamp', null]
  ]);
  // The copies: the files as they were, and a list of what was and wasn't there.
  assert.deepEqual(json(dir, 'backups/2027-01-05/0001-rename-notes/files/notes.json'), { a: 1 });
  assert.deepEqual(json(dir, 'backups/2027-01-05/0001-rename-notes/manifest.json'), { had: ['notes.json'], absent: ['notes'] });
  assert.deepEqual(json(dir, 'backups/2027-01-05/0002-stamp/files/settings.json'), { theme: 'dark' });
  assert.equal(fs.readFileSync(path.join(dir, 'other.txt'), 'utf8'), 'left alone');

  // A second start: nothing runs, nothing changes.
  const before = snapshot(dir);
  assert.deepEqual(M.run({ profile: dir, moves: [rename, stamp] }), { ran: [], failed: null, newer: [] });
  assert.deepEqual(changes(before, snapshot(dir)), { added: [], removed: [], changed: [] });

  // A later Kea adds a move: only that one runs.
  const third = { id: 3, name: 'third', about: 'x', touches: () => [], run: () => 'ok' };
  assert.deepEqual(M.run({ profile: dir, moves: [rename, stamp, third] }).ran, ['0003-third']);
  assert.equal(json(dir, 'migrations.json').moves[2].backup, null, 'nothing touched, no backup folder');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a move that fails is undone from its copy, nothing after it runs, and the next start tries again', () => {
  const dir = scratch({ 'notes.json': { a: 1 }, 'settings.json': { theme: 'dark' } });
  let tries = 0;
  const flaky = {
    ...rename,
    run: (c) => {
      c.writeJson('notes/all.json', { half: true });
      c.remove('notes.json');
      if (++tries === 1) throw new Error('the disk was full');
      c.writeJson('notes/all.json', { a: 1 });
      return { moved: 1 };
    }
  };
  const before = snapshot(dir);
  const said = [];
  const r = M.run({ profile: dir, moves: [flaky, stamp], now: at('2027-01-05T10:00:00'), log: (...p) => said.push(p.join(' ')) });
  assert.deepEqual(r, { ran: [], failed: { id: 1, name: 'rename-notes', error: 'the disk was full' }, newer: [] });
  const after = snapshot(dir);
  assert.deepEqual(changes(before, after), { added: ['migrations.json'], removed: [], changed: [] }, 'everything back as it was, no copy left from the failed try');
  assert.deepEqual(json(dir, 'migrations.json').failed.error, 'the disk was full');
  assert.deepEqual(json(dir, 'migrations.json').moves, []);
  assert.match(said.join('\n'), /0001-rename-notes failed: the disk was full/);
  // The next start.
  assert.deepEqual(M.run({ profile: dir, moves: [flaky, stamp], now: at('2027-01-06T10:00:00') }).ran, ['0001-rename-notes', '0002-stamp']);
  const rec = json(dir, 'migrations.json');
  assert.equal(rec.failed, undefined);
  assert.deepEqual(json(dir, 'notes/all.json'), { a: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a move can only write or delete what it said it touches, and never outside the profile, the record or the backups', () => {
  const dir = scratch({ 'settings.json': { theme: 'dark' }, 'account.json': { id: 1 } });
  const greedy = { id: 1, name: 'greedy', about: 'x', touches: () => ['settings.json'], run: (c) => c.remove('account.json') };
  assert.match(M.run({ profile: dir, moves: [greedy] }).failed.error, /didn’t say it touches "account\.json"/);
  assert.deepEqual(json(dir, 'account.json'), { id: 1 });
  const out = { ...greedy, touches: () => ['../elsewhere'], run: () => {} };
  assert.match(M.run({ profile: dir, moves: [out] }).failed.error, /isn’t a path inside the profile/);
  for (const t of ['migrations.json', 'backups', 'backups/2027-01-05', '.']) {
    const self = { ...greedy, touches: () => [t], run: () => {} };
    assert.ok(M.run({ profile: dir, moves: [self] }).failed, t);
  }
  const waits = { ...greedy, touches: () => [], run: async () => {} };
  assert.match(M.run({ profile: dir, moves: [waits] }).failed.error, /must finish at once/);
  const peeks = { ...greedy, touches: (c) => (c.writeJson('settings.json', {}), ['settings.json']), run: () => {} };
  assert.ok(M.run({ profile: dir, moves: [peeks] }).failed, 'touches() only looks');
  assert.deepEqual(json(dir, 'settings.json'), { theme: 'dark' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a profile that a newer Kea has moved is left alone; a profile that isn’t there yet gets nothing written', () => {
  const dir = scratch({ 'migrations.json': { v: 1, moves: [{ id: 1, name: 'rename-notes' }, { id: 2, name: 'stamp' }] }, 'settings.json': {} });
  const before = snapshot(dir);
  assert.deepEqual(M.run({ profile: dir, moves: [rename] }), { ran: [], failed: null, newer: [2] });
  assert.deepEqual(changes(before, snapshot(dir)), { added: [], removed: [], changed: [] });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(M.run({ profile: dir, moves: [rename] }), { ran: [], failed: null, newer: [] });
  assert.equal(fs.existsSync(dir), false);
});

test('the moves Kea ships are numbered 1, 2, 3… with a file name to match, and a list out of order is refused', () => {
  const built = M.builtIn();
  assert.ok(built.length >= 1);
  built.forEach((m, i) => assert.equal(m.file, `${String(i + 1).padStart(4, '0')}-${m.name}.cjs`));
  assert.throws(() => M.check([stamp]), /has number 2; it must be 1/);
  assert.throws(() => M.check([{ ...rename, name: 'Bad Name' }]), /needs a name/);
  assert.throws(() => M.check([{ id: 1, name: 'x' }]), /needs about, touches\(\) and run\(\)/);
});

test('Kea runs the data moves at start before it reads its settings, and only in the copy that holds the profile', () => {
  const main = fs.readFileSync(new URL('../../electron/main.cjs', import.meta.url), 'utf8');
  const lock = main.indexOf('const firstInstance = app.requestSingleInstanceLock();');
  const moves = main.indexOf("require('./core/dataMoves.cjs').run(");
  const settings = main.indexOf("const settings = require('./core/settings.cjs');");
  assert.ok(lock > 0 && lock < moves && moves < settings, 'lock, then the moves, then the settings');
  assert.match(main.slice(lock, settings), /if \(firstInstance\) \{/);
  assert.equal(main.match(/requestSingleInstanceLock\(\)/g).length, 1);
});

test('move 1 (removed features): the audit tab’s and the Encyclopedia’s settings and the audit folder go, the rest stays', () => {
  const dir = scratch({
    'settings.json': { 'general.spellcheck': true, 'audit.enabled': true, 'lookup.lang': 'de', 'lookup.qPassages': 3, 'scholar.cloud': 'off' },
    'settings.json.bak': { 'general.spellcheck': false, 'lookup.lang': 'de' },
    'audit/spec.md': '# Specs',
    'audit/plans/p1.json': { id: 'p1' },
    'recent.json': []
  });
  const r = M.run({ profile: dir, now: at('2027-01-05T10:00:00') });
  assert.equal(r.failed, null);
  assert.ok(r.ran.includes('0001-removed-features'));
  assert.deepEqual(json(dir, 'settings.json'), { 'general.spellcheck': true, 'scholar.cloud': 'off' });
  assert.deepEqual(json(dir, 'settings.json.bak'), { 'general.spellcheck': false });
  assert.equal(fs.existsSync(path.join(dir, 'audit')), false);
  assert.deepEqual(json(dir, 'migrations.json').moves[0].result, { settings: ['audit.enabled', 'lookup.lang', 'lookup.qPassages'], auditFolder: true });
  const kept = 'backups/2027-01-05/0001-removed-features/files';
  assert.equal(json(dir, `${kept}/settings.json`)['lookup.lang'], 'de');
  assert.equal(fs.readFileSync(path.join(dir, kept, 'audit/spec.md'), 'utf8'), '# Specs');
  assert.deepEqual(json(dir, `${kept}/audit/plans/p1.json`), { id: 'p1' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('move 2 (one gate): the settings of the separate command and connection asks go; the connectors switch and the rest stay', () => {
  const dir = scratch({
    'settings.json': { 'assistant.shellTools': false, 'assistant.askBeforeCommands': true, 'assistant.connectorsAskFirst': true, 'assistant.shellAllow': { 'C:\\Space\\Media': ['ffmpeg'] }, 'assistant.connectors': false, 'assistant.connectorsOff': ['github'], 'scholar.cloud': 'off' },
    'settings.json.bak': { 'assistant.askBeforeCommands': true, 'general.spellcheck': false }
  });
  const r = M.run({ profile: dir, now: at('2027-01-05T10:00:00') });
  assert.equal(r.failed, null);
  assert.ok(r.ran.includes('0002-one-gate'));
  assert.deepEqual(json(dir, 'settings.json'), { 'assistant.connectors': false, 'assistant.connectorsOff': ['github'], 'scholar.cloud': 'off' });
  assert.deepEqual(json(dir, 'settings.json.bak'), { 'general.spellcheck': false });
  assert.deepEqual(json(dir, 'migrations.json').moves[1].result, { settings: ['assistant.askBeforeCommands', 'assistant.connectorsAskFirst', 'assistant.shellAllow', 'assistant.shellTools'] });
  // What it removed is in its copy, as it was.
  assert.deepEqual(json(dir, 'backups/2027-01-05/0002-one-gate/files/settings.json')['assistant.shellAllow'], { 'C:\\Space\\Media': ['ffmpeg'] });
  // Nothing in the app reads them any more.
  const sections = fs.readFileSync(new URL('../../src/core/settings/sections/assistant.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(sections, /assistant\.(shellTools|askBeforeCommands|connectorsAskFirst|shellAllow)/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('move 6 (one look): light or dark is kept as picked, the older looks’ and Home’s settings go, the rest stays', () => {
  const move = M.builtIn().find((m) => m.id === 6);
  const run = (settings) => {
    const dir = scratch({ 'settings.json': settings, 'settings.json.bak': { 'appearance.theme': 'sepia', 'home.layout': { v: 1 } } });
    const r = M.run({ profile: dir, moves: [{ ...move, id: 1, file: undefined }], app: 'test', now: at('2027-01-05T10:00:00') });
    assert.equal(r.failed, null, r.failed?.error);
    return { dir, now: json(dir, 'settings.json') };
  };
  const a = run({ 'appearance.theme': 'dim', 'appearance.accent': 'pink', 'appearance.backdrop': 'photos', 'home.layout': { v: 1, widgets: [] }, 'home.layout:media': { v: 1 }, 'home.greeting': false, 'home.feeds': { sales: { name: 'Sales' } }, 'areas.setupDone': true, 'notes.autoCapture': false, 'appearance.scale': 1.1, 'home.previews': false });
  assert.deepEqual(a.now, { 'appearance.theme': 'night', 'home.feeds': { sales: { name: 'Sales' } }, 'appearance.scale': 1.1, 'home.previews': false });
  assert.deepEqual(json(a.dir, 'settings.json.bak'), { 'appearance.theme': 'paper' });
  assert.equal(run({ 'appearance.theme': 'light' }).now['appearance.theme'], 'paper');
  // Never picked: nothing is written, so the look follows Windows.
  assert.deepEqual(run({ 'scholar.cloud': 'off' }).now, { 'scholar.cloud': 'off' });
});

// ---------- The stored profiles from Kea 0.195 ----------
test('a pack’s own moves: numbered within the pack, run after the core’s, recorded with the pack, and kept to the pack’s folder', () => {
  const packs = scratch({
    'notes/main/moves/0001-index.cjs': `module.exports = { id: 1, name: 'index', about: 'Builds the index.', touches: () => ['packs/notes/index.json'], run: (c) => (c.writeJson('packs/notes/index.json', { built: true }), { notes: 2 }) };`,
    'notes/main/moves/0002-tidy.cjs': `module.exports = { id: 2, name: 'tidy', about: 'Tidies.', touches: () => ['packs/notes/old.json'], run: (c) => c.remove('packs/notes/old.json') };`,
    'notes/main/moves/readme.txt': 'not a move',
    'empty/main/pack.cjs': '',
    'greedy/main/moves/0001-reach.cjs': `module.exports = { id: 1, name: 'reach', about: 'Reaches out.', touches: () => ['settings.json'], run: (c) => c.writeJson('settings.json', {}) };`
  });
  const found = M.packMoves(packs);
  assert.deepEqual(found.map((x) => [x.pack, x.moves.map(M.tag)]), [['greedy', ['greedy-0001-reach']], ['notes', ['notes-0001-index', 'notes-0002-tidy']]]);
  const dir = scratch({ 'notes.json': { a: 1 }, 'settings.json': { theme: 'dark' }, 'packs/notes/old.json': { x: 1 } });
  const notes = found.filter((x) => x.pack === 'notes');
  const r = M.run({ profile: dir, moves: [rename], packMoves: notes, app: '9.9.9', now: at('2027-01-05T10:00:00') });
  assert.deepEqual(r, { ran: ['0001-rename-notes', 'notes-0001-index', 'notes-0002-tidy'], failed: null, newer: [] });
  const rec = json(dir, 'migrations.json');
  assert.deepEqual(rec.moves.map((m) => [m.id, m.pack || null, m.name, m.backup, m.result]), [
    [1, null, 'rename-notes', 'backups/2027-01-05/0001-rename-notes', { moved: 1 }],
    [1, 'notes', 'index', null, { notes: 2 }],
    [2, 'notes', 'tidy', 'backups/2027-01-05/notes-0002-tidy', null]
  ]);
  assert.deepEqual(json(dir, 'backups/2027-01-05/notes-0002-tidy/files/packs/notes/old.json'), { x: 1 });
  // The core's number 1 and the pack's number 1 are different moves: a second start runs neither again.
  assert.deepEqual(M.run({ profile: dir, moves: [rename], packMoves: notes }), { ran: [], failed: null, newer: [] });
  // With the pack taken out, the record still reads, and nothing is "from a newer Kea".
  assert.deepEqual(M.run({ profile: dir, moves: [rename], packMoves: [] }), { ran: [], failed: null, newer: [] });
  // A pack's move may not touch anything outside its own folder.
  const bad = M.run({ profile: dir, moves: [rename], packMoves: found.filter((x) => x.pack === 'greedy') });
  assert.deepEqual([bad.failed.pack, bad.failed.name], ['greedy', 'reach']);
  assert.match(bad.failed.error, /can only touch packs\/greedy\/ in the profile/);
  assert.deepEqual(json(dir, 'settings.json'), { theme: 'dark' });
  // A profile a newer version of the pack already moved: that pack's moves are left alone.
  const newer = scratch({ 'migrations.json': { version: 1, moves: [{ id: 3, pack: 'notes', name: 'later', at: '2027-01-01T00:00:00.000Z' }] } });
  assert.deepEqual(M.run({ profile: newer, moves: [], packMoves: notes }), { ran: [], failed: null, newer: [] });
});

for (const name of Object.keys(FIXTURES)) {
  test(`the stored ${FIXTURES[name]} profile: every data move runs, only what the moves name changes, and a second run does nothing`, { skip: missing(name) }, () => {
    assert.equal(about(name).kea, '0.195.0');
    const p = openProfile(name);
    try {
      assert.equal(fs.existsSync(path.join(p.profile, 'migrations.json')), false, 'Kea 0.195 had no data moves');
      const before = snapshot(p.dir);
      const r = M.run({ profile: p.profile, app: 'test', now: at('2027-01-05T10:00:00') });
      assert.equal(r.failed, null, r.failed?.error);
      // (The core's moves, then each pack's own.)
      const every = [...M.builtIn(), ...M.packMoves().flatMap((x) => x.moves)];
      assert.deepEqual(r.ran, every.map(M.tag));
      const rec = json(p.profile, 'migrations.json');
      assert.deepEqual(rec.moves.map((m) => [m.pack || '', m.id]), every.map((m) => [m.pack || '', m.id]));

      // Everything a move changed or removed is in that move's copy, exactly as it was.
      const after = snapshot(p.dir, (rel) => rel === 'profile/migrations.json' || rel.startsWith('profile/backups/'));
      const diff = changes(before, after);
      const copies = snapshot(path.join(p.profile, 'backups'));
      // (Move 4 carries School's folders to the pack's own folder without copying them: a file that is the same in its
      // new place needs no copy. One it also changed, a class database whose saved paths followed, has one.)
      const moved = (rel) => rel.startsWith('profile/profiles/') && after.get(rel.replace('profile/profiles/', 'profile/packs/school/profiles/')) === before.get(rel);
      for (const rel of [...diff.changed, ...diff.removed]) {
        if (moved(rel)) continue;
        const inProfile = rel.replace(/^profile\//, '');
        const copy = [...copies.keys()].find((k) => k.endsWith(`/files/${inProfile}`));
        assert.ok(copy, `${rel} changed without a copy`);
        assert.equal(copies.get(copy), before.get(rel), `${rel}: the copy is the file as it was`);
      }
      assert.ok(diff.changed.every((rel) => rel.startsWith('profile/')) && diff.removed.every((rel) => rel.startsWith('profile/')), 'the workspaces folder is untouched');
      // Nothing new appears but what was moved and what a pack's own move wrote in its own folder (and Kea's record
      // and copies, left out above).
      assert.deepEqual(diff.added.filter((rel) => !rel.startsWith('profile/packs/') && !rel.startsWith('profile/core/chats/')), []);
      assert.equal(before.has('profile/profiles/profiles.json') ? after.has('profile/packs/school/profiles/profiles.json') : true, true, 'School’s class sites are in the pack’s folder');
      // The settings the removed features left are gone; the others are as they were.
      const was = JSON.parse(fs.readFileSync(path.join(p.profile, rec.moves[0].backup, 'files', 'settings.json'), 'utf8'));
      const now = json(p.profile, 'settings.json');
      assert.ok(Object.keys(was).some((k) => k === 'audit.enabled' || k.startsWith('lookup.')), 'the stored profile has settings of the removed features');
      // (Move 6, one look: the first-run switch goes with Home, and the dark theme picked in 0.195 is Dark.)
      const kept = Object.fromEntries(Object.entries(was).filter(([k]) => k !== 'audit.enabled' && !k.startsWith('lookup.') && k !== 'areas.setupDone'));
      assert.equal(was['appearance.theme'], 'dark');
      assert.deepEqual(now, { ...kept, 'appearance.theme': 'night' });

      const settled = snapshot(p.dir);
      assert.deepEqual(M.run({ profile: p.profile, app: 'test' }), { ran: [], failed: null, newer: [] });
      assert.deepEqual(changes(settled, snapshot(p.dir)), { added: [], removed: [], changed: [] });
    } finally {
      p.close();
    }
  });
}
