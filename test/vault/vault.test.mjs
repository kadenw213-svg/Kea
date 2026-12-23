// The vault (electron/core/vault, docs/contracts/stage6.md): projects, the brief, notes with sources and links, the
// generated index, search (the project, then the whole vault), about-me, site and app memory, attached context and
// its refresh, filing with undo, and the tools the AI gets. No Electron, no AI, no network: a scratch root and profile.
//   node --test test/vault/vault.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('../../electron/core/vault/index.cjs');
const F = require('../../electron/core/vault/facts.cjs');
const { parseNote, writeNote } = require('../../electron/core/vault/vault.cjs');
const { createRegistry } = require('../../electron/core/tools/registry.cjs');
const vaultTools = require('../../electron/core/vault/tools.cjs');

function scratch({ active = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-vault-'));
  const root = path.join(dir, 'spaces');
  const profile = path.join(dir, 'profile');
  for (const name of ['Media', 'YMCA']) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, '.kea-space.json'), JSON.stringify({ name }));
    fs.writeFileSync(path.join(root, name, '.kea-project.json'), JSON.stringify({ name, kind: 'personal', exclude: [] }));
  }
  fs.mkdirSync(profile, { recursive: true });
  const events = [];
  let clock = new Date('2026-12-18T10:00:00');
  const fetches = [];
  const pages = new Map();
  const v = V.open({
    root,
    profile,
    active: () => active,
    now: () => clock,
    emit: (e) => events.push(e),
    fetch: async (url, init = {}) => {
      fetches.push(`${init.method || 'GET'} ${url}`);
      const page = pages.get(url);
      if (!page) return new Response('', { status: 404 });
      if (init.method === 'HEAD') return new Response(null, { status: 200, headers: page.etag ? { etag: page.etag } : {} });
      if (page.etag && init.headers?.['If-None-Match'] === page.etag) return new Response(null, { status: 304 });
      return new Response(page.html, { status: 200, headers: { 'content-type': 'text/html', ...(page.etag ? { etag: page.etag } : {}) } });
    }
  });
  return { dir, root, profile, v, events, fetches, pages, at: (iso) => (clock = new Date(iso)), close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const text = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const mtimes = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = `${fs.statSync(p).mtimeMs}:${fs.statSync(p).size}`;
    }
  };
  walk(dir);
  return out;
};

test('projects: Home, then every workspace; a project is named by "", its name, or a folder with a project file', () => {
  const s = scratch();
  try {
    assert.deepEqual(s.v.vault.projects().map((p) => [p.id, p.name]), [['', 'Home'], ['Media', 'Media'], ['YMCA', 'YMCA']]);
    assert.equal(s.v.vault.project('media').dir, path.join(s.root, 'Media'));
    assert.equal(s.v.vault.project(path.join(s.root, 'YMCA')).id, 'YMCA', 'a workspace by its path is the workspace');
    assert.throws(() => s.v.vault.project('Nope'), /no project named/);
    assert.throws(() => s.v.vault.project('../x'), /isn’t a project/);
    assert.throws(() => s.v.vault.project('_me'), /isn’t a project/);
    const outside = path.join(s.dir, 'Outside');
    fs.mkdirSync(outside);
    assert.throws(() => s.v.vault.project(outside), /isn’t a project/);
    fs.writeFileSync(path.join(outside, '.kea-project.json'), '{}');
    assert.equal(s.v.vault.project(outside).id, outside);
    s.v.vault.notes.write(outside, { title: 'Plan', body: 'x' });
    assert.ok(fs.existsSync(path.join(outside, '.kea-vault', 'notes', 'plan.md')), 'the same vault folder in a project outside the root');
  } finally {
    s.close();
  }
});

test('a note: front matter with sources and dates, links both ways, the index, and nothing rewritten when nothing changed', () => {
  const s = scratch();
  try {
    const { vault } = s.v;
    const a = vault.notes.write('Media', { title: 'What worked in the fall', body: 'Trail clips beat product shots. See [[January plan]] and [[Missing one]].', sources: [{ title: 'Instagram insights', url: 'https://instagram.com/insights', date: '2026-11-30' }, 'Fall launch recap'] });
    assert.deepEqual([a.id, a.path, a.sources, a.by, a.updated], ['what-worked-in-the-fall', 'notes/what-worked-in-the-fall.md', 2, 'kea', '2026-12-18']);
    vault.notes.write('Media', { title: 'January plan', body: 'Three posts a week.', by: 'you' });
    const file = path.join(s.root, 'Media', '.kea-vault', 'notes', 'what-worked-in-the-fall.md');
    const { meta, body } = parseNote(text(file));
    assert.equal(meta.title, 'What worked in the fall');
    assert.deepEqual(meta.sources, [{ title: 'Instagram insights', url: 'https://instagram.com/insights', date: '2026-11-30' }, { title: 'Fall launch recap' }]);
    assert.equal(writeNote(meta, body), text(file), 'a note reads back to exactly what was written');

    const read = vault.notes.read('Media', 'What worked in the fall');
    assert.deepEqual(read.links, [{ id: 'january-plan', title: 'January plan' }, { id: 'missing-one', title: 'Missing one', missing: true }]);
    assert.deepEqual(vault.notes.read('Media', 'january-plan').backlinks, [{ id: 'what-worked-in-the-fall', title: 'What worked in the fall' }]);

    const index = text(s.root, 'Media', '.kea-vault', 'index.md');
    assert.match(index, /- \[\[january-plan\]\] January plan: Three posts a week\./);
    assert.match(index, /- \[\[what-worked-in-the-fall\]\] What worked in the fall: Trail clips beat product shots.*\(2 sources\)/);

    // The same note written again on a later day: not a byte changes (sync has nothing to move).
    const before = mtimes(s.root);
    s.at('2026-12-25T09:00:00');
    s.events.length = 0;
    vault.notes.write('Media', { note: 'january-plan', body: 'Three posts a week.' });
    vault.reindex('Media');
    assert.deepEqual(mtimes(s.root), before);
    assert.deepEqual(s.events, []);

    // Renaming: the file moves and links to it follow.
    const r = vault.notes.rename('Media', 'january-plan', 'January content plan');
    assert.equal(r.id, 'january-content-plan');
    assert.equal(fs.existsSync(path.join(s.root, 'Media', '.kea-vault', 'notes', 'january-plan.md')), false);
    assert.match(vault.notes.read('Media', 'what-worked-in-the-fall').body, /\[\[January content plan\]\]/);

    // A file dropped in by hand, no front matter: a note too.
    fs.writeFileSync(path.join(s.root, 'Media', '.kea-vault', 'notes', 'Meeting Notes.md'), '# Monday meeting\n\nAgreed on blue.\n');
    assert.deepEqual(vault.notes.list('Media').map((n) => n.id).sort(), ['january-content-plan', 'meeting-notes', 'what-worked-in-the-fall']);
    assert.equal(vault.notes.read('Media', 'meeting-notes').title, 'Monday meeting');

    assert.equal(vault.notes.remove('Media', 'meeting-notes'), true);
    assert.throws(() => vault.notes.read('Media', 'meeting-notes'), /no note/);
    assert.throws(() => vault.notes.write('Media', { note: '../../x', body: 'y' }), /isn’t a note’s name/);
    assert.ok(s.events.some((e) => e.type === 'changed' && e.project === 'Media' && e.what === 'notes'));
  } finally {
    s.close();
  }
});

test('the brief is short and always there; search covers the project, follows links, and widens to the whole vault', () => {
  const s = scratch();
  try {
    const { vault } = s.v;
    vault.brief.write('Media', 'Trail Mix Co. social accounts. Voice: warm, no exclamation marks.');
    assert.throws(() => vault.brief.write('Media', 'x'.repeat(7000)), /stays short/);
    vault.notes.write('Media', { title: 'Hashtags that reach hikers', body: 'The hashtags #trailsnacks and #dayhike reach hikers best. See [[Voice and tone]].' });
    vault.notes.write('Media', { title: 'Voice and tone', body: 'Warm and plain.' });
    vault.notes.write('Media', { title: 'Pricing decisions', body: 'Two prices change on January 15.' });
    vault.notes.write('YMCA', { title: 'Lesson schedule', body: 'Swim lessons run Monday to Thursday. Hikers club meets Friday.' });
    vault.memory.add('site', 'instagram.com', { note: 'Insights for hikers posts are under Professional dashboard', section: 'Where things are' });
    vault.me.set({ subject: 'Trail Mix', text: 'Never post without a draft first.' });

    const here = vault.search('Media', 'hashtags hikers');
    assert.equal(here[0].id, 'hashtags-that-reach-hikers');
    assert.ok(here.every((h) => h.project === 'Media'), 'only this project by default');
    assert.deepEqual(here.find((h) => h.id === 'voice-and-tone')?.linkedFrom, 'hashtags-that-reach-hikers', 'what the best note links to comes along');
    assert.ok(!here.some((h) => h.id === 'pricing-decisions'));
    assert.equal(vault.search('Media', 'warm exclamation')[0].kind, 'brief');

    const whole = vault.search('Media', 'hikers', { whole: true });
    assert.ok(whole.some((h) => h.project === 'YMCA' && h.id === 'lesson-schedule'));
    assert.ok(whole.some((h) => h.kind === 'site' && h.id === 'instagram.com'));
    assert.equal(vault.search('Media', 'draft first', { whole: true })[0].kind, 'me');
    assert.deepEqual(vault.search('Media', 'zebra crossing'), []);
  } finally {
    s.close();
  }
});

test('about-me: plain lines under subjects, each changed or deleted by itself; what the person wrote around them stays', () => {
  const s = scratch();
  try {
    const { vault } = s.v;
    vault.me.set({ subject: 'School', text: 'Studies best in 25-minute blocks, evenings.' });
    vault.me.set({ subject: 'School', text: 'Wants multiple-choice practice first.' });
    vault.me.set({ subject: 'How you like answers', text: 'Short and direct.' });
    vault.me.set({ subject: 'School', text: 'studies best in 25-minute blocks, evenings' });
    let me = vault.me.read();
    assert.equal(me.path, '_me/about-me.md');
    assert.deepEqual(me.lines.map((l) => [l.subject, l.text]), [['School', 'Studies best in 25-minute blocks, evenings.'], ['School', 'Wants multiple-choice practice first.'], ['How you like answers', 'Short and direct.']]);
    // The person adds a sentence of their own between the lines, by hand.
    fs.writeFileSync(path.join(s.root, '_me', 'about-me.md'), text(s.root, '_me', 'about-me.md').replace('## How you like answers', 'I am Alex.\n\n## How you like answers\n- Tables for comparisons.'));
    me = vault.me.read();
    const typed = me.lines.find((l) => l.text === 'Tables for comparisons.');
    assert.match(typed.id, /^n[a-z0-9]+$/, 'a line typed by hand gets an id from its words');
    vault.me.set({ id: me.lines[0].id, text: 'Studies best in 30-minute blocks.' });
    vault.me.set({ id: me.lines[1].id, text: '' });
    vault.me.set({ id: typed.id, text: 'Tables for comparisons, always.' });
    const file = text(s.root, '_me', 'about-me.md');
    assert.match(file, /^# What Kea knows about you/);
    assert.match(file, /I am Alex\./, 'their own sentence is still there');
    assert.deepEqual(vault.me.read().lines.map((l) => l.text), ['Studies best in 30-minute blocks.', 'Tables for comparisons, always.', 'Short and direct.']);
    assert.throws(() => vault.me.set({ subject: 'You', text: 'My password is hunter2' }), /never keeps a password/);
    assert.throws(() => vault.me.set({ subject: 'You', text: 'Card 4242 4242 4242 4242' }), /card number/);
    assert.equal(F.privateReason('The site asks for a verification code after the password page.'), '', 'saying where a code is asked for is fine');
  } finally {
    s.close();
  }
});

test('site and app memory: a note a site or app, lines under sections, pages to return to, how Kea connected; never a secret', () => {
  const s = scratch();
  try {
    const { vault } = s.v;
    vault.memory.add('site', 'https://www.MySchool.edu/portal/x?y=1', { note: 'Enrollment is under Student Center › Classes › Add', section: 'where things are', url: 'https://myschool.edu/enroll', title: 'Enrollment', project: 'YMCA' });
    vault.memory.add('site', 'myschool.edu', { note: 'Enrollment is under Student Center › Classes › Add', section: 'Where things are' });
    vault.memory.add('site', 'myschool.edu', { note: 'The sign-in page times out after 10 minutes', section: 'Watch for' });
    vault.memory.add('site', 'myschool.edu', { note: 'Grades load only after the term is picked', section: 'Where things are' });
    const m = vault.memory.read('site', 'www.myschool.edu');
    assert.equal(m.file, '_sites/myschool.edu.md');
    assert.equal(m.body, '## Where things are\n- Enrollment is under Student Center › Classes › Add\n- Grades load only after the term is picked\n\n## Watch for\n- The sign-in page times out after 10 minutes\n');
    assert.deepEqual(m.urls, [{ title: 'Enrollment', url: 'https://myschool.edu/enroll' }]);
    assert.deepEqual(m.projects, ['YMCA']);
    assert.deepEqual(vault.memory.list('site', 'YMCA').map((x) => x.key), ['myschool.edu']);
    assert.deepEqual(vault.memory.list('site', 'Media'), []);

    vault.memory.write('app', 'Roblox Studio', { connect: 'Its own MCP server (Studio MCP proxy), plus the screen for the viewport', path: 'C:\\Program Files\\Roblox\\RobloxStudioBeta.exe' });
    vault.memory.add('app', 'Roblox Studio', { note: 'Start Studio before connecting, or the MCP server has no place to talk to' });
    const app = vault.memory.read('app', 'roblox studio');
    assert.deepEqual([app.key, app.title, app.file], ['roblox-studio', 'Roblox Studio', '_apps/roblox-studio.md']);
    assert.match(app.connect, /MCP server/);
    assert.match(app.body, /## What worked\n- Start Studio before connecting/);
    assert.throws(() => vault.memory.add('site', 'myschool.edu', { note: 'password: hunter2' }), /never keeps/);

    // Editable as a note: the window writes the whole text back, and the rest stays.
    vault.memory.write('site', 'myschool.edu', { body: 'Go straight to the enrollment page.' });
    assert.deepEqual([vault.memory.read('site', 'myschool.edu').body.trim(), vault.memory.read('site', 'myschool.edu').urls.length], ['Go straight to the enrollment page.', 1]);
    assert.equal(vault.memory.remove('site', 'myschool.edu'), true);
    assert.equal(vault.memory.read('site', 'myschool.edu').body, '');
  } finally {
    s.close();
  }
});

test('attached context: a record a thing with a link to its source; the same thing once; removed without touching the source', () => {
  const s = scratch();
  try {
    const { attached } = s.v;
    const sheet = path.join(s.root, 'Media', 'January price sheet.xlsx');
    fs.writeFileSync(sheet, 'cells');
    const elsewhere = path.join(s.dir, 'Brand photos');
    fs.mkdirSync(elsewhere);
    const a = attached.attach('Media', { kind: 'file', ref: { path: sheet } });
    assert.deepEqual([a.kind, a.title, a.ref, a.where, a.linked, a.path], ['file', 'January price sheet.xlsx', { path: 'January price sheet.xlsx' }, 'Kea files · Media', true, sheet]);
    assert.equal(attached.attach('Media', { kind: 'file', ref: { path: 'January price sheet.xlsx' } }).id, a.id, 'attached twice is one item');
    const folder = attached.attach('Media', { kind: 'folder', ref: { path: elsewhere } });
    assert.equal(folder.ref.path, elsewhere, 'outside the project: its full path');
    const cloud = attached.attach('Media', { kind: 'cloud', ref: { provider: 'google', id: '1AbC', mime: 'application/vnd.google-apps.spreadsheet' }, title: 'Fall numbers', text: 'Saves 2.4x for trail clips', stamp: 'v7' });
    assert.deepEqual([cloud.where, cloud.text, cloud.stamp], ['Google Drive', true, 'v7']);
    const mail = attached.attach('Media', { kind: 'email', ref: { provider: 'google', id: 'm1', from: 'Dana Whitfield', date: '2027-01-08' }, title: 'Re: January prices, final', where: 'Gmail · Dana Whitfield · Jan 8', text: 'Two prices change on January 15.' });
    assert.equal(mail.linked, false, 'an email is a copy taken once');
    const item = attached.attach('Media', { kind: 'class-item', ref: { pack: 'school', id: 'a-17', course: 'BIO 201' }, title: 'Lab report 3', text: 'Rubric: …' });
    const chat = attached.attach('Media', { kind: 'chat', ref: { chat: 'c-9' }, title: 'Fall launch chat' });
    s.v.vault.notes.write('YMCA', { title: 'Roster rules', body: 'Six a lane.' });
    const note = attached.attach('Media', { kind: 'note', ref: { project: 'YMCA', note: 'roster-rules' } });
    assert.equal(attached.read('Media', note.id).text.trim(), 'Six a lane.');
    assert.equal(attached.read('Media', mail.id).text.trim(), 'Two prices change on January 15.');
    assert.equal(attached.read('Media', a.id).item.path, sheet);

    assert.throws(() => attached.attach('Media', { kind: 'file', ref: { path: 'nope.txt' } }), /can’t find/);
    assert.throws(() => attached.attach('Media', { kind: 'url', ref: { url: 'ftp://x' } }), /http/);
    assert.throws(() => attached.attach('Media', { kind: 'Bad Kind', ref: {} }), /kind/);

    const stored = JSON.parse(text(s.root, 'Media', '.kea-vault', 'attached.json'));
    assert.equal(stored.items.length, 7);
    assert.ok(stored.items.every((i) => !('checkedAt' in i) && !('path' in i)), 'when it was checked is this PC’s business, not the synced list’s');
    assert.equal(s.v.vault.search('Media', 'prices change', { extra: (p) => attached.docs(p) })[0].kind, 'attached');

    assert.equal(attached.detach('Media', mail.id), true);
    assert.equal(fs.existsSync(path.join(s.root, 'Media', '.kea-vault', 'sources', 'attached', `${mail.id}.md`)), false);
    assert.equal(attached.detach('Media', a.id), true);
    assert.ok(fs.existsSync(sheet), 'the file itself is untouched');
    assert.deepEqual(attached.list('Media').map((i) => i.id), [folder.id, cloud.id, item.id, chat.id, note.id]);
  } finally {
    s.close();
  }
});

test('refresh: a cheap fingerprint is compared; only a real change is written; a page is asked at most once an hour', async () => {
  const s = scratch();
  try {
    const { attached } = s.v;
    const file = path.join(s.root, 'Media', 'Ideas.md');
    fs.writeFileSync(file, 'one');
    const a = attached.attach('Media', { kind: 'file', ref: { path: file } });
    s.pages.set('https://rei.com/snacks', { etag: '"v1"', html: '<html><head><title>Winter hiking snacks</title><script>x()</script></head><body><p>Nuts &amp; dried fruit.</p></body></html>' });
    const u = attached.attach('Media', { kind: 'url', ref: { url: 'https://rei.com/snacks' } });
    assert.deepEqual([u.title, u.where, u.text], ['rei.com/snacks', 'rei.com', undefined]);
    const listFile = path.join(s.root, 'Media', '.kea-vault', 'attached.json');

    // First check: the page is read once, its title and words kept.
    let r = await attached.refresh('Media', { force: true });
    assert.deepEqual(r.changed, [u.id]);
    let page = attached.list('Media').find((i) => i.id === u.id);
    assert.deepEqual([page.title, page.stamp, page.text], ['Winter hiking snacks', '"v1"', true]);
    assert.equal(attached.read('Media', u.id).text.trim(), 'Nuts & dried fruit.');

    // Nothing changed: nothing is written, and within the hour the page isn't even asked.
    const before = fs.statSync(listFile).mtimeMs;
    s.fetches.length = 0;
    s.at('2026-12-18T10:20:00');
    r = await attached.refresh('Media');
    assert.deepEqual([r.changed, s.fetches], [[], []]);
    s.at('2026-12-18T11:30:00');
    r = await attached.refresh('Media');
    assert.deepEqual([r.changed, s.fetches], [[], ['HEAD https://rei.com/snacks']], 'after an hour: the headers only');
    assert.equal(fs.statSync(listFile).mtimeMs, before, 'the synced list was not rewritten');

    // The file and the page both change.
    fs.writeFileSync(file, 'one two three');
    s.pages.set('https://rei.com/snacks', { etag: '"v2"', html: '<p>Now with jerky.</p>' });
    s.at('2026-12-18T13:00:00');
    r = await attached.refresh('Media');
    assert.deepEqual(r.changed.sort(), [a.id, u.id].sort());
    page = attached.list('Media').find((i) => i.id === u.id);
    assert.deepEqual([page.stamp, page.changedAt.slice(0, 13)], ['"v2"', new Date('2026-12-18T13:00:00').toISOString().slice(0, 13)]);
    assert.equal(attached.read('Media', u.id).text.trim(), 'Now with jerky.');
    assert.ok(s.events.some((e) => e.what === 'attached'));

    // The source goes: the row stays and says so; it comes back when the source does.
    fs.rmSync(file);
    await attached.refresh('Media');
    assert.equal(attached.list('Media').find((i) => i.id === a.id).gone, true);
    fs.writeFileSync(file, 'back');
    await attached.refresh('Media');
    assert.equal(attached.list('Media').find((i) => i.id === a.id).gone, undefined);
  } finally {
    s.close();
  }
});

test('filing: into the note named, the note it matches, or a new one; “Saved to …”; undo takes out exactly what went in', () => {
  const s = scratch();
  try {
    const { vault, filing } = s.v;
    vault.notes.write('Media', { title: 'January plan', body: 'Three posts a week in January. Week 1: new year trails.' });
    vault.notes.write('Media', { title: 'Voice and tone', body: 'Warm, no exclamation marks.' });

    // It matches a note: it joins it, with its source and the day.
    const a = filing.file({ project: 'Media', chat: 'c1', text: 'Week 3 posts in January mention the new sizes, not the old price.', source: { title: 'January price sheet 2027.xlsx' } });
    assert.deepEqual([a.note, a.path, a.created, a.line], ['january-plan', 'notes/january-plan.md', false, 'Saved to notes/january-plan.md']);
    assert.match(vault.notes.read('Media', 'january-plan').body, /new year trails\.\n\nWeek 3 posts in January mention the new sizes, not the old price\. \(January price sheet 2027\.xlsx, 2026-12-18\)\n$/);
    assert.equal(vault.notes.read('Media', 'january-plan').sourceList[0].title, 'January price sheet 2027.xlsx');
    assert.deepEqual(s.events.filter((e) => e.type === 'filed').map((e) => [e.chat, e.filing.id]), [['c1', a.id]]);

    // Nothing like it: a new note, named from the title.
    const b = filing.file({ project: 'Media', chat: 'c1', text: 'Discount codes in captions got 11 uses across 3 posts.', title: 'What to stop' });
    assert.deepEqual([b.note, b.created], ['what-to-stop', true]);
    // Named: that note, whatever it says.
    const c = filing.file({ project: 'Media', chat: 'c2', text: 'Questions in captions double the comments.', note: 'voice-and-tone' });
    assert.equal(c.note, 'voice-and-tone');
    // The same words again: nothing written.
    const again = filing.file({ project: 'Media', chat: 'c1', text: 'Discount codes in captions got 11 uses across 3 posts.', note: 'what-to-stop' });
    assert.equal(again.same, true);
    assert.throws(() => filing.file({ project: 'Media', text: 'The api key is sk-abcdefghijklmnop1234' }), /never keeps/);

    assert.deepEqual(filing.list('c1').map((f) => f.id), [b.id, a.id]);

    // Undo: what was added goes, the rest of the note stays; a note the filing made goes entirely.
    assert.equal(filing.undo(a.id).undone, true);
    assert.equal(vault.notes.read('Media', 'january-plan').body, 'Three posts a week in January. Week 1: new year trails.\n');
    assert.equal(vault.notes.read('Media', 'january-plan').sources, 0, 'its source went with it');
    filing.undo(b.id);
    assert.equal(vault.notes.find('Media', 'what-to-stop'), null);
    // The person changed those very lines since: Kea says so and leaves the note alone.
    const n = vault.notes.read('Media', 'voice-and-tone');
    vault.notes.write('Media', { note: 'voice-and-tone', body: n.body.replace('double the comments', 'triple the comments') });
    assert.throws(() => filing.undo(c.id), /has changed since/);
    assert.match(vault.notes.read('Media', 'voice-and-tone').body, /triple/);

    // About the person, and the brief.
    const me = filing.file({ chat: 'c1', note: 'about-me', title: 'Trail Mix', text: 'Never post without a draft first.' });
    assert.deepEqual([me.path, me.line], ['_me/about-me.md', 'Saved to _me/about-me.md']);
    assert.deepEqual(vault.me.read().lines.map((l) => [l.subject, l.text]), [['Trail Mix', 'Never post without a draft first.']]);
    filing.undo(me.id);
    assert.deepEqual(vault.me.read().lines, []);
    const br = filing.file({ project: 'Media', note: 'brief', text: 'Trail Mix Co. social accounts.' });
    assert.equal(vault.brief.read('Media').text.trim(), 'Trail Mix Co. social accounts.');
    filing.undo(br.id);
    assert.equal(vault.brief.read('Media').text.trim(), '');
    assert.throws(() => filing.undo('f-nope'), /too long ago/);
  } finally {
    s.close();
  }
});

test('the tools: one family, two pinned, short results; the chat’s project is the default', async () => {
  const s = scratch({ active: 'Media' });
  try {
    const reg = createRegistry();
    reg.add('vault', () => s.v.tools, vaultTools.defaults);
    const records = await reg.list({ tab: 't1' });
    assert.deepEqual(records.map((r) => r.id), ['vault_search', 'vault_save', 'vault_brief', 'vault_read', 'vault_write', 'vault_attach', 'vault_detach', 'vault_attached', 'site_memory_get', 'site_memory_update', 'vault_undo']);
    assert.deepEqual((await reg.list({ tab: 't1' }, { mode: 'lean' })).map((r) => r.id), ['vault_search', 'vault_save']);
    assert.deepEqual(records.filter((r) => r.effect !== 'read').map((r) => r.effect), Array(6).fill('write-local'));
    assert.ok(records.every((r) => r.source === 'core' && r.host === 'main' && r.tags[0] === 'vault'));
    assert.deepEqual(await reg.list({ tab: 't1', only: true }), [], 'not for a chat limited to its own tools');
    assert.deepEqual(await reg.list({ outside: true }), []);
    assert.equal((await reg.list({ project: path.join(s.root, 'YMCA') })).length, 11, 'a project’s own scope has them');
    assert.equal((await reg.find({ tab: 't1' }, 'site memory'))[0].id.startsWith('site_memory'), true);

    const run = async (id, input, scope = { tab: 't1' }) => {
      const out = await (await reg.get(scope, id)).run(input, { scope, chat: scope.tab || '' });
      return typeof out === 'string' ? out : out.text;
    };
    assert.match(await run('vault_search', {}), /^Project: Media\n\nBrief: none yet/);
    assert.match(await run('vault_write', { title: 'January plan', body: 'Three posts a week.', sources: [{ title: 'Fall recap' }] }), /^Made notes\/january-plan\.md/);
    assert.equal(await run('vault_write', { note: 'brief', body: 'Trail Mix Co. social.' }), 'Brief of Media written.');
    const saved = await run('vault_save', { text: 'Posts in January go out three times a week at 6:30 PM.', source: 'https://instagram.com/insights' });
    assert.match(saved, /^Saved to notes\/january-plan\.md\. Undo id: f[0-9a-f]+$/);
    assert.ok(saved.length < 80, 'what changed, not the note read back');
    assert.match(await run('vault_search', { query: 'posts january' }), /^- note january-plan “January plan”: /);
    assert.match(await run('vault_read', { note: 'january-plan' }), /Sources: Fall recap; instagram\.com\/insights <https:\/\/instagram\.com\/insights>/);
    assert.match(await run('vault_brief', {}), /Brief:\nTrail Mix Co\. social\.\n\nNotes \(1\):\n- january-plan: January plan/);

    // Another chat is in YMCA (the chat list says so); a tool can also name a project.
    s.v.setChat('t2', 'YMCA');
    await run('vault_save', { text: 'Lessons run Monday to Thursday.', title: 'Lesson days' }, { tab: 't2' });
    assert.deepEqual(s.v.vault.notes.list('YMCA').map((n) => n.id), ['lesson-days']);
    assert.match(await run('vault_search', { query: 'lessons monday', project: 'YMCA' }), /lesson-days/);
    assert.match(await run('vault_search', { query: 'lessons monday' }), /^Nothing in Media’s notes/);
    assert.match(await run('vault_search', { query: 'lessons monday', whole: true }), /\(project YMCA\)/);
    assert.match(await run('vault_save', { text: 'Six swimmers a lane.' }, { project: path.join(s.root, 'YMCA') }), /^Saved to notes\//);

    // Attach, list, read, detach.
    fs.writeFileSync(path.join(s.root, 'Media', 'Ideas.md'), 'ideas');
    const att = await run('vault_attach', { path: 'Ideas.md' });
    assert.match(att, /^Attached “Ideas\.md” to Media \(attached:a[0-9a-f]{8}\)\.$/);
    s.pages.set('https://rei.com/snacks', { etag: '"1"', html: '<title>Winter hiking snacks</title><p>Nuts.</p>' });
    await run('vault_attach', { url: 'https://rei.com/snacks' });
    const listed = await run('vault_attached', {});
    assert.match(listed, /“Ideas\.md” \[file\] Kea files · Media, changed 2026-12-18: read .*Ideas\.md/);
    assert.match(listed, /“Winter hiking snacks” \[url\] rei\.com.*vault_read note "attached:a/);
    const pageId = /attached:(a[0-9a-f]{8}) “Winter/.exec(listed)[1];
    assert.match(await run('vault_read', { note: `attached:${pageId}` }), /Nuts\./);
    assert.equal(await run('vault_detach', { id: 'Ideas.md' }), 'Removed “Ideas.md” from Media.');

    // Site memory.
    assert.equal(await run('site_memory_get', { site: 'myschool.edu' }), 'Nothing noted about myschool.edu yet. Note what you learn with site_memory_update.');
    assert.equal(await run('site_memory_update', { site: 'https://myschool.edu/portal', note: 'Enrollment is under Student Center › Classes › Add', section: 'Where things are', url: 'https://myschool.edu/enroll', title: 'Enrollment' }), 'Noted in _sites/myschool.edu.md.');
    assert.match(await run('site_memory_get', { site: 'myschool.edu' }), /Pages:\n- Enrollment: https:\/\/myschool\.edu\/enroll\n\n## Where things are\n- Enrollment is under/);
    await run('site_memory_update', { app: 'Roblox Studio', connect: 'Its own MCP server', note: 'Open the place first' });
    assert.match(await run('site_memory_get', {}), /- site myschool\.edu: 1 page.*\n- app roblox-studio \(Roblox Studio\)/);
    assert.deepEqual(s.v.vault.memory.read('site', 'myschool.edu').projects, ['Media']);

    // Undo: this chat's last save.
    assert.equal(await run('vault_undo', {}), 'Taken back out of notes/january-plan.md.');
    assert.doesNotMatch(s.v.vault.notes.read('Media', 'january-plan').body, /6:30/);
    assert.equal(await run('vault_undo', {}, { tab: 't9' }), 'Nothing saved in this chat to undo.');

    // What a chat's instructions get: the brief always, the rest by name.
    const prompt = (await s.v.op('prompt', { chat: 't1' })).text;
    assert.match(prompt, /^<project name="Media">\nTrail Mix Co\. social\.\nAttached: Winter hiking snacks \(attached:a[0-9a-f]{8}\)\nNotes \(read with vault_read, search with vault_search\): january-plan\n<\/project>$/);
    assert.equal((await s.v.op('prompt', { project: '' })).text, '', 'nothing kept yet: nothing added to the chat');
  } finally {
    s.close();
  }
});

test('the window’s channel: the Context panel in one call, the notes, about-me, and what an unknown operation says', async () => {
  const s = scratch({ active: 'YMCA' });
  try {
    await s.v.op('brief:write', { text: 'Front desk at the Westside Pool.' });
    await s.v.op('notes:write', { title: 'Roster rules', body: 'Six a lane.' });
    fs.writeFileSync(path.join(s.root, 'YMCA', 'Swim lesson roster.xlsx'), 'x');
    await s.v.op('attach', { kind: 'file', ref: { path: 'Swim lesson roster.xlsx' } });
    const c = await s.v.op('context', {});
    assert.deepEqual([c.project.id, c.brief.text.trim(), c.attached.length, c.notes.map((n) => [n.id, n.by]), c.noteCount, c.capture], ['YMCA', 'Front desk at the Westside Pool.', 1, [['roster-rules', 'you']], 1, true]);
    assert.ok(c.attached[0].checkedAt);
    assert.deepEqual((await s.v.op('projects')).map((p) => [p.id, p.notes, p.attached]), [['', 0, 0], ['Media', 0, 0], ['YMCA', 1, 1]]);
    await s.v.op('me:set', { subject: 'Your week', text: 'Shifts at the pool Mon, Wed, Sat.' });
    assert.equal((await s.v.op('me:read')).lines.length, 1);
    const f = await s.v.op('file', { chat: 'c1', text: 'Lessons run Monday to Thursday.', title: 'Lesson days' });
    assert.equal((await s.v.op('filings', { chat: 'c1' }))[0].id, f.id);
    assert.equal((await s.v.op('undo', { id: f.id })).undone, true);
    await assert.rejects(() => s.v.op('nope'), /Unknown vault operation/);
    // A workspace with nothing kept in its vault still counts as empty (so it can be deleted); with a note it doesn't.
    assert.equal(V.emptyIn(path.join(s.root, 'Media')), true);
    assert.equal(V.emptyIn(path.join(s.root, 'YMCA')), false);
  } finally {
    s.close();
  }
});
