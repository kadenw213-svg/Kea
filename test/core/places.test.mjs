// The core's places are the core's (docs/contracts/stage14.md; owner, 2026-12-24: "the calendar and school stuff
// shouldnt be considered the same tab"). The Calendar and Alerts are tabs of their own whichever packs are on, so
// going to one never shows what is open in a pack's screen; a pack adds to them through slots and a count, and its
// manifest can't claim one.
//   node --test test/core/places.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../stubBundle.mjs';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

async function app() {
  globalThis.window = globalThis.window || {};
  return bundleWith(`export * from '${src('src/core/shell/nav.ts')}'; export { useTabs } from '${src('src/store.ts')}'; export { usePackStore, packOpen } from '${src('src/core/packs/registry.ts')}';`, {
    'src/lib/activity': 'export const noteAction = () => {};',
    'src/lib/spaces': 'export const activeSpaceName = () => ""; export const pickBuiltin = async () => null; export const pickSpace = async () => null;',
    'src/core/chat/store': 'export const chatOf = () => ({ items: [] }); export const moveChat = () => {}; export const NOT_A_FILE = new Set(); export const setAssistantOpen = () => {};',
    'src/core/chat/keep': 'export const newChatTab = () => "";',
    'src/lib/api': 'export const api = {};',
    'src/core/settings/registry': 'export const addSection = () => {}; export const removeSection = () => {};'
  });
}
/** A pack with a screen of its own, a place in its workspace, a count for Alerts and something it opens by name. */
function garden(M, log) {
  const open = () => {
    const tabs = M.useTabs.getState();
    const have = tabs.tabs.find((t) => t.kind === 'plot');
    if (have) tabs.setActive(have.id);
    else tabs.addTab({ kind: 'plot', name: 'Garden', path: null, data: null });
  };
  const manifest = { id: 'garden', screens: [{ id: 'plot' }], places: [{ id: 'beds', label: 'Beds', in: 'workspace', icon: '', title: '', key: '' }], homeCards: [], prompts: [] };
  M.usePackStore.setState({
    list: [{ id: 'garden', name: 'Garden', on: true, loaded: true, canRun: true, manifest }],
    defs: { garden: { id: 'garden', screens: { plot: () => null }, places: { beds: { open } }, opens: { seed: (args) => log.push(['seed', args]) }, parts: { 'calendar.view': () => null, 'alerts.view': () => null } } },
    ready: true
  });
  return open;
}
const active = (M) => {
  const s = M.useTabs.getState();
  return s.tabs.find((t) => t.id === s.activeId).kind;
};

test('with a pack’s screen open, Calendar and Alerts open the core’s own tabs; the pack’s screen stays as it was', async () => {
  const M = await app();
  const log = [];
  const openGarden = garden(M, log);
  openGarden();
  assert.equal(active(M), 'plot');
  const plot = M.useTabs.getState().tabs.find((t) => t.kind === 'plot');

  assert.equal(M.goPlace('calendar'), true);
  assert.equal(active(M), 'calendar', 'the Calendar, not the pack’s screen, though the pack fills the Calendar’s slot');
  assert.equal(M.goPlace('alerts'), true);
  assert.equal(active(M), 'alerts');
  assert.equal(M.goPlace('calendar'), true);
  assert.equal(M.useTabs.getState().tabs.filter((t) => t.kind === 'calendar').length, 1, 'one Calendar tab, brought forward');
  assert.deepEqual(M.useTabs.getState().tabs.find((t) => t.kind === 'plot'), plot, 'the pack’s tab is untouched');

  // Back to the pack only by its own place.
  assert.equal(M.goPlace('beds'), true);
  await new Promise((r) => setTimeout(r, 10)); // (its workspace is picked first)
  assert.equal(active(M), 'plot');
});

test('what a place was asked to show waits for whoever draws it; a pack opens its own things by name', async () => {
  const M = await app();
  const log = [];
  garden(M, log);
  M.goPlace('calendar', { item: 'due-1', day: '2026-12-24' });
  assert.deepEqual(M.usePlaceAsk.getState().calendar.args, { item: 'due-1', day: '2026-12-24' });
  const n = M.usePlaceAsk.getState().calendar.n;
  M.goPlace('calendar', { item: 'due-1', day: '2026-12-24' });
  assert.equal(M.usePlaceAsk.getState().calendar.n, n + 1, 'asked again: taken again');
  assert.equal(M.goPlace('seed', { id: 7 }), true);
  assert.deepEqual(log, [['seed', { id: 7 }]]);
  assert.equal(M.goPlace('nowhere'), false);
});

test('a pack’s manifest can’t claim one of the core’s places', () => {
  const { check } = require('../../electron/core/packs/manifest.cjs');
  const base = { id: 'garden', name: 'Garden', version: '1.0.0' };
  for (const id of ['calendar', 'alerts', 'notes', 'about-me', 'files', 'home']) {
    assert.throws(() => check({ ...base, places: [{ id, label: 'X', in: 'rail' }] }, 'garden'), /Kea's own places/, id);
  }
  assert.doesNotThrow(() => check({ ...base, places: [{ id: 'beds', label: 'Beds', in: 'rail' }] }, 'garden'));
});

test('the core draws its places itself, with the packs’ pieces in their slots', () => {
  const cal = read('src/core/shell/CalendarPlace.tsx');
  assert.match(cal, /usePackParts\('calendar\.view'\)\[0\]\?\.Part/);
  assert.match(cal, /<PackSlot name="calendar\.add" \/>/);
  assert.match(read('src/core/shell/AlertsPlace.tsx'), /usePackParts\('alerts\.view'\)\[0\]\?\.Part/);
  const side = read('src/core/shell/LeftSide.tsx');
  assert.match(side, /onClick=\{\(\) => goPlace\('calendar'\)\} testid="place-calendar"/);
  assert.match(side, /usePackBadge\('alerts'\)/);
  assert.match(side, /onClick=\{\(\) => goPlace\('alerts'\)\} testid="place-alerts"/);
  // (Nothing in the navigation stands a pack's place in for a core one any more.)
  assert.doesNotMatch(read('src/core/shell/nav.ts'), /SAME|coreOf/);
});
