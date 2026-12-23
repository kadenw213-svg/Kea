// The Web agent’s “Most tokens for the run” on a person’s own Claude plan: the real step (nodes/web.ts), chat loop
// (lib/assistant.ts) and chat store, with a scripted stand-in for Claude Code’s event stream. No real AI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const esbuild = require('esbuild');
const abs = (p) => path.resolve(root, p).replace(/\\/g, '/');
const proxy = (names) => names.map((n) => `export const ${n} = (..._a) => undefined;`).join('\n');

const stubs = {
  'src/lib/api': `const S = globalThis.__S; export const api = { pipelinesWeb: async (op) => op === 'agent-start' ? { id: 'ag', problems: [] } : op === 'agent-end' ? { log: [], refused: [], captcha: [] } : [], usage: { add: async () => {} },
    tools: { said() {} }, // (what the person typed, for the gate: assistant.ts noteTyped)
    aiEngine: { onEvent: (cb) => { S.cb = ({ id, ev }) => { for (const e of S.events(id, ev)) cb({ run: id, ev: e }); }; return () => {}; }, stop: async () => { S.stops.push(S.turn); return true; }, run: (id, spec) => S.send(id, spec) }, assistant: { stop: () => {} } };`,
  'src/core/settings': `export const setting = (k) => k === 'ai.engine' ? 'claude-code' : k === 'ai.model' ? 'claude-opus-5-5' : undefined; export const openSettings = () => {}; export const useSettings = { getState: () => ({ values: {}, set: () => {} }), subscribe: () => () => {} };`,
  'src/store': `export const editorRegistry = new Map(); export const useTabs = { getState: () => ({ tabs: [], activeId: null }), subscribe: () => () => {} }; export const toast = () => {};`,
  'src/lib/selections': `export const useSelections = { getState: () => ({ selections: {} }) };`,
  'src/lib/editorTools': `export const toolsFor = () => []; export const checkScholar = async () => false; export const picture = async () => null; export const summary = () => ''; export const runToolHeadless = async () => ({ ok: true, text: '' });`,
  'src/lib/attachments': proxy(['contentBlock', 'describeAttachment']),
  'src/lib/assignmentContext': proxy(['assignmentOf', 'assignmentSig', 'assignmentText', 'fileKey', 'onFileKeyChange']),
  'src/lib/docNotes': proxy(['notesOf', 'notesSig']),
  'src/lib/projects': proxy(['projectOfTab']),
  'src/lib/contextNotes': `export const notesForTurn = async () => ({ block: '', used: [] }); export const captureTurn = async () => ({ saved: [], skipped: [] });`,
  'src/lib/contextCards': `export const cardsOn = () => false; export const cardsForMessage = async () => [];`,
  'src/lib/problemReports': `export const autoReport = () => {};`,
  'src/lib/backgroundTabs': `export const settle = () => {};`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`
};
const wanted = new Map(Object.entries(stubs).map(([k, v]) => [path.resolve(root, k).toLowerCase(), v]));
const plugin = {
  name: 'stubs',
  setup(b) {
    b.onResolve({ filter: /\?(url|raw)$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace(/\?\w+$/, '')), namespace: 'text' }));
    b.onLoad({ filter: /.*/, namespace: 'text' }, (a) => ({ contents: fs.existsSync(a.path) ? fs.readFileSync(a.path, 'utf8') : '', loader: 'text' }));
    b.onResolve({ filter: /.*/ }, (a) => {
      if (!a.path.startsWith('.') && !path.isAbsolute(a.path)) return null;
      const f = path.resolve(a.resolveDir || root, a.path).replace(/\.(ts|tsx|js|mjs|cjs)$/, '').toLowerCase();
      return wanted.has(f) ? { path: f, namespace: 'stub' } : null;
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: wanted.get(a.path), loader: 'ts', resolveDir: root }));
  }
};


// Agent turns that each re-read a growing history and write 15,000 new tokens to the cache.
const S = (globalThis.__S = {});
// (What Claude Code prints becomes the engine's events exactly as in the main process: claudeCodeEngine.cjs.)
require('../worker/electronStub.cjs');
const engine = require('../../electron/core/engine/claudeCodeEngine.cjs');
const states = new Map();
S.events = (id, ev) => {
  if (!states.has(id)) states.set(id, engine.newState());
  return engine.eventsOf(states.get(id), ev, (n) => n);
};
const script = (turns) => async (id) => {
  let cr = 0, cw = 0, out = 0;
  for (let i = 1; i <= turns; i++) {
    S.turn = i;
    const t = { input_tokens: 10, cache_read_input_tokens: 15000 * i, cache_creation_input_tokens: 15000, output_tokens: 500 };
    cr += t.cache_read_input_tokens; cw += t.cache_creation_input_tokens; out += t.output_tokens;
    // (Claude Code sends one event per content block, with the same message id and usage.)
    for (const content of [[{ type: 'text', text: 'Looking.' }], [{ type: 'tool_use', id: 't' + i, name: 'mcp__kea__web_open', input: {} }]])
      S.cb({ id, ev: { type: 'assistant', message: { id: 'm' + i, usage: t, content } } });
    await new Promise((r) => setTimeout(r, 1));
    if (S.stops.length) return { session: 's', stopped: true };
  }
  S.cb({ id, ev: { type: 'assistant', message: { id: 'end', content: [{ type: 'text', text: 'All done: here is the summary.' }] } } });
  S.cb({ id, ev: { type: 'result', subtype: 'success', usage: { input_tokens: 10 * turns, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, output_tokens: out } } });
  return { session: 's' };
};

globalThis.window = globalThis;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-cap-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({ stdin: { contents: `export * from '${abs('packs/pipelines/lib/pure.ts')}'; import '${abs('packs/pipelines/lib/nodes/web.ts')}';`, resolveDir: abs('packs/pipelines/lib'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'error', plugins: [plugin], define: { 'import.meta.env.DEV': 'false' } });
const W = require(outfile);

async function run(turns, maxTokens) {
  Object.assign(S, { stops: [], turn: 0, send: script(turns) });
  const node = { id: 'w', type: 'webagent', title: 'w', x: 0, y: 0, config: { ...W.defaultConfig('webagent'), goal: 'Find prices', sites: 'shop.example.com', collectMode: 'summary', maxTokens } };
  const host = { tabId: 'pipe', folder: dir, ask: async () => ({ files: [] }), opened() {}, onStop() {} };
  const r = (await W.executeFlow({ flow: { v: 1, name: 'T', nodes: [node], edges: [] }, execId: 'x' + turns, trigger: 'manual', host, stopped: () => false, sleep: async () => {} })).nodes.w;
  return JSON.stringify(r);
}

test('a run on the own plan is stopped while it runs, once past its token limit', async () => {
  const r = await run(20, 150000);
  assert.equal(S.stops.length, 1);
  // (Turn 6 passes it: 15,510 a turn as billed, plus a tenth of the growing re-read.)
  assert.ok(S.stops[0] <= 8, `stopped at turn ${S.stops[0]}`);
  assert.match(r, /stopped at the token limit/);
});

test('a run that finished by itself is not said to have been stopped', async () => {
  const r = await run(2, 150000);
  assert.deepEqual(S.stops, []);
  assert.doesNotMatch(r, /stopped at/);
});
