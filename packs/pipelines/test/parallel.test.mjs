// Several items at once (Kea 0.137, engine.ts): a "for each item" step whose runs share nothing (spec.each.parallel)
// runs up to "Items at once" items together; the results come back in the items' order; a failure stops the step (or,
// with "Failed output", goes out of Failed while the rest carry on); steps without the flag stay one at a time.
//   node --test packs/pipelines/test/parallel.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith, src } from './stubBundle.mjs';

globalThis.window = globalThis;
let P;
const STUBS = {
  'src/lib/api': `export const api = {};`,
  'src/store': `export const editorRegistry = new Map(); export const useTabs = { getState: () => ({ tabs: [] }) }; export const toast = () => {}; export const ask = async () => null;`,
  'src/lib/editorTools': `export const runToolHeadless = async () => ({ ok: true, text: '' }); export const toolsFor = () => [];`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/core/settings': `export const setting = () => undefined; export const openSettings = () => {};`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`
};
const live = { now: 0, max: 0 };
before(async () => {
  P = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}';`, STUBS);
  P.registerSpec({ type: 'psrc', title: 'Source', what: 'Items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'n', type: 'number', label: 'n', default: 10 }] });
  P.registerRun('psrc', async (ctx) => Array.from({ length: ctx.config.n }, (_, i) => ({ json: { i } })), { dry: 'self' });
  const fields = [
    { key: 'each', type: 'toggle', label: 'each', default: true },
    { key: 'parallel', type: 'number', label: 'at once', default: 3 },
    { key: 'onError', type: 'text', label: 'e', default: '' }
  ];
  const work = async (ctx) => {
    live.now++;
    live.max = Math.max(live.max, live.now);
    // (Later items finish sooner, so the order would come out wrong if it weren't put back.)
    await new Promise((r) => setTimeout(r, 40 - ctx.items[0].json.i * 3));
    live.now--;
    if (ctx.items[0].json.i === 4 && ctx.config.failFour) throw new Error('item four broke');
    return [{ json: { i: ctx.items[0].json.i, done: true } }];
  };
  P.registerSpec({ type: 'pwork', title: 'Work', what: 'Per item.', icon: 'Play', category: 'ai', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [...fields, { key: 'failFour', type: 'toggle', label: 'f', default: false }], each: { key: 'each', iterate: true, parallel: true } });
  P.registerRun('pwork', work, { dry: 'self' });
  P.registerSpec({ type: 'pseq', title: 'Seq', what: 'Per item.', icon: 'Play', category: 'ai', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields, each: { key: 'each', iterate: true } });
  P.registerRun('pseq', work, { dry: 'self' });
});

const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes) => ({ v: 1, name: 'T', nodes, edges: [{ from: 's', to: 'w' }] });
const host = { tabId: 't', folder: 'C:\\out', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
const run = (flow) => P.executeFlow({ flow, execId: `e${Math.random()}`, trigger: 'manual', host, stopped: () => false, sleep: async () => {} });

test('Up to "Items at once" run together, and the results keep the items’ order', async () => {
  live.max = 0;
  const r = await run(mk([node('s', 'psrc'), node('w', 'pwork', { parallel: 3 })]));
  assert.equal(r.status, 'done');
  assert.equal(live.max, 3);
  assert.deepEqual(r.nodes.w.items.map((i) => i.json.i), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('1 at once, or a step without the flag, runs one after another as before', async () => {
  live.max = 0;
  await run(mk([node('s', 'psrc'), node('w', 'pwork', { parallel: 1 })]));
  assert.equal(live.max, 1);
  live.max = 0;
  const r = await run(mk([node('s', 'psrc'), node('w', 'pseq', { parallel: 5 })]));
  assert.equal(live.max, 1);
  assert.deepEqual(r.nodes.w.items.map((i) => i.json.i), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  // Never more than 8, whatever is set.
  live.max = 0;
  await run(mk([node('s', 'psrc', { n: 20 }), node('w', 'pwork', { parallel: 50 })]));
  assert.ok(live.max <= 8);
});

test('A failure stops the step; with "Failed output" the item goes out of Failed and the rest carry on, in order', async () => {
  const bad = await run(mk([node('s', 'psrc'), node('w', 'pwork', { parallel: 4, failFour: true })]));
  assert.equal(bad.nodes.w.status, 'failed');
  assert.match(bad.nodes.w.error, /item four broke/);
  const soft = await run(mk([node('s', 'psrc'), node('w', 'pwork', { parallel: 4, failFour: true, onError: 'items' })]));
  assert.equal(soft.nodes.w.status, 'done');
  assert.deepEqual(soft.nodes.w.ports.out.map((i) => i.json.i), [0, 1, 2, 3, 5, 6, 7, 8, 9]);
  assert.equal(soft.nodes.w.ports.failed.length, 1);
});
