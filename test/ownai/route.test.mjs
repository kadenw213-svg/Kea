// "Your own AI" in pipelines (Kea 0.137): the AI presets (Write, Summarize, Extract fields, Classify) run on the model
// a step picks: one of the person's own connections ("own:<id>:<model>", through the main process), a model on this PC
// ("local:llm/…"), or Claude on the usual route. The app's AI and main process are stand-ins (stubBundle.mjs).
//   node --test test/ownai/route.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { bundleWith, src } from '../stubBundle.mjs';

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
  'src/core/chat/store': `export const useAssistant = { getState: () => ({ chats: {}, set() {} }) }; export const chatOf = () => ({ items: [], usage: {} });`
};

before(async () => {
  globalThis.__O = S;
  P = await bundleWith(`export { usePlus, routeOf } from '${src('src/core/account/plus.ts')}';`, STUBS);
  O = await bundleWith(`export * from '${src('src/lib/ownAi.ts')}';`, STUBS);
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
