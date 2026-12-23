// Which AI each box runs on (2026-12-11): every step that calls an AI keeps its own model, so two boxes of the same type
// run on different models (one asks on a cheap model; a later box the person adds checks that answer on a stronger
// one, with its own instructions). A box's own choice wins over the pipeline's Which AI does what and Settings; a box
// on Default (or an old pipeline whose step has no choice saved) runs as before. The model chip on the box renders,
// and says when its AI isn't connected on this PC. No real AI: the app's AI and main process are stand-ins.
//   node --test packs/pipelines/test/stepModel.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src, root } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
const S = { calls: [], claude: 0, settings: {} };
let P;

const STUBS = {
  'src/lib/api': `export const api = {
    ownAi: async (op, args) => { const S = globalThis.__SM; if (op === 'list') return { connections: [{ id: 'c1', name: 'My OpenAI', provider: 'openai', customModels: [] }], providers: [{ id: 'openai', label: 'OpenAI' }], allowed: true }; if (op !== 'complete') return {}; S.calls.push(args); return { text: '[' + args.model + '] ' + args.prompt.slice(-60), usage: { input: 10, output: 5 }, model: args.model }; },
    assistant: { send: async () => { globalThis.__SM.claude++; return { content: [{ type: 'text', text: 'From Claude' }], usage: { input_tokens: 1, output_tokens: 1 }, model: 'claude-sonnet-5-5' }; }, stop: async () => true },
    usage: { add: async () => {} },
    pipelinesLocal: async () => ({})
  };`,
  'src/store': `export const editorRegistry = new Map(); export const ask = async () => 'ok'; export const toast = () => {}; export const useTabs = { getState: () => ({ tabs: [] }) }; export const prompt = async () => null;`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`,
  'src/lib/assistant': `export const ask = async () => {}; export const stop = () => {}; export const onKea = () => true; export const onOwnPlan = () => false; export const capModel = (m) => m;`,
  'src/core/settings': `export const setting = (k) => globalThis.__SM.settings[k]; export const useSettings = Object.assign(() => undefined, { getState: () => ({ values: globalThis.__SM.settings }) }); export const openSettings = () => {};`,
  'src/components/assistant/assistantStore': `export const useAssistant = { getState: () => ({ chats: {}, set() {} }) }; export const chatOf = () => ({ items: [], usage: {} });`
};

before(async () => {
  globalThis.__SM = S;
  P = await bundleWith(
    [
      `export * from '${src('packs/pipelines/lib/pure.ts')}';`,
      `import '${src('packs/pipelines/lib/nodes/presets.ts')}';`,
      `import '${src('packs/pipelines/lib/guidelineSpecs.ts')}';`,
      `import '${src('packs/pipelines/lib/webSpecs.ts')}';`,
      `import '${src('packs/pipelines/lib/nodes/compare.ts')}';`,
      `import '${src('packs/pipelines/lib/directorSpecs.ts')}';`,
      `import '${src('packs/pipelines/lib/localSpecs.ts')}';`,
      `import '${src('packs/pipelines/lib/nodes/claudeSession.ts')}';`,
      `export * from '${src('packs/pipelines/lib/stepModel.ts')}';`
    ].join('\n'),
    STUBS
  );
});

const flowOf = (nodes, edges, settings) => ({ v: 1, name: 'T', ...(settings ? { settings } : {}), nodes: nodes.map(([id, type, config = {}]) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } })), edges: edges.map(([from, to]) => ({ from, to })) });
const run = (flow) => P.executeFlow({ flow, execId: 'x', trigger: 'test', host: { tabId: 't', folder: os.tmpdir(), ask: async () => ({ files: [] }), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {}, seed: [{ json: {}, text: 'What is 17 × 23?' }] });
const reset = (settings = {}) => Object.assign(S, { calls: [], claude: 0, settings });
const models = () => S.calls.map((c) => c.model);

test('every step that calls an AI has its own model choice; other steps have none', () => {
  const slot = (type, config = {}) => P.modelSlotOf({ type, config: { ...P.defaultConfig(type), ...config } });
  for (const t of ['ai', 'ai-write', 'ai-summarize', 'ai-extract', 'ai-classify', 'ai-guidelines', 'search', 'webagent', 'dir-storyboard', 'dir-bible', 'dir-keyframes', 'dir-pick', 'dir-review']) {
    const s = slot(t);
    assert.ok(s, `${t} has a model choice`);
    assert.equal(s.kind, 'brain', t);
    assert.equal(s.key, 'model', t);
  }
  assert.deepEqual([slot('compare', { mode: 'judge' })?.key, slot('compare', { mode: 'judge' })?.taskKind], ['judgeModel', 'judging']);
  assert.equal(slot('compare', { mode: 'human' }), null, 'Compare without its AI judge calls no AI');
  assert.equal(slot('ai-local').kind, 'local');
  assert.equal(slot('claude-session').kind, 'claude-code');
  for (const t of ['set', 'flowInput', 'if', 'transcribe', 'ocr']) assert.equal(slot(t), null, t);
});

test('two boxes of the same type: each runs on its own model, and the later box checks the first one’s answer', async () => {
  reset({ 'pipelines.ai.writing': 'own:c1:settings-model', 'pipelines.model': 'own:c1:all-model' });
  const f = flowOf(
    [
      ['in', 'flowInput'],
      ['ask', 'ai-write', { instructions: 'Answer the question', model: 'own:c1:cheap-model' }],
      ['check', 'ai-write', { instructions: 'Check this answer and fix mistakes: {{ $text }}', model: 'own:c1:strong-model' }]
    ],
    [['in', 'ask'], ['ask', 'check']],
    { ai: { writing: 'own:c1:flow-model' } }
  );
  const r = await run(f);
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.deepEqual(models(), ['own:c1:cheap-model', 'own:c1:strong-model'], 'each box on its own model, over the pipeline’s and Settings’ choices');
  assert.match(S.calls[1].prompt, /\[own:c1:cheap-model\]/, 'the checking box got the first box’s answer');
  assert.match(r.nodes.check.items[0].text, /^\[own:c1:strong-model\]/);
  assert.equal(S.claude, 0);
});

test('Default follows the pipeline’s choice, then Which AI does what, then All AI steps; old steps without the field too', async () => {
  const box = (config) => [['in', 'flowInput'], ['w', 'ai-write', { instructions: 'A note', ...config }]];
  const old = () => {
    const f = flowOf(box({}), [['in', 'w']]);
    delete f.nodes[1].config.model;
    return f;
  };
  reset({ 'pipelines.ai.writing': 'own:c1:settings-model', 'pipelines.model': 'own:c1:all-model' });
  await run(flowOf(box({ model: 'default' }), [['in', 'w']], { ai: { writing: 'own:c1:flow-model' } }));
  await run(flowOf(box({ model: 'default' }), [['in', 'w']]));
  await run(old());
  assert.deepEqual(models(), ['own:c1:flow-model', 'own:c1:settings-model', 'own:c1:settings-model']);
  reset({ 'pipelines.model': 'own:c1:all-model' });
  await run(old());
  assert.deepEqual(models(), ['own:c1:all-model']);
  // (Nothing chosen anywhere: Claude on the usual route, as before.)
  reset({});
  const r = await run(old());
  assert.equal(r.nodes.w.items[0].text, 'From Claude');
  assert.deepEqual([S.claude, S.calls.length], [1, 0]);
  assert.equal(P.stepModelValue(old().nodes[1]), 'default', 'an old step reads as Default');
});

test('a box on an AI that isn’t connected here stops with what to connect, never running elsewhere', async () => {
  reset({});
  const r = await run(flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'A note', model: 'own:gemini:gemini-3.8-flash' }]], [['in', 'w']]));
  assert.equal(r.nodes.w.status, 'failed');
  assert.match(r.nodes.w.error, /isn’t connected on this PC|was removed from this PC/);
  assert.deepEqual([S.claude, S.calls.length], [0, 0]);
});

test('the chip’s words', () => {
  assert.equal(P.chipLabel('Default (Writing → Claude)'), 'Default: Claude');
  assert.equal(P.chipLabel('Default (Judging & comparing → Claude Opus 5.5 (your plan))'), 'Default: Claude Opus 5.5 (your plan)');
  assert.equal(P.chipLabel('gpt-6.2-sol'), 'gpt-6.2-sol');
  const cc = P.modelSlotOf({ type: 'claude-session', config: {} });
  assert.equal(P.plainModelLabel(cc, ''), 'Claude Code · default');
  assert.equal(P.plainModelLabel(cc, 'opus'), 'Claude Code · Opus');
  assert.equal(P.plainModelLabel(cc, 'claude-opus-5-5'), 'Claude Code · claude-opus-5-5');
});

test('the chip renders on the box, with "not connected here" when its AI isn’t on this PC', async () => {
  const entry = path.join(os.tmpdir(), `kea-chip-${process.pid}.tsx`);
  fs.writeFileSync(entry, [`export { ModelChipView } from ${JSON.stringify(path.join(root, 'packs/pipelines/ui/flow/ModelChip.tsx'))};`, `export { createElement } from 'react';`, `export { renderToStaticMarkup } from 'react-dom/server';`].join('\n'));
  const out = entry.replace(/\.tsx$/, '.cjs');
  // (Only the chip's view: the stores and the picker are stand-ins.)
  const stub = { name: 'chip-stub', setup: (b) => { b.onResolve({ filter: /components\/BrainPicker$/ }, () => ({ path: 'bp', namespace: 'chip-stub' })); b.onLoad({ filter: /.*/, namespace: 'chip-stub' }, () => ({ contents: 'export const BrainPicker = () => null; export const useBrainEnv = () => ({});', loader: 'js' })); } };
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent', nodePaths: [path.join(root, 'node_modules')], plugins: [stub], loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'import.meta.env.DEV': 'false' } });
  const M = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
  const ok = M.renderToStaticMarkup(M.createElement(M.ModelChipView, { label: 'Default: Claude', title: 'Default (Writing → Claude)', kind: 'brain' }));
  assert.match(ok, /data-testid="flow-model-chip"/);
  assert.match(ok, />Default: Claude</);
  assert.doesNotMatch(ok, /not connected here/);
  const missing = M.renderToStaticMarkup(M.createElement(M.ModelChipView, { label: 'gemini-3.8-flash', title: 'x', kind: 'brain', missing: true }));
  assert.match(missing, /class="fl-model-chip missing/);
  assert.match(missing, /not connected here/);
});
