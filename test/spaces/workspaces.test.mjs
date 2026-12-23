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

test('each workspace’s Home: its own layout key and starting cards; no pipelines in School or Work', async () => {
  const H = await bundleWith(`export * from '${src('src/lib/homeLayout.ts')}';`);
  const types = (l) => l.widgets.map((w) => w.type);
  assert.deepEqual(types(H.workspaceLayout('school')), ['greeting', 'upnext', 'study', 'continue', 'new']);
  assert.deepEqual(types(H.workspaceLayout('work')), ['greeting', 'upnext', 'continue', 'new']);
  assert.deepEqual(types(H.workspaceLayout('custom')), ['greeting', 'continue', 'new'], 'a new workspace starts empty: its files and New');
  for (const t of ['pipeline', 'pipelines', 'result', 'stats', 'activity']) assert.ok(H.PIPELINE_WIDGETS.has(t));
  const b = read('src/lib/homeBoard.ts');
  assert.match(b, /space \? `home\.layout:\$\{space\.toLowerCase\(\)\}` : 'home\.layout'/, 'Everything keeps the Home people already have');
  const board = read('src/components/home/Board.tsx');
  assert.match(board, /\(ws\.kind === 'school' \|\| ws\.kind === 'work'\) && PIPELINE_WIDGETS\.has\(w\.type\)/);
  assert.match(read('src/components/home/Create.tsx'), /\{!simple && pipelinesOn && \(/, 'no New pipeline in School or Work, or while Pipelines is turned off');
  assert.match(board, /if \(!pipelinesOn && PIPELINE_WIDGETS\.has\(w\.type\)\) return true;/, 'Pipelines turned off: its Home cards wait for it');
});

test('the rail lists workspaces (Everything, the packs’ own, the person’s own, +) then the packs’ places; the bar’s tabs', async () => {
  const rail = read('src/components/NavRail.tsx');
  assert.ok(!/SpacePicker/.test(rail), 'the old space picker is gone');
  assert.match(rail, /label: 'Home'[\s\S]*\.\.\.packWs\.map[\s\S]*custom\.map/);
  assert.ok(!/Briefcase|label: 'Work'|modes\.work/.test(rail), 'Work is a pack’s workspace like any other');
  // (+ offers the premade workspaces of packs that are off, beside an empty one.)
  assert.match(rail, /templates = packs\.filter\(\(p\) => p\.canRun && !p\.on && p\.manifest\?\.workspace\)/);
  assert.match(rail, /data-testid="ws-new-empty"[\s\S]*data-testid=\{`ws-new-\$\{t\.id\}`\}/);
  assert.match(rail, /aria-label="New workspace"[\s\S]*railPlaces\.map[\s\S]*rail-fill[\s\S]*endPlaces\.map/);
  assert.ok(!/packs\/school|GraduationCap|'calendar'|'notifications'/.test(rail), 'the rail names no pack: School, the Calendar and Alerts come from the packs that are on');
  assert.ok(!/label: 'Pipelines'|label: 'Files'|label: 'Sessions'/.test(rail), 'Files, Pipelines and Sessions live inside a workspace');
  const W = await bundleWith(`export { workspaceTabs } from '${src('src/components/WorkspaceBar.tsx')}';`, {
    'src/components/NavRail': 'export const usePlace = () => null; export const goPlace = () => {};',
    'src/core/packs/registry': 'export const setPackOn = async () => {}; export const usePackPlaces = () => []; export const usePackScreen = () => null; export const usePackWorkspaces = () => [];',
    'src/core/settings': 'export const useSettings = { getState: () => ({ set() {} }) };',
    'src/lib/spaces': 'export const pickSpace = async () => {}; export const deleteSpace = async () => {}; export const renameSpace = async () => {}; export const useWorkspace = () => ({ kind: "everything", space: null });',
    'src/lib/sessions': 'export const useSessionsOn = () => false;',
    'src/store': 'export const ask = async () => ""; export const prompt = async () => ""; export const toast = () => {};',
    'src/components/home/homeNav': 'export const showHome = () => {};',
    'src/components/Popover': 'export const MenuButton = () => null;'
  });
  const labels = (k, s, pack, places, pipelines) => W.workspaceTabs(k, s, pack, places, pipelines).map((t) => t.label);
  // (A pack's workspace: the tabs its manifest lists, its own places by their labels.)
  const school = { pack: 'school', name: 'School', icon: 'GraduationCap', title: '', tabs: ['home', 'school', 'files'], plain: true };
  assert.deepEqual(labels('school', true, school, [{ pack: 'school', id: 'school', label: 'Classes' }]), ['Home', 'Classes', 'Files'], 'School: no pipelines or sessions');
  assert.deepEqual(labels('school', true, { ...school, tabs: ['home', 'gone', 'sessions'] }, []), ['Home', 'Sessions'], 'a tab that is no place is left out');
  const work = { pack: 'work', name: 'Work', icon: 'Briefcase', title: '', tabs: ['home', 'work', 'files'], plain: true };
  assert.deepEqual(labels('work', true, work, [{ pack: 'work', id: 'work', label: 'Schedule' }]), ['Home', 'Schedule', 'Files']);
  assert.deepEqual(labels('custom', false), ['Home', 'Files', 'Pipelines']);
  assert.deepEqual(labels('everything', true), ['Home', 'Files', 'Pipelines', 'Sessions']);
  assert.deepEqual(labels('everything', true, null, [], false), ['Home', 'Files', 'Sessions'], 'Pipelines turned off: no Pipelines tab');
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

test('a pack’s workspace turns off from its ⋯ (nothing deleted); the switches are in Settings → Packs, not Home', () => {
  const s = read('src/core/settings/sections/home.ts');
  assert.ok(!/modes\.work|packs\.school\.on'|scholar\.enabled/.test(s), 'Settings → Home has no pack switches');
  const w = read('src/components/WorkspaceBar.tsx');
  assert.match(read('src/components/settings/PacksPanel.tsx'), /setPackOn\(p\.id, !p\.on\)/);
  assert.match(w, /await setPackOn\(pack\.pack, false\)/, 'a pack’s workspace turns its pack off');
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
  assert.match(read('src/styles/redesign.css'), /html\.bg-acrylic \.ws-bar \{\s+backdrop-filter: blur\(10px\);/);
});

test('the workspace bar does not repeat the workspace name (the rail already shows the selected one; owner 2026-12-23)', () => {
  const bar = read('src/components/WorkspaceBar.tsx');
  assert.doesNotMatch(bar, /className="ws-name"/);
  assert.doesNotMatch(read('src/styles/redesign.css'), /\.ws-name\b/);
});
