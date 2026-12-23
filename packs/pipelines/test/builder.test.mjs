// The pipeline builder audit (2026-12-09): the builder's own checks (packs/pipelines/lib/builderCheck.ts), the validate →
// repair loop (aiTools.ts repairPrompt, src/lib/repairLoop.ts), the pipeline settings change, $json["Field name"]
// references, a test run of New email → Reply, and the benchmark's grader (scripts/ai-eval/pipelines.mjs), driven with
// stand-in AI replies, so they guard against regressions without any AI.
//   node --test packs/pipelines/test/builder.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const BENCH = JSON.parse(fs.readFileSync(path.join(here, 'builder-bench.json'), 'utf8'));
let E, R, G;
before(async () => {
  globalThis.window = globalThis;
  const { bundlePipelines } = await import(pathToUrl(path.join(root, 'scripts/ai-eval/pipelineBundle.mjs')));
  const out = path.join(os.tmpdir(), `kea-builder-test-${process.pid}.cjs`);
  await bundlePipelines(out);
  E = require(out);
  fs.rmSync(out, { force: true });
  const rl = path.join(os.tmpdir(), `kea-repairloop-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.join(root, 'src/lib/repairLoop.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: rl, logLevel: 'silent' });
  R = require(rl);
  fs.rmSync(rl, { force: true });
  G = await import(pathToUrl(path.join(root, 'scripts/ai-eval/pipelines.mjs')));
});
function pathToUrl(p) {
  return `file:///${p.replace(/\\/g, '/').replace(/^\//, '').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')}`;
}

const node = (id, type, config = {}, title = id) => ({ id, type, title, x: 0, y: 0, config: { ...E.defaultConfig(type), ...config } });
const chain = (...ids) => ids.slice(1).map((to, i) => ({ from: ids[i], to }));
const flowOf = (nodes, edges) => ({ v: 1, name: 'T', nodes, edges });
const host = { tabId: 't', folder: os.tmpdir(), ask: async () => ({ files: [] }), opened() {}, onStop() {} };
const dry = async (flow) => {
  const r = await E.executeFlow({ flow, execId: 'x', trigger: 'test', dry: true, host, stopped: () => false, sleep: async () => {} });
  return { id: 'x', trigger: 'test', dry: true, status: r.status, startedAt: 1, endedAt: 2, nodes: r.nodes };
};
/** A stand-in pipeline editor with the real pipeline_* tools (as aitools.test.mjs). */
function editor(flow = flowOf([], [])) {
  const e = { flow, last: null, commits: [] };
  e.tools = E.pipelineTools({
    get: () => e.flow,
    commit: (f, label) => (e.commits.push(label), (e.flow = f)),
    run: async () => 'Started.',
    dryRun: async ({ flow: f }) => (e.last = await dry(f || e.flow)),
    lastRun: () => e.last,
    stepCost: async () => 0.05
  });
  e.call = (name, input = {}) => e.tools.find((t) => t.name === name).run(input);
  return e;
}

// ---------- The benchmark file ----------
test('the benchmark: 30+ realistic requests over every area the owner named, each rubric using real step types', () => {
  const ids = new Set();
  const types = new Set(E.allSpecs().map((s) => s.type));
  assert.ok(BENCH.cases.length >= 30, String(BENCH.cases.length));
  for (const c of BENCH.cases) {
    assert.ok(!ids.has(c.id), `duplicate ${c.id}`);
    ids.add(c.id);
    assert.ok(c.request && c.judge && Array.isArray(c.trigger) && Array.isArray(c.need) && Array.isArray(c.avoid) && c.maxSteps > 0, c.id);
    for (const t of [...c.trigger, ...c.need.flat(), ...c.avoid]) assert.ok(types.has(t), `${c.id}: no step type ${t}`);
    if (c.existing?.template) assert.ok(E.TEMPLATES.some((t) => t.id === c.existing.template), `${c.id}: no template ${c.existing.template}`);
  }
  const groups = new Set(BENCH.cases.map((c) => c.group));
  for (const g of ['school', 'business', 'files', 'subflow', 'mcp', 'generate', 'schedule', 'errors', 'vague', 'edit', 'guidelines']) assert.ok(groups.has(g), g);
});

// ---------- References ----------
test('references: forms Kea doesn’t understand, steps that aren’t there or aren’t linked in before, code inside {{ }}', () => {
  const f = flowOf(
    [
      node('start', 'manual'),
      node('write', 'ai-write', { instructions: 'Write about {{ $json.topic }} and {{ $node["nope"].text }}' }),
      node('side', 'ai-summarize'),
      node('mail', 'email', { to: 'me', subject: '{{ $now.startOf("day") }}', body: '{{ $node["side"].text }} {{ $input.first().json.x }} {{ $node["write"].foo }}' })
    ],
    [...chain('start', 'write', 'mail'), { from: 'start', to: 'side' }]
  );
  const p = E.referenceProblems(f).map((x) => x.text);
  assert.ok(p.some((t) => /refers to a step “nope” that isn’t in the pipeline/.test(t)), p.join('\n'));
  assert.ok(p.some((t) => /“side”.*isn’t linked in before it|\$node\["side"\].*isn’t linked in before/.test(t)), p.join('\n'));
  assert.ok(p.some((t) => /can’t hold code or maths/.test(t)), p.join('\n'));
  assert.ok(p.some((t) => /Kea has no \$input/.test(t)), p.join('\n'));
  assert.ok(p.some((t) => /after \$node\["…"\] use \.text/.test(t)), p.join('\n'));
  assert.ok(E.referenceProblems(f).every((x) => x.level === 'error'));
});

test('references: the good forms pass, $json["Field name"] included, and it fills in (form answers have spaces)', () => {
  const f = flowOf(
    [node('form', 'form'), node('write', 'ai-write', { instructions: 'For {{ $json["Product name"] }} ({{ $json.price }}) on {{ $today }}: {{ $text }} {{ $node["form"].json["Who it\'s for"] }}' })],
    chain('form', 'write')
  );
  assert.deepEqual(E.referenceProblems(f), []);
  assert.match(E.refFormProblem('$json.Product name'), /goes in quotes: \$json\["Product name"\]/);
  const r = E.resolveText('{{ $json["Product name"] }} / {{ $node["form"].json["Who it’s for"] }}', { items: [{ json: { 'Product name': 'Fig candle' } }], outputs: { form: [{ json: { 'Who it’s for': 'gift buyers' } }] }, titles: {} });
  assert.deepEqual(r, { text: 'Fig candle / gift buyers', problems: [] });
});

test('references in a setting that doesn’t fill them in are a warning; a setting whose step fills them in itself is not', () => {
  const bad = flowOf([node('start', 'manual'), node('wait', 'wait', { notes: '{{ $text }}' }), node('note', 'notify', { message: 'ok', title: 'x' })], chain('start', 'wait', 'note'));
  assert.deepEqual(E.referenceProblems(bad), [], 'notes are free text');
  const sub = flowOf([node('start', 'manual'), node('call', 'subflow', { file: 'C:\\p\\x.keaflow', values: { url: '{{ $text }}' } })], chain('start', 'call'));
  assert.deepEqual(E.referenceProblems(sub), []);
  const sheet = flowOf([node('start', 'manual'), node('log', 'sheet-add', { columns: [{ column: 'When', value: '{{ $now }}' }] })], chain('start', 'log'));
  assert.deepEqual(E.referenceProblems(sheet), []);
});

test('loose steps: linked to nothing, or nothing coming in while there is a start step', () => {
  const f = flowOf([node('start', 'manual'), node('a', 'ai-write', { instructions: 'x' }), node('b', 'notify', { message: 'hi' }), node('c', 'notify', { message: 'hi' }), node('d', 'save')], [...chain('start', 'a'), { from: 'c', to: 'd' }]);
  const p = E.structureProblems(f).map((x) => `${x.node}: ${x.text}`);
  assert.ok(p.some((t) => /^b: .*isn’t linked to any other step/.test(t)), p.join('\n'));
  assert.ok(p.some((t) => /^c: .*nothing coming into it/.test(t)), p.join('\n'));
  assert.ok(!p.some((t) => /^start:/.test(t)));
});

test('every template passes the builder’s checks (no reference or link problems that would stop a run)', () => {
  for (const t of E.TEMPLATES) assert.deepEqual(E.builderProblems(t.make()).filter((p) => p.level === 'error'), [], t.id);
});

// ---------- The tools ----------
test('apply_changes and validate report the builder’s problems with fixes; a run is held back only by errors', async () => {
  const e = editor();
  const out = await e.call('pipeline_apply_changes', {
    changes: [
      { op: 'add', id: 'start', type: 'manual' },
      { op: 'add', id: 'write', type: 'ai-write', after: 'start', config: { instructions: 'About {{ $node["research"].text }}' } },
      { op: 'add', id: 'tell', type: 'notify', config: { message: 'done' } }
    ]
  });
  assert.match(out, /ERROR \(stops a run\) on write: .*refers to a step “research” that isn’t in the pipeline/);
  assert.match(out, /warning on tell: .*isn’t linked to any other step/);
  assert.match(await e.call('pipeline_validate'), /research/);
  assert.match(await e.call('pipeline_run', { confirmed: true }), /^Not started: it can't run yet/);
  await e.call('pipeline_apply_changes', { changes: [{ op: 'update', node: 'write', config: { instructions: 'About {{ $text }}' } }] });
  assert.doesNotMatch(await e.call('pipeline_run', { confirmed: true }), /Not started: it can't run yet/, 'a loose step is a warning, not a stop');
});

test('a test run says which references it couldn’t check, and that a file trigger’s missing file is expected', async () => {
  const e = editor(flowOf([node('start', 'manual'), node('write', 'ai-write', { instructions: '{{ $json["a b"] }} {{ $node["start"].json.x.y }}' }), node('mail', 'email', { to: 'me', body: '{{ $node["ghost"].text }}' })], chain('start', 'write', 'mail')));
  const out = await e.call('pipeline_dry_run');
  assert.match(out, /These would fail on a real run:\n- mail: .*ghost/);
  // (A step that reads a file stops when the sample item has none: the report says that's expected, not a fault.)
  const f = flowOf([node('watch', 'folder', { folder: 'C:/in' }), node('open', 'open-in-kea')], chain('watch', 'open'));
  const run = { id: 'r', trigger: 'test', dry: true, status: 'failed', startedAt: 1, endedAt: 2, nodes: { watch: { status: 'done', items: [{ json: {} }] }, open: { status: 'failed', items: [], error: 'No files came in to open.' } } };
  assert.match(E.runReport(f, run), /No files came in to open\. \(Expected in a test run/);
  assert.doesNotMatch(E.runReport(f, { ...run, dry: false }), /Expected in a test run/);
});

test('settings: “email me if it fails” is the pipeline’s failure alert, checked, and shown when the AI reads the pipeline', async () => {
  const e = editor(flowOf([node('start', 'manual'), node('tell', 'notify', { message: 'hi' })], chain('start', 'tell')));
  const out = await e.call('pipeline_apply_changes', { changes: [{ op: 'settings', fail_email: 'sam@example.com', daily_spend: 3 }] });
  assert.match(out, /failure alerts on, also emailed to sam@example\.com; at most \$3 a day/);
  assert.deepEqual(e.flow.settings, { failAlert: { email: 'sam@example.com' }, dailySpend: 3 });
  assert.match(await e.call('pipeline_read'), /Failure alerts: on, emailed to sam@example\.com\. Daily spending limit: \$3\./);
  await assert.rejects(async () => e.call('pipeline_apply_changes', { changes: [{ op: 'settings', fail_email: 'not an address' }] }), /isn’t an email address/);
  await assert.rejects(async () => e.call('pipeline_apply_changes', { changes: [{ op: 'settings' }] }), /give fail_email/);
  await e.call('pipeline_apply_changes', { changes: [{ op: 'settings', fail_alert: { chat: { type: 'slack', connection: 'Team Slack' } } }] });
  assert.deepEqual(e.flow.settings.failAlert, { email: 'sam@example.com', chat: { type: 'slack', connection: 'Team Slack' } });
});

test('a step type whose outputs change with its settings shows them in its schema (no guessing “approved” or “r1”)', async () => {
  const e = editor();
  const withPorts = E.allSpecs().filter((s) => s.portsFor && s.inputs.length);
  assert.ok(withPorts.length >= 2);
  const s = await e.call('pipeline_get_node_schema', { types: withPorts.map((x) => x.type) });
  for (const x of withPorts) assert.match(s, new RegExp(`- ${x.type}: [\\s\\S]*?ports with the default settings: in: [^;]*; out: `), x.type);
});

test('guessed type names: one that surely means a type is taken as it; others get the closest few, not all ~100', async () => {
  for (const [guess, type] of [['split-out', 'splitOut'], ['run-pipeline', 'subflow'], ['manual-trigger', 'manual'], ['Run a pipeline', 'subflow'], ['save', 'save']]) assert.equal(E.typeFor(guess), type, guess);
  assert.equal(E.typeFor('chat-post'), null);
  assert.ok(E.closeTypes('chat-post').some((t) => ['slack', 'discord', 'teams', 'chat'].includes(t)), E.closeTypes('chat-post').join());
  assert.ok(E.closeTypes('file-save').includes('save'), E.closeTypes('file-save').join());
  const e = editor();
  assert.match(await e.call('pipeline_get_node_schema', { types: ['split-out'] }), /^\(“split-out” is the type splitOut\.\)\n- splitOut:/);
  await assert.rejects(async () => e.call('pipeline_get_node_schema', { type: 'chat-post' }), (err) => /No step type “chat-post”\. Closest: /.test(err.message) && err.message.length < 400);
  const out = await e.call('pipeline_apply_changes', { changes: [{ op: 'add', id: 'go', type: 'manual-trigger' }, { op: 'add', id: 'each', type: 'split-out', after: 'go' }] });
  assert.deepEqual(e.flow.nodes.map((n) => n.type), ['manual', 'splitOut'], out);
  await assert.rejects(async () => e.call('pipeline_apply_changes', { changes: [{ op: 'add', type: 'chat-post' }] }), /no step type “chat-post”\. Closest: .*pipeline_list_node_types/);
});

// ---------- The repair loop ----------
test('repairPrompt: nothing when it’s fine; errors and real test-run failures when not; a missing test file isn’t a fault', async () => {
  const good = flowOf([node('start', 'manual'), node('tell', 'notify', { message: 'hi' })], chain('start', 'tell'));
  assert.equal(E.repairPrompt(good, await dry(good)), null);
  const broken = flowOf([node('start', 'manual'), node('mail', 'email', { to: '', body: '{{ $node["Summary"].text }}' })], chain('start', 'mail'));
  const msg = E.repairPrompt(broken, null, 1);
  assert.match(msg, /check 1 of 2/);
  assert.match(msg, /needs “To”/);
  assert.match(msg, /refers to a step “Summary”/);
  assert.match(msg, /ask_person/);
  const files = flowOf([node('watch', 'folder', { folder: 'C:\\in' }), node('read', 'pdf-text'), node('sum', 'ai-summarize')], chain('watch', 'read', 'sum'));
  assert.equal(E.repairPrompt(files, await dry(files)), null, 'only the missing sample file stopped it');
  const failing = { id: 'r', trigger: 'test', dry: true, status: 'failed', startedAt: 1, nodes: { start: { status: 'done', items: [] }, tell: { status: 'failed', items: [], error: 'Email 1: “x” isn’t an email address.' } } };
  assert.match(E.repairPrompt(good, failing, 2), /check 2 of 2[\s\S]*The test run failed at tell/);
});

test('repairLoop with stand-in replies: one fix turn when the AI fixes it, at most two when it doesn’t, none once stopped', async () => {
  // A stand-in AI that fixes what it's told about.
  const e = editor(flowOf([node('start', 'manual'), node('mail', 'email', { to: 'me', body: '{{ $node["Summary"].text }}' })], chain('start', 'mail')));
  const check = async (n) => E.repairPrompt(e.flow, await dry(e.flow), n);
  const sent = [];
  const fixer = async (msg) => {
    sent.push(msg);
    if (/Summary/.test(msg)) await e.call('pipeline_apply_changes', { changes: [{ op: 'update', node: 'mail', config: { body: '{{ $text }}' } }] });
  };
  assert.equal(await R.repairLoop(check, fixer), 1);
  assert.equal(E.repairPrompt(e.flow, await dry(e.flow)), null);
  // One that never fixes anything: two tries, then the person sees it.
  const stuck = editor(flowOf([node('start', 'manual'), node('mail', 'email', { to: 'me', body: '{{ $node["ghost"].text }}' })], chain('start', 'mail')));
  let n = 0;
  assert.equal(await R.repairLoop(async (k) => E.repairPrompt(stuck.flow, null, k), async () => void n++), 2);
  assert.equal(n, 2);
  // Only an empty setting the person never gave: one reminder (ask once, or say what to fill in), never a second.
  const empty = flowOf([node('start', 'manual'), node('mail', 'email', { to: '' })], chain('start', 'mail'));
  assert.match(E.repairPrompt(empty, null, 1), /unless you already asked them for it/);
  assert.equal(E.repairPrompt(empty, null, 2), null);
  assert.equal(await R.repairLoop(async (k) => E.repairPrompt(empty, null, k), async () => {}), 1);
  // Stopped: none.
  assert.equal(await R.repairLoop(async () => 'fix it', async () => assert.fail('sent'), { alive: () => false }), 0);
  // A check that throws counts as fine.
  assert.equal(await R.repairLoop(async () => { throw new Error('x'); }, async () => assert.fail('sent')), 0);
});

test('stand-in replies for each failure kind seen in the benchmark get a plain error the AI can act on, and change nothing', async () => {
  const e = editor();
  await e.call('pipeline_apply_changes', { changes: [{ op: 'add', id: 'start', type: 'manual' }, { op: 'add', id: 'gate', type: 'checkpoint', after: 'start', config: { message: 'Check it' } }] });
  const before = JSON.stringify(e.flow);
  const tries = [
    [{ op: 'add', type: 'save-file', after: 'gate' }, /there’s no step type “save-file”/],
    [{ op: 'add', type: 'notify', after: 'gate', config: { body: 'x' } }, /“body” isn’t a setting of Tell me/],
    [{ op: 'add', type: 'schedule', config: { every: 'fortnight' } }, /“every” must be one of/],
    [{ op: 'add', type: 'notify', after: 'gate', from_port: 'approved', config: { message: 'x' } }, /has no output “approved”/],
    [{ op: 'connect', from: 'gate', to: 'start' }, /starts the pipeline, so nothing can link into it/],
    [{ op: 'add', id: 'Bad Id', type: 'notify' }, /should be short lower-case words/]
  ];
  for (const [change, why] of tries) {
    await assert.rejects(async () => e.call('pipeline_apply_changes', { changes: [change] }), why);
    assert.equal(JSON.stringify(e.flow), before, 'all or nothing');
  }
});

test('a test run of New email → AI → Reply plans the reply to Kea’s example email instead of failing', async () => {
  const f = flowOf([node('mail', 'email-new', { mailbox: 'gmail' }), node('write', 'ai-write', { instructions: 'Answer: {{ $text }}' }), node('reply', 'email-reply')], chain('mail', 'write', 'reply'));
  const r = await dry(f);
  assert.equal(r.nodes.reply.status, 'done', r.nodes.reply.error);
  assert.equal(r.nodes.reply.items[0].json.wouldReply.to, 'ava@example.com');
});

// ---------- The grader ----------
const caseOf = (id) => BENCH.cases.find((c) => c.id === id);
const buildOf = (c, after, state = {}) => ({ before: flowOf([], []), after, state: { calls: [], asks: [], blocks: [], ...state }, reply: 'Done.' });

test('the grader: a right build scores full marks without the judge; a wrong one gets the failure kinds', async () => {
  const c = caseOf('school-class-email');
  const good = flowOf([node('msg', 'school', { event: 'message' }), node('sum', 'ai-summarize'), node('mail', 'email', { to: 'me', draft: true })], chain('msg', 'sum', 'mail'));
  const g = G.grade(E, c, buildOf(c, good), { status: 'done' }, null);
  assert.equal(g.score, 60, JSON.stringify(g));
  assert.deepEqual(g.cats, []);
  const bad = flowOf([node('go', 'schedule'), node('mail', 'email', { to: '', body: '{{ $node["nope"].text }}' }), node('reply', 'email-reply')], chain('go', 'mail', 'reply'));
  const b = G.grade(E, c, buildOf(c, bad, { calls: [{ name: 'pipeline_apply_changes', ok: false, result: 'Change 1 (add) failed: there’s no step type “slack-post”.' }], asks: [[{ question: 'Which mailbox?' }]] }), { status: 'blocked' }, null);
  for (const k of ['missing-config', 'invalid-expression', 'hallucinated-step', 'test-run-failed', 'wrong-trigger', 'missing-step', 'wrong-step', 'asked-needlessly']) assert.ok(b.cats.includes(k), `${k} in ${b.cats}`);
  assert.ok(b.score < 20, String(b.score));
});

test('the grader: a vague request is right to ask and build nothing; an edit that drops existing steps is caught', async () => {
  const v = caseOf('vague-automate-business');
  assert.deepEqual(G.grade(E, v, buildOf(v, flowOf([], []), { asks: [[{ question: 'What kind of business is it?' }]] }), { status: 'done' }, null).cats, []);
  assert.ok(G.grade(E, v, buildOf(v, flowOf([node('s', 'manual'), node('t', 'notify', { message: 'x' })], chain('s', 't'))), { status: 'done' }, null).cats.includes('didnt-ask'));
  const ed = caseOf('edit-add-slack');
  const before = E.TEMPLATES.find((t) => t.id === ed.existing.template).make();
  const after = { ...before, nodes: [...before.nodes.slice(1), node('post', 'discord', { connection: 'Study group' })], edges: [] };
  const g = G.grade(E, ed, { ...buildOf(ed, after), before }, { status: 'done' }, null);
  assert.ok(g.cats.includes('broke-existing'), String(g.cats));
});

test('pipeline_connections: what is connected here by name, never a key; the guide points to it and to the newer steps (audit H3)', async () => {
  const info = {
    connections: [{ name: 'OpenAI key', kind: 'bearer', hosts: ['api.openai.com'], hint: '****abcd', value: 'sk-SECRET-should-never-show' }, { name: 'My Google', kind: 'oauth', hosts: ['www.googleapis.com'], signIn: true }],
    apis: [{ name: 'Shop API', baseUrl: 'https://shop.example.com/v1', connection: 'Shop key', ops: [{ id: 'listOrders', method: 'GET', path: '/orders', changes: false }, { id: 'refund', method: 'POST', path: '/refunds', changes: true }] }],
    mcp: [{ url: 'https://mcp.notion.com/mcp', name: 'Notion', connection: 'Notion sign-in', tools: [{ name: 'search', changes: false }, { name: 'create-page', changes: true }] }],
    services: [{ name: 'My Flux', kinds: ['image'], connection: 'Flux key', price: { amount: 0.03, unit: 'image' } }]
  };
  const e = editor();
  e.tools = E.pipelineTools({ get: () => e.flow, commit() {}, run: async () => '', dryRun: async () => ({}), lastRun: () => null, connections: async () => info });
  const t = e.tools.find((x) => x.name === 'pipeline_connections');
  assert.ok(t, 'the tool is offered');
  const out = await t.run({});
  for (const s of ['“OpenAI key”: key for api.openai.com', '“My Google”: sign-in', '“Shop API”', 'listOrders [GET /orders]', 'refund [POST /refunds, changes things]', 'api:<API name>#<operation>', '“Notion” https://mcp.notion.com/mcp', 'create-page (changes things)', 'mcp:<url>#<tool>', '“My Flux”: image, $0.03 per image', 'provider "custom"']) assert.ok(out.includes(s), s);
  assert.doesNotMatch(out, /SECRET|\*\*\*\*abcd/, 'no key or hint');
  // Nothing connected, and an editor that can't list: plain answers.
  assert.match(E.describeConnections({}), /Saved connections: none yet/);
  const bare = E.pipelineTools({ get: () => e.flow, commit() {}, run: async () => '', dryRun: async () => ({}), lastRun: () => null }).find((x) => x.name === 'pipeline_connections');
  assert.match(await bare.run({}), /Ask the person/);
  // The guide sends the builder there first, and names the newer steps.
  assert.match(E.PIPELINE_GUIDE_FULL, /Never ask what you can look up \(pipeline_read, pipeline_connections/);
  for (const ty of ['gen-lipsync', 'gen-upscale', 'gen-interpolate', 'gen-cutout', 'gen-foley', 'gen-transcribe', 'gen-clone', 'gen-vedit', 'gen-perform', 'dialogue on', 'claude-session', 'dir-storyboard']) assert.ok(E.PIPELINE_GUIDE_FULL.includes(ty), ty);
});
