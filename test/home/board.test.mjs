// Home as a board of widgets (Kea 0.137): src/lib/homeLayout.ts (where widgets go, moving, resizing, adding, what's
// saved), src/lib/homeFeeds.ts (what a pipeline's "Show on Home" step sends) and the step itself
// (src/lib/pipelines/nodes/home.ts with lib/homeBoard.ts: kept in settings, its widget added to Home once).
//   node --test test/home/board.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bundleWith, root, src } from '../pipelines/stubBundle.mjs';

let L, F, P;
before(async () => {
  L = await bundleWith("export * from './homeLayout';", {}, path.join(root, 'src/lib'));
  F = await bundleWith("export * from './homeFeeds';", {}, path.join(root, 'src/lib'));
  // The step, with the app's settings, tabs and modes replaced by stand-ins.
  P = await bundleWith("export { nodeDef } from './engine'; export { specOf } from './specs'; export * from './pickerGroups'; import './nodes/home';", {
    'src/lib/settings': `const values = (globalThis.__settings ||= {}); export const setting = (k) => values[k]; export const useSettings = { getState: () => ({ values, set: (p) => Object.assign(values, p) }) }; export const openSettings = () => {};`,
    'src/lib/areas': `export const areaOn = (id) => (globalThis.__areas || ['documents', 'school']).includes(id);`,
    'src/lib/modes': `export const keaModes = () => ({ work: false }); export const workAvailable = false;`,
    'src/store': `export const useTabs = { getState: () => ({ tabs: [] }) }; export const toast = () => {}; export const editorRegistry = new Map();`,
    'src/lib/pipelines/runtime': `export { registerRun } from '${src('src/lib/pipelines/engine')}';`
  });
});

const noOverlap = (ws) => {
  for (let i = 0; i < ws.length; i++)
    for (let j = i + 1; j < ws.length; j++) assert.ok(!L.overlaps(ws[i], ws[j]), `${ws[i].id} and ${ws[j].id} overlap: ${JSON.stringify([ws[i], ws[j]])}`);
  for (const w of ws) assert.ok(w.x >= 0 && w.x + w.w <= L.COLS && w.y >= 0, `${w.id} is outside the grid: ${JSON.stringify(w)}`);
};
const byId = (l) => Object.fromEntries(l.widgets.map((w) => [w.id, w]));

test('An unsaved Home is the classic one: greeting, search, Up next | Continue, New, for the parts of Kea that are on', () => {
  const all = L.classicLayout({ school: true, work: false, docs: true });
  assert.deepEqual(all.widgets.map((w) => [w.type, w.x, w.y, w.w, w.h]), [
    ['greeting', 0, 0, 12, 1],
    ['search', 0, 1, 12, 1],
    ['upnext', 0, 2, 6, 8],
    ['continue', 6, 2, 6, 8],
    ['new', 0, 10, 12, 1]
  ]);
  // School only: Up next fills the width, no Continue or New.
  assert.deepEqual(L.classicLayout({ school: true, work: false, docs: false }).widgets.map((w) => [w.type, w.w]), [['greeting', 12], ['search', 12], ['upnext', 12]]);
  // Nothing saved reads as null (Home then uses the classic layout), and so does junk.
  for (const raw of [null, undefined, 'x', {}, { widgets: 'no' }]) assert.equal(L.readLayout(raw), null);
  for (const a of [{ school: true, work: true, docs: true }, { school: false, work: false, docs: true }, { school: false, work: false, docs: false }]) {
    noOverlap(L.classicLayout(a).widgets);
    noOverlap(L.dashboardLayout(a).widgets);
  }
});

test('Moving a card puts it where it was dropped and pushes the others out of its way; nothing floats below a gap', () => {
  const l = L.classicLayout({ school: true, work: false, docs: true });
  // Continue dropped over Up next's place: they swap sides.
  let m = L.moveWidget(l, 'continue', 0, 2);
  noOverlap(m.widgets);
  assert.deepEqual([byId(m).continue.x, byId(m).continue.y], [0, 2]);
  assert.equal(byId(m).upnext.y >= 2, true);
  // Dragged to the top: the greeting and search fall in under it, and its old place doesn't stay empty.
  m = L.moveWidget(l, 'new', 0, 0);
  noOverlap(m.widgets);
  assert.deepEqual([byId(m).new.y, byId(m).greeting.y, byId(m).search.y], [0, 1, 2]);
  // Off the edge: kept inside the grid.
  m = L.moveWidget(l, 'upnext', 40, -5);
  noOverlap(m.widgets);
  assert.deepEqual([byId(m).upnext.x, byId(m).upnext.y], [L.COLS - 6, 0]);
});

test('Resizing keeps a card within its type’s sizes and moves the cards below it down', () => {
  const l = L.classicLayout({ school: true, work: false, docs: true });
  let m = L.resizeWidget(l, 'upnext', 6, 12);
  noOverlap(m.widgets);
  assert.equal(byId(m).upnext.h, 12);
  assert.equal(byId(m).new.y, 14);
  m = L.resizeWidget(l, 'search', 1, 9); // search: at least 4 wide, always one row
  assert.deepEqual([byId(m).search.w, byId(m).search.h], [4, 1]);
  m = L.resizeWidget(l, 'continue', 99, 1); // as wide as the grid, at least 3 rows
  noOverlap(m.widgets);
  assert.deepEqual([byId(m).continue.x, byId(m).continue.w, byId(m).continue.h], [0, 12, 3]);
});

test('Adding a widget puts it in the first free place; one-of-a-kind widgets and the limit are kept to', () => {
  let l = L.classicLayout({ school: true, work: false, docs: true });
  l = L.addWidget(l, 'clock', {}, 'c1');
  noOverlap(l.widgets);
  assert.deepEqual([byId(l).c1.x, byId(l).c1.y, byId(l).c1.w, byId(l).c1.h], [0, 11, 3, 3]);
  l = L.addWidget(l, 'note', {}, 'n1');
  assert.deepEqual([byId(l).n1.x, byId(l).n1.y], [3, 11]);
  // A second greeting is refused; so is a 41st widget.
  assert.equal(L.addWidget(l, 'greeting', {}, 'g2'), l);
  for (let i = 0; i < 60; i++) l = L.addWidget(l, 'note', {}, `x${i}`);
  assert.equal(l.widgets.length, L.MAX_WIDGETS);
  noOverlap(l.widgets);
  // What the Add menu offers: no second Up next, and Continue/New only while Documents is on.
  const types = (areas) => L.addable(L.classicLayout({ school: true, work: false, docs: false }), areas).map((k) => k.type);
  assert.ok(!types(['school']).includes('upnext'));
  assert.ok(!types(['school']).includes('continue') && types(['school', 'documents']).includes('continue'));
  assert.ok(types(['school']).includes('pipeline') && types(['school']).includes('result'));
  // Removing one lets the others fall up.
  const r = L.removeWidget(L.classicLayout({ school: true, work: false, docs: true }), 'search');
  assert.equal(byId(r).upnext.y, 1);
});

test('What’s saved is read safely: unknown kinds, a second greeting, repeated ids, broken numbers and overlaps', () => {
  const l = L.readLayout({
    widgets: [
      { id: 'a', type: 'greeting', x: 0, y: 0, w: 12, h: 1 },
      { id: 'b', type: 'greeting', x: 0, y: 5, w: 12, h: 1 },
      { id: 'c', type: 'rocket', x: 0, y: 0, w: 2, h: 2 },
      { id: 'd', type: 'note', x: 'left', y: NaN, w: 500, h: -3, title: 'T'.repeat(300), frame: 'neon', config: { text: 'hi' } },
      { id: 'd', type: 'note', x: 0, y: 0, w: 4, h: 4, frame: 'plain' },
      'junk',
      null
    ]
  });
  assert.deepEqual(l.widgets.map((w) => w.type), ['greeting', 'note', 'note']);
  assert.equal(new Set(l.widgets.map((w) => w.id)).size, 3);
  noOverlap(l.widgets);
  const d = l.widgets[1];
  assert.equal(d.w, 12);
  assert.equal(d.h, 2);
  assert.equal(d.title.length, 80);
  assert.equal(d.frame, undefined);
  assert.equal(l.widgets[2].frame, 'plain');
  assert.deepEqual(d.config, { text: 'hi' });
});

test('Any run of moves and resizes keeps every card inside the grid with none overlapping', () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  let l = L.dashboardLayout({ school: true, work: true, docs: true });
  for (const t of ['pipeline', 'result', 'links', 'note', 'clock']) l = L.addWidget(l, t);
  for (let i = 0; i < 400; i++) {
    const w = l.widgets[rnd(l.widgets.length)];
    l = rnd(2) ? L.moveWidget(l, w.id, rnd(16) - 2, rnd(30) - 2) : L.resizeWidget(l, w.id, rnd(14), rnd(14));
    noOverlap(l.widgets);
  }
  // Read back exactly as saved.
  assert.deepEqual(L.readLayout(JSON.parse(JSON.stringify(l))), l);
  // A narrow window shows them top to bottom, left to right.
  const order = L.readingOrder(l.widgets);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1].y < order[i].y || (order[i - 1].y === order[i].y && order[i - 1].x < order[i].x));
});

test('Pointer movement turns into whole grid cells', () => {
  assert.deepEqual(L.cellsFrom(0, 0, 90), { dx: 0, dy: 0 });
  assert.deepEqual(L.cellsFrom(130, -100, 90), { dx: 1, dy: -2 });
  assert.deepEqual(L.cellsFrom(-50, 31, 90), { dx: -1, dy: 1 });
});

// ---------- Show on Home ----------
const items = [
  { json: { name: 'Ana', total: '1,200', day: 'Mon', status: 'paid', url: 'https://example.com/a' } },
  { json: { name: 'Ben', total: 30, day: 'Tue', status: 'due' } },
  { json: { name: 'Cy', total: 'n/a', day: 'Wed' } }
];

test('Show on Home: a number, a count, text, a list, a table and a bar chart', () => {
  const at = { now: 1_800_000_000_000, path: 'C:\\P\\Sales.keaflow', pipeline: 'Sales' };
  const n = F.buildFeed({ widget: ' Sales today ', show: 'number', value: '$1,230', caption: 'sold' }, items, at);
  assert.deepEqual(n, { name: 'Sales today', kind: 'number', at: at.now, path: at.path, pipeline: 'Sales', value: '$1,230', caption: 'sold' });
  assert.deepEqual([F.buildFeed({ widget: 'n', show: 'count' }, items).value, F.buildFeed({ widget: 'n', show: 'count' }, items).caption], ['3', 'items']);
  assert.equal(F.buildFeed({ widget: 'n', show: 'count' }, items.slice(0, 1)).caption, 'item');
  assert.equal(F.buildFeed({ widget: 't', show: 'text', text: 'x'.repeat(9000) }, items).text.length, F.LIMITS.text);
  const list = F.buildFeed({ widget: 'l', show: 'list', titleField: 'name', detailField: 'status', linkField: 'url' }, items);
  assert.deepEqual(list.rows, [{ title: 'Ana', detail: 'paid', link: 'https://example.com/a' }, { title: 'Ben', detail: 'due' }, { title: 'Cy' }]);
  const table = F.buildFeed({ widget: 't', show: 'table', columns: 'name, total' }, items);
  assert.deepEqual([table.columns, table.cells], [['name', 'total'], [['Ana', '1,200'], ['Ben', '30'], ['Cy', 'n/a']]]);
  assert.deepEqual(F.buildFeed({ widget: 't', show: 'table' }, items).columns, ['name', 'total', 'day', 'status', 'url']);
  // A bar for each item with a number ("n/a" has none).
  assert.deepEqual(F.buildFeed({ widget: 'c', show: 'chart', labelField: 'day', valueField: 'total' }, items).bars, [{ label: 'Mon', value: 1200 }, { label: 'Tue', value: 30 }]);
  assert.equal(F.chartMax([{ value: -5 }, { value: 2 }]), 5);
  // Plain-words errors for what's missing.
  assert.throws(() => F.buildFeed({ show: 'number', value: '1' }, items), /Give the widget a name/);
  assert.throws(() => F.buildFeed({ widget: 'x', show: 'number', value: '' }, items), /what number/);
  assert.throws(() => F.buildFeed({ widget: 'x', show: 'chart' }, items), /which field/);
  // At most "maxRows" lines.
  assert.equal(F.buildFeed({ widget: 'l', show: 'list', maxRows: 2 }, items).rows.length, 2);
});

test('Each run replaces what’s shown, or adds to it (keeping the last ones); the oldest result goes past the limit', () => {
  const a = F.buildFeed({ widget: 'c', show: 'chart', valueField: 'total', labelField: 'day' }, items.slice(0, 2));
  const b = F.buildFeed({ widget: 'c', show: 'chart', valueField: 'total', labelField: 'day' }, items.slice(1, 2));
  assert.equal(F.mergeFeed(a, b, 'replace').bars.length, 1);
  assert.deepEqual(F.mergeFeed(a, b, 'add').bars.map((x) => x.label), ['Mon', 'Tue', 'Tue']);
  assert.deepEqual(F.mergeFeed(a, b, 'add', 2).bars.map((x) => x.label), ['Tue', 'Tue']);
  // A different kind replaces it; tables only add up when they have the same columns.
  const t1 = F.buildFeed({ widget: 'c', show: 'table', columns: 'name' }, items);
  assert.equal(F.mergeFeed(a, t1, 'add'), t1);
  assert.equal(F.mergeFeed(t1, F.buildFeed({ widget: 'c', show: 'table', columns: 'name' }, items), 'add').cells.length, 6);
  assert.equal(F.mergeFeed(t1, F.buildFeed({ widget: 'c', show: 'table', columns: 'day' }, items), 'add').cells.length, 3);
  let all = {};
  for (let i = 0; i < 45; i++) all = F.withFeed(all, { name: `R${i}`, kind: 'count', value: '1', at: i });
  assert.equal(Object.keys(all).length, F.LIMITS.feeds);
  assert.ok(!all.r0 && all.r44);
  assert.deepEqual(F.feedList(all).slice(0, 2).map((f) => f.name), ['R44', 'R43']);
  assert.deepEqual(F.feedList('junk'), []);
});

test('The Show on Home step: in the Send and share group, keeps its result, and adds its widget to Home only the first time', async () => {
  // (The stand-in settings module holds on to this object: emptied, not replaced.)
  for (const k of Object.keys(globalThis.__settings)) delete globalThis.__settings[k];
  const spec = P.specOf('home-show');
  assert.equal(spec.category, 'output');
  assert.equal(P.groupIdOf(spec), 'send');
  const def = P.nodeDef('home-show');
  const steps = [];
  const ctx = (config, extra = {}) => ({ config, items, flow: { name: 'Sales' }, tabId: 'bg:c:\\p\\sales.keaflow', step: (t) => steps.push(t), ...extra });
  const out = await def.run(ctx({ widget: 'Sales today', show: 'count', caption: 'orders' }));
  assert.equal(out, items);
  const s = globalThis.__settings;
  assert.equal(s['home.feeds']['sales today'].value, '3');
  assert.equal(s['home.feeds']['sales today'].path, 'c:\\p\\sales.keaflow');
  assert.match(steps[0], /Showed 3 orders on Home as “Sales today”/);
  // A Pipeline result widget for it was added to the (classic) Home.
  const results = () => s['home.layout'].widgets.filter((w) => w.type === 'result');
  assert.equal(results().length, 1);
  assert.deepEqual(results()[0].config, { feed: 'sales today' });
  assert.equal(results()[0].title, 'Sales today');
  // Removed by the person: the next run doesn't bring it back.
  s['home.layout'] = { v: 1, widgets: s['home.layout'].widgets.filter((w) => w.type !== 'result') };
  await def.run(ctx({ widget: 'Sales today', show: 'count' }, { dry: true }));
  assert.equal(results().length, 0);
  assert.equal(s['home.feeds']['sales today'].test, true);
  assert.match(steps[1], /^Test run: showed/);
  // Adding to a chart run after run.
  for (let i = 0; i < 3; i++) await def.run(ctx({ widget: 'Daily', show: 'chart', valueField: 'total', labelField: 'day', keep: 'add', maxRows: 4 }));
  // (Two bars a run, Mon and Tue; "n/a" isn't a number. Three runs, the last 4 kept.)
  assert.deepEqual(s['home.feeds'].daily.bars.map((b) => b.label), ['Mon', 'Tue', 'Mon', 'Tue']);
  await assert.rejects(def.run(ctx({ show: 'count' })), /Give the widget a name/);
});
