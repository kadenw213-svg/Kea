// "Your own AI" in pipelines (Kea 0.137): the AI presets (Write, Summarize, Extract fields, Classify) run on the model
// a step picks: one of the person's own connections ("own:<id>:<model>", through the main process), a model on this PC
// ("local:llm/…"), or Claude on the usual route. The app's AI and main process are stand-ins (stubBundle.mjs).
//   node --test test/ownai/route.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';

const S = { calls: [], claude: 0, settings: {}, answer: null, local: [] };
let P, O;

const STUBS = {
  'src/lib/api': `export const api = {
    ownAi: async (op, args) => { const S = globalThis.__O; S.calls.push({ op, args }); if (op === 'list') return { connections: [{ id: 'c1', name: 'My OpenAI', provider: 'openai', customModels: [] }], providers: [], allowed: true }; return S.answer(op, args); },
    assistant: { send: async () => { globalThis.__O.claude++; return { content: [{ type: 'text', text: 'From Claude' }], usage: { input_tokens: 1, output_tokens: 1 }, model: 'claude-sonnet-5-5' }; }, stop: async () => true },
    usage: { add: async () => {} },
    pipelinesLocal: async (op, args) => { globalThis.__O.local.push({ op, args }); if (op === 'state') return { key: args.key, installed: true, size: 1, have: 1, download: null }; return { text: '{"total": 7, "vendor": "Local shop"}' }; }
  };`,
  'src/store': `export const editorRegistry = new Map(); export const ask = async () => 'ok'; export const toast = () => {}; export const useTabs = { getState: () => ({ tabs: [] }) }; export const prompt = async () => null;`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`,
  'src/lib/assistant': `export const ask = async () => {}; export const stop = () => {}; export const onKea = () => true; export const onOwnPlan = () => false; export const capModel = (m) => m;`,
  'src/core/settings': `export const setting = (k) => globalThis.__O.settings[k]; export const useSettings = () => undefined; export const openSettings = () => {};`,
  'src/components/assistant/assistantStore': `export const useAssistant = { getState: () => ({ chats: {}, set() {} }) }; export const chatOf = () => ({ items: [], usage: {} });`
};

before(async () => {
  globalThis.__O = S;
  P = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}'; export { usePlus, routeOf } from '${src('src/core/account/plus.ts')}'; import '${src('packs/pipelines/lib/nodes/presets.ts')}';`, STUBS);
  O = await bundleWith(`export * from '${src('src/lib/ownAi.ts')}';`, STUBS);
});

const flowOf = (nodes, edges) => ({ v: 1, name: 'T', nodes: nodes.map(([id, type, config = {}]) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } })), edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const run = (flow, seed) => P.executeFlow({ flow, execId: 'x', trigger: 'test', host: { tabId: 't', folder: os.tmpdir(), ask: async () => ({ files: [] }), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {}, seed });
const reset = (answer, settings = {}) => Object.assign(S, { calls: [], claude: 0, local: [], settings, answer });
const extract = (model) => flowOf([['in', 'flowInput'], ['x', 'ai-extract', { model, fields: [{ name: 'total', what: 'the amount', kind: 'number' }, { name: 'vendor', what: 'who sent it', kind: 'text' }] }]], [['in', 'x']]);
const SEED = [{ json: {}, text: 'Invoice from Acme, total $12.50' }];

test('Extract fields on one of your own models: sent to your connection with the schema, never to Kea’s AI', async () => {
  reset(async (op) => (op === 'complete' ? { text: '', data: { total: 12.5, vendor: 'Acme' }, usage: { input: 9, output: 4 }, model: 'gpt-5', provider: 'openai', connection: 'My OpenAI' } : {}));
  const r = await run(extract('own:c1:gpt-5'), SEED);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.x));
  assert.deepEqual([r.nodes.x.items[0].json.total, r.nodes.x.items[0].json.vendor], [12.5, 'Acme']);
  const c = S.calls.find((x) => x.op === 'complete');
  assert.equal(c.args.model, 'own:c1:gpt-5');
  assert.deepEqual(Object.keys(c.args.schema.properties), ['total', 'vendor']);
  assert.match(c.args.prompt, /Invoice from Acme/);
  assert.equal(S.claude, 0, 'Kea’s AI (and any Claude route) is never asked');
});

test('the default model (Settings → Pipelines) can be one of your own: Classify follows it', async () => {
  reset(async (op) => (op === 'complete' ? { text: '{"class":"Urgent","reason":"refund"}', data: { class: 'Urgent', reason: 'refund' }, usage: {}, model: 'llama3.2:3b' } : {}), { 'pipelines.model': 'own:c1:llama3.2:3b' });
  const f = flowOf([['in', 'flowInput'], ['sort', 'ai-classify'], ['u', 'set', { fields: [{ name: 'went', value: 'urgent', type: 'text' }] }]], [['in', 'sort'], ['sort', 'u', 'c1']]);
  const r = await run(f, [{ json: { msg: 'Where is my refund?' } }]);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.equal(r.nodes.u.items[0].json.went, 'urgent');
  assert.equal(S.calls.find((x) => x.op === 'complete').args.model, 'own:c1:llama3.2:3b');
  assert.equal(S.claude, 0);
});

test('a Claude model still goes on the usual route; your own connections aren’t asked', async () => {
  reset(async () => ({ error: 'should not be asked' }));
  const f = flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'A thank-you note', model: 'claude-haiku-5-5' }]], [['in', 'w']]);
  const r = await run(f, [{ json: { name: 'Ana' } }]);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.w));
  assert.equal(r.nodes.w.items[0].text, 'From Claude');
  assert.equal(S.claude, 1);
  assert.equal(S.calls.filter((x) => x.op === 'complete').length, 0);
});

test('a provider’s error stops the step in its plain words', async () => {
  reset(async (op) => (op === 'complete' ? { error: 'Ollama isn’t running at http://localhost:11434. Open the Ollama app (or run “ollama serve”), then try again.', code: 'local_down' } : {}));
  const r = await run(extract('own:c1:qwen2.5:7b'), SEED);
  assert.equal(r.nodes.x.status, 'failed');
  assert.match(r.nodes.x.error, /Ollama isn’t running/);
});

test('a model on this PC (local:llm/…) runs on the downloaded model, with the JSON read from its answer', async () => {
  reset(async () => ({ error: 'no' }));
  const r = await run(extract('local:llm/light'), SEED);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes.x));
  assert.deepEqual([r.nodes.x.items[0].json.total, r.nodes.x.items[0].json.vendor], [7, 'Local shop']);
  const llm = S.local.find((x) => x.op === 'llm');
  assert.equal(llm.args.tier, 'light');
  assert.match(llm.args.system, /JSON object only/);
  assert.equal(S.claude, 0);
});

test('model ids and which steps can use any model', () => {
  assert.deepEqual(O.parseOwnModel('own:abc:llama3.2:3b'), { conn: 'abc', model: 'llama3.2:3b' });
  assert.equal(O.parseOwnModel('own:abc:'), null);
  assert.equal(O.parseOwnModel('claude-opus-5-5'), null);
  assert.equal(O.ownModelId('abc', 'gpt-5'), 'own:abc:gpt-5');
  assert.equal(O.localTextModel('local:llm/best'), 'llm/best');
  assert.equal(O.localTextModel('local:tts/kokoro'), null, 'only text models');
  assert.equal(O.notClaude('own:a:b'), true);
  assert.equal(O.notClaude('claude-sonnet-5-5'), false);
  // (Kea 0.147, "Which AI": every AI step runs on any connected AI; what a step needs is checked per model, brains.test.mjs.)
  for (const t of ['ai-write', 'ai-summarize', 'ai-extract', 'ai-classify', 'compare', 'ai', 'ai-guidelines', 'search', 'webagent']) assert.equal(O.stepTakesAnyModel(t), true, t);
});

// ---------- Kea Plus (core/account/plus.ts): without it, a step on one of your own models runs on Kea's AI instead ----------
const plusState = (allowed, extra = {}) => ({ signedIn: true, allowed, why: allowed ? 'active' : 'notActive', claudePlan: true, owner: false, serverHasPlus: true, available: true, price: '$5 a month', active: allowed, status: allowed ? 'active' : 'canceled', since: null, renews: null, endsAt: null, checkedAt: 1, unreachable: false, problem: '', waiting: null, lastWait: null, ...extra });

test('Kea Plus off: a step on one of your own models runs on Kea’s AI and says so; it doesn’t fail', async () => {
  P.usePlus.setState({ state: plusState(false) });
  try {
    reset(async () => ({ error: 'should not be asked' }));
    const f = flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'A thank-you note', model: 'own:c1:gpt-5' }]], [['in', 'w']]);
    const r = await run(f, [{ json: { name: 'Ana' } }]);
    assert.equal(r.status, 'done', JSON.stringify(r.nodes.w));
    assert.equal(r.nodes.w.items[0].text, 'From Claude');
    assert.equal(S.claude, 1);
    assert.equal(S.calls.filter((x) => x.op === 'complete').length, 0, 'the own connection isn’t asked');
    assert.match(JSON.stringify(r.nodes.w), /Ran on Kea’s AI, not gpt-5.*Kea Plus/);
    // Kea Plus on again: back to the connection.
    P.usePlus.setState({ state: plusState(true) });
    reset(async (op) => (op === 'complete' ? { text: 'From my model', data: null, usage: {}, model: 'gpt-5' } : {}));
    const r2 = await run(f, [{ json: { name: 'Ana' } }]);
    assert.equal(r2.nodes.w.items[0].text, 'From my model');
    assert.equal(S.claude, 0);
  } finally {
    P.usePlus.setState({ state: null });
  }
});

test('the AI route follows the engine chosen in Settings → AI; Kea Plus doesn’t change it', () => {
  const c = (engine, model = '') => ({ engine, model, effort: 'medium' });
  assert.equal(P.routeOf(c('claude-code'), plusState(true)), 'plan');
  assert.equal(P.routeOf(c('claude-code'), plusState(false)), 'plan', 'no Kea Plus needed for your own plan');
  assert.equal(P.routeOf(c('api', 'own:c1:gpt-5'), plusState(false)), 'own');
  assert.equal(P.routeOf(c('claude-code'), plusState(true, { claudePlan: false })), 'kea', 'the plan switched off by the account server');
  assert.equal(P.routeOf(c('api', 'own:c1:gpt-5'), plusState(true, { claudePlan: false })), 'own');
  assert.equal(P.routeOf(c('kea-account'), plusState(true)), 'kea');
  assert.equal(P.routeOf(c('claude-code'), null), 'plan', 'not loaded yet: the main process decides');
});
