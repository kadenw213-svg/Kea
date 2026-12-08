// Pipelines as functions and usage tracking (Kea 0.143): src/lib/pipelines/nodes/subflow.ts (the values a pipeline
// takes, "Give back", keeping the item's values), engine.ts runSub (the depth limit, calling itself, the nested record
// of each call, spending rolled up to the calling step) and usage.ts (a run's total, the ledger and its summaries).
//   node --test test/pipelines/functions.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-pipelines-fn-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/lib/pipelines/pure.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
  P.registerSpec({ type: 'src_fn', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
  P.registerRun('src_fn', async (ctx) => (ctx.node.config.rows.list || []).map((json) => ({ json })), { dry: 'self' });
  // A pretend AI step that spends 2 cents and 1,000 tokens each time.
  P.registerSpec({ type: 'ai_fn', title: 'AI fn', what: 'Pretend AI.', icon: 'Sparkles', category: 'ai', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [], cost: 'ai' });
  P.registerRun('ai_fn', async (ctx) => {
    ctx.spend(0.02);
    ctx.track({ tokens: 1000 });
    return ctx.items.map((i) => ({ json: { ...i.json, summary: `about ${i.json.subject}` }, text: `Summary of ${i.json.subject}` }));
  });
  // A pretend outside call (an API).
  P.registerSpec({ type: 'api_fn', title: 'Call the test API', what: 'Calls.', icon: 'Globe', category: 'web', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'each', type: 'toggle', label: 'Each', default: true }], each: { key: 'each', iterate: true }, cost: 'outside' });
  P.registerRun('api_fn', async (ctx) => ctx.items, { dry: 'self' });
});

const node = (id, type, config = {}, x = 0, y = 0) => ({ id, type, title: id, x, y, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges, name = 'T') => ({ v: 1, name, nodes, edges: edges.map(([from, to, fromPort, toPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}) })) });
const host = { tabId: 't', folder: 'C:\\tmp', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
const src = (id, rows) => node(id, 'src_fn', { rows: { list: rows } });
const run = (flow, opts = {}) => P.executeFlow({ flow, execId: 'e1', trigger: 'manual', host, stopped: () => false, sleep: async () => {}, ...opts });

/** A pipeline that summarizes an email: takes Subject (needed) and From, gives back summary and who. */
const summarizer = () =>
  mk(
    [
      node('in', 'flowInput', { inputs: [{ name: 'subject', what: 'the subject', required: true }, { name: 'from', what: 'who sent it', required: false }] }),
      node('ai', 'ai_fn'),
      node('ret', 'flowReturn', { values: [{ name: 'summary', value: '{{ $json.summary }}' }, { name: 'who', value: '{{ $json.from }}' }] })
    ],
    [['in', 'ai'], ['ai', 'ret']],
    'Summarize email'
  );

test('a called pipeline’s inputs and named return values work like a function', async () => {
  const child = summarizer();
  assert.deepEqual(P.paramsOf(child).map((p) => [p.name, p.required]), [['subject', true], ['from', false]]);
  assert.deepEqual(P.returnsOf(child), ['summary', 'who']);
  const parent = mk([src('s', [{ subject: 'Quiz moved', from: 'Prof. Lee', extra: 1 }]), node('call', 'subflow', { file: 'C:\\p\\Summarize email.keaflow', each: true })], [['s', 'call']]);
  const r = await run(parent, { loadFlow: async () => child });
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.call));
  // Only the named values come back (with the text), not the child's working values.
  assert.deepEqual(r.nodes.call.items.map((i) => i.json), [{ summary: 'about Quiz moved', who: 'Prof. Lee' }]);
  assert.equal(r.nodes.call.items[0].text, 'Summary of Quiz moved');
  // "Keep each item's own values too": what comes back is added to the item sent.
  const keep = await run({ ...parent, nodes: parent.nodes.map((n) => (n.id === 'call' ? { ...n, config: { ...n.config, keep: true } } : n)) }, { loadFlow: async () => child });
  assert.deepEqual(keep.nodes.call.items[0].json, { subject: 'Quiz moved', from: 'Prof. Lee', extra: 1, summary: 'about Quiz moved', who: 'Prof. Lee' });
});

test('values set on the calling step map onto the inputs; a needed one left empty fails in plain words', async () => {
  const child = summarizer();
  const parent = mk([src('s', [{ title: 'Lab report due', sender: 'TA' }]), node('call', 'subflow', { file: 'Summarize email', each: true, values: { subject: '{{ $json.title }}', from: '{{ $json.sender }}' } })], [['s', 'call']]);
  const r = await run(parent, { loadFlow: async () => child });
  assert.equal(r.status, 'done');
  assert.deepEqual(r.nodes.call.items[0].json, { summary: 'about Lab report due', who: 'TA' });
  const empty = mk([src('s', [{ title: '' }]), node('call', 'subflow', { file: 'Summarize email', values: { subject: '{{ $json.title }}' } })], [['s', 'call']]);
  const bad = await run(empty, { loadFlow: async () => child });
  assert.equal(bad.status, 'failed');
  assert.match(bad.nodes.call.error, /“Summarize email” needs “subject”\. Fill it in on the step that calls it\./);
});

test('a pipeline with no Give back step gives back what its last steps gave; a branch whose Give back didn’t run gives nothing', async () => {
  const plain = mk([node('in', 'flowInput'), node('set', 'set', { fields: [{ name: 'done', value: 'yes', type: 'text' }] })], [['in', 'set']]);
  const r = await run(mk([src('s', [{ a: 1 }]), node('call', 'subflow', { file: 'x' })], [['s', 'call']]), { loadFlow: async () => plain });
  assert.deepEqual(r.nodes.call.items.map((i) => i.json), [{ a: 1, done: 'yes' }]);
  const branchy = mk(
    [node('in', 'flowInput'), node('if', 'if', { conditions: [{ field: 'a', op: 'equals', value: '2' }] }), node('ret', 'flowReturn', { values: [{ name: 'ok', value: 'two' }] }), node('other', 'set', { fields: [{ name: 'x', value: '1', type: 'text' }] })],
    [['in', 'if'], ['if', 'ret', 'true'], ['if', 'other', 'false']]
  );
  const r2 = await run(mk([src('s', [{ a: 1 }]), node('call', 'subflow', { file: 'x' })], [['s', 'call']]), { loadFlow: async () => branchy });
  assert.equal(r2.status, 'done');
  assert.deepEqual(r2.nodes.call.items, [], 'its Give back step wasn’t reached, so nothing comes back');
  const r3 = await run(mk([src('s', [{ a: 2 }]), node('call', 'subflow', { file: 'x' })], [['s', 'call']]), { loadFlow: async () => branchy });
  assert.deepEqual(r3.nodes.call.items.map((i) => i.json), [{ ok: 'two' }]);
});

test('calls stop at the depth limit and a pipeline calling itself (through another) is refused', async () => {
  // A → B → A: refused at the second A.
  const files = {
    'a.keaflow': mk([node('in', 'flowInput'), node('call', 'subflow', { file: 'b.keaflow' })], [['in', 'call']], 'A'),
    'b.keaflow': mk([node('in', 'flowInput'), node('call', 'subflow', { file: 'a.keaflow' })], [['in', 'call']], 'B')
  };
  const r = await run(mk([src('s', [{}]), node('call', 'subflow', { file: 'a.keaflow' })], [['s', 'call']]), { loadFlow: async (p) => files[p] });
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.call.error, /“A” stopped: its step “call” failed \(“B” stopped: its step “call” failed \(This pipeline calls itself \(or a pipeline that calls it\), which would never end\)\)\.$/);
  // A chain of different pipelines deeper than the limit: refused with the limit in the error.
  const chain = {};
  for (let i = 0; i < 8; i++) chain[`p${i}.keaflow`] = mk([node('in', 'flowInput'), node('call', 'subflow', { file: `p${i + 1}.keaflow` })], [['in', 'call']], `P${i}`);
  chain['p8.keaflow'] = mk([node('in', 'flowInput')], [], 'P8');
  const deep = await run(mk([src('s', [{}]), node('call', 'subflow', { file: 'p0.keaflow' })], [['s', 'call']]), { loadFlow: async (p) => chain[p] });
  assert.equal(deep.status, 'failed');
  assert.match(deep.nodes.call.error, /more than 5 deep/);
  // The limit can be set (maxDepth): with 10 the same chain runs.
  const ok = await run(mk([src('s', [{}]), node('call', 'subflow', { file: 'p0.keaflow' })], [['s', 'call']]), { loadFlow: async (p) => chain[p], maxDepth: 10 });
  assert.equal(ok.status, 'done');
});

test('each call is kept on the calling step, nested, with what it spent rolled up into the caller and the run', async () => {
  const child = summarizer();
  const parent = mk(
    [src('s', [{ subject: 'One', from: 'a' }, { subject: 'Two', from: 'b' }]), node('call', 'subflow', { file: 'C:\\p\\Summarize email.keaflow', each: true }), node('ai2', 'ai_fn'), node('api', 'api_fn')],
    [['s', 'call'], ['call', 'ai2'], ['ai2', 'api']]
  );
  const spent = [];
  const r = await run(parent, { loadFlow: async () => child, budget: { limit: 10, left: () => 10, add: (d) => spent.push(d) } });
  assert.equal(r.status, 'done');
  const calls = r.nodes.call.calls;
  assert.equal(calls.length, 2, 'one call per item');
  assert.equal(calls[0].name, 'Summarize email');
  assert.equal(calls[0].status, 'done');
  assert.deepEqual(calls[0].steps.map((s) => [s.title, s.status]), [['in', 'done'], ['ai', 'done'], ['ret', 'done']]);
  assert.equal(calls[0].steps[1].cost, 0.02);
  // Rolled up: the calling step holds both calls' spending.
  assert.equal(r.nodes.call.usage.cost, 0.04);
  assert.equal(r.nodes.call.usage.tokens, 2000);
  assert.equal(r.nodes.call.usage.ai, 2);
  assert.deepEqual(Object.keys(r.nodes.call.usage.by), ['AI']);
  // The run: the calls, its own AI step and the outside call, by service.
  const u = P.runUsage(r);
  assert.equal(u.cost, 0.06);
  assert.equal(u.tokens, 3000);
  assert.equal(u.ai, 3);
  assert.equal(u.api, 2, 'the outside step ran once for each of its 2 items');
  assert.deepEqual(u.by['Call the test API'], { cost: 0, tokens: 0, ai: 0, api: 2 });
  assert.equal(P.usageWords(u), '$0.06 · 3 AI requests · 3,000 tokens · 2 outside calls');
  // The daily spending limit still saw every cent, the called pipeline's included.
  assert.equal(Math.round(spent.reduce((a, b) => a + b, 0) * 100) / 100, 0.06);
  // Saved in the runs file and read back: the usage and the nested calls are kept.
  const back = P.parseRuns(P.serializeRuns([{ id: 'r1', trigger: 'manual', status: 'done', startedAt: 1, nodes: r.nodes }]))[0];
  assert.deepEqual(back.nodes.call.usage, r.nodes.call.usage);
  assert.equal(back.nodes.call.calls.length, 2);
  assert.deepEqual(back.nodes.call.calls[0].steps.map((s) => s.title), ['in', 'ai', 'ret']);
  assert.equal(P.runUsage(back).cost, 0.06);
  // A test run's outside steps send nothing, so they aren't counted.
  const dry = await run(parent, { loadFlow: async () => child, dry: true });
  assert.equal(P.runUsage(dry).api, 0);
});

test('a failed call is still kept, with the step that failed', async () => {
  const broken = mk([node('in', 'flowInput'), node('stop', 'stop', { message: 'No grades yet' })], [['in', 'stop']], 'Broken');
  const r = await run(mk([src('s', [{}]), node('call', 'subflow', { file: 'b' })], [['s', 'call']]), { loadFlow: async () => broken });
  assert.equal(r.status, 'failed');
  assert.equal(r.nodes.call.calls.length, 1);
  assert.equal(r.nodes.call.calls[0].status, 'failed');
  assert.match(r.nodes.call.calls[0].error, /^stop: /);
});

test('the usage ledger keeps one row per pipeline per day and sums by pipeline, day, month and service', () => {
  const u = (cost, by = 'AI', extra = {}) => P.addUsage(undefined, { cost, ai: 1, ...extra }, by);
  const now = new Date(2026, 11, 8, 12).getTime();
  const at = (d) => new Date(2026, 11, d, 9).getTime();
  let rows = [];
  rows = P.addToLedger(rows, { path: 'C:\\P\\Email.keaflow', name: 'Email', status: 'done', at: at(8), usage: u(0.02) }, now);
  rows = P.addToLedger(rows, { path: 'c:\\p\\email.keaflow', name: 'Email', status: 'failed', at: at(8), usage: u(0.03) }, now);
  rows = P.addToLedger(rows, { path: 'C:\\P\\Ads.keaflow', name: 'Ads', status: 'done', at: at(7), usage: u(0.5, 'Make a picture (openai)', { ai: 0, api: 3 }) }, now);
  rows = P.addToLedger(rows, { path: 'C:\\P\\Ads.keaflow', name: 'Ads', status: 'done', at: new Date(2026, 10, 30, 9).getTime(), usage: u(0.1) }, now);
  // A test run that spent nothing isn't counted; a very old row is dropped.
  rows = P.addToLedger(rows, { path: 'C:\\P\\Ads.keaflow', name: 'Ads', status: 'done', at: at(8), usage: P.emptyUsage(), dry: true }, now);
  rows = [{ ...rows[0], day: '2025-01-01' }, ...rows];
  rows = P.addToLedger(rows, { path: 'C:\\P\\Email.keaflow', name: 'Email', status: 'done', at: at(8), usage: P.emptyUsage() }, now);
  assert.equal(rows.length, 3, 'Email today, Ads on the 7th, Ads in November');
  const email = rows.find((r) => r.key === 'c:\\p\\email.keaflow');
  assert.equal(email.runs, 3);
  assert.equal(email.failed, 1);
  assert.equal(email.cost, 0.05);
  const s = P.summarizeLedger(rows, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(s.total.runs, 4);
  assert.equal(s.total.cost, 0.55);
  assert.deepEqual(s.byPipeline.map((p) => [p.name, p.cost]), [['Ads', 0.5], ['Email', 0.05]]);
  assert.deepEqual(s.byDay.map((d) => d.day), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(s.byService.map((x) => [x.service, x.cost, x.api]), [['Make a picture (openai)', 0.5, 3], ['AI', 0.05, 0]]);
  const all = P.summarizeLedger(rows);
  assert.deepEqual(all.byMonth.map((m) => [m.month, m.cost]), [['2026-11', 0.1], ['2026-12', 0.55]]);
  assert.equal(P.summarizeLedger(rows, { key: 'C:\\P\\Ads.keaflow' }).total.runs, 2);
});
