// Folding the older notes stores into the vault (electron/core/vault/fold.cjs, docs/contracts/stage6.md section 7):
// nothing is lost, the older stores are left as they are, a second run writes nothing, a note deleted in the vault
// stays deleted, and the stored profiles from Kea 0.195 (test/profileFixture.mjs) fold in whole.
//   node --test test/vault/fold.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { changes, missing, openProfile, snapshot } from '../profileFixture.mjs';

const require = createRequire(import.meta.url);
const V = require('../../electron/core/vault/index.cjs');
const F = require('../../electron/core/vault/facts.cjs');

const put = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
const text = (...p) => fs.readFileSync(path.join(...p), 'utf8');
/** What is Kea's vault under a root (the rest is the person's and the older stores'). */
const isVault = (rel) => /(^|\/)\.kea-vault(\/|$)/.test(rel) || /^_(me|home|sites|apps)(\/|$)/.test(rel);

const MEMORY = `# What Kea remembers about YMCA

Kea keeps these notes from your conversations and gives its AI only the ones a question needs.

<!-- kea-notes {"capture":false} -->

## People and availability
- Ana Ruiz is off Dec 20, 2026 to Jan 3, 2027. <!-- {"id":"k3f9a2","at":"2026-12-11","until":"2027-01-03","src":"chat about Schedule.xlsx"} -->
- Marco covers Saturdays. <!-- {"id":"k7c1d0","at":"2026-12-12","pin":true} -->

## Decisions
- Lessons cap at six swimmers a lane. <!-- {"id":"kd1","at":"2026-12-01","by":"you"} -->
- The roster has a tab a session. <!-- {"id":"kdoc1","at":"2026-12-02","doc":"Rosters/Swim lesson roster.xlsx"} -->
- The summer roster starts June 8. <!-- {"id":"kdoc2","at":"2026-12-03","doc":"Rosters/Swim lesson roster.xlsx"} -->

## Earlier versions
- Lessons cap at eight swimmers a lane. <!-- {"id":"kd0","cat":"Decisions","at":"2026-11-20","old":"kd1"} -->
`;

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-fold-'));
  const root = path.join(dir, 'spaces');
  const profile = path.join(dir, 'profile');
  for (const name of ['Media', 'YMCA']) {
    put(path.join(root, name, '.kea-space.json'), JSON.stringify({ name }));
    put(path.join(root, name, '.kea-project.json'), JSON.stringify({ name }));
  }
  fs.mkdirSync(profile, { recursive: true });
  const v = V.open({ root, profile, now: () => new Date('2026-12-23T09:00:00') });
  return { dir, root, profile, v, close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a folder’s notes file folds in whole: categories, a file’s notes, pinned lines, history, the switch; ids and dates kept', () => {
  const s = scratch();
  try {
    put(path.join(s.root, 'YMCA', '.kea-memory.md'), MEMORY);
    // (A file from Kea 0.104: topics, no ids.)
    put(path.join(s.root, 'Media', '.kea-memory.md'), '# Notes for this folder\n\n## Preferences\n- Scripts use a plain, friendly voice.\n\n## How things are done\n- Episodes are 8 to 10 minutes.\n');
    const before = snapshot(s.root, isVault);
    const r = s.v.fold.run();
    assert.deepEqual(r, { projects: 2, notes: 5, lines: 8, skipped: 0 });
    assert.deepEqual(changes(before, snapshot(s.root, isVault)), { added: [], removed: [], changed: [] }, 'the older stores are left exactly as they were');

    const { vault } = s.v;
    assert.deepEqual(vault.notes.list('YMCA').map((n) => [n.id, n.kind, n.title]).sort(), [
      ['decisions', 'note', 'Decisions'],
      ['files/swim-lesson-roster', 'file', 'About Swim lesson roster.xlsx'],
      ['people-and-availability', 'note', 'People and availability']
    ]);
    assert.equal(vault.notes.read('YMCA', 'people-and-availability').body, '- Ana Ruiz is off Dec 20, 2026 to Jan 3, 2027. <!-- {"id":"k3f9a2","at":"2026-12-11","until":"2027-01-03","src":"chat about Schedule.xlsx"} -->\n');
    assert.equal(vault.notes.read('YMCA', 'decisions').body, '- Lessons cap at six swimmers a lane. <!-- {"id":"kd1","at":"2026-12-01","by":"you"} -->\n\n## Earlier versions\n- Lessons cap at eight swimmers a lane. <!-- {"id":"kd0","cat":"Decisions","at":"2026-11-20","old":"kd1"} -->\n');
    const about = vault.notes.read('YMCA', 'files/swim-lesson-roster');
    assert.equal(about.about, 'Rosters/Swim lesson roster.xlsx');
    assert.deepEqual(F.parse(about.body).lines.map((l) => l.id), ['kdoc1', 'kdoc2']);
    assert.equal(vault.brief.read('YMCA').text, '## Always\n- Marco covers Saturdays. <!-- {"id":"k7c1d0","at":"2026-12-12","pin":true} -->\n', 'a pinned note is always loaded: it is in the brief');
    assert.equal(s.v.fold.captureOff('YMCA'), true);
    assert.equal(s.v.fold.captureOff('Media'), false);
    assert.deepEqual(vault.notes.list('Media').map((n) => n.id).sort(), ['facts', 'preferences']);
    assert.match(vault.notes.read('Media', 'facts').body, /^- Episodes are 8 to 10 minutes\. <!-- \{"id":"n[a-z0-9]+"\} -->\n$/);
    assert.equal(vault.search('YMCA', 'Ana Ruiz off')[0].id, 'people-and-availability', 'folded notes are found like any other');
  } finally {
    s.close();
  }
});

test('folding again writes nothing; a line added there later comes in; one deleted or edited here is left as the person has it', () => {
  const s = scratch();
  try {
    const mem = path.join(s.root, 'YMCA', '.kea-memory.md');
    put(mem, MEMORY);
    s.v.fold.run();
    const once = snapshot(s.dir);
    assert.deepEqual(s.v.fold.run(), { projects: 0, notes: 0, lines: 0, skipped: 1 }, 'nothing changed there: the folder is skipped');
    assert.deepEqual(s.v.fold.run({ force: true }), { projects: 1, notes: 0, lines: 0, skipped: 0 });
    assert.deepEqual(changes(once, snapshot(s.dir)), { added: [], removed: [], changed: [] });

    // In the vault: the person deletes one note, and rewrites a line in another.
    const { vault } = s.v;
    vault.notes.remove('YMCA', 'people-and-availability');
    const d = vault.notes.read('YMCA', 'decisions');
    vault.notes.write('YMCA', { note: 'decisions', body: d.body.replace('six swimmers a lane', 'five swimmers a lane') });
    // In the older store (the sidebar still writes it): one new line, one line changed, one changed that was edited here.
    put(mem, MEMORY.replace('## Decisions', '## Decisions\n- Front desk closes at 8 PM. <!-- {"id":"knew","at":"2026-12-22"} -->').replace('The summer roster starts June 8.', 'The summer roster starts June 15.').replace('Lessons cap at six swimmers a lane.', 'Lessons cap at seven swimmers a lane.'));
    const r = s.v.fold.run();
    assert.deepEqual([r.projects, r.lines], [1, 2]);
    assert.equal(vault.notes.find('YMCA', 'people-and-availability'), null, 'a note deleted here doesn’t come back');
    const body = vault.notes.read('YMCA', 'decisions').body;
    assert.match(body, /- Front desk closes at 8 PM\. <!-- \{"id":"knew","at":"2026-12-22"\} -->/, 'the new line came in');
    assert.match(body, /five swimmers a lane/, 'the person’s edit here wins');
    assert.doesNotMatch(body, /seven swimmers/);
    assert.ok(body.indexOf('Front desk') < body.indexOf('## Earlier versions'), 'a new line never lands in the history');
    assert.match(vault.notes.read('YMCA', 'files/swim-lesson-roster').body, /June 15/, 'a line changed there, untouched here, follows');
  } finally {
    s.close();
  }
});

test('cards, session notes and pipeline memory become notes, whole; single files’ cards and the window’s stored notes go to Home and about-me', () => {
  const s = scratch();
  try {
    const card = '# Episode structure\nCold open, three beats, sign-off.\n\nSource: read_document({parts: [3]})\n';
    put(path.join(s.root, 'Media', '.kea-context', 'k-episode-structure.md'), card);
    put(path.join(s.root, 'Media', '.kea-context', 'index.md'), '- k-episode-structure: Episode structure\n');
    const session = '# Fix the intro music\n2026-12-20 14:02 · chat · session 2f6c1a3e-0000-4000-8000-000000000001\n\n## Asked first\nMake the intro quieter.\n';
    put(path.join(s.root, 'Media', '.kea', 'log', '2f6c1a3e-0000-4000-8000-000000000001.md'), session);
    const memory = '# Weekly script: what Kea remembers\n\n## Decisions\n- [d1] Clips on Higgsfield, because it is the cheapest.\n';
    put(path.join(s.root, 'Media', 'Pipelines', 'Weekly script.keamemory.md'), memory);
    put(path.join(s.root, 'Media', 'Pipelines', 'Weekly script.keaflow'), '{}');
    put(path.join(s.root, 'Pipelines', 'Loose notes.keamemory.md'), '# Loose notes\n\n## Goal\n- [g1] Tidy the notes weekly.\n');
    put(path.join(s.profile, 'context-cards', '0123456789abcdef0123', 'cards', 'k-thesis.md'), '# Thesis\nThe essay argues for trails.\n');
    put(path.join(s.profile, 'context-cards', '0123456789abcdef0123', 'map.json'), '{"cache":true}');
    const local = {
      me: '# What Kea remembers about you\n\n## Preferences\n- Likes short, direct answers. <!-- {"id":"me1","at":"2026-12-01"} -->\n\n## People and availability\n- Works at the pool Mon, Wed, Sat. <!-- {"id":"me2","at":"2026-12-02"} -->\n\n## Earlier versions\n- Likes long answers. <!-- {"id":"me0","cat":"Preferences","old":"me1"} -->\n',
      docs: { 'C:\\Users\\alex\\Documents\\Essay.docx': '# What Kea remembers\n\n## Decisions\n- The essay uses APA 7. <!-- {"id":"d1","at":"2026-12-05"} -->\n', 'tab:17': '## Facts\n- Unsaved.\n', 'google:1AbC': '## Facts\n- The sheet’s tab 2 holds the totals. <!-- {"id":"g1"} -->\n' }
    };
    const before = snapshot(s.dir, (rel) => isVault(rel.replace(/^spaces\//, '')) || rel.startsWith('profile/core/'));
    const r = s.v.fold.run({ local });
    assert.deepEqual(changes(before, snapshot(s.dir, (rel) => isVault(rel.replace(/^spaces\//, '')) || rel.startsWith('profile/core/'))), { added: [], removed: [], changed: [] });
    assert.equal(r.notes, 7);

    const { vault } = s.v;
    assert.deepEqual(vault.notes.list('Media').map((n) => [n.id, n.kind, n.title]).sort(), [
      ['cards/k-episode-structure', 'card', 'Episode structure'],
      ['pipelines/weekly-script', 'pipeline', 'Weekly script: pipeline memory'],
      ['sessions/2f6c1a3e-0000-4000-8000-000000000001', 'session', 'Fix the intro music']
    ]);
    assert.equal(vault.notes.read('Media', 'cards/k-episode-structure').body, card);
    assert.equal(vault.notes.read('Media', 'sessions/2f6c1a3e-0000-4000-8000-000000000001').body, session);
    assert.equal(vault.notes.read('Media', 'pipelines/weekly-script').body, memory);
    assert.equal(vault.notes.read('Media', 'pipelines/weekly-script').about, 'Pipelines/Weekly script.keaflow');
    assert.match(text(s.root, 'Media', '.kea-vault', 'index.md'), /## Cards\n- \[\[cards\/k-episode-structure\]\][\s\S]*## Pipelines\n[\s\S]*## Sessions\n/);

    const home = vault.notes.list('').map((n) => [n.id, n.kind, n.about || '']).sort();
    assert.equal(home.length, 4);
    assert.deepEqual(home.find((n) => n[0].startsWith('cards/')), ['cards/01234567-k-thesis', 'card', '']);
    assert.deepEqual(home.find((n) => n[0].startsWith('pipelines/')), ['pipelines/loose-notes', 'pipeline', 'Pipelines/Loose notes.keaflow']);
    const essay = home.find((n) => n[2].endsWith('Essay.docx'));
    assert.match(essay[0], /^files\/essay-[a-z0-9]{4}$/);
    assert.match(vault.notes.read('', essay[0]).body, /- The essay uses APA 7\. <!-- \{"id":"d1","at":"2026-12-05"\} -->/);
    assert.ok(home.some((n) => n[2] === 'google:1AbC'));
    assert.ok(!home.some((n) => n[2].startsWith('tab:')), 'an unsaved file’s notes have nowhere to belong');

    assert.deepEqual(vault.me.read().lines.map((l) => [l.id, l.subject, l.text, l.at]), [['me1', 'Preferences', 'Likes short, direct answers.', '2026-12-01'], ['me2', 'People and availability', 'Works at the pool Mon, Wed, Sat.', '2026-12-02']]);

    // Again, with the same stored notes: nothing; the person deletes a line about themselves: it stays deleted.
    vault.me.set({ id: 'me2', text: '' });
    const once = snapshot(s.dir);
    assert.deepEqual(s.v.fold.run({ local, force: true }).notes + s.v.fold.run({ local }).lines, 0);
    assert.deepEqual(changes(once, snapshot(s.dir)), { added: [], removed: [], changed: [] });

    // A session's note grows as the session goes on: the vault's copy follows, unless the person edited it here.
    put(path.join(s.root, 'Media', '.kea', 'log', '2f6c1a3e-0000-4000-8000-000000000001.md'), `${session}\n## Asked last\nAnd the outro.\n`);
    vault.notes.write('Media', { note: 'cards/k-episode-structure', body: `${card}\nMy own line.\n` });
    put(path.join(s.root, 'Media', '.kea-context', 'k-episode-structure.md'), `${card}\nKea’s later line.\n`);
    s.v.fold.run();
    assert.match(vault.notes.read('Media', 'sessions/2f6c1a3e-0000-4000-8000-000000000001').body, /And the outro\./);
    assert.match(vault.notes.read('Media', 'cards/k-episode-structure').body, /My own line\./);
  } finally {
    s.close();
  }
});

test('a project folder outside the root folds in the first time it is used; retire keeps a copy and removes the older stores', async () => {
  const s = scratch();
  try {
    const outside = path.join(s.dir, 'Front desk');
    put(path.join(outside, '.kea-project.json'), '{"name":"Front desk"}');
    put(path.join(outside, '.kea-memory.md'), '## Facts\n- The safe code changes on the 1st.\n');
    put(path.join(outside, '.kea-context', 'k-hours.md'), '# Hours\nOpen 6 to 9.\n');
    const c = await s.v.op('context', { project: outside });
    assert.deepEqual(c.notes.map((n) => n.id), ['facts']);
    assert.equal(c.noteCount, 2);

    // (Using it retired the older stores: a copy in the profile's backups, gone from the folder.)
    assert.equal(fs.existsSync(path.join(outside, '.kea-memory.md')), false);
    assert.equal(fs.existsSync(path.join(outside, '.kea-context')), false);
    const kept = path.join(s.profile, 'backups', '2026-12-23', 'vault-fold');
    const backup = path.join(kept, fs.readdirSync(kept)[0]);
    assert.equal(text(backup, '.kea-memory.md'), '## Facts\n- The safe code changes on the 1st.\n');
    assert.equal(text(backup, '.kea-context', 'k-hours.md'), '# Hours\nOpen 6 to 9.\n');
    // (retire by itself, for a folder whose older stores came back from another PC.)
    put(path.join(outside, '.kea-memory.md'), '## Facts\n- The safe code changes on the 1st.\n- Keys are in the top drawer.\n');
    const r = s.v.fold.retire(outside, { now: () => new Date('2026-12-24T09:00:00') });
    assert.deepEqual(r.removed, ['.kea-memory.md']);
    assert.ok(r.backup.startsWith(path.join(s.profile, 'backups', '2026-12-24', 'vault-fold')));
    assert.match(s.v.vault.notes.read(outside, 'facts').body, /Keys are in the top drawer/, 'folded in before it went');
    assert.deepEqual(s.v.vault.notes.list(outside).map((n) => n.id).sort(), ['cards/k-hours', 'facts'], 'the vault keeps everything');
    assert.deepEqual(s.v.fold.retire(outside).removed, [], 'nothing left to retire');
  } finally {
    s.close();
  }
});

// ---------- The stored profiles from Kea 0.195 ----------
for (const name of ['work', 'school']) {
  test(`the stored ${name} profile folds in with nothing lost, and a second fold changes nothing`, { skip: missing(name) }, async () => {
    const p = openProfile(name);
    try {
      fs.mkdirSync(p.spaces, { recursive: true });
      const skip = (rel) => isVault(rel);
      const before = snapshot(p.spaces, skip);
      const profileBefore = snapshot(p.profile);
      const v = V.open({ root: p.spaces, profile: p.profile, now: () => new Date('2026-12-23T09:00:00') });
      // Every line the older notes files hold, by project, before anything is folded.
      const had = new Map();
      for (const proj of v.vault.projects().filter((x) => x.id)) {
        const f = path.join(proj.dir, '.kea-memory.md');
        if (fs.existsSync(f)) had.set(proj.id, F.parse(fs.readFileSync(f, 'utf8')).lines.map((l) => l.text));
      }
      const r = v.fold.run();
      assert.deepEqual(changes(before, snapshot(p.spaces, skip)), { added: [], removed: [], changed: [] }, 'nothing of the person’s, and none of the older stores, changed');
      assert.deepEqual(changes(profileBefore, snapshot(p.profile, (rel) => rel.startsWith('core/vault/'))), { added: [], removed: [], changed: [] }, 'the profile is as it was, apart from the vault’s own record');

      for (const [id, lines] of had) {
        const kept = [v.vault.brief.read(id).text, ...v.vault.notes.all(id).map((n) => n.body)].join('\n');
        for (const line of lines) assert.ok(kept.includes(line), `${id}: “${line}” is in the vault`);
      }
      if (name === 'work') {
        assert.deepEqual([...had.keys()].sort(), ['Media', 'YMCA']);
        assert.deepEqual(r, { projects: 2, notes: 2, lines: 3, skipped: 0 });
        assert.equal(v.vault.notes.read('Media', 'facts').body.split('\n').filter((l) => l.startsWith('- ')).length, 2);
        assert.match(v.vault.notes.read('YMCA', 'facts').body, /^- Lessons run Monday to Thursday\. <!-- \{"id":"n[a-z0-9]+"\} -->\n$/);
        assert.equal(v.vault.search('YMCA', 'lessons Monday Thursday')[0].id, 'facts');
        // The Context panel opens on each workspace.
        const c = await v.op('context', { project: 'Media' });
        assert.deepEqual([c.project.name, c.notes.map((n) => n.id), c.capture], ['Media', ['facts'], true]);
      } else assert.deepEqual(r, { projects: 0, notes: 0, lines: 0, skipped: 0 }, 'a School-only profile has no notes stores to fold (its class data moves in Stage 9)');

      const once = snapshot(p.dir);
      v.fold.run();
      v.fold.run({ force: true });
      assert.deepEqual(changes(once, snapshot(p.dir)), { added: [], removed: [], changed: [] }, 'a second fold writes nothing');
      assert.deepEqual((await v.op('projects')).map((x) => x.id), name === 'work' ? ['', 'Media', 'YMCA'] : ['']);
    } finally {
      p.close();
    }
  });
}
