// Pipelines phase 2 (src/lib/pipelines/engine.ts, conditions.ts, core/connect/sandbox.ts, nodes/flow|data|code|subflow.ts): port
// routing, If / Route by / Filter / Merge / Loop / Wait / Stop, the data steps, the Code sandbox (it can't reach
// require, process or window, and the time limit works), expressions, pins, partial and test runs, sub-pipelines,
// copy/paste, versions and the usage estimate.
//   node --test test/pipelines/
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-pipelines-pure-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/lib/pipelines/pure.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
  // The Code step's sandbox, run the same way in Node's worker threads (which do have require and process).
  P.setSandboxHost(
    (src, message, ms, onStop) =>
      new Promise((resolve, reject) => {
        const w = new Worker(src, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 64 } });
        let done = false;
        const end = (fn) => {
          if (done) return;
          done = true;
          clearTimeout(t);
          w.terminate();
          fn();
        };
        const t = setTimeout(() => end(() => reject(new Error(`The code took longer than ${Math.round(ms / 1000)} s, so it was stopped.`))), ms);
        onStop(() => end(() => reject(new Error('Stopped.'))));
        w.on('message', (m) => end(() => resolve(String(m))));
        w.on('error', (e) => end(() => reject(e)));
        w.postMessage(message);
      }),
    P.NODE_PRELUDE
  );
  registerTestSteps();
});

const node = (id, type, config = {}, x = 0, y = 0) => ({ id, type, title: id, x, y, config: { ...P.defaultConfig(type), ...config } });
const mk = (nodes, edges) => ({ v: 1, name: 'T', nodes, edges: edges.map(([from, to, fromPort, toPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}) })) });
const items = (...rows) => rows.map((json) => ({ json }));
const host = { tabId: 't', folder: 'C:\\tmp', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
// A test-only source step: gives the items in its config.
const registerTestSteps = () => {
  P.registerSpec({ type: 'src_test', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
  P.registerRun('src_test', async (ctx) => (ctx.node.config.rows.list || []).map((json) => ({ json })), { dry: 'self' });
  P.registerSpec({ type: 'ai_test', title: 'AI test', what: 'Pretend AI.', icon: 'Sparkles', category: 'ai', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'each', type: 'toggle', label: 'Each', default: false }], each: { key: 'each', iterate: true }, cost: 'ai' });
  P.registerRun('ai_test', async (ctx) => {
    calls.ai++;
    return ctx.items.map((i) => ({ json: { ...i.json, ai: true } }));
  });
  P.registerSpec({ type: 'slow_test', title: 'Slow', what: 'Never ends.', icon: 'Clock', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('slow_test', (ctx) => new Promise((_r, rej) => ctx.onStop(() => rej(new Error('cancelled')))), { dry: 'self' });
  P.registerSpec({ type: 'flaky_test', title: 'Flaky', what: 'Fails once.', icon: 'Clock', category: 'data', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('flaky_test', async (ctx) => {
    if (++calls.flaky < 2) throw new Error('flaked');
    return ctx.items;
  }, { dry: 'self' });
  P.registerSpec({ type: 'send_test', title: 'Send email', what: 'Sends.', icon: 'Send', category: 'output', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [], cost: 'outside' });
  P.registerRun('send_test', async (ctx) => {
    calls.sent++;
    return ctx.items;
  });
};
const calls = { ai: 0, flaky: 0, sent: 0 };
const src = (id, rows, x = 0) => node(id, 'src_test', { rows: { list: rows } }, x);
const run = (flow, opts = {}) => P.executeFlow({ flow, execId: 'e1', trigger: 'manual', host, stopped: () => false, sleep: async () => {}, ...opts });
const out = (r, id) => r.nodes[id].items.map((i) => i.json);

// ---------- Port routing and branches ----------
test('If sends each item down Yes or No; only the branch that got items runs; Merge brings them back', async () => {
  const f = mk(
    [src('s', [{ n: 1, kind: 'paid' }, { n: 2, kind: 'free' }, { n: 3, kind: 'PAID' }]), node('if', 'if', { conditions: [{ field: 'kind', op: 'equals', value: 'paid' }] }, 200), node('yes', 'set', { fields: [{ name: 'tag', value: 'vip', type: 'text' }] }, 400), node('no', 'set', { fields: [{ name: 'tag', value: 'basic', type: 'text' }] }, 400, 200), node('m', 'merge', { mode: 'append' }, 600)],
    [['s', 'if'], ['if', 'yes', 'true'], ['if', 'no', 'false'], ['yes', 'm', 'out', 'in1'], ['no', 'm', 'out', 'in2']]
  );
  assert.deepEqual(P.blocking(P.validate(f)), []);
  const r = await run(f);
  assert.equal(r.status, 'done');
  assert.deepEqual(r.nodes.if.ports.true.map((i) => i.json.n), [1, 3], 'text checks ignore case');
  assert.deepEqual(out(r, 'yes').map((j) => j.tag), ['vip', 'vip']);
  assert.deepEqual(out(r, 'no'), [{ n: 2, kind: 'free', tag: 'basic' }]);
  assert.deepEqual(out(r, 'm').map((j) => j.n), [1, 3, 2]);
  // Nothing on one branch: it's skipped (not failed), and the steps after it still run.
  const r2 = await run({ ...f, nodes: f.nodes.map((n) => (n.id === 's' ? src('s', [{ n: 9, kind: 'paid' }]) : n)) });
  assert.equal(r2.status, 'done');
  assert.equal(r2.nodes.no.status, 'skipped');
  assert.equal(r2.nodes.no.empty, true);
  assert.match(r2.nodes.no.note, /Nothing came down this branch/);
  assert.deepEqual(out(r2, 'm').map((j) => j.n), [9]);
});

test('a link only carries the items of the output it leaves from', async () => {
  const f = mk([src('s', [{ v: 1 }, { v: 5 }]), node('f', 'filter', { conditions: [{ field: 'v', op: 'gt', value: '2' }] }), node('kept', 'limit', { count: 9 }), node('left', 'limit', { count: 9 })], [['s', 'f'], ['f', 'kept'], ['f', 'left', 'discarded']]);
  const r = await run(f);
  assert.deepEqual(out(r, 'kept'), [{ v: 5 }]);
  assert.deepEqual(out(r, 'left'), [{ v: 1 }]);
  assert.equal(r.nodes.f.inCount, 2);
});

test('Route by: one output per rule, a fallback, first match or every match', async () => {
  const its = items({ t: 'refund please' }, { t: 'urgent: refund' }, { t: 'hello' });
  const c = { rules: [{ name: 'Urgent', field: 't', op: 'contains', value: 'urgent' }, { name: 'Refund', field: 't', op: 'contains', value: 'refund' }], fallback: true };
  const r = P.routeItems(its, c);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.map((i) => i.json.t)])), { r1: ['urgent: refund'], r2: ['refund please'], other: ['hello'] });
  const all = P.routeItems(its, { ...c, all: true, fallback: false });
  assert.deepEqual(all.r2.map((i) => i.json.t), ['refund please', 'urgent: refund']);
  assert.equal(all.other, undefined);
  assert.deepEqual(P.portsOf('switch', c).outputs.map((p) => p.label), ['Urgent', 'Refund', 'Other']);
  const f = mk([src('s', [{ t: 'x' }]), node('sw', 'switch', { rules: [{ field: 't', op: 'equals', value: 'x' }] }), node('a', 'limit')], [['s', 'sw'], ['sw', 'a', 'r2']]);
  assert.match(P.validate(f).map((p) => p.text).join(' '), /output it doesn’t have any more/);
});

test('conditions: numbers, dates, emptiness, patterns, any/all and {{ }} values', () => {
  assert.equal(P.check('10', 'gt', '9'), true, 'numbers compare as numbers');
  assert.equal(P.check('1,200', 'gte', 1200), true);
  assert.equal(P.check('2026-12-01', 'before', '2026-12-04'), true);
  assert.equal(P.check('', 'empty'), true);
  assert.equal(P.check([], 'notEmpty'), false);
  assert.equal(P.check('yes', 'isTrue'), true);
  assert.equal(P.check('Order #123', 'matches', '#\\d+'), true);
  assert.equal(P.check(['a', 'B'], 'contains', 'b'), true);
  const it = { json: { a: { b: 3 }, name: 'Ann' }, text: 'hello world' };
  assert.equal(P.itemMatches(it, [{ field: 'a.b', op: 'equals', value: '3' }, { field: 'text', op: 'contains', value: 'nope' }], 'any'), true);
  assert.equal(P.itemMatches(it, [{ field: 'a.b', op: 'equals', value: '3' }, { field: 'text', op: 'contains', value: 'nope' }], 'all'), false);
  assert.equal(P.itemMatches(it, [{ field: 'name', op: 'equals', value: '{{ $node["s"].json.who }}' }], 'all', { items: [], outputs: { s: [{ json: { who: 'ann' } }] }, titles: {} }), true);
  assert.equal(P.describeConditions([{ field: 'kind', op: 'notEmpty' }], 'all'), 'kind is not empty');
});

// ---------- Merge ----------
test('Merge: append, by position, by matching field (only matches, all of input 1, everything), wait', () => {
  const a = items({ email: 'a@x', n: 1 }, { email: 'b@x', n: 2 });
  const b = items({ email: 'B@X', paid: true }, { email: 'c@x', paid: false });
  assert.deepEqual(P.mergeItems([a, b], { mode: 'append' }).length, 4);
  assert.deepEqual(P.mergeItems([a, b], { mode: 'position' }).map((i) => i.json), [{ email: 'B@X', n: 1, paid: true }, { email: 'c@x', n: 2, paid: false }]);
  assert.deepEqual(P.mergeItems([a, b], { mode: 'position', clash: 'input1' })[0].json.email, 'a@x', 'a clash can keep input 1');
  assert.deepEqual(P.mergeItems([a, b], { mode: 'field', field: 'email', keep: 'matches' }).map((i) => i.json.n), [2]);
  assert.deepEqual(P.mergeItems([a, b], { mode: 'field', field: 'email', keep: 'input1' }).map((i) => i.json.n), [1, 2]);
  assert.equal(P.mergeItems([a, b], { mode: 'field', field: 'email', keep: 'all' }).length, 3);
  assert.deepEqual(P.mergeItems([a, b], { mode: 'wait' }), a);
  const t = P.combineItems({ json: {}, text: 'one', files: ['a'] }, { json: {}, text: 'two', files: ['b'] });
  assert.deepEqual([t.text, t.files], ['one\n\ntwo', ['a', 'b']]);
  assert.deepEqual(P.portsOf('merge', { inputs: 3 }).inputs.map((p) => p.id), ['in1', 'in2', 'in3']);
});

// ---------- Loop ----------
test('Loop over items: the steps after “Each batch” run once per batch; “Done” gets what they made', async () => {
  const f = mk(
    [src('s', [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }]), node('loop', 'loop', { batchSize: 2 }), node('agg', 'aggregate', { fields: 'n' }), node('after', 'limit', { count: 99 })],
    [['s', 'loop'], ['loop', 'agg', 'loop'], ['loop', 'after', 'done']]
  );
  assert.deepEqual(P.blocking(P.validate(f)), []);
  const r = await run(f);
  assert.equal(r.status, 'done');
  assert.deepEqual(out(r, 'after').map((j) => j.n), [[1, 2], [3, 4], [5]], 'three batches, each aggregated on its own');
  assert.match(r.nodes.agg.note, /Ran 3 times/);
  assert.deepEqual(r.nodes.loop.ports.done.length, 3);
  // A step can't be both inside the loop and after it.
  const bad = mk([src('s', []), node('loop', 'loop'), node('x', 'limit')], [['s', 'loop'], ['loop', 'x', 'loop'], ['loop', 'x', 'done']]);
  assert.match(P.validate(bad).map((p) => p.text).join(' '), /both inside/);
  assert.deepEqual(P.batchesOf([1, 2, 3], 2), [[1, 2], [3]]);
});

// ---------- Wait, Stop, timeouts, retries ----------
test('Wait: for a while or until a date; a test run doesn’t wait', async () => {
  assert.equal(P.waitMs({ mode: 'for', amount: 2, unit: 'minutes' }), 120000);
  assert.equal(P.waitMs({ mode: 'until', until: '2026-12-04 10:00' }, Date.parse('2026-12-04T09:00')), 3600000);
  assert.equal(P.waitMs({ mode: 'until', until: '2020-01-01' }), 0, 'a time already past');
  assert.throws(() => P.waitMs({ mode: 'until', until: 'soon' }), /isn’t a date and time/);
  let slept = 0;
  const f = mk([src('s', [{ a: 1 }]), node('w', 'wait', { amount: 3, unit: 'seconds' })], [['s', 'w']]);
  const r = await run(f, { sleep: async (ms) => void (slept += ms) });
  assert.equal(slept, 3000);
  assert.deepEqual(out(r, 'w'), [{ a: 1 }]);
  slept = 0;
  await run(f, { sleep: async (ms) => void (slept += ms), dry: true });
  assert.equal(slept, 0);
});

test('Stop and error fails the run at once, even when set to carry on', async () => {
  const f = mk([src('s', [{ a: 1 }]), node('stop', 'stop', { message: 'Bad row {{ $json.a }}', onError: 'continue', retries: 3 }), node('after', 'limit')], [['s', 'stop'], ['stop', 'after']]);
  const r = await run(f);
  assert.equal(r.status, 'failed');
  assert.equal(r.nodes.stop.error, 'Bad row 1');
  assert.equal(r.nodes.stop.attempts, 1, 'no retries');
  assert.equal(r.nodes.after.status, 'skipped');
});

test('a step’s time limit stops it; retries try again', async () => {
  const f = mk([src('s', [{ a: 1 }]), node('slow', 'slow_test', { timeout: 0.05 })], [['s', 'slow']]);
  const t0 = Date.now();
  const r = await run(f);
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.slow.error, /longer than its time limit/);
  // (The step never ends by itself, so "failed, longer than its time limit" is the proof; the clock is only a loose
  // guard: three times the limit plus 5 s, so a loaded test run can't fail it.)
  assert.ok(Date.now() - t0 < 50 * 3 + 5000);
  calls.flaky = 0;
  const r2 = await run(mk([src('s', [{ a: 1 }]), node('fl', 'flaky_test', { retries: 1 })], [['s', 'fl']]));
  assert.equal(r2.status, 'done');
  assert.equal(r2.nodes.fl.attempts, 2);
});

// ---------- For each, or once with all ----------
test('“For each item” runs a step once per item with {{ }} filled in for that item; off, once with all', async () => {
  calls.ai = 0;
  const f = mk([src('s', [{ a: 1 }, { a: 2 }, { a: 3 }]), node('ai', 'ai_test', { each: true })], [['s', 'ai']]);
  const r = await run(f);
  assert.equal(calls.ai, 3);
  assert.equal(r.nodes.ai.items.length, 3);
  calls.ai = 0;
  await run({ ...f, nodes: f.nodes.map((n) => (n.id === 'ai' ? { ...n, config: { each: false } } : n)) });
  assert.equal(calls.ai, 1);
  assert.equal(P.runsEach('ai_test', { each: true }), true);
  assert.equal(P.runsEach('ai', { each: true }), true, 'the AI step shows its choice too');
});

// ---------- Data steps ----------
test('Set fields: add, nest, type, remove, keep only; values from {{ }} per item', () => {
  const its = [{ json: { first: 'Ann', last: 'Lee', junk: 1 } }, { json: { first: 'Bo', last: 'Ng', junk: 2 } }];
  const r = P.setFields(its, { fields: [{ name: 'full', value: '{{ $json.first }} {{ $json.last }}', type: 'text' }, { name: 'meta.n', value: '{{ $index }}', type: 'number' }, { name: 'ok', value: 'yes', type: 'boolean' }, { name: 'list', value: '[1,2]', type: 'json' }, { name: 'junk', type: 'remove' }] }, { expr: { items: [], outputs: {}, titles: {} } });
  assert.deepEqual(r[1].json, { first: 'Bo', last: 'Ng', full: 'Bo Ng', meta: { n: 1 }, ok: true, list: [1, 2] });
  assert.deepEqual(P.setFields(its, { keepOnly: true, fields: [{ name: 'f', value: 'x', type: 'text' }] })[0].json, { f: 'x' });
  assert.throws(() => P.setFields(its, { fields: [{ name: 'n', value: 'abc', type: 'number' }] }), /isn’t a number/);
});

test('Sort, Limit, Remove duplicates (in a run and across runs)', () => {
  const its = items({ n: '10', d: '2026-01-05', s: 'b' }, { n: 9, d: '2025-12-31', s: 'A' }, { n: 10, d: '2026-02-01', s: 'c' });
  assert.deepEqual(P.sortItems(its, { keys: [{ field: 'n', order: 'asc' }] }).map((i) => i.json.n), [9, '10', 10], 'numbers as numbers, ties keep their order');
  assert.deepEqual(P.sortItems(its, { keys: [{ field: 'd', order: 'desc' }] }).map((i) => i.json.d), ['2026-02-01', '2026-01-05', '2025-12-31']);
  assert.deepEqual(P.sortItems(its, { keys: [{ field: 's' }] }).map((i) => i.json.s), ['A', 'b', 'c']);
  assert.deepEqual(P.sortItems(its, { keys: [{ field: 'n', order: 'desc' }, { field: 's', order: 'desc' }] }).map((i) => i.json.s), ['c', 'b', 'A']);
  assert.deepEqual(P.limitItems(its, { count: 2 }).length, 2);
  assert.deepEqual(P.limitItems(its, { count: 1, from: 'last' })[0].json.s, 'c');
  const d = P.dedupeItems(items({ e: 'A@x' }, { e: 'a@x ' }, { e: 'b@x' }), { field: 'e' });
  assert.equal(d.items.length, 2);
  const again = P.dedupeItems(items({ e: 'b@x' }, { e: 'c@x' }), { field: 'e' }, d.seen);
  assert.deepEqual(again.items.map((i) => i.json.e), ['c@x'], 'across runs: what it saw before is dropped');
});

test('Split out, Aggregate and Summarize', () => {
  const one = [{ json: { order: 7, rows: [{ sku: 'a', qty: 2 }, { sku: 'b', qty: 1 }], tags: ['x', 'y'] }, files: ['C:\\1.mp4', 'C:\\2.mp4'] }];
  assert.deepEqual(P.splitOut(one, { field: 'rows' }).map((i) => i.json), [{ sku: 'a', qty: 2 }, { sku: 'b', qty: 1 }]);
  assert.deepEqual(P.splitOut(one, { field: 'tags', keep: true }).map((i) => i.json.tags), ['x', 'y']);
  assert.deepEqual(P.splitOut(one, { field: 'tags', name: 'tag' }).map((i) => i.json), [{ tag: 'x' }, { tag: 'y' }]);
  assert.deepEqual(P.splitOut(one, { field: 'files' }).map((i) => i.files[0]), ['C:\\1.mp4', 'C:\\2.mp4']);
  assert.deepEqual(P.splitOut([{ json: {}, text: 'a\nb\n\nc' }], { field: 'text' }).map((i) => i.text), ['a', 'b', 'c']);
  const agg = P.aggregate([{ json: { e: 'a' }, text: 'one', files: ['f1'] }, { json: { e: 'b' }, text: 'two', files: ['f1', 'f2'] }], { fields: 'e' });
  assert.deepEqual(agg, [{ json: { e: ['a', 'b'], count: 2 }, files: ['f1', 'f2'], text: 'one\n\ntwo' }]);
  assert.deepEqual(P.aggregate(items({ a: 1 }), {})[0].json, { items: [{ a: 1 }], count: 1 });
  const s = P.summarize(items({ c: 'x', amt: '5' }, { c: 'y', amt: 2 }, { c: 'x', amt: 10 }), { groupBy: 'c', ops: [{ op: 'count' }, { op: 'sum', field: 'amt' }, { op: 'avg', field: 'amt' }, { op: 'max', field: 'amt' }] });
  assert.deepEqual(s.map((i) => i.json), [{ c: 'x', count: 2, sum_amt: 15, avg_amt: 7.5, max_amt: 10 }, { c: 'y', count: 1, sum_amt: 2, avg_amt: 2, max_amt: 2 }]);
  assert.deepEqual(P.summarize([], { ops: [{ op: 'count' }] })[0].json, { count: 0 });
});

test('Date & time: format, add, take away, difference', () => {
  const now = new Date(2026, 11, 4, 14, 5);
  assert.equal(P.formatDate(now, 'dddd, MMMM D YYYY hh:mm A'), 'Friday, December 4 2026 02:05 PM');
  const its = items({ due: '2026-12-01 09:00', sub: '2026-11-28 09:00' });
  assert.equal(P.dateTime(its, { op: 'add', field: 'due', amount: 2, unit: 'days', format: 'YYYY-MM-DD', into: 'later' })[0].json.later, '2026-12-03');
  assert.equal(P.dateTime(its, { op: 'subtract', field: 'due', amount: 1, unit: 'months', format: 'YYYY-MM-DD', into: 'x' })[0].json.x, '2026-11-01');
  assert.equal(P.dateTime(its, { op: 'diff', field: 'due', field2: 'sub', unit: 'days', into: 'gap' })[0].json.gap, 3);
  assert.equal(P.dateTime(items({}), { op: 'now', format: 'YYYY-MM-DD', into: 'today' }, now)[0].json.today, '2026-12-04');
  assert.throws(() => P.dateTime(items({ d: 'whenever' }), { op: 'format', field: 'd', format: 'YYYY' }), /isn’t a date/);
});

test('Text tools: replace, extract, split, join, case, count', () => {
  const its = [{ json: { body: 'Mail ann@x.com or BO@y.org — $12.50, #sale' }, text: 'Hello hello world' }];
  assert.equal(P.textTool(its, { op: 'replace', field: 'text', find: 'hello', replace: 'Bye' })[0].text, 'Hello Bye world', 'plain find is exact');
  assert.equal(P.textTool(its, { op: 'replace', field: 'text', find: 'h(el)lo', useRegex: true, replace: 'J$1ly' })[0].text, 'Hello Jelly world');
  assert.deepEqual(P.textTool(its, { op: 'extract', field: 'body', pattern: 'email' })[0].json.matches, ['ann@x.com', 'BO@y.org']);
  assert.deepEqual(P.textTool(its, { op: 'extract', field: 'body', pattern: 'money' })[0].json.matches, ['$12.50']);
  assert.deepEqual(P.textTool(its, { op: 'extract', field: 'body', pattern: 'custom', regex: '#(\\w+)' })[0].json.matches, ['sale']);
  assert.deepEqual(P.textTool([{ json: { tags: 'a, b,c' } }], { op: 'split', field: 'tags', separator: ',' })[0].json.tags, ['a', 'b', 'c']);
  assert.equal(P.textTool([{ json: {}, text: 'a' }, { json: {}, text: 'b' }], { op: 'join', separator: '\\n---\\n' })[0].text, 'a\n---\nb');
  assert.equal(P.textTool(its, { op: 'case', field: 'text', case: 'title' })[0].text, 'Hello Hello World');
  assert.deepEqual(P.textTool(its, { op: 'count', field: 'text' })[0].json.words, 3);
  assert.throws(() => P.textTool(its, { op: 'extract', pattern: 'custom', regex: '(' }), /isn’t a valid regular expression/);
});

// ---------- Code ----------
test('Code: runs with all items or once per item; console.log is kept', async () => {
  const r = await P.runSandboxed('console.log("n", items.length); return items.map((i) => ({ ...i.json, double: i.json.n * 2 }));', items({ n: 2 }, { n: 5 }));
  assert.deepEqual(r.items.map((i) => i.json.double), [4, 10]);
  assert.deepEqual(r.logs, ['n 2']);
  const each = await P.runSandboxed('if ($json.n > 3) return { big: true, n: $json.n };', items({ n: 2 }, { n: 5 }), { each: true });
  assert.deepEqual(each.items.map((i) => i.json), [{ n: 2 }, { big: true, n: 5 }], 'nothing returned keeps the item');
  const asItem = await P.runSandboxed('return [{ json: { a: 1 }, text: "t", files: ["C:\\\\x.mp4"] }, 7];', []);
  assert.deepEqual(asItem.items, [{ json: { a: 1 }, text: 't', files: ['C:\\x.mp4'] }, { json: { value: 7 } }]);
  await assert.rejects(P.runSandboxed('const x = 1;', items({})), /didn’t return anything/);
  await assert.rejects(P.runSandboxed('throw new TypeError("bad thing")', items({})), /TypeError: bad thing/);
});

test('Code: the sandbox can’t reach require, process, window, the network or the host; the time limit works', async () => {
  const probe = await P.runSandboxed(
    `return [{
      require: typeof require, process: typeof process, window: typeof window, self: typeof self, global: typeof global,
      fetch: typeof fetch, xhr: typeof XMLHttpRequest, importScripts: typeof importScripts, setTimeout: typeof setTimeout,
      postMessage: typeof postMessage, ctor: (() => { try { return typeof (function () {}).constructor('return this')(); } catch (e) { return 'blocked'; } })(),
      asyncCtor: (() => { try { return typeof (async function () {}).constructor; } catch (e) { return 'blocked'; } })(),
      evalFn: typeof eval, thisIs: typeof this, keys: Object.getOwnPropertyNames(globalThis).filter((k) => !/^[A-Z]/.test(k)).sort().join(',')
    }];`,
    []
  );
  const p = probe.items[0].json;
  for (const k of ['require', 'process', 'window', 'self', 'global', 'fetch', 'xhr', 'importScripts', 'setTimeout', 'postMessage', 'evalFn', 'thisIs', 'asyncCtor']) assert.equal(p[k], 'undefined', `${k} is out of reach (${p[k]})`);
  assert.equal(p.ctor, 'blocked', 'the Function constructor is disabled');
  assert.doesNotMatch(p.keys, /require|process|fetch|global\b|queueMicrotask|structuredClone/);
  // The registration hook is gone once the code is in.
  const hook = await P.runSandboxed('return [{ k: typeof __keaRun }];', []);
  assert.equal(hook.items[0].json.k, 'undefined');
  // Breaking out of the function wrapper gains nothing.
  await assert.rejects(P.runSandboxed('return items; }); require("fs"); (async function () {', items({})));
  const t0 = Date.now();
  await assert.rejects(P.runSandboxed('while (true) {}', items({}), { ms: 400 }), /longer than/);
  assert.ok(Date.now() - t0 < 400 * 3 + 5000, 'an endless loop is stopped at the time limit (loose: 3 × the limit + 5 s)');
  // In a pipeline: the step's time limit and a syntax mistake, in plain words.
  const f = mk([src('s', [{ a: 1 }]), node('c', 'code', { code: 'return items.map((i) => ({ ...i.json, b: 2 }))' })], [['s', 'c']]);
  assert.deepEqual(out(await run(f), 'c'), [{ a: 1, b: 2 }]);
  const bad = await run({ ...f, nodes: f.nodes.map((n) => (n.id === 'c' ? { ...n, config: { ...n.config, code: 'return items.map(' } } : n)) });
  assert.equal(bad.status, 'failed');
  assert.ok(bad.nodes.c.error, 'a syntax mistake fails the step with a message');
});

// ---------- Expressions ----------
test('expressions: $index, $today, the fields a step offers and the references the chips insert', () => {
  const ctx = { items: [{ json: { a: 1 } }], outputs: {}, titles: {}, now: new Date(2026, 11, 4), index: 3 };
  assert.equal(P.resolveText('{{ $index }} {{ $today }}', ctx).text, '3 2026-12-04');
  const f = P.fieldsOfItems([{ json: { name: 'Ann', who: { email: 'a@x' }, list: [1] }, text: 'Hi there', files: ['C:\\a.mp4'] }, { json: { extra: true } }]);
  assert.deepEqual(f.map((x) => x.path), ['text', 'files', 'json.name', 'json.who.email', 'json.list', 'json.extra', 'count']);
  assert.equal(f.find((x) => x.path === 'json.who.email').sample, 'a@x');
  assert.equal(P.refFor('json.who.email'), '{{ $json.who.email }}');
  assert.equal(P.refFor('json.name', 'n2'), '{{ $node["n2"].json.name }}');
  assert.equal(P.refFor('text', 'n2'), '{{ $node["n2"].text }}');
  const r = P.resolveText(P.refFor('json.name', 'n2'), { items: [], outputs: { n2: [{ json: { name: 'Bo' } }] }, titles: {} });
  assert.equal(r.text, 'Bo');
});

// ---------- Pins, partial runs, test runs ----------
test('pinned output stands in for a step; “Run this step” runs only it, with what came before from the last run', async () => {
  calls.ai = 0;
  const f = mk([src('s', [{ a: 1 }]), node('ai', 'ai_test'), node('set', 'set', { fields: [{ name: 'b', value: '{{ $json.ai }}', type: 'text' }] })], [['s', 'ai'], ['ai', 'set']]);
  const pinned = await run({ ...f, pins: { ai: { items: [{ json: { pinned: 'yes', ai: 'pinned' } }] } } });
  assert.equal(calls.ai, 0, 'the pinned AI step isn’t asked');
  assert.equal(pinned.nodes.ai.pinned, true);
  assert.deepEqual(out(pinned, 'set')[0].b, 'pinned');
  // Partial: only "set" runs again; the AI step keeps the earlier run's output.
  const first = await run(f);
  assert.equal(calls.ai, 1);
  const need = P.partialSet(f, first, 'set');
  assert.deepEqual([...need], ['set']);
  const again = await run(f, { nodes: first.nodes, only: need });
  assert.equal(calls.ai, 1, 'the AI step didn’t run again');
  assert.equal(again.nodes.set.status, 'done');
  // With nothing saved before it, the steps it needs run too.
  assert.deepEqual([...P.partialSet(f, null, 'set')].sort(), ['ai', 's', 'set']);
  assert.deepEqual([...P.partialSet(f, null, 'set', { ai: { items: [] } })].sort(), ['set'], 'a pinned step counts as saved');
});

test('a test run: AI stubbed (or real), steps that reach outside Kea aren’t run, nothing waits for a person', async () => {
  calls.ai = 0;
  calls.sent = 0;
  const f = mk([src('s', [{ a: 1 }, { a: 2 }]), node('ai', 'ai_test', { each: true }), node('send', 'send_test'), node('cp', 'checkpoint')], [['s', 'ai'], ['ai', 'send'], ['send', 'cp']]);
  const r = await run(f, { dry: true });
  assert.equal(calls.ai, 0);
  assert.equal(calls.sent, 0);
  assert.equal(r.nodes.ai.items.length, 2, 'one placeholder per item');
  assert.match(r.nodes.ai.items[0].text, /Test run: the AI would/);
  assert.match(r.nodes.send.note, /not run/);
  assert.equal(r.status, 'done', 'the checkpoint (no run function here) is passed through, not waited on');
  await run(f, { dry: true, dryAi: 'real' });
  assert.equal(calls.ai, 2, 'real AI when the person chose it');
  assert.equal(calls.sent, 0);
});

// ---------- Sub-pipelines and blocks ----------
test('a sub-pipeline runs with the items and gives back what its last steps made; it can’t call itself', async () => {
  const child = mk([node('in', 'flowInput'), node('set', 'set', { fields: [{ name: 'greeting', value: 'Hi {{ $json.name }}', type: 'text' }] })], [['in', 'set']]);
  const files = { 'C:\\child.keaflow': child };
  const parent = mk([src('s', [{ name: 'Ann' }, { name: 'Bo' }]), node('sub', 'subflow', { file: 'C:\\child.keaflow', values: { team: 'red {{ $index }}' } })], [['s', 'sub']]);
  const r = await run(parent, { loadFlow: async (p) => files[p] });
  assert.equal(r.status, 'done');
  assert.deepEqual(out(r, 'sub'), [{ name: 'Ann', team: 'red 0', greeting: 'Hi Ann' }, { name: 'Bo', team: 'red 1', greeting: 'Hi Bo' }]);
  // Once for each item: the child runs twice.
  const each = await run({ ...parent, nodes: parent.nodes.map((n) => (n.id === 'sub' ? { ...n, config: { ...n.config, each: true } } : n)) }, { loadFlow: async (p) => files[p] });
  assert.equal(each.nodes.sub.items.length, 2);
  const loop = mk([node('in', 'flowInput'), node('sub', 'subflow', { file: 'C:\\loop.keaflow' })], [['in', 'sub']]);
  const r2 = await run(mk([src('s', [{}]), node('sub', 'subflow', { file: 'C:\\loop.keaflow' })], [['s', 'sub']]), { loadFlow: async () => loop });
  assert.equal(r2.status, 'failed');
  assert.match(r2.nodes.sub.error, /calls itself/);
  // Run on its own, the child gives its sample.
  const alone = await run({ ...child, nodes: child.nodes.map((n) => (n.id === 'in' ? { ...n, config: { sample: { name: 'Sam' } } } : n)) });
  assert.equal(out(alone, 'set')[0].greeting, 'Hi Sam');
});

// ---------- File format: notes, pins, blocks, copy/paste, versions ----------
test('notes, pins and block info are saved and read back; odd ones repaired', () => {
  const f = { ...mk([node('a', 'manual'), node('b', 'limit')], [['a', 'b']]), notes: [{ id: 'note1', x: 1, y: 2, w: 10, h: 5000, text: 'Hi', color: 'blue' }, { id: 'note1', x: 'x', text: 3, color: 'neon' }], pins: { b: { items: [{ json: { a: 1 } }] }, ghost: { items: [] } }, block: { what: 'Greets', inputs: [{ key: 'name', label: 'Name' }, { key: '' }], outputs: [{ key: 'greeting', label: 'Greeting' }] } };
  const back = P.parseFlow(P.serializeFlow(f));
  assert.deepEqual(back.notes[0], { id: 'note1', x: 1, y: 2, w: 140, h: 1200, text: 'Hi', color: 'blue' });
  assert.deepEqual([back.notes[1].id, back.notes[1].text, back.notes[1].color], ['note1-2', '', undefined]);
  assert.deepEqual(Object.keys(back.pins), ['b'], 'pins on steps that don’t exist are dropped');
  assert.deepEqual(back.block.inputs, [{ key: 'name', label: 'Name' }]);
});

test('copy and paste: steps with their links, new ids where they’d clash, placed where asked; any pipeline JSON pastes', () => {
  const f = mk([node('a', 'manual', {}, 0, 0), node('b', 'limit', {}, 300, 0), node('c', 'sort', {}, 600, 0)], [['a', 'b'], ['b', 'c']]);
  const clip = P.copyPart(f, ['b', 'c']);
  const r = P.pastePart(f, clip, { x: 100, y: 400 });
  assert.deepEqual(r.ids, ['b-2', 'c-2']);
  assert.deepEqual(r.flow.edges.slice(-1), [{ from: 'b-2', to: 'c-2' }]);
  assert.deepEqual([r.flow.nodes[3].x, r.flow.nodes[3].y], [100, 400]);
  const whole = P.pastePart(f, P.serializeFlow(P.TEMPLATES[0].make()));
  assert.equal(whole.ids.length, 3);
  assert.equal(P.pastePart(f, 'hello'), null);
  assert.equal(P.pastePart(f, '{"a":1}'), null);
});

test('versions: the published one, a history without repeats, restore', () => {
  const f = mk([node('a', 'manual')], []);
  let v = P.parseVersions('');
  assert.deepEqual(v, { published: null, history: [] });
  v = P.addVersion(v, { ...f, lastRun: { id: 'r', trigger: 'manual', status: 'done', startedAt: 1, nodes: {} } }, 'Saved', 1000);
  v = P.addVersion(v, f, 'Saved', 2000);
  assert.equal(v.history.length, 1, 'the same design twice is one version');
  assert.equal(v.history[0].flow.lastRun, undefined, 'versions keep the design, not run data');
  const f2 = { ...f, name: 'Changed' };
  v = P.publishVersion(v, f2, 3000);
  assert.equal(v.published.flow.name, 'Changed');
  assert.equal(v.history[0].label, 'Published');
  const back = P.parseVersions(P.serializeVersions(v));
  assert.equal(back.published.flow.name, 'Changed');
  assert.equal(back.history.length, 2);
  assert.ok(P.sameDesign(back.published.flow, f2));
  assert.equal(P.versionsPathOf('C:\\a\\Ads.keaflow'), 'C:\\a\\Ads.keaversions');
});

test('the usage estimate counts AI steps × items from the last run, and steps outside Kea', () => {
  const f = mk([src('s', []), node('ai', 'ai', { prompt: 'x', each: true }), node('ai2', 'ai', { prompt: 'y' }), node('send', 'send_test')], [['s', 'ai'], ['ai', 'ai2'], ['ai2', 'send']]);
  const e = P.estimateRun(f, { nodes: { ai: { status: 'done', items: [], inCount: 4 } } }, 0.1);
  assert.equal(e.aiRuns, 5);
  assert.equal(e.cost, 0.5);
  assert.match(e.text, /about 5 AI requests, roughly \$0\.50/);
  assert.match(e.text, /1 step that reaches outside Kea \(“send”\)/);
  assert.equal(P.estimateRun({ ...f, pins: { ai: { items: [] }, ai2: { items: [] } } }).aiRuns, 0, 'pinned AI steps cost nothing');
  assert.match(P.estimateRun(mk([src('s', [])], [])).text, /no AI/);
});

test('every new step type is declared fully, in plain words', () => {
  for (const t of ['if', 'switch', 'filter', 'merge', 'loop', 'wait', 'stop', 'set', 'sort', 'limit', 'dedupe', 'splitOut', 'aggregate', 'summarize', 'datetime', 'text', 'code', 'subflow', 'flowInput']) {
    const s = P.specOf(t);
    assert.ok(s, t);
    assert.ok(s.summary, `${t} has a one-line summary`);
    assert.equal(typeof s.summary(P.defaultConfig(t)), 'string');
    assert.ok(P.nodeDef(t), `${t} has a run function`);
    for (const f of P.fieldsOf(s)) if (f.type === 'rows') assert.ok(f.columns?.length, `${t}.${f.key} has columns`);
    assert.doesNotMatch(JSON.stringify([s.title, s.what, P.fieldsOf(s).map((f) => [f.label, f.help])]), /KeaC|Claude/);
  }
  const clean = P.cleanConfig('if', { conditions: [{ field: 'a', op: 'nope' }] });
  assert.match(clean.problems[0], /must be one of/);
  assert.match(P.cleanConfig('if', { conditions: 'a' }).problems[0], /list of rows like/);
  assert.match(P.describeSpec(P.specOf('if')), /a list of rows \{ field, op: "equals" \| "notEquals"/);
});
