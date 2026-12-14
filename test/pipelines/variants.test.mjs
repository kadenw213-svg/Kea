// Pipelines P8–P9 (src/lib/pipelines/variants.ts, engine.ts, nodes/compare.ts, nodes/task.ts, templates.ts, evals.ts):
// Variants (overrides, real parallelism proven with timers, the shared spend cap, a failing version), Compare (blind
// shuffling, the person picks, the AI judge's request and answer, keep all, what goes on), the 12 templates (each loads
// and validates with no errors) and pipeline evaluations. No AI is called: the judge is a fake.
//   node --test test/pipelines/variants.test.mjs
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
  const entry = path.join(os.tmpdir(), `kea-variants-entry-${process.pid}.ts`);
  const out = path.join(os.tmpdir(), `kea-variants-${process.pid}.cjs`);
  const src = (f) => path.resolve(here, '../../src/lib/pipelines', f).replace(/\\/g, '/');
  fs.writeFileSync(entry, `export * from '${src('pure.ts')}';\nexport * from '${src('templates.ts')}';\nexport { AUDIENCES, templatesFor, searchTemplates } from '${src('templates.ts')}';\n`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
  // The Code step's sandbox in Node's worker threads (as in flow.test.mjs).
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
        const t = setTimeout(() => end(() => reject(new Error('too long'))), ms);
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
const mk = (nodes, edges) => ({ v: 1, name: 'T', nodes, edges: edges.map(([from, to]) => ({ from, to })) });
const hostWith = (ask) => ({ tabId: 't', folder: 'C:\\tmp', ask: ask || (async () => ({ files: [] })), opened() {}, onStop() {} });
const run = (flow, opts = {}) => P.executeFlow({ flow, execId: 'e1', trigger: 'manual', host: hostWith(opts.ask), stopped: () => false, sleep: async () => {}, ...opts });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Test-only steps: a source, a timed step that records how many run at once, and one that spends.
const live = { now: 0, max: 0 };
function registerTestSteps() {
  P.registerSpec({ type: 'vsrc', title: 'Source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'text', type: 'text', label: 'Text', default: 'hi' }] });
  P.registerRun('vsrc', async (ctx) => [{ json: {}, text: ctx.config.text }], { dry: 'self' });
  P.registerSpec({
    type: 'vtimed',
    title: 'Timed',
    what: 'Waits, then answers with its word.',
    icon: 'Clock',
    category: 'ai',
    cost: 'ai',
    inputs: [{ id: 'in', label: 'In' }],
    outputs: [{ id: 'out', label: 'Out' }],
    fields: [
      { key: 'prompt', type: 'longtext', label: 'Prompt', default: 'plain', expressions: true },
      { key: 'model', type: 'model', label: 'Model', default: 'default' },
      { key: 'ms', type: 'number', label: 'ms', default: 60 },
      { key: 'spend', type: 'number', label: 'spend', default: 0 },
      { key: 'fail', type: 'toggle', label: 'fail', default: false },
      { key: 'ask', type: 'toggle', label: 'ask', default: false }
    ]
  });
  P.registerRun('vtimed', async (ctx) => {
    live.now++;
    live.max = Math.max(live.max, live.now);
    try {
      if (ctx.config.spend) ctx.spend(ctx.config.spend);
      if (ctx.config.ask) await ctx.ask({ message: `version ${ctx.variant}` });
      await new Promise((res, rej) => {
        const t = setTimeout(res, ctx.config.ms);
        ctx.onStop(() => (clearTimeout(t), rej(new Error('cancelled'))));
      });
      if (ctx.config.fail) throw new Error(`version ${ctx.variant} broke`);
      return [{ json: { model: ctx.config.model, v: ctx.variant }, text: `${ctx.config.prompt} ${ctx.items[0]?.text || ''}`.trim() }];
    } finally {
      live.now--;
    }
  });
}
const reset = () => Object.assign(live, { now: 0, max: 0 });

const variants = (count, rows, extra = {}) => ({ count, vary: ['prompt', 'model'], rows, ...extra });
const threeRows = [
  { label: 'Energetic', set: { prompt: 'loud {{ $text }}' } },
  { label: 'Calm', set: { prompt: 'soft', model: 'claude-haiku-5-5' } },
  { label: 'Plain', set: { prompt: '' } }
];

// ---------- Variants ----------
test('variants: settings per version, empty values keep the step’s own, items tagged with their version', async () => {
  assert.equal(P.variantsOf({}), null);
  assert.equal(P.variantsOf({ variants: { count: 1 } }), null, 'one version is no versions');
  const plan = P.variantsOf({ variants: { count: 9, rows: [{ label: ' A ', set: { prompt: 'x', variants: 1, model: '' } }] } });
  assert.equal(plan.count, 6, 'at most 6');
  assert.equal(plan.parallel, 3, 'three at once by default');
  assert.equal(plan.cap, 2, 'a $2 cap by default');
  assert.deepEqual(plan.rows[0], { label: 'A', set: { prompt: 'x' } });
  assert.equal(plan.rows[5].label, 'Version 6');
  assert.deepEqual(P.variantConfig({ prompt: 'p', model: 'm', variants: {} }, { set: { prompt: 'q' } }), { prompt: 'q', model: 'm' });

  const f = mk([node('s', 'vsrc', { text: 'tea' }), node('w', 'vtimed', { prompt: 'own', model: 'claude-opus-5-5', ms: 5, variants: variants(3, threeRows) })], [['s', 'w']]);
  const r = await run(f);
  assert.equal(r.status, 'done');
  const got = r.nodes.w.items.map((i) => [i.json.variant, i.json.variantLabel, i.text, i.json.model]);
  assert.deepEqual(got, [
    [1, 'Energetic', 'loud tea tea', 'claude-opus-5-5'],
    [2, 'Calm', 'soft tea', 'claude-haiku-5-5'],
    [3, 'Plain', 'own tea', 'claude-opus-5-5']
  ]);
  assert.ok(r.nodes.w.items.every((i) => typeof i.json.variantMs === 'number' && typeof i.json.variantCost === 'number'));
  assert.deepEqual(r.nodes.w.variants.map((v) => v.status), ['done', 'done', 'done']);
});

test('variants: really run side by side, at most `parallel` at once (timers)', async () => {
  const f = (parallel) => mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 80, variants: variants(3, threeRows, { parallel }) })], [['s', 'w']]);
  reset();
  let t0 = Date.now();
  let r = await run(f(3));
  const together = Date.now() - t0;
  assert.equal(r.status, 'done');
  assert.equal(live.max, 3, 'all three ran at the same time');
  assert.ok(together < 200, `three 80 ms versions together took ${together} ms (one after another would be 240+)`);
  reset();
  t0 = Date.now();
  r = await run(f(1));
  const apart = Date.now() - t0;
  assert.equal(live.max, 1, 'one at a time when parallel is 1');
  assert.ok(apart >= 230, `one after another took ${apart} ms`);
  reset();
  r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 40, variants: variants(5, [], { parallel: 2 }) })], [['s', 'w']]));
  assert.equal(live.max, 2);
  assert.equal(r.nodes.w.items.length, 5);
});

test('variants: one spend cap for all of them: no new version starts, and running ones stop, once it’s reached', async () => {
  // One after another, each spends $1: the cap ($1.50) is passed by the second, so the 3rd and 4th never start.
  let r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 5, spend: 1, variants: variants(4, [], { parallel: 1, cap: 1.5 }) })], [['s', 'w']]));
  assert.equal(r.status, 'done');
  assert.deepEqual(r.nodes.w.variants.map((v) => v.status), ['done', 'done', 'skipped', 'skipped']);
  const skipped = r.nodes.w.items.filter((i) => i.json.variantError);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0].json.variantError, /spend cap \(\$1\.50\)/);
  // Side by side: when the cap is reached, the others still running are stopped.
  reset();
  r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 300, spend: 1, variants: variants(3, [], { parallel: 3, cap: 2 }) })], [['s', 'w']]));
  // (The first two start and spend $1 each; the second reaches the $2 cap, which stops the first; the third never starts.)
  assert.deepEqual(r.nodes.w.variants.map((v) => v.status), ['failed', 'done', 'skipped']);
  assert.match(r.nodes.w.variants[0].error, /Stopped: the versions reached their spend cap \(\$2\.00\)/);
  // No cap (0): all run.
  r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 5, spend: 5, variants: variants(3, [], { parallel: 1, cap: 0 }) })], [['s', 'w']]));
  assert.deepEqual(r.nodes.w.variants.map((v) => v.status), ['done', 'done', 'done']);
});

test('variants: a failing version doesn’t stop the others; only all failing fails the step', async () => {
  const rows = [{ label: 'Good', set: {} }, { label: 'Bad', set: { fail: true } }, { label: 'Good 2', set: {} }];
  let r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 5, variants: { count: 3, vary: ['fail'], rows } })], [['s', 'w']]));
  assert.equal(r.status, 'done');
  assert.deepEqual(r.nodes.w.items.map((i) => [i.json.variant, i.json.variantError || 'ok']), [[1, 'ok'], [3, 'ok'], [2, 'version 2 broke']]);
  r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 5, fail: true, variants: { count: 2 } })], [['s', 'w']]));
  assert.equal(r.status, 'failed');
  assert.match(r.nodes.w.error, /Every version failed/);
});

test('variants: versions that ask the person ask one at a time', async () => {
  let open = 0;
  let most = 0;
  const asked = [];
  const ask = async (req) => {
    open++;
    most = Math.max(most, open);
    asked.push(req.message);
    await wait(20);
    open--;
    return { files: [] };
  };
  const r = await run(mk([node('s', 'vsrc'), node('w', 'vtimed', { ms: 5, ask: true, variants: { count: 3 } })], [['s', 'w']]), { ask });
  assert.equal(r.status, 'done');
  assert.equal(most, 1);
  assert.deepEqual(asked.sort(), ['version 1', 'version 2', 'version 3']);
});

test('variants: a test run gives one tagged placeholder per version; the estimate counts each version', async () => {
  const f = mk([node('s', 'vsrc'), node('w', 'vtimed', { variants: variants(3, threeRows) })], [['s', 'w']]);
  const r = await run(f, { dry: true });
  assert.deepEqual(r.nodes.w.items.map((i) => i.json.variant), [1, 2, 3]);
  assert.match(r.nodes.w.items[1].text, /Calm/);
  assert.equal(P.estimateRun(f).aiRuns, 3);
  assert.equal(P.estimateRun(mk([node('s', 'vsrc'), node('w', 'vtimed', {})], [['s', 'w']])).aiRuns, 1);
});

test('variants: cleanConfig accepts them on any step; validate warns about too many', () => {
  assert.deepEqual(P.cleanConfig('save', { variants: { count: 2 } }).problems, []);
  assert.match(P.cleanConfig('save', { variants: 'three' }).problems[0], /“variants” should be/);
  const p = P.validate(mk([node('s', 'vsrc'), node('w', 'vtimed', { variants: { count: 9 } })], [['s', 'w']]));
  assert.ok(p.some((x) => x.level === 'warning' && /at most 6/.test(x.text)));
  assert.equal(P.usageCost('claude-opus-5-5', { input: 1e6, output: 0 }), 4);
  assert.equal(P.usageCost('claude-haiku-5-5', { input: 0, output: 1e6, cached: 1e6 }), 0.51);
});

// ---------- Compare ----------
// (mulberry32: a small seeded random number generator.)
const seeded = (a = 7) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const TEXT = { Energetic: 'Loud script', Calm: 'Soft script', Funny: 'Silly script' };
const tagged = (labels) => labels.map((l, k) => ({ json: { variant: k + 1, variantLabel: l, variantMs: 1000 * (k + 1), variantCost: 0.01 * (k + 1) }, text: TEXT[l] || `${l} text` }));

test('compare: versions grouped and labelled A, B, C in a shuffled order when blind; by name otherwise', () => {
  const opts = P.optionsOf([...tagged(['Energetic', 'Calm', 'Funny']), { json: { variant: 2, variantLabel: 'Calm' }, text: 'more calm' }]);
  assert.deepEqual(opts.map((o) => [o.name, o.items.length, o.ms]), [['Energetic', 1, 1000], ['Calm', 2, 2000], ['Funny', 1, 3000]]);
  const blind = P.labelOptions(opts, true, seeded());
  assert.deepEqual(blind.map((o) => o.label), ['A', 'B', 'C']);
  assert.notDeepEqual(blind.map((o) => o.name), ['Energetic', 'Calm', 'Funny'], 'the order is shuffled (seeded)');
  assert.deepEqual([...blind.map((o) => o.name)].sort(), ['Calm', 'Energetic', 'Funny']);
  // Shuffles differ across seeds and cover every order eventually.
  const seen = new Set();
  for (let s = 1; s < 200; s++) seen.add(P.blindOrder(3, seeded(s)).join(''));
  assert.equal(seen.size, 6, 'all 6 orders of 3 show up');
  assert.deepEqual(P.labelOptions(opts, false).map((o) => o.label), ['Energetic', 'Calm', 'Funny']);
  // Untagged items: one option each.
  assert.deepEqual(P.optionsOf([{ json: { name: 'x.mp4' } }, { json: {} }]).map((o) => o.name), ['x.mp4', 'Item 2']);
  // A failed version is an option with its error and nothing to pick.
  const failed = P.optionsOf([...tagged(['A1']), { json: { variant: 2, variantLabel: 'B1', variantError: 'broke' } }]);
  assert.equal(failed[1].error, 'broke');
});

const compareFlow = (cfg, labels = ['Energetic', 'Calm', 'Funny']) => {
  P.registerSpec({ type: 'vfixed', title: 'Fixed', what: 'Gives tagged items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
  P.registerRun('vfixed', async () => tagged(labels), { dry: 'self' });
  return mk([node('s', 'vfixed'), node('c', 'compare', cfg)], [['s', 'c']]);
};

test('compare: the person picks in the side-by-side view (blind); the winner goes on, tagged with the ranking', async () => {
  let seen;
  const ask = async (req) => {
    seen = req;
    // The person picks whichever letter is "Calm".
    return { files: [], pick: req.compare.options.find((o) => o.name === 'Calm').label };
  };
  const r = await run(compareFlow({ mode: 'person' }), { ask });
  assert.equal(r.status, 'done');
  assert.equal(seen.compare.blind, true);
  assert.deepEqual(seen.compare.options.map((o) => o.label), ['A', 'B', 'C']);
  assert.ok(seen.compare.options.every((o) => typeof o.ms === 'number' && typeof o.cost === 'number'), 'time and cost per version');
  assert.equal(r.nodes.c.items.length, 1);
  assert.equal(r.nodes.c.items[0].text, 'Soft script');
  assert.equal(r.nodes.c.items[0].json.picked, true);
  assert.equal(r.nodes.c.items[0].json.ranking.length, 3);
  assert.match(r.nodes.c.steps.join(' '), /Kept [ABC] \(Calm\)/, 'the name is revealed after the pick');
  // A pick that isn't one of them fails plainly.
  const bad = await run(compareFlow({ mode: 'person' }), { ask: async () => ({ files: [] }) });
  assert.equal(bad.status, 'failed');
  assert.match(bad.nodes.c.error, /No version was picked/);
});

test('compare: keep all, all ranked, top K, and a test run keeps the first without asking', async () => {
  let r = await run(compareFlow({ mode: 'all' }));
  assert.equal(r.nodes.c.items.length, 3);
  const ask = async (req) => ({ files: [], pick: req.compare.options[2].label });
  r = await run(compareFlow({ mode: 'person', pass: 'ranked', blind: false }), { ask });
  assert.deepEqual(r.nodes.c.items.map((i) => [i.text, i.json.rank]), [['Silly script', 1], ['Loud script', 2], ['Soft script', 3]]);
  r = await run(compareFlow({ mode: 'person', pass: 'top', top: 2, blind: false }), { ask });
  assert.equal(r.nodes.c.items.length, 2);
  r = await run(compareFlow({ mode: 'person' }), { dry: true, ask: async () => assert.fail('a test run never asks') });
  assert.equal(r.status, 'done');
  assert.equal(r.nodes.c.items.length, 1);
});

test('compare: the AI judge gets every version blind with the rubric, twice in reverse order; its winner goes on', async () => {
  const reqs = [];
  P.setJudge(async (req) => {
    reqs.push(req);
    // Calm is best whatever its letter: score by finding the text.
    const scores = Object.fromEntries(req.labels.map((l) => [l, { by: req.prompt.includes(`<version label="${l}">\nSoft script`) ? [9, 8] : [4, 5], reason: `reason ${l}` }]));
    return `Here you go:\n${JSON.stringify({ scores, winner: req.labels[0] })}`;
  });
  const rubric = [{ criterion: 'Hook in the first line', weight: 3 }, { criterion: 'Clear call to action', weight: 1 }, { criterion: '', weight: 5 }];
  const r = await run(compareFlow({ mode: 'judge', rubric, task: 'Write a TikTok script' }));
  assert.equal(r.status, 'done');
  assert.equal(r.nodes.c.items[0].text, 'Soft script', 'the judge’s best goes on');
  assert.equal(reqs.length, 2, 'judged twice (reverse order)');
  const [a, b] = reqs;
  // (Kea 0.147: "Default", which follows Which AI does what → Judging & comparing; on Claude the judge runs on Opus,
  // the most capable model: nodes/studio.ts.)
  assert.equal(a.model, 'default', 'Default: Claude unless Which AI does what says otherwise');
  assert.deepEqual(a.criteria, [{ criterion: 'Hook in the first line', weight: 3 }, { criterion: 'Clear call to action', weight: 1 }]);
  assert.match(a.system, /blind/);
  assert.match(a.prompt, /Write a TikTok script/);
  assert.match(a.prompt, /1\. Hook in the first line \(3\)\n2\. Clear call to action \(1\)/);
  assert.match(a.prompt, /Answer with JSON only/);
  assert.deepEqual(a.labels, ['A', 'B', 'C']);
  assert.deepEqual(b.labels, ['C', 'B', 'A'], 'the second time in reverse order');
  for (const n of ['Energetic', 'Funny']) assert.doesNotMatch(a.prompt, new RegExp(n), 'the versions’ names are hidden from the judge');
  assert.ok(r.nodes.c.steps.some((s) => /\d\.\d\/10 · reason/.test(s)), 'scores and reasons in the run log');
  // The model under Advanced, and judging once.
  reqs.length = 0;
  await run(compareFlow({ mode: 'judge', judgeModel: 'claude-sonnet-5-5', swap: false }));
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].model, 'claude-sonnet-5-5');
  assert.deepEqual(reqs[0].criteria, [{ criterion: 'Overall quality for the task', weight: 1 }], 'no rubric: overall quality');
  // The AI suggests, the person confirms: the view shows the judge's scores.
  let shown;
  const r2 = await run(compareFlow({ mode: 'judgeConfirm', swap: false }), { ask: async (req) => ((shown = req), { files: [], pick: req.compare.judge.winner }) });
  assert.equal(r2.nodes.c.items[0].text, 'Soft script');
  assert.ok(shown.compare.judge.scores[shown.compare.judge.winner].total > 8);
  assert.match(shown.message, /The AI suggests [ABC]/);
  P.setJudge(null);
});

test('compare: the judge’s answer is read with the rubric’s weights; a bad answer fails plainly', () => {
  const req = { labels: ['A', 'B'], criteria: [{ criterion: 'x', weight: 3 }, { criterion: 'y', weight: 1 }] };
  const j = P.parseJudge('{"scores":{"A":{"by":[10,2],"reason":"r"},"B":{"by":[6,10],"reason":"s"}},"winner":"B"}', req);
  assert.equal(j.scores.A.total, 8, '(10×3 + 2×1) / 4');
  assert.equal(j.scores.B.total, 7);
  assert.equal(j.winner, 'A', 'the highest weighted total wins, whatever the judge named');
  assert.throws(() => P.parseJudge('no json here', req), /expected shape/);
  const m = P.mergeJudgements({ winner: 'A', scores: { A: { total: 8, reason: '' }, B: { total: 7, reason: '' } } }, { winner: 'B', scores: { A: { total: 5, reason: '' }, B: { total: 9, reason: '' } } });
  assert.equal(m.winner, 'B');
  assert.equal(m.scores.A.total, 6.5);
});

// ---------- Do a task, Tell me ----------
test('record: asks with the teleprompter (the script coming in) and passes the recordings on; Tell me notifies', async () => {
  let seen;
  const f = mk([node('s', 'vsrc', { text: 'Hook: summer in a cup.' }), node('r', 'record', {}), node('t', 'notify', { message: 'Got {{ $json.name }}' })], [['s', 'r'], ['r', 't']]);
  const told = [];
  P.setNotifier((n) => told.push(n));
  const r = await run(f, { ask: async (req) => ((seen = req), { files: ['C:\\tmp\\Record it 1.webm'] }) });
  assert.equal(r.status, 'done');
  assert.equal(seen.teleprompter.script, 'Hook: summer in a cup.');
  assert.equal(seen.teleprompter.camera, true);
  assert.equal(seen.teleprompter.folder, 'C:\\tmp');
  assert.equal(seen.needFiles, true);
  assert.deepEqual(r.nodes.r.items[0].files, ['C:\\tmp\\Record it 1.webm']);
  assert.equal(told[0].message, 'Got Record it 1.webm');
  P.setNotifier(null);
});

// ---------- Templates ----------
test('templates: 23 (the launch ones, 3 with Generate steps, the business ones on real steps and, Kea 0.143, 3 from the class site: 6 for creators, 10 for business, 7 for school); every one loads and validates with no errors', () => {
  assert.equal(P.TEMPLATES.length, 23);
  assert.deepEqual(P.AUDIENCES.map((a) => P.templatesFor(a.id).length), [6, 10, 7]);
  assert.ok(P.TEMPLATES.some((t) => t.id === 'creator-tiktok' && t.audience === 'creator'), 'the voice-over → B-roll template is in the gallery');
  for (const t of P.TEMPLATES) {
    assert.ok(t.name && t.what && t.sample && t.icon && t.audience, `${t.id} has a name, description, sample and icon`);
    const f = t.make();
    const problems = P.validate(f);
    assert.deepEqual(problems.filter((p) => p.level === 'error'), [], `${t.name}: ${JSON.stringify(problems)}`);
    assert.ok(P.isTrigger(f.nodes[0].type), `${t.name} starts with a trigger`);
    assert.equal(P.topoOrder(f).length, f.nodes.length);
    for (const n of f.nodes) assert.ok(P.specOf(n.type), `${t.name}: ${n.type} is a known step`);
    assert.deepEqual(P.parseFlow(P.serializeFlow(f)), f, `${t.name} saves and loads back the same`);
  }
  assert.deepEqual(P.searchTemplates('invoice').map((t) => t.id), ['invoices-to-sheet']);
  assert.ok(P.searchTemplates('school').length >= 3);
});

test('templates: they run end to end as a test run (nothing asked, nothing sent)', async () => {
  for (const t of P.TEMPLATES) {
    const f = t.make();
    // (Triggers that need the app give a sample item in a test run; Input gets sample text.)
    const r = await run(f, { dry: true, ask: async () => assert.fail(`${t.name} asked in a test run`) });
    assert.equal(r.status, 'done', `${t.name}: ${JSON.stringify(Object.fromEntries(Object.entries(r.nodes).map(([k, n]) => [k, n.status + (n.error ? `: ${n.error}` : '')])))}`);
  }
});

// ---------- Evaluations ----------
test('evaluations: both versions run on every sample, judged blind; the better one is named', async () => {
  const draft = { v: 1, name: 'draft', nodes: [], edges: [] };
  const pub = { v: 1, name: 'pub', nodes: [], edges: [] };
  const samples = P.samplesFromText('smoothies\n\n  coffee \nfailing one');
  assert.equal(samples.length, 3);
  const asked = [];
  const rep = await P.evaluatePipelines({
    versions: [{ name: 'Draft', flow: draft }, { name: 'Published', flow: pub }],
    samples,
    rng: seeded(3),
    run: async (flow, s) => (flow === pub && s.label === 'Sample 3' ? { ok: false, items: [], error: 'boom' } : { ok: true, items: [{ json: {}, text: `${flow.name}:${s.items[0].text}` }] }),
    ask: async (req) => {
      asked.push(req);
      const scores = Object.fromEntries(req.labels.map((l) => [l, { by: [new RegExp(`<version label="${l}">\\ndraft:`).test(req.prompt) ? 9 : 6], reason: 'r' }]));
      return JSON.stringify({ scores, winner: req.labels[0] });
    },
    rubric: [{ criterion: 'Good', weight: 1 }]
  });
  assert.equal(rep.rows.length, 3);
  assert.equal(asked.length, 4, 'two samples judged twice each; the one where Published failed isn’t judged');
  assert.ok(asked.every((r) => !/Draft|Published/.test(r.prompt)), 'blind');
  assert.deepEqual(rep.rows.map((r) => r.best), [0, 0, 0]);
  assert.equal(rep.totals[0].average, 9);
  assert.equal(rep.totals[1].failed, 1);
  assert.match(rep.text, /Draft did better: 9\.0\/10 on average and best on 3 of 3 samples/);
});

// ---------- Code: syntax mistakes point at the person's own line ----------
test('code: a mistake’s line is the person’s own; one noticed at the wrapper’s end points at their last line', () => {
  assert.equal(P.whereInCode(12, 10, 'a\nb\nc'), ' (line 3)');
  assert.equal(P.whereInCode(10, 10, 'a'), ' (line 1)');
  assert.match(P.whereInCode(13, 10, 'return items.map(\n\n'), /^ \(line 1, the end of your code: a bracket, brace or quote may not be closed\)$/);
  assert.equal(P.whereInCode(3, 10, 'a'), ' (line 1)');
  assert.equal(P.whereInCode(undefined, 10, 'a'), '');
});
