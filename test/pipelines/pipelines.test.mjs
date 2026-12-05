// Pipelines (src/lib/pipelines): the .keaflow file (load, repair, upgrade, refuse), the node-type registry, {{ }}
// references, the runs history, and the graph logic (run order, loops, links, plain-words validation, tidy layout).
//   node --test test/pipelines/
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let F, G, S, X;
before(async () => {
  const build = async (entry) => {
    const out = path.join(os.tmpdir(), `kea-pipelines-${path.basename(entry)}-${process.pid}.cjs`);
    await require('esbuild').build({ entryPoints: [path.resolve(here, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
    const mod = require(out);
    fs.rmSync(out, { force: true });
    return mod;
  };
  // (One bundle, so the format, the graph and the tests share one node-type registry.)
  F = G = S = X = await build('../../src/lib/pipelines/core.ts');
});

const flow = (nodes, edges) => ({ v: 1, name: 'T', nodes: nodes.map(([id, type, x = 0, y = 0, config = {}]) => ({ id, type, title: id, x, y, config: { ...S.defaultConfig(type), ...config } })), edges: edges.map(([from, to]) => ({ from, to })) });

// ---------- The file ----------
test('a saved pipeline loads back the same', () => {
  const f = F.TEMPLATES[1].make();
  const again = F.parseFlow(F.serializeFlow(f));
  assert.deepEqual(again, f);
  assert.equal(F.parseFlow(new TextEncoder().encode(F.serializeFlow(f))).nodes.length, 6, 'bytes work as well as text');
});

test('an empty or missing file is a blank pipeline named after the file', () => {
  assert.deepEqual(F.parseFlow(null, 'Ads'), { v: 1, name: 'Ads', nodes: [], edges: [] });
  assert.deepEqual(F.parseFlow('  \n', 'Ads').nodes, []);
  assert.equal(F.parseFlow('\uFEFF{"v":1,"name":"With BOM","nodes":[],"edges":[]}').name, 'With BOM');
});

test('what isn’t a pipeline, or comes from a newer Kea, is refused in plain words', () => {
  assert.throws(() => F.parseFlow('not json'), (e) => e instanceof F.FlowFormatError && /isn’t a Kea pipeline/.test(e.message));
  assert.throws(() => F.parseFlow('[1,2]'), F.FlowFormatError);
  assert.throws(() => F.parseFlow('{"v":7,"nodes":[]}'), /newer Kea/);
});

test('missing settings get defaults; broken links dropped; duplicate ids renamed; unknown node types kept', () => {
  const f = F.parseFlow(
    JSON.stringify({
      v: 1,
      name: 'Repair',
      nodes: [{ id: 'a', type: 'ai', config: { prompt: 'Write' } }, { id: 'a', type: 'save' }, { id: 'x', type: 'teleport', config: { far: 1 } }, { type: 'checkpoint', x: 'left' }],
      edges: [
        { from: 'a', to: 'a-2' },
        { from: 'a', to: 'a-2' },
        { from: 'a', to: 'ghost' },
        { from: 'a', to: 'a' }
      ]
    })
  );
  assert.deepEqual(f.nodes.map((n) => [n.id, n.type]), [['a', 'ai'], ['a-2', 'save'], ['x', 'teleport'], ['n4', 'checkpoint']]);
  assert.equal(f.nodes[0].config.prompt, 'Write');
  assert.equal(f.nodes[0].config.model, 'default', 'defaults filled in');
  assert.equal(f.nodes[0].config.retries, 0, 'the common settings too');
  assert.equal(f.nodes[0].title, 'AI step', 'a step without a title gets its type’s name');
  assert.deepEqual(f.nodes[2].config, { far: 1 }, 'a type from a newer Kea keeps its settings, so saving loses nothing');
  assert.equal(typeof f.nodes[3].x, 'number');
  assert.deepEqual(f.edges, [{ from: 'a', to: 'a-2' }], 'only the one real link is kept');
  assert.match(G.validate(f).find((p) => p.node === 'x').text, /doesn’t have/);
});

test('ports: the defaults (out → in) are left out of the file; others are kept', () => {
  const f = flow([['a', 'manual'], ['b', 'ai']], []);
  f.edges = [{ from: 'a', to: 'b', fromPort: 'out', toPort: 'in' }];
  assert.deepEqual(JSON.parse(F.serializeFlow(f)).edges, [{ from: 'a', to: 'b' }]);
  const g = F.parseFlow(JSON.stringify({ v: 1, nodes: f.nodes, edges: [{ from: 'a', to: 'b', fromPort: 'true' }] }));
  assert.deepEqual(g.edges, [{ from: 'a', to: 'b', fromPort: 'true' }]);
});

test('format 0 drafts (steps / links / kind, files and text on a run) are upgraded', () => {
  const f = F.parseFlow(JSON.stringify({ name: 'Old', steps: [{ id: 's1', kind: 'input' }, { id: 's2', kind: 'ai', config: { prompt: 'Go' } }], links: [{ source: 's1', target: 's2' }], lastRun: { id: 'r', status: 'done', nodes: { s1: { status: 'done', files: ['C:\\a.mp4'], text: '' } } } }));
  assert.equal(f.v, 1);
  assert.deepEqual(f.nodes.map((n) => n.type), ['input', 'ai']);
  assert.deepEqual(f.edges, [{ from: 's1', to: 's2' }]);
  assert.deepEqual(f.lastRun.nodes.s1.items, [{ json: {}, files: ['C:\\a.mp4'], text: '' }]);
});

test('the last run comes back; a run that was going when saved shows as stopped, its running step as failed', () => {
  const f = F.TEMPLATES[0].make();
  f.lastRun = {
    id: 'r1',
    trigger: 'manual',
    status: 'running',
    startedAt: 5,
    nodes: { n1: { status: 'done', items: [{ json: { name: 'v.mp4' }, files: ['C:\\v.mp4'] }] }, n2: { status: 'running', items: [], steps: ['create_file'] }, ghost: { status: 'done', items: [] } }
  };
  const back = F.parseFlow(F.serializeFlow(f));
  assert.equal(back.lastRun.status, 'stopped');
  assert.deepEqual(back.lastRun.nodes.n1.items[0].files, ['C:\\v.mp4']);
  assert.equal(back.lastRun.nodes.n2.status, 'failed');
  assert.match(back.lastRun.nodes.n2.error, /closed while this step was running/);
  assert.equal(back.lastRun.nodes.ghost, undefined, 'a run entry for a step that no longer exists is dropped');
});

test('the runs history keeps the newest N, newest first, one entry per run', () => {
  const run = (id) => ({ id, trigger: 'manual', status: 'done', startedAt: 1, nodes: {} });
  let runs = [];
  for (let i = 1; i <= 5; i++) runs = F.addRun(runs, run(`r${i}`), 3);
  assert.deepEqual(runs.map((r) => r.id), ['r5', 'r4', 'r3']);
  runs = F.addRun(runs, { ...run('r4'), status: 'failed' }, 3);
  assert.deepEqual(runs.map((r) => r.id), ['r4', 'r5', 'r3']);
  assert.deepEqual(F.parseRuns(F.serializeRuns(runs, 3)).map((r) => [r.id, r.status]), [['r4', 'failed'], ['r5', 'done'], ['r3', 'done']]);
  assert.deepEqual(F.parseRuns('garbage'), []);
  assert.equal(F.runsPathOf('C:\\x\\Ads.keaflow'), 'C:\\x\\Ads.kearuns');
});

test('both starters are valid pipelines that start with a trigger and run end to end', () => {
  for (const t of F.TEMPLATES) {
    const f = t.make();
    assert.equal(G.findCycle(f), null, t.name);
    assert.equal(G.topoOrder(f).length, f.nodes.length, t.name);
    assert.deepEqual(G.blocking(G.validate(f)), [], `${t.name}: ${JSON.stringify(G.validate(f))}`);
    assert.ok(S.isTrigger(f.nodes[0].type), `${t.name} starts with a trigger`);
  }
  const s = F.TEMPLATES[1].make();
  // (Kea P8–P9: the script is written 3 ways, the person picks one, then records it with the teleprompter.)
  assert.deepEqual(s.nodes.map((n) => n.type), ['input', 'ai', 'compare', 'record', 'ai', 'save']);
  assert.equal(s.nodes[1].config.variants.count, 3, 'three versions of the script');
  assert.equal(s.nodes[4].config.each, true, 'each recording is edited on its own');
});

test('new step ids never clash, and a new node gets its type’s defaults', () => {
  assert.equal(F.newNodeId({ nodes: [] }), 'n1');
  assert.equal(F.newNodeId({ nodes: [{ id: 'n2' }, { id: 'n3' }] }), 'n4');
  assert.equal(F.newNodeId({ nodes: [{ id: 'n1' }, { id: 'n2' }] }), 'n3');
  const n = F.makeNode({ nodes: [] }, 'checkpoint', { x: 10.4, y: 20 }, undefined, { message: 'Record it' });
  assert.deepEqual([n.id, n.title, n.x, n.config.message, n.config.attach, n.config.onError], ['n1', 'Checkpoint', 10, 'Record it', true, 'stop']);
});

// ---------- The registry ----------
test('every node type declares a category, an icon, ports and fields with defaults and labels', () => {
  const types = S.allSpecs();
  assert.deepEqual(types.map((t) => t.type).sort(), ['ai', 'checkpoint', 'compare', 'input', 'manual', 'module', 'notify', 'record', 'save']);
  for (const t of types) {
    assert.ok(S.CATEGORIES.some((c) => c.id === t.category), t.type);
    assert.ok(t.icon && t.title && t.what, t.type);
    if (t.category === 'trigger') assert.equal(t.inputs.length, 0, `${t.type}: a trigger has no input`);
    else assert.ok(t.inputs.length > 0, t.type);
    for (const f of S.fieldsOf(t)) {
      assert.ok(f.key && f.label && f.type, `${t.type}.${f.key}`);
      assert.ok('default' in f, `${t.type}.${f.key} has a default`);
      if (f.showIf) assert.ok(S.fieldsOf(t).some((x) => x.key === f.showIf.key), `${t.type}.${f.key} shows on a real field`);
    }
    assert.ok(S.fieldsOf(t).some((f) => f.key === 'retries' && f.advanced), `${t.type} can be retried (Advanced)`);
  }
  assert.ok(!JSON.stringify(types.map((t) => [t.title, t.what, S.fieldsOf(t).map((f) => [f.label, f.help])])).match(/KeaC/), 'never names the server');
});

test('a new node type registered later works everywhere at once', () => {
  S.registerSpec({ type: 'wait_test', title: 'Wait', what: 'Waits.', icon: 'Clock', category: 'logic', inputs: [{ id: 'in', label: 'In' }], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'seconds', type: 'number', label: 'Seconds', default: 5, required: true }] });
  assert.equal(S.defaultConfig('wait_test').seconds, 5);
  assert.match(S.describeSpec(S.specOf('wait_test')), /seconds \(number; default 5; required\)/);
  const f = F.parseFlow(JSON.stringify({ v: 1, nodes: [{ id: 'a', type: 'manual' }, { id: 'b', type: 'wait_test' }], edges: [{ from: 'a', to: 'b' }] }));
  assert.equal(f.nodes[1].config.seconds, 5);
  assert.deepEqual(G.blocking(G.validate(f)), []);
});

test('settings the AI gives are checked against the type’s fields, in plain words', () => {
  const ok = S.cleanConfig('ai', { prompt: 'Write', each: true, model: 'claude-sonnet-5-5' });
  assert.deepEqual(ok, { config: { prompt: 'Write', each: true, model: 'claude-sonnet-5-5' }, problems: [] });
  const bad = S.cleanConfig('ai', { prompt: 3, colour: 'red', effort: 'extreme' });
  assert.deepEqual(bad.config, {});
  assert.equal(bad.problems.length, 3);
  assert.match(bad.problems.join(' '), /“prompt” should be a string/);
  assert.match(bad.problems.join(' '), /“colour” isn’t a setting of AI step/);
  assert.match(bad.problems.join(' '), /“effort” must be one of/);
  assert.match(S.cleanConfig('nope', {}).problems[0], /no node type/);
});

test('the AI’s description of a type lists every setting, its options and when it shows', () => {
  const d = S.describeSpec(S.specOf('input'));
  assert.match(d, /mode \(select: "file" \| "text"; default "file"\)/);
  assert.match(d, /paths \(files; default \[\]; only when mode = "file"\)/);
  assert.match(d, /inputs: none \(a trigger\)/);
  assert.match(S.describeSpec(S.specOf('ai')), /prompt \(longtext; default ""; required; \{\{ \}\} references allowed\)/);
});

// ---------- {{ }} references ----------
test('references fill in text, files, json and other steps’ output; nothing is run as code', () => {
  const ctx = {
    items: [{ json: { name: 'a.mp4', size: { mb: 3 } }, files: ['C:\\a.mp4'], text: 'first' }, { json: {}, files: ['C:\\b.mp4'], text: 'second' }],
    outputs: { n2: [{ json: { n: 1 }, text: 'Script one' }, { json: {}, text: 'Script two' }] },
    titles: { 'Write scripts': 'n2' },
    now: new Date(2026, 11, 4, 9, 5)
  };
  const r = (s) => X.resolveText(s, ctx);
  assert.equal(r('About: {{ $text }}').text, 'About: first\n\nsecond');
  assert.equal(r('{{$files}}').text, 'C:\\a.mp4\nC:\\b.mp4');
  assert.equal(r('{{ $json.name }} is {{ $json.size.mb }} MB').text, 'a.mp4 is 3 MB');
  assert.equal(r('{{ $node["Write scripts"].text }}').text, 'Script one\n\nScript two');
  assert.equal(r('{{ $node["write SCRIPTS"].json.n }}').text, '1', 'a step’s name in any case');
  assert.equal(r("{{ $node['n2'].count }}").text, '2', 'or its id');
  assert.equal(r('{{ $now }}').text, '2026-12-04 09:05');
  assert.equal(r('no refs').text, 'no refs');
  const bad = r('{{ $node["Ghost"].text }} {{ process.exit() }}');
  assert.equal(bad.text, ' ');
  assert.match(bad.problems[0], /no step called “Ghost”/);
  assert.match(bad.problems[1], /doesn’t understand/);
  const deep = X.resolveDeep({ a: '{{ $json.name }}', b: ['x {{ $count }}'], c: 4 }, ctx);
  assert.deepEqual(deep, { a: 'a.mp4', b: ['x 2'], c: 4 });
});

// ---------- The graph ----------
test('steps run after everything that feeds them, left to right among equals', () => {
  const f = flow([['a', 'input', 300], ['b', 'input', 100], ['c', 'ai', 500], ['d', 'save', 800]], [['a', 'c'], ['b', 'c'], ['c', 'd']]);
  assert.deepEqual(G.topoOrder(f), ['b', 'a', 'c', 'd']);
});

test('a loop is found and named, and running it is refused', () => {
  const f = flow([['a', 'ai'], ['b', 'ai'], ['c', 'ai']], [['a', 'b'], ['b', 'c'], ['c', 'a']]);
  const c = G.findCycle(f);
  assert.equal(c[0], c[c.length - 1]);
  assert.equal(new Set(c).size, 3);
  assert.throws(() => G.topoOrder(f), /loop/);
  const p = G.validate(f).find((x) => /loop/.test(x.text));
  assert.ok(p && p.level === 'error', 'the loop is an error');
  assert.match(p.text, /Remove one of those links/);
});

test('a link is checked before it’s made: loops, itself, into a trigger, ports, twice', () => {
  const f = flow([['t', 'manual'], ['a', 'ai'], ['b', 'ai'], ['c', 'ai']], [['a', 'b'], ['b', 'c']]);
  assert.equal(G.wouldCycle(f, 'c', 'a'), true);
  assert.equal(G.wouldCycle(f, 'a', 'c'), false);
  assert.match(G.linkProblem(f, { from: 'c', to: 'a' }), /make a loop/);
  assert.match(G.linkProblem(f, { from: 'b', to: 'b' }), /feed itself/);
  assert.match(G.linkProblem(f, { from: 'a', to: 't' }), /starts the pipeline/);
  assert.match(G.linkProblem(f, { from: 'a', to: 'b' }), /already linked/);
  assert.match(G.linkProblem(f, { from: 't', to: 'a', fromPort: 'true' }), /no output “true”/);
  assert.match(G.linkProblem(f, { from: 't', to: 'zz' }), /no step “zz”/);
  assert.equal(G.linkProblem(f, { from: 't', to: 'a' }), null);
});

test('what reaches a step: its direct inputs in link order, and everything before it', () => {
  const f = flow([['a', 'input'], ['b', 'input'], ['c', 'ai'], ['d', 'save']], [['b', 'c'], ['a', 'c'], ['c', 'd']]);
  assert.deepEqual(G.inputsOf(f, 'c'), ['b', 'a']);
  assert.deepEqual([...G.upstreamOf(f, 'd')].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...G.downstreamOf(f, 'a')].sort(), ['c', 'd']);
  assert.equal(G.upstreamOf(f, 'a').size, 0);
});

test('validation says what’s missing in plain words', () => {
  assert.match(G.validate({ v: 1, name: 'x', nodes: [], edges: [] })[0].text, /no steps yet/);
  const f = flow([['i', 'input', 0, 0, { mode: 'text', text: '' }], ['ai', 'ai'], ['m', 'module', 0, 0, { tool: '' }], ['k', 'checkpoint'], ['s', 'save']], [['i', 'ai']]);
  const p = G.validate(f);
  const about = (id) => p.filter((x) => x.node === id);
  assert.deepEqual(about('ai').map((x) => [x.level, x.text]), [['error', '“ai” needs “What the AI should do”.']], 'one message per missing thing');
  assert.match(about('m').map((x) => x.text).join(' '), /needs “Action”/);
  assert.match(about('m').map((x) => x.text).join(' '), /new, empty file/);
  assert.match(about('s')[0].text, /nothing coming into it/);
  assert.equal(about('k')[0].level, 'warning');
  assert.equal(about('i').length, 0, 'empty text is asked for when it runs');
  const noStart = flow([['a', 'ai', 0, 0, { prompt: 'x' }]], []);
  assert.match(G.validate(noStart).map((x) => x.text).join(' '), /no start step/);
  assert.ok(!p.some((x) => /KeaC|Claude/.test(x.text)), 'never names the server or the model maker');
});

test('tidy layout puts each step one column after what feeds it', () => {
  const f = flow([['a', 'input', 500, 500], ['b', 'input', 0, 0], ['c', 'ai', 9, 9], ['d', 'save', 1, 1]], [['a', 'c'], ['b', 'c'], ['c', 'd']]);
  const pos = G.autoLayout(f);
  assert.equal(pos.a.x, pos.b.x);
  assert.notEqual(pos.a.y, pos.b.y, 'two steps in one column are stacked');
  assert.ok(pos.c.x > pos.a.x && pos.d.x > pos.c.x);
  const loop = flow([['a', 'ai', 7, 8], ['b', 'ai', 9, 10]], [['a', 'b'], ['b', 'a']]);
  assert.deepEqual(G.autoLayout(loop), { a: { x: 7, y: 8 }, b: { x: 9, y: 10 } }, 'a loop is left where it is');
});
