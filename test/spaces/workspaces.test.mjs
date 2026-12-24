// Workspaces (Kea 0.192, owner 2026-12-21): School and Work are premade workspaces (spaces marked builtin with their
// pack's id, made the first time, never deleted, an existing "School" space adopted; a pack's can be renamed, Stage 4); Everything shows only what is in no
// workspace; each workspace has its own starting Home (School: due, studying, its files; a new one: only its files);
// School and Work have no pipelines or sessions tabs; the rail lists workspaces and the bar sits on their pages.
//   node --test test/spaces/workspaces.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const S = require('../../electron/core/vault/spaces.cjs');
const L = require('../../electron/pipelines/library.cjs');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ws-'));
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

// (The names packs give their workspaces come from the loader; here they are handed in.)
const NAMES = { school: 'School', work: 'Work' };
test('School and Work: made the first time, marked with their pack, kept; renamed like any other, never deleted', () => {
  const home = scratch();
  const school = S.ensureBuiltin(home, 'school', NAMES);
  assert.equal(school.name, 'School');
  assert.equal(school.builtin, 'school');
  assert.ok(fs.existsSync(path.join(home, 'School', 'Pipelines')));
  assert.equal(S.ensureBuiltin(home, 'school', NAMES).dir, school.dir, 'the same one again');
  assert.throws(() => S.remove(home, 'School'), /part of Kea and can’t be deleted/);
  assert.throws(() => S.ensureBuiltin(home, 'games', NAMES), /Unknown workspace/);
  // Renamed, it is still School's workspace (the mark stays with the folder), and opening School finds it again.
  S.rename(home, 'School', 'Uni');
  assert.deepEqual(S.list(home).map((s) => [s.name, s.builtin || '']), [['Uni', 'school']]);
  assert.equal(S.ensureBuiltin(home, 'school', NAMES).name, 'Uni');
  assert.ok(!fs.existsSync(path.join(home, 'School')), 'no second School folder is made');
  S.rename(home, 'Uni', 'School');
  // An existing space called Work becomes the Work workspace, with what's in it.
  const w = S.create(home, 'Work');
  fs.writeFileSync(path.join(w.dir, 'Shifts.docx'), 'x');
  const work = S.ensureBuiltin(home, 'work', NAMES);
  assert.equal(work.dir, w.dir);
  assert.equal(work.builtin, 'work');
  assert.ok(fs.existsSync(path.join(w.dir, 'Shifts.docx')));
  // A plain folder of that name where spaces are kept is adopted too.
  const home2 = scratch();
  fs.mkdirSync(path.join(home2, 'School'));
  fs.writeFileSync(path.join(home2, 'School', 'Essay.docx'), 'x');
  assert.equal(S.ensureBuiltin(home2, 'school', NAMES).builtin, 'school');
  assert.ok(fs.existsSync(path.join(home2, 'School', 'Essay.docx')));
  // Custom workspaces are listed without the mark.
  S.create(home, 'Kesowyn');
  assert.deepEqual(S.list(home).map((s) => [s.name, s.builtin || '']), [['Kesowyn', ''], ['School', 'school'], ['Work', 'work']]);
});

test('Everything: pipelines in no workspace only; a picked workspace its own', () => {
  const base = scratch();
  const home = scratch();
  fs.writeFileSync(path.join(base, 'Loose.keaflow'), '{"v":1,"name":"Loose","nodes":[],"edges":[]}');
  const k = S.create(home, 'Kesowyn');
  fs.writeFileSync(path.join(k.pipelines, 'Ads.keaflow'), '{"v":1,"name":"Ads","nodes":[],"edges":[]}');
  const spaces = S.list(home);
  assert.deepEqual(L.treeShown(base, spaces, null).pipelines.map((p) => p.name), ['Loose']);
  assert.deepEqual(L.treeShown(k.pipelines, spaces, spaces[0]).pipelines.map((p) => p.name), ['Ads']);
});

test('each workspace’s home is the chat home with the packs’ quiet cards; no pipelines in School or Work', () => {
  // (docs/contracts/stage5.md: no board. A pack's card shows only when it has something to say.)
  const page = read('src/core/chat/ChatPage.tsx');
  assert.match(page, /const only = project \? space\?\.builtin \|\| '' : undefined;/, 'Home: every pack’s; a pack’s workspace: its own; the person’s own: none');
  assert.match(page, /<PackHomeCards slot="study" only=\{only\} \/>/);
});

test('the left side lists the core places, the packs’ places, then the workspaces (Home, the packs’ own, the person’s own, +)', () => {
  const side = read('src/core/shell/LeftSide.tsx');
  assert.match(side, /label: 'Home'[\s\S]*\.\.\.packWs\.map[\s\S]*custom\.map/);
  assert.ok(!/Briefcase|label: 'Work'|modes\.work/.test(side), 'Work is a pack’s workspace like any other');
  // (+ offers the premade workspaces of packs that are off, beside an empty one.)
  assert.match(side, /templates = packs\.filter\(\(p\) => p\.canRun && !p\.on && p\.manifest\?\.workspace\)/);
  assert.match(side, /data-testid="ws-new-empty"[\s\S]*data-testid=\{`ws-new-\$\{t\.id\}`\}/);
  assert.ok(!/packs\/school|GraduationCap|label: 'Pipelines'|label: 'Sessions'/.test(side), 'the left side names no pack: School and Pipelines come from the packs that are on');
});

test('School and Work are lighter: no shell or file tools there (a file in them, or opened while in them)', () => {
  const a = read('src/lib/assistant.ts');
  assert.match(a, /if \(\(spaceOfPath\(p\) \|\| activeSpace\(\)\)\?\.builtin\) return '';/);
  // (Everything they use stays: the editor's tools, the folder's files, classes, sources, connections.)
  const t = read('src/lib/editorTools.ts');
  assert.match(t, /family\(projectTools\(tabId\), /);
  assert.match(t, /family\(fileTools\(tabId\), /);
});

test('pipelines open as a map (0.193): no ports, adding or settings; a click opens the sidebar on the step; ⋯ → Edit by hand', () => {
  const c = read('packs/pipelines/ui/flow/Canvas.tsx');
  assert.match(c, /if \(readOnly\) return;/, 'no dragging on the map');
  assert.match(c, /\{!readOnly && ports\.inputs\.map/);
  assert.match(c, /\{!readOnly && <button\s+className=\{`fl-plus/);
  const f = read('packs/pipelines/ui/flow/FlowEditor.tsx');
  assert.match(f, /useState\(\(\) => setting\('pipelines\.handEdit'\) === true\)/);
  assert.match(f, /readOnly=\{!handEdit\}/);
  assert.match(f, /data-testid="flow-hand-edit"/);
  assert.match(f, /setFocus\(tab\.id, \{ text: sum, where: `the step “\$\{n\.title\}”` \}\);\s+setAssistantOpen\(true, tab\.id\);/);
  assert.match(f, /viewOnly=\{!handEdit\}/);
  assert.match(read('packs/pipelines/ui/flow/NodePanel.tsx'), /viewOnly \? \['input', 'output'\]/);
  assert.match(read('packs/pipelines/lib/aiTools.ts'), /It shows as a map: the person changes it by asking you/);
});

test('a pack’s workspace turns off from its ⋯ (nothing deleted); the switches are in Settings → Packs', () => {
  const s = read('src/core/settings/sections/home.ts');
  assert.ok(!/modes\.work|packs\.school\.on'|scholar\.enabled/.test(s), 'Settings → Files has no pack switches');
  const w = read('src/core/shell/LeftSide.tsx');
  assert.match(read('src/components/settings/PacksPanel.tsx'), /setPackOn\(p\.id, !p\.on\)/);
  assert.match(w, /await setPackOn\(pack, false\)/, 'a pack’s workspace turns its pack off');
  assert.ok(!/modes\.work/.test(w));
  assert.match(w, /data-testid="ws-rename"/, 'and it can be renamed');
  assert.match(w, /data-testid="ws-turn-off"/);
});

test('a Kea cloud sync that changed no workspace re-renders nothing (stutter report 2026-12-22)', async () => {
  let listed = { home: 'H', spaces: [{ name: 'Kesowyn', dir: 'H/Kesowyn' }], active: '' };
  const S = await bundleWith(`export * from '${src('src/lib/spaces.ts')}';`, {
    'src/lib/api': 'export const api = { spaces: async () => ({ ok: true, value: globalThis.__listed() }) };',
    'src/store': 'export const useTabs = { getState: () => ({ tabs: [] }) };',
    'src/lib/spaceNow': 'export const setSpaceDirNow = () => {};',
    'src/core/settings': 'export const setting = () => ""; export const useSettings = Object.assign((f) => f({ values: {} }), { getState: () => ({ values: {}, set() {} }), subscribe: () => () => {} });'
  });
  globalThis.__listed = () => JSON.parse(JSON.stringify(listed));
  let renders = 0;
  S.useSpaces.subscribe(() => renders++);
  await S.refreshSpaces();
  assert.equal(renders, 1);
  await S.refreshSpaces();
  await S.refreshSpaces();
  assert.equal(renders, 1, 'the same workspaces again: no new state');
  listed = { ...listed, spaces: [...listed.spaces, { name: 'Media', dir: 'H/Media' }] };
  await S.refreshSpaces();
  assert.equal(renders, 2, 'a real change still shows');
});

test('the header never repeats a name the left side already shows (owner 2026-12-23)', () => {
  // (A name is in the header only while the left side is folded: docs/contracts/stage5.md.)
  assert.match(read('src/core/shell/Shell.tsx'), /\{folded && tab && \(isChat \|\| isFile\) && \(/);
  assert.doesNotMatch(read('src/styles/redesign.css'), /\.ws-name\b/);
});
