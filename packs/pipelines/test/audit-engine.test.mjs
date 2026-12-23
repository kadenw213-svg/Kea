// Pipelines code audit 2026-12-05, the engine and the files beside a pipeline (packs/pipelines/lib/{engine,format,
// versions,runsFile}.ts and nodes/generate.ts). No AI and no provider is called: Generate's main-process side is a fake.
//   node --test packs/pipelines/test/audit-engine.test.mjs
// - M1: a run started by a trigger that isn't in the pipeline fails and says why (it doesn't end "done").
// - M2: a .keaversions that can't be fully read (damaged, or from a newer Kea) is kept (with a backup) and never
//   overwritten; a newer Kea's pipeline settings survive an older Kea's save.
// - M6: the Variants cap covers Generate; Generate's limit is shared by versions running at once; a live-priced job
//   (Hedra) is checked against every cap; a pipeline's daily spending limit stops paid steps.
// - L6: "Run this step" on a step inside a Loop runs it.
// - L7: two runs saved at once both stay in the runs history.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith, src } from './stubBundle.mjs';

globalThis.window = globalThis;
let P; // the pure engine, Generate and the price cards (one registry)
const gen = { calls: [], cost: {} };
let V; // versions.ts + format.ts with an in-memory disk
let RF; // runsFile.ts with a slow in-memory disk
const disk = new Map();

const FAKE_API = `
const files = globalThis.__disk;
const slow = () => new Promise((r) => setTimeout(r, 5 + Math.random() * 15));
export const api = {
  fileExists: async (p) => (await slow(), files.has(p)),
  readFile: async (p) => { await slow(); if (!files.has(p)) throw new Error('no file'); return { data: new TextEncoder().encode(files.get(p)) }; },
  writeFile: async (p, data) => { await slow(); files.set(p, new TextDecoder().decode(data)); return true; },
  pipelinesGen: (op, args) => globalThis.__gen(op, args)
};`;
const STUBS = {
  'src/lib/api': FAKE_API,
  'src/store': `export const editorRegistry = new Map(); export const useTabs = { getState: () => ({ tabs: [] }) }; export const toast = () => {}; export const ask = async () => null;`,
  'src/lib/editorTools': `export const runToolHeadless = async () => ({ ok: true, text: '' }); export const toolsFor = () => [];`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/core/settings': `export const setting = (k) => globalThis.__settings?.[k]; export const openSettings = () => {};`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`
};

before(async () => {
  globalThis.__disk = disk;
  globalThis.__gen = async (op, args) => {
    gen.calls.push([op, args]);
    if (op === 'submit') return { id: `j${gen.calls.length}`, reused: false, state: 'pending', providerJob: `p${gen.calls.length}`, ...(gen.cost[args.provider] != null ? { cost: gen.cost[args.provider] } : {}) };
    if (op === 'wait') {
      await new Promise((r) => setTimeout(r, 20));
      return { files: [{ path: `C:\\out\\f${gen.calls.length}.mp4` }], ...(gen.cost[args.provider] != null ? { cost: gen.cost[args.provider] } : {}) };
    }
    return true;
  };
  P = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}'; export * from '${src('packs/pipelines/lib/genSpecs.ts')}'; export * from '${src('src/core/connect/genPrices.ts')}'; import '${src('packs/pipelines/lib/nodes/generate.ts')}';`, STUBS);
  V = await bundleWith(`export * from '${src('packs/pipelines/lib/versions.ts')}'; export * from '${src('packs/pipelines/lib/format.ts')}';`, STUBS);
  P.registerSpec({ type: 'asrc', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('asrc', async () => [{ json: { n: 1 }, text: 'a cat in the rain' }], { dry: 'self' });
  P.registerSpec({ type: 'apaid', title: 'Paid', what: 'Spends.', icon: 'Play', category: 'ai', cost: 'ai', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'spend', type: 'number', label: 'spend', default: 0.5 }] });
  P.registerRun('apaid', async (ctx) => {
    ctx.spend(ctx.config.spend);
    return [{ json: { paid: ctx.config.spend } }];
  });
  P.registerSpec({ type: 'acount', title: 'Counter', what: 'Counts runs.', icon: 'Play', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('acount', async (ctx) => ((globalThis.__counted = (globalThis.__counted || 0) + 1), ctx.items.map((i) => ({ json: { ...i.json, counted: globalThis.__counted } }))), { dry: 'self' });
});

const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'T', nodes, edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const host = { tabId: 't', folder: 'C:\\out', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
const run = (flow, o = {}) => P.executeFlow({ flow, execId: `e${Math.random()}`, trigger: 'manual', host, stopped: () => false, sleep: async () => {}, ...o });

// ---------- M1 ----------
test('M1: a run started by a trigger that isn’t in the pipeline fails, saying why', async () => {
  const f = mk([node('s', 'asrc'), node('a', 'acount')], [['s', 'a']]);
  const r = await run(f, { start: { node: 'ghost', items: [{ json: {} }] } });
  assert.equal(r.status, 'failed', 'not “done” having done nothing');
  assert.match(r.error || '', /isn’t in the version of this pipeline that runs/);
  assert.match(P.startProblem(f, 'ghost'), /Publish the pipeline again/);
  assert.equal(P.startProblem(f, 's'), '');
});

// ---------- L6 ----------
test('L6: “Run this step” on a step inside a Loop runs it', async () => {
  const f = mk([node('s', 'asrc'), node('loop', 'loop', { batchSize: 1 }), node('inside', 'acount'), node('after', 'acount')], [['s', 'loop'], ['loop', 'inside', 'loop'], ['loop', 'after', 'done']]);
  globalThis.__counted = 0;
  const first = await run(f);
  assert.equal(first.status, 'done');
  assert.equal(first.nodes.inside.status, 'done');
  const before = globalThis.__counted;
  const only = P.partialSet(f, { nodes: first.nodes }, 'inside');
  const start = Object.fromEntries(f.nodes.map((n) => [n.id, only.has(n.id) ? { status: 'waiting', items: [] } : { ...first.nodes[n.id] }]));
  const again = await run(f, { nodes: start, only });
  assert.equal(again.nodes.inside.status, 'done', `the step ran (${again.nodes.inside.status}: ${again.nodes.inside.note || again.nodes.inside.error || ''})`);
  assert.ok(globalThis.__counted > before, 'it really ran again');
});

// ---------- M6 ----------
const genFlow = (config) => mk([node('s', 'asrc'), node('g', 'gen-video', { provider: 'runway', prompt: 'a cat in the rain', seconds: 10, model: 'gen4.5', connection: 'Runway key', ...config })], [['s', 'g']]);
const priceOf = () => P.priceJob('video', 'runway', { seconds: 10, model: 'gen4.5' }).dollars;
const submits = () => gen.calls.filter(([op]) => op === 'submit');

test('M6: the Variants cap covers a Generate step (3 versions at once can’t spend past it)', async () => {
  const price = priceOf();
  assert.ok(price > 0);
  gen.calls.length = 0;
  const r = await run(genFlow({ maxSpend: price * 10, variants: { count: 3, parallel: 3, vary: ['prompt'], rows: [{ label: 'A', set: {} }, { label: 'B', set: {} }, { label: 'C', set: {} }], cap: price * 1.5 } }));
  assert.equal(submits().length, 1, `only one job fits under the versions’ cap (${submits().length} were sent; status ${r.status})`);
});

test('M6: Generate’s spending limit is shared by versions running at once', async () => {
  const price = priceOf();
  gen.calls.length = 0;
  await run(genFlow({ maxSpend: price * 1.5, variants: { count: 3, parallel: 3, vary: ['prompt'], rows: [{ label: 'A', set: {} }, { label: 'B', set: {} }, { label: 'C', set: {} }], cap: 0 } }));
  assert.equal(submits().length, 1, `one job fits under the step’s $${(price * 1.5).toFixed(2)} limit (${submits().length} were sent)`);
});

test('M6: a live-priced job (Hedra) is checked against the versions’ cap even with no step limit', async () => {
  gen.calls.length = 0;
  gen.cost.hedra = 0.5;
  const f = mk([node('s', 'asrc'), node('g', 'gen-avatar', { provider: 'hedra', script: 'Hello there', consent: true, connection: 'Hedra key', maxSpend: 0, variants: { count: 2, parallel: 2, vary: ['script'], rows: [{ label: 'A', set: {} }, { label: 'B', set: {} }], cap: 2 } })], [['s', 'g']]);
  await run(f);
  const caps = submits().map(([, a]) => a.params.capLeft);
  assert.ok(caps.length >= 1, 'a job was sent');
  assert.ok(caps.every((c) => typeof c === 'number' && c <= 2 + 1e-9), `each job was told what it may still spend (${JSON.stringify(caps)})`);
  assert.ok(caps.length < 2 || caps[1] <= 2 - 0.5 + 1e-9, 'the second knows the first one’s price');
  delete gen.cost.hedra;
});

test('M6: a pipeline’s daily spending limit stops paid steps', async () => {
  const f = mk([node('s', 'asrc'), node('p', 'apaid', { spend: 0.5 })], [['s', 'p']]);
  let spent = 1;
  const budget = { limit: 1, left: () => 1 - spent, add: (d) => (spent += d) };
  const r = await run(f, { budget });
  assert.equal(r.nodes.p.status, 'failed', `the paid step was stopped (${r.nodes.p.status})`);
  assert.match(r.nodes.p.error || '', /daily spending limit/);
  spent = 0;
  const ok = await run(f, { budget });
  assert.equal(ok.nodes.p.status, 'done');
  assert.equal(spent, 0.5, 'what it spent is counted toward the day');
});

test('M6: the daily limit is a pipeline setting with a default, kept by the file format', () => {
  assert.equal(typeof P.DAILY_SPEND_DEFAULT, 'number');
  assert.ok(P.DAILY_SPEND_DEFAULT > 0);
  const f = P.upgradeFlow({ v: 1, name: 'x', nodes: [], edges: [], settings: { folder: 'C:\\a', dailySpend: 25, fromNewerKea: 'keep me' } });
  assert.equal(f.settings.dailySpend, 25);
  assert.equal(f.settings.fromNewerKea, 'keep me', 'a newer Kea’s settings survive (audit M2, related)');
});

// ---------- M2 ----------
const flowText = (name, v = 1) => ({ v, name, nodes: [], edges: [] });
test('M2: a damaged .keaversions is kept (with a backup) and never overwritten', async () => {
  const p = 'C:\\p\\Ads.keaflow';
  const side = 'C:\\p\\Ads.keaversions';
  const damaged = '{"v":1,"published":{"id":"p1","at":1,"label":"Published","flow":{"v":1,"name":"Ads","nodes":[],"edges":[]}},"history":[{"id":"v1"'; // torn write
  disk.set(side, damaged);
  const e = await V.rememberVersion(p, flowText('Ads')).then(() => null, (x) => x);
  assert.ok(e instanceof Error, 'saving a version is refused');
  assert.match(e.message, /version history/);
  assert.equal(disk.get(side), damaged, 'the file is untouched');
  assert.ok([...disk.keys()].some((k) => /Ads\.keaversions.*\.bak$|Ads\.keaversions\.bak/.test(k)), 'and backed up');
  await assert.rejects(V.publish(p, flowText('Ads')), /version history/);
  assert.equal(disk.get(side), damaged);
});

test('M2: a .keaversions from a newer Kea is never overwritten by an older one', async () => {
  const p = 'C:\\p\\New.keaflow';
  const side = 'C:\\p\\New.keaversions';
  const newer = JSON.stringify({ v: 1, published: { id: 'p2', at: 2, label: 'Published', flow: flowText('New', 2) }, history: [{ id: 'p2', at: 2, label: 'Published', flow: flowText('New', 2) }, { id: 'v1', at: 1, label: 'Saved', flow: flowText('New') }] });
  disk.set(side, newer);
  const e = await V.rememberVersion(p, flowText('New')).then(() => null, (x) => x);
  assert.ok(e instanceof Error, 'refused');
  assert.match(e.message, /newer Kea/);
  assert.equal(disk.get(side), newer, 'the newer Kea’s published version and history are still there');
  assert.ok(V.parseVersions(newer).problem, 'reading it says what is wrong');
});

test('M2: a readable .keaversions is still saved to as before', async () => {
  const p = 'C:\\p\\Ok.keaflow';
  disk.delete('C:\\p\\Ok.keaversions');
  const v = await V.rememberVersion(p, flowText('Ok'));
  assert.equal(v.history.length, 1);
  const v2 = await V.publish(p, { ...flowText('Ok'), nodes: [] });
  assert.ok(v2.published);
  assert.equal(V.parseVersions(disk.get('C:\\p\\Ok.keaversions')).problem, undefined);
});

// ---------- L7 ----------
test('L7: two runs saved at the same moment both stay in the runs history', async () => {
  RF = RF || (await bundleWith(`export * from '${src('packs/pipelines/lib/runsFile.ts')}'; export * from '${src('packs/pipelines/lib/format.ts')}';`, STUBS));
  const p = 'C:\\p\\Runs.keaflow';
  disk.delete('C:\\p\\Runs.kearuns');
  const exec = (id) => ({ id, trigger: 'manual', status: 'done', startedAt: 1, endedAt: 2, nodes: {} });
  await Promise.all([RF.rememberRun(p, exec('tab-run'), 20), RF.rememberRun(p, exec('trigger-run'), 20), RF.rememberRun(p, exec('third'), 20)]);
  const kept = RF.parseRuns(disk.get('C:\\p\\Runs.kearuns')).map((e) => e.id).sort();
  assert.deepEqual(kept, ['tab-run', 'third', 'trigger-run']);
});
