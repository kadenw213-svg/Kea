// What a pipeline's "Show on Home" step sends (src/lib/homeFeeds.ts) and the step itself
// (packs/pipelines/lib/nodes/home.ts with lib/homeBoard.ts: kept in settings; the pipelines pack draws the results as
// quiet cards on the chat home).
//   node --test test/home/board.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bundleWith, root, src } from '../../packs/pipelines/test/stubBundle.mjs';

let F, P;
before(async () => {
  F = await bundleWith("export * from './homeFeeds';", {}, path.join(root, 'src/lib'));
  // The step, with the app's settings, tabs and modes replaced by stand-ins.
  P = await bundleWith("export { nodeDef } from './engine'; export { specOf } from './specs'; export * from './pickerGroups'; import './nodes/home';", {
    'src/core/settings': `const values = (globalThis.__settings ||= {}); export const setting = (k) => values[k]; export const useSettings = { getState: () => ({ values, set: (p) => Object.assign(values, p) }) }; export const openSettings = () => {};`,
    'src/core/packs/registry': `export const packOn = (id) => (globalThis.__areas || ['documents', 'school']).includes(id);`,
    'src/lib/modes': `export const keaModes = () => ({ work: false }); export const workAvailable = false;`,
    'src/store': `export const useTabs = { getState: () => ({ tabs: [] }) }; export const toast = () => {}; export const editorRegistry = new Map();`,
    'packs/pipelines/lib/runtime': `export { registerRun } from '${src('packs/pipelines/lib/engine')}';`
  });
});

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

test('The Show on Home step: in the Send and share group, keeps its result under its name, test runs marked', async () => {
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
  // A test run shows too, marked as one.
  await def.run(ctx({ widget: 'Sales today', show: 'count' }, { dry: true }));
  assert.equal(s['home.feeds']['sales today'].test, true);
  assert.match(steps[1], /^Test run: showed/);
  // Adding to a chart run after run.
  for (let i = 0; i < 3; i++) await def.run(ctx({ widget: 'Daily', show: 'chart', valueField: 'total', labelField: 'day', keep: 'add', maxRows: 4 }));
  // (Two bars a run, Mon and Tue; "n/a" isn't a number. Three runs, the last 4 kept.)
  assert.deepEqual(s['home.feeds'].daily.bars.map((b) => b.label), ['Mon', 'Tue', 'Mon', 'Tue']);
  await assert.rejects(def.run(ctx({ show: 'count' })), /Give the widget a name/);
});
