// Files the AI or a pipeline works on without showing them (Kea 0.137): src/lib/backgroundTabs.ts settles them when the
// work is done (saved: closed, and a file it made goes into Recent; unsaved: shown without taking the screen), and
// src/lib/open.ts loads a file in the background without making it the active tab.
//   node --test test/assistant/backgroundTabs.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bundleWith, root } from '../../packs/pipelines/test/stubBundle.mjs';

const S = (globalThis.__bt = { tabs: [], activeId: 'home', recent: [], closed: [], revealed: [] });
const store = `
const S = globalThis.__bt;
const api = {
  get tabs() { return S.tabs; }, get activeId() { return S.activeId; },
  addTab(t) { const id = 't' + (S.tabs.length + 1); S.tabs.push({ ...t, id, dirty: false, version: 0 }); if (!t.background) S.activeId = id; return id; },
  closeTab(id) { S.closed.push(id); S.tabs = S.tabs.filter((t) => t.id !== id); },
  reveal(id, focus = true) { S.revealed.push([id, focus]); S.tabs = S.tabs.map((t) => (t.id === id ? { ...t, background: undefined } : t)); if (focus) S.activeId = id; },
  setActive(id) { S.activeId = id; }
};
export const useTabs = { getState: () => api };
export const toast = () => {}; export const ask = async () => 'cancel';`;
let B, O;
before(async () => {
  B = await bundleWith("export * from './backgroundTabs';", {
    'src/store': store,
    'src/lib/api': `export const api = { addRecent: async (p) => { globalThis.__bt.recent.push(p); return []; } };`
  }, path.join(root, 'src/lib'));
  O = await bundleWith("export { openPaths } from './open';", {
    'src/store': store,
    'src/lib/api': `export const api = { readFile: async (p) => ({ path: p, name: p.split('/').pop(), data: new Uint8Array([1]) }), addRecent: async () => [], removeRecent: async () => [] };`,
    'src/lib/google': `export const isGoogleShortcut = () => false; export const openGoogleShortcut = async () => {};`
  }, path.join(root, 'src/lib'));
});

test('A file loaded in the background is not made the active tab, and nothing goes into Recent', async () => {
  S.tabs = [{ id: 'home', kind: 'home' }];
  S.activeId = 'home';
  await O.openPaths(['/docs/Notes.md'], { background: true });
  const t = S.tabs.at(-1);
  assert.equal(t.background, true);
  assert.equal(S.activeId, 'home');
  // Opened again, the same tab is used and still nothing is shown.
  await O.openPaths(['/docs/Notes.md'], { background: true });
  assert.equal(S.tabs.length, 2);
  assert.equal(S.activeId, 'home');
  // A missing file in the background fails to the caller (the AI's tool), not as a toast.
  await assert.rejects(O.openPaths([undefined], { background: true }));
});

test('When the work is done: saved files close (made ones go into Recent), unsaved ones show without taking the screen', () => {
  S.tabs = [
    { id: 'home', kind: 'home' },
    { id: 'a', kind: 'doc', path: '/f/Report.docx', background: true, dirty: false },
    { id: 'b', kind: 'sheet', path: '/f/Data.xlsx', background: true, dirty: true },
    { id: 'c', kind: 'doc', path: null, background: true, dirty: false },
    { id: 'd', kind: 'doc', path: '/f/Read.docx', background: true, dirty: false },
    { id: 'e', kind: 'doc', path: '/f/Shown.docx', dirty: false }
  ];
  S.activeId = 'home';
  S.closed = [];
  S.revealed = [];
  S.recent = [];
  B.track('chat1', 'a', true);
  B.track('chat1', 'b');
  B.track('chat1', 'c', true);
  B.track('chat1', 'd');
  B.track('chat1', 'e'); // the person asked to see it: left alone
  B.settle('chat1');
  assert.deepEqual(S.closed.sort(), ['a', 'd']);
  assert.deepEqual(S.revealed, [['b', false], ['c', false]]);
  assert.deepEqual(S.recent, ['/f/Report.docx']);
  assert.equal(S.activeId, 'home');
  // Settled once: a second call does nothing.
  B.settle('chat1');
  assert.equal(S.closed.length, 2);
});
