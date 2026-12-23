// Workspaces (Kea 0.192, owner 2026-12-21): School and Work are built-in workspaces (spaces marked builtin, made the
// first time, never renamed or deleted, an existing "School" space adopted); Everything shows only what is in no
// workspace; each workspace has its own starting Home (School: due, studying, its files; a new one: only its files);
// School and Work have no pipelines or sessions tabs; the rail lists workspaces and the bar sits on their pages.
//   node --test test/spaces/workspaces.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../pipelines/stubBundle.mjs';

const require = createRequire(import.meta.url);
const S = require('../../electron/core/vault/spaces.cjs');
const L = require('../../electron/pipelines/library.cjs');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ws-'));
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('School and Work: made the first time, marked built in, kept; can’t be renamed or deleted', () => {
  const home = scratch();
  const school = S.ensureBuiltin(home, 'school');
  assert.equal(school.name, 'School');
  assert.equal(school.builtin, 'school');
  assert.ok(fs.existsSync(path.join(home, 'School', 'Pipelines')));
  assert.equal(S.ensureBuiltin(home, 'school').dir, school.dir, 'the same one again');
  assert.throws(() => S.rename(home, 'School', 'Classes'), /built into Kea/);
  assert.throws(() => S.remove(home, 'School'), /built into Kea/);
  assert.throws(() => S.ensureBuiltin(home, 'games'), /Unknown workspace/);
  // An existing space called Work becomes the Work workspace, with what's in it.
  const w = S.create(home, 'Work');
  fs.writeFileSync(path.join(w.dir, 'Shifts.docx'), 'x');
  const work = S.ensureBuiltin(home, 'work');
  assert.equal(work.dir, w.dir);
  assert.equal(work.builtin, 'work');
  assert.ok(fs.existsSync(path.join(w.dir, 'Shifts.docx')));
  // A plain folder of that name where spaces are kept is adopted too.
  const home2 = scratch();
  fs.mkdirSync(path.join(home2, 'School'));
  fs.writeFileSync(path.join(home2, 'School', 'Essay.docx'), 'x');
  assert.equal(S.ensureBuiltin(home2, 'school').builtin, 'school');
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
  assert.match(read('src/components/home/Create.tsx'), /\{!simple && \(/, 'no New pipeline in School or Work');
});

test('the rail lists workspaces (Everything, School, Work, the person’s own, +) then Calendar; the bar’s tabs', async () => {
  const rail = read('src/components/NavRail.tsx');
  assert.ok(!/SpacePicker/.test(rail), 'the old space picker is gone');
  assert.match(rail, /label: 'Home'[\s\S]*label: 'School'[\s\S]*label: 'Work'[\s\S]*custom\.map/);
  assert.match(rail, /aria-label="New workspace"[\s\S]*aria-label="Calendar"/);
  assert.ok(!/label: 'Pipelines'|label: 'Files'|label: 'Sessions'/.test(rail), 'Files, Pipelines and Sessions live inside a workspace');
  const W = await bundleWith(`export { workspaceTabs } from '${src('src/components/WorkspaceBar.tsx')}';`, {
    'src/components/NavRail': 'export const usePlace = () => null; export const goPlace = () => {};',
    'src/core/settings': 'export const useSettings = { getState: () => ({ set() {} }) };',
    'src/lib/spaces': 'export const pickSpace = async () => {}; export const deleteSpace = async () => {}; export const renameSpace = async () => {}; export const useWorkspace = () => ({ kind: "everything", space: null });',
    'src/lib/sessions': 'export const useSessionsOn = () => false;',
    'src/store': 'export const ask = async () => ""; export const prompt = async () => ""; export const toast = () => {};',
    'src/components/home/homeNav': 'export const showHome = () => {};',
    'src/components/Popover': 'export const MenuButton = () => null;'
  });
  const labels = (k, s) => W.workspaceTabs(k, s).map((t) => t.label);
  assert.deepEqual(labels('school', true), ['Home', 'Classes', 'Files'], 'School: no pipelines or sessions');
  assert.deepEqual(labels('work', true), ['Home', 'Schedule', 'Files']);
  assert.deepEqual(labels('custom', false), ['Home', 'Files', 'Pipelines']);
  assert.deepEqual(labels('everything', true), ['Home', 'Files', 'Pipelines', 'Sessions']);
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
  const c = read('src/editors/flow/Canvas.tsx');
  assert.match(c, /if \(readOnly\) return;/, 'no dragging on the map');
  assert.match(c, /\{!readOnly && ports\.inputs\.map/);
  assert.match(c, /\{!readOnly && <button\s+className=\{`fl-plus/);
  const f = read('src/editors/flow/FlowEditor.tsx');
  assert.match(f, /useState\(\(\) => setting\('pipelines\.handEdit'\) === true\)/);
  assert.match(f, /readOnly=\{!handEdit\}/);
  assert.match(f, /data-testid="flow-hand-edit"/);
  assert.match(f, /setFocus\(tab\.id, \{ text: sum, where: `the step “\$\{n\.title\}”` \}\);\s+setAssistantOpen\(true, tab\.id\);/);
  assert.match(f, /viewOnly=\{!handEdit\}/);
  assert.match(read('src/editors/flow/NodePanel.tsx'), /viewOnly \? \['input', 'output'\]/);
  assert.match(read('src/lib/pipelines/aiTools.ts'), /It shows as a map: the person changes it by asking you/);
});

test('School and Work turn off from their ⋯ and from Settings → Home (nothing deleted)', () => {
  const s = read('src/core/settings/sections/home.ts');
  assert.match(s, /\{ key: 'modes\.work', label: 'Work \(your organization’s schedule/);
  const w = read('src/components/WorkspaceBar.tsx');
  assert.match(w, /builtin === 'school' \? \{ 'scholar\.enabled': false, 'modes\.school': false \} : \{ 'modes\.work': false \}/);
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
