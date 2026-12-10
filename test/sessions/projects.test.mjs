// Sessions → Projects (Kea 0.152, electron/sessions/projects.cjs): a folder linked to its Claude Code sessions, the
// last one found to open where you left off, and sessions that travel with a synced folder: copied into its .kea
// folder, put back on another PC with the folder's path rewritten (so `claude --resume` works there), and the same
// session continued on two PCs kept both ways. Two "PCs" here are two scratch Claude Code folders and two paths to the
// same project folder. No real Claude Code, no real sessions.
//   node --test test/sessions/projects.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../electron/sessions/projects.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-projects-test-'));
const mk = (...p) => {
  const d = path.join(scratch, ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const esc = (s) => JSON.stringify(s).slice(1, -1);

/** A Claude Code transcript as 2.1.341 writes one (the lines that matter here), run in `folder`. */
function transcript(id, folder, turns, from = null) {
  const lines = from ? from.trimEnd().split('\n') : [`{"type":"session-owner","sessionId":"${id}"}`];
  let parent = from ? /"uuid":"([^"]+)"[^\n]*$/.exec(from.trimEnd())?.[1] || null : null;
  for (const t of turns) {
    for (const [type, text] of [
      ['user', t],
      ['assistant', `reply to ${t}`]
    ]) {
      const uuid = crypto.randomUUID();
      lines.push(JSON.stringify({ parentUuid: parent, type, message: { role: type, content: text }, uuid, sessionId: id, cwd: folder, attachment: { workingDirectory: folder, additionalWorkingDirectories: [folder.replace(/\\/g, '/')], memory: `C:\\Users\\x\\.claude\\projects\\${P.projectDirName(folder)}\\memory\\` } }));
      parent = uuid;
    }
  }
  return `${lines.join('\n')}\n`;
}
/** A "PC": its own Claude Code projects folder, and where the project folder is on it. */
function pc(name, folder) {
  const root = mk(name, '.claude', 'projects');
  const local = (id) => {
    for (const d of fs.readdirSync(root)) {
      const f = path.join(root, d, `${id}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
    return null;
  };
  const write = (id, text, where = folder) => {
    const f = path.join(root, P.projectDirName(where), `${id}.jsonl`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    return f;
  };
  return { name, root, folder, local, write, read: (id) => fs.readFileSync(local(id), 'utf8') };
}
/** The synced folder: what one PC writes into its .kea folder shows up in the other's copy. */
const syncFolders = (from, to) => fs.cpSync(path.join(from, '.kea'), path.join(to, '.kea'), { recursive: true });

test('Claude Code’s name for a folder’s project directory', () => {
  assert.equal(P.projectDirName('C:\\Users\\swals\\AppData\\Local\\KeaBuild\\xpc-test\\PC-A\\My Project'), 'C--Users-swals-AppData-Local-KeaBuild-xpc-test-PC-A-My-Project');
  assert.equal(P.projectDirName('D:\\PROJECTS\\Kea Suite'), 'D--PROJECTS-Kea-Suite');
});

test('the path rewrite: every way the folder is written, paths inside it, its project directory; nothing else', () => {
  const from = 'C:\\Users\\A\\OneDrive\\Site';
  const to = 'E:\\Sync\\Site';
  const text = [
    JSON.stringify({ cwd: from, file: `${from}\\src\\app.js`, slash: 'C:/Users/A/OneDrive/Site/README.md', lower: 'c:\\Users\\A\\OneDrive\\Site\\x', dir: `C:\\Users\\A\\.claude\\projects\\${P.projectDirName(from)}\\memory`, other: 'C:\\Users\\A\\OneDrive\\Other\\y', sibling: 'C:\\Users\\A\\OneDrive\\Site2\\z' })
  ].join('\n');
  const out = JSON.parse(P.rewrite(text, from, to));
  assert.equal(out.cwd, to);
  assert.equal(out.file, 'E:\\Sync\\Site\\src\\app.js');
  assert.equal(out.slash, 'E:/Sync/Site/README.md');
  assert.equal(out.lower, 'E:\\Sync\\Site\\x');
  assert.equal(out.dir, `C:\\Users\\A\\.claude\\projects\\${P.projectDirName(to)}\\memory`);
  assert.equal(out.other, 'C:\\Users\\A\\OneDrive\\Other\\y');
  // (A sibling folder whose name starts the same is left alone, and so is its project directory.)
  assert.equal(out.sibling, 'C:\\Users\\A\\OneDrive\\Site2\\z');
  const dirs = P.rewrite(`${P.projectDirName(from)}2 ${P.projectDirName(from)}-sub`, from, to);
  assert.equal(dirs, `${P.projectDirName(from)}2 ${P.projectDirName(to)}-sub`);
  assert.equal(P.rewrite(text, from, from), text);
});

test('a project’s sessions and where you left off: linked ones, ones that ran in (or inside) its folder, newest first', () => {
  const dir = mk('profile-1');
  const p = P.upsert(dir, { folder: 'C:\\Work\\Site' });
  assert.equal(p.name, 'Site');
  assert.throws(() => P.upsert(dir, { folder: 'c:\\work\\site\\' }), /already a project/);
  assert.throws(() => P.upsert(dir, { folder: 'relative\\path' }), /whole path/);
  P.upsert(dir, { id: p.id, sessions: ['claude:linked', 'nonsense'] });
  const index = [
    { key: 'claude:a', cli: 'claude', folder: 'C:\\Work\\Site', last: 100 },
    { key: 'claude:b', cli: 'claude', folder: 'c:/work/site/sub', last: 300 },
    { key: 'claude:linked', cli: 'claude', folder: 'D:\\Elsewhere', last: 200 },
    { key: 'claude:c', cli: 'claude', folder: 'C:\\Work\\Site2', last: 999 },
    { key: 'codex:d', cli: 'codex', folder: 'C:\\Work\\Other', last: 50 }
  ];
  const saved = P.load(dir)[0];
  assert.deepEqual(saved.sessions, ['claude:linked']);
  assert.deepEqual(
    P.sessionsOf(saved, index, { 'codex:d': { folder: 'C:\\Work\\Site' } }).map((s) => s.key),
    ['claude:b', 'claude:linked', 'claude:a', 'codex:d']
  );
  assert.equal(P.lastOf(saved, index).key, 'claude:b');
  assert.equal(P.remove(dir, p.id), true);
  assert.deepEqual(P.load(dir), []);
});

test('travelling with the folder: copied out on one PC, put back on another under its own path, resumable there', () => {
  const folderA = mk('A', 'OneDrive', 'Thesis');
  const folderB = mk('B', 'Sync', 'Thesis');
  const A = pc('pcA', folderA);
  const B = pc('pcB', folderB);
  const id = crypto.randomUUID();
  const fileA = A.write(id, transcript(id, folderA, ['outline the thesis', 'draft chapter 1']));
  const project = { folder: folderA, name: 'Thesis', sessions: [`claude:${id}`] };
  const out = P.exportSessions(project, [{ id, file: fileA, folder: folderA, name: 'Thesis work' }], { pc: 'LAPTOP' });
  assert.deepEqual(out.copied, [id]);
  const meta = JSON.parse(fs.readFileSync(path.join(folderA, '.kea', 'sessions', `${id}.json`), 'utf8'));
  assert.equal(meta.pc, 'LAPTOP');
  assert.equal(meta.name, 'Thesis work');
  assert.ok(P.folderProject(folderA).sessions.includes(`claude:${id}`));
  // Unchanged: not copied again.
  assert.deepEqual(P.exportSessions(project, [{ id, file: fileA, folder: folderA }]).same, [id]);
  // The folder syncs to PC B, where it lives somewhere else.
  syncFolders(folderA, folderB);
  const r = P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local });
  assert.deepEqual(r.restored, [id]);
  const fileB = B.local(id);
  assert.equal(path.basename(path.dirname(fileB)), P.projectDirName(folderB), 'under B’s own project directory');
  const textB = fs.readFileSync(fileB, 'utf8');
  assert.ok(!textB.includes(esc(folderA)), 'A’s path is gone');
  assert.ok(!textB.includes(P.projectDirName(folderA)));
  assert.ok(textB.includes(esc(folderB)));
  assert.deepEqual(P.lineIds(textB), P.lineIds(fs.readFileSync(fileA, 'utf8')), 'the same conversation');
  // Opening again changes nothing.
  assert.deepEqual(P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local }).same, [id]);
});

test('continued on the other PC: the folder’s copy carries it further and replaces this PC’s; this PC further: kept', () => {
  const folderA = mk('A2', 'Proj');
  const folderB = mk('B2', 'Proj');
  const A = pc('pcA2', folderA);
  const B = pc('pcB2', folderB);
  const id = crypto.randomUUID();
  const base = transcript(id, folderA, ['one']);
  const fileA = A.write(id, base);
  P.exportSessions({ folder: folderA }, [{ id, file: fileA, folder: folderA }]);
  syncFolders(folderA, folderB);
  P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local });
  // B goes on, copies out; A opens the project.
  const fileB = B.local(id);
  fs.writeFileSync(fileB, transcript(id, folderB, ['two on B'], fs.readFileSync(fileB, 'utf8')));
  assert.deepEqual(P.exportSessions({ folder: folderB }, [{ id, file: fileB, folder: folderB }], { pc: 'DESKTOP' }).copied, [id]);
  syncFolders(folderB, folderA);
  const r = P.importSessions({ folder: folderA }, { claudeRoot: A.root, findLocal: A.local });
  assert.deepEqual(r.updated, [id]);
  const now = A.read(id);
  assert.match(now, /two on B/);
  assert.ok(now.includes(esc(folderA)) && !now.includes(esc(folderB)), 'rewritten for A');
  // A goes further still: the folder's older copy is never written over this PC's.
  fs.writeFileSync(A.local(id), transcript(id, folderA, ['three on A'], now));
  assert.deepEqual(P.importSessions({ folder: folderA }, { claudeRoot: A.root, findLocal: A.local }).kept, [id]);
  assert.match(A.read(id), /three on A/);
  // A session running in Kea right now is left alone.
  assert.deepEqual(P.importSessions({ folder: folderA }, { claudeRoot: A.root, findLocal: A.local, busy: () => true }).kept, [id]);
});

test('the same session continued on two PCs: both kept, the folder’s keeps the id, this PC’s is a separate session that travels too', () => {
  const folderA = mk('A3', 'Proj');
  const folderB = mk('B3', 'Proj');
  const A = pc('pcA3', folderA);
  const B = pc('pcB3', folderB);
  const id = crypto.randomUUID();
  const fileA = A.write(id, transcript(id, folderA, ['start']));
  P.exportSessions({ folder: folderA }, [{ id, file: fileA, folder: folderA }]);
  syncFolders(folderA, folderB);
  P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local });
  // Both go on separately.
  fs.writeFileSync(fileA, transcript(id, folderA, ['on A, offline'], fs.readFileSync(fileA, 'utf8')));
  const fileB = B.local(id);
  fs.writeFileSync(fileB, transcript(id, folderB, ['on B'], fs.readFileSync(fileB, 'utf8')));
  P.exportSessions({ folder: folderB }, [{ id, file: fileB, folder: folderB }], { pc: 'DESKTOP' });
  syncFolders(folderB, folderA);
  // A can't copy its version over B's (it isn't a continuation of it)…
  assert.deepEqual(P.exportSessions({ folder: folderA }, [{ id, file: fileA, folder: folderA }]).skipped, [{ id, why: 'continued on two PCs' }]);
  // …and opening the project keeps both.
  const r = P.importSessions({ folder: folderA }, { claudeRoot: A.root, findLocal: A.local });
  assert.equal(r.conflicts.length, 1);
  const { newId, pc: who } = r.conflicts[0];
  assert.equal(who, 'DESKTOP');
  assert.match(A.read(id), /on B/, 'the id now holds the folder’s (B’s) version');
  assert.ok(!/on A, offline/.test(A.read(id)));
  const twin = A.read(newId);
  assert.match(twin, /on A, offline/, 'A’s own work is kept as a separate session');
  assert.ok(!twin.includes(id), 'under its own id everywhere');
  // Next time: no new conflict, and A's separate session goes into the folder for B.
  assert.equal(P.importSessions({ folder: folderA }, { claudeRoot: A.root, findLocal: A.local }).conflicts.length, 0);
  const e = P.exportSessions({ folder: folderA }, [
    { id, file: A.local(id), folder: folderA },
    { id: newId, file: A.local(newId), folder: folderA }
  ]);
  assert.deepEqual(e.copied, [newId]);
  syncFolders(folderA, folderB);
  const rb = P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local });
  assert.deepEqual(rb.restored, [newId]);
  assert.deepEqual(rb.same, [id]);
});

test('a session that ran in a folder inside the project goes back to the same place inside it', () => {
  const folderA = mk('A4', 'Proj');
  const folderB = mk('B4', 'Elsewhere', 'Proj');
  fs.mkdirSync(path.join(folderA, 'web'), { recursive: true });
  const A = pc('pcA4', folderA);
  const B = pc('pcB4', folderB);
  const id = crypto.randomUUID();
  const inner = path.join(folderA, 'web');
  const fileA = A.write(id, transcript(id, inner, ['fix the site']), inner);
  P.exportSessions({ folder: folderA }, [{ id, file: fileA, folder: inner }]);
  syncFolders(folderA, folderB);
  P.importSessions({ folder: folderB }, { claudeRoot: B.root, findLocal: B.local });
  const f = B.local(id);
  assert.equal(path.basename(path.dirname(f)), P.projectDirName(path.join(folderB, 'web')));
  assert.ok(fs.readFileSync(f, 'utf8').includes(esc(path.join(folderB, 'web'))));
});

test('compare: same, ahead either way, diverged (by conversation line ids, whatever the paths say)', () => {
  const id = crypto.randomUUID();
  const a = transcript(id, 'C:\\X', ['one']);
  const b = transcript(id, 'C:\\X', ['two'], a);
  assert.equal(P.compare(a, P.rewrite(a, 'C:\\X', 'D:\\Y')), 'same');
  assert.equal(P.compare(b, a), 'a-ahead');
  assert.equal(P.compare(a, b), 'b-ahead');
  assert.equal(P.compare(transcript(id, 'C:\\X', ['three'], a), b), 'diverged');
});
