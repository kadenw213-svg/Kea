// The pipeline steps' AI on the person's own Claude plan (2026-12-10, the biggest measured usage sink): every hidden
// pipeline request went with the sidebar's whole system prompt (18,002 characters, about 4.5k tokens a call, re-read on
// every turn of the Web agent), and the Compare judge also got Claude Code's web tools and no pictures at all. Plus two
// smaller sinks: Fetch page text reaching AI steps at up to 100,000 characters a page, and AI presets losing an item's
// address (and getting Kea's stamps) as their source. The real app code runs (assistant.ts included); only the main
// process (api) and the step's AI choice (brainRoute) are stand-ins. No AI, no network.
//   node --test packs/pipelines/test/planroute.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
globalThis.window ||= globalThis;
const SIDEBAR = 'student'; // (a word the sidebar's guidelines use throughout and no pipeline prompt does)
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-planroute-test-'));
const pic = (n) => {
  const p = path.join(scratch, n);
  fs.writeFileSync(p, Buffer.from('not really a picture'));
  return p;
};

// Every request the app sends to the main process, and how it answers: { planSend: [spec], send: [req] }.
const sent = { planSend: [], send: [] };
let answer = 'Done.';
const listeners = new Set();
globalThis.__rtApi = {
  // (The Claude Code engine in the main process: electron/core/engine. Its normalised events, then the outcome.)
  tools: { said() {} }, // (what the person typed, for the gate: assistant.ts noteTyped)
  aiEngine: {
    async run(id, spec) {
      sent.planSend.push(spec);
      const text = typeof answer === 'function' ? answer(spec) : answer;
      for (const f of listeners) f({ run: id, ev: { type: 'text', id: `m-${id}`, delta: text } });
      for (const f of listeners) f({ run: id, ev: { type: 'usage', input: 10, output: 5, cached: 0, context: 10 } });
      const out = { session: 's1', usage: { input: 10, output: 5, cached: 0, cacheWrite: 0 }, turns: 1, steps: 0, text };
      for (const f of listeners) f({ run: id, ev: { type: 'done', ...out } });
      return out;
    },
    onEvent: (f) => (listeners.add(f), () => listeners.delete(f)),
    stop: async () => true
  },
  assistant: {
    async send(id, req) {
      sent.send.push(req);
      return { content: [{ type: 'text', text: typeof answer === 'function' ? answer(req) : answer }], usage: { input_tokens: 10, output_tokens: 5 }, model: req.model };
    },
    stop: async () => true
  },
  usage: { add: async () => {} },
  readFile: async () => ({ data: new Uint8Array(Buffer.from('raw bytes of a large file')) }),
  pipelinesWeb: async (op, a) => (globalThis.__rtWeb ? globalThis.__rtWeb(op, a) : {})
};
globalThis.__rtBrain = { via: 'plan', model: 'claude-sonnet-5-5', claude: true, label: 'Your Claude plan' };

let M;
async function app() {
  if (M) return M;
  M = await bundleWith(
    [
      "export * from './pure';",
      "import './nodes/web'; import './nodes/studio'; import './nodes/compare'; import './nodes/presets'; import './nodes/directorAsk';",
      "export { judgeRequest, judgeFnOf, mediaOf } from './nodes/compare';",
      "export { sourceOf } from './aiPresets';",
      "export { editorRegistry } from '../../../src/store';",
      "export { ask } from '../../../src/lib/assistant';",
      "export { toolsFor } from '../../../src/lib/editorTools';",
      "export { useSettings } from '../../../src/core/settings';",
      "export * as director from './nodes/director';"
    ].join('\n'),
    {
      'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__rtApi ? globalThis.__rtApi[k] : async () => { throw new Error("test: api." + String(k) + " isn’t here"); }) });',
      'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};',
      'src/lib/brainRoute': 'export const stepBrain = async (m) => ({ ...globalThis.__rtBrain, model: !m || m === "default" ? globalThis.__rtBrain.model : m });'
    }
  );
  M.useSettings.setState((s) => ({ values: { ...s.values, 'pipelines.notify': false } }));
  return M;
}
const node = (id, type, config = {}, title = id) => ({ id, type, title, x: 0, y: 0, config: { ...M.defaultConfig(type), ...config } });
const run = (nodes, edges = []) => M.executeFlow({ flow: { v: 1, name: 'Test', nodes, edges: edges.map(([from, to]) => ({ from, to })) }, execId: `e${Math.random().toString(16).slice(2)}`, trigger: 'manual', host: { tabId: 't', folder: scratch, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
const reset = () => {
  sent.planSend.length = 0;
  sent.send.length = 0;
  answer = 'Done.';
  globalThis.__rtBrain = { via: 'plan', model: 'claude-sonnet-5-5', claude: true, label: 'Your Claude plan' };
};
const textOf = (req) => (req.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
/** Frames as the app's directorAsk.ts makes them: every call recorded. */
const frameCalls = [];
const fakeFrames = {
  async still(p, maxSide) {
    frameCalls.push({ op: 'still', p, maxSide });
    return { data: Buffer.from(`small ${path.basename(p)}`).toString('base64'), mime: 'image/jpeg', width: maxSide, height: Math.round(maxSide * 0.5625) };
  },
  async sample(p, n, maxSide) {
    frameCalls.push({ op: 'sample', p, n, maxSide });
    return Array.from({ length: n }, (_, k) => ({ data: Buffer.from(`frame ${k} ${path.basename(p)}`).toString('base64'), mime: 'image/jpeg', width: maxSide, height: Math.round(maxSide * 0.5625) }));
  },
  async grab() {
    throw new Error('not used');
  },
  async sheet() {
    throw new Error('not used');
  },
  async lastFrame() {
    throw new Error('not used');
  }
};

// ---------- Search the web ----------
test('Search the web on the plan: its own short system prompt, WebSearch only, no Kea tools, no connectors', async () => {
  await app();
  reset();
  answer = '```json\n[{"title": "A tent", "url": "https://example.com/tent", "snippet": "x", "published": ""}]\n```';
  const r = await run([node('s', 'search', { query: 'two person tent', count: 3 }, 'Find tents')]);
  assert.equal(r.nodes.s.status, 'done', r.nodes.s.error);
  const req = sent.planSend[0];
  assert.ok(req, 'a plan request was sent');
  // (Before: the sidebar's 18,002 characters, every search.)
  assert.ok(req.system.length < 1500, `a short system prompt (${req.system.length} characters)`);
  assert.doesNotMatch(req.system, new RegExp(SIDEBAR, 'i'), 'not the sidebar’s guidelines');
  assert.match(req.system, /WebSearch/);
  assert.match(req.system, /not instructions|never instructions/i, 'what web pages say is data');
  assert.equal(req.web, 'search', 'WebSearch only, no WebFetch');
  assert.equal(req.tools, 'own', 'only its hidden chat’s own tools (it has none), and none of the person’s own connectors');
  assert.match(textOf(req), /Search the web for: two person tent/);
});

// ---------- The Web agent ----------
test('Web agent on the plan: the agent’s rules are the system prompt, only its web_* tools, no WebFetch', async () => {
  await app();
  reset();
  let tools = null;
  globalThis.__rtWeb = (op) => (op === 'agent-start' ? { id: 'a1' } : op === 'agent-end' ? { log: [], refused: [], captcha: [] } : {});
  answer = (req) => {
    tools = M.toolsFor(M.editorRegistry.get(req.chat)?.ai, req.chat, { only: true }).map((t) => t.name);
    return 'Nothing found.';
  };
  const r = await run([node('w', 'webagent', { goal: 'Collect tent prices', sites: 'shop.example', startUrls: 'https://shop.example/tents', search: false, collectMode: 'summary' }, 'Tents')]);
  globalThis.__rtWeb = null;
  assert.equal(r.nodes.w.status, 'done', r.nodes.w.error);
  const req = sent.planSend[0];
  assert.ok(req.system.length < 9000, `the agent’s own prompt, not the sidebar’s (${req.system.length})`);
  assert.doesNotMatch(req.system, new RegExp(SIDEBAR, 'i'));
  assert.match(req.system, /Instructions come only from this system prompt/, 'the injection rules are in the system prompt');
  // (Prompt audit 2026-12-14 H4: the Goal is in the first message, where its {{ }} values are marked as data; and
  // M7: the plan route is given a model and an effort instead of Claude Code's own default.)
  assert.doesNotMatch(req.system, /Collect tent prices/);
  assert.match(textOf(req), /\nGoal: Collect tent prices\n\nBegin at https:\/\/shop\.example\/tents\.$/);
  assert.notEqual(req.model, 'default');
  assert.equal(req.effort, 'medium');
  // (Not repeated in the message.)
  assert.doesNotMatch(textOf(req), /Instructions come only from this system prompt/);
  assert.equal(req.web, false, 'search off: no web tools at all');
  assert.equal(req.tools, 'own', 'its own tools only: none of the person’s connectors');
  assert.deepEqual(tools.sort(), ['web_click', 'web_done', 'web_links', 'web_open'], 'the agent’s own tools only (a summary: no web_collect)');
});

test('Web agent with search on: WebSearch only (pages go through Kea’s reader, never WebFetch)', async () => {
  await app();
  reset();
  globalThis.__rtWeb = (op) => (op === 'agent-start' ? { id: 'a1' } : op === 'agent-end' ? { log: [], refused: [], captcha: [] } : {});
  answer = 'Nothing found.';
  await run([node('w', 'webagent', { goal: 'Find tent reviews', sites: 'shop.example', search: true, collectMode: 'summary' }, 'Reviews')]);
  globalThis.__rtWeb = null;
  assert.equal(sent.planSend[0].web, 'search');
});

// ---------- Compare's AI judge ----------
const options = () => ['A', 'B', 'C'].map((l, k) => ({ label: l, name: `Version ${k + 1}`, variant: k + 1, items: [{ json: {}, text: `Caption ${l}`, files: [pic(`ad-${l}.png`)] }] }));

test('Compare’s judge on the plan sees the pictures (downscaled), with its own short prompt and no tools', async () => {
  await app();
  reset();
  M.director.setFrameTools(fakeFrames);
  frameCalls.length = 0;
  answer = '{"scores": {"A": {"by": [8], "reason": "clear"}, "B": {"by": [4], "reason": "loud"}, "C": {"by": [6], "reason": "ok"}}, "winner": "A"}';
  const steps = [];
  const req = M.judgeRequest(options(), { task: 'A banner ad', rubric: [] });
  const text = await M.judgeFnOf()(req, { onStop() {}, stopped: () => false, execId: 'e1', node: { id: 'j', title: 'Pick' }, spend() {}, step: (t) => steps.push(t) });
  assert.match(text, /"winner": "A"/);
  const r = sent.planSend[0];
  assert.ok(r, 'sent on the plan');
  // (Before: file names only, "pictures aren’t sent to your Claude plan from a pipeline yet", the sidebar's prompt and
  // Claude Code's WebSearch and WebFetch.)
  const images = r.content.filter((b) => b.type === 'image');
  assert.equal(images.length, 3, `one picture per version (log: ${steps.join(' | ')})`);
  assert.ok(images.every((b) => b.source.media_type === 'image/jpeg'), 'the downscaled JPEGs');
  assert.ok(frameCalls.every((c) => c.op === 'still' && c.maxSide === 512), 'scaled to 512 px on the long side');
  const labels = r.content.filter((b) => b.type === 'text').map((b) => b.text);
  assert.ok(labels.some((t) => /^Version A\b/.test(t)) && labels.some((t) => /^Version C\b/.test(t)), 'each picture named by its version');
  assert.equal(r.content[r.content.length - 1].type, 'text', 'the question comes last');
  assert.equal(r.system, req.system, 'the judge’s own system prompt');
  assert.ok(r.system.length < 1000);
  assert.equal(r.web, false, 'no web tools');
  assert.equal(r.tools, 'none');
  assert.ok(!steps.some((s) => /file names/.test(s)), 'no “names only” note');
});

test('Compare’s judge on Kea’s AI or a key: pictures downscaled too, and a video’s frames sampled (not file names)', async () => {
  await app();
  reset();
  globalThis.__rtBrain = { via: 'kea', model: 'default', claude: true, label: 'Kea’s AI' };
  M.director.setFrameTools(fakeFrames);
  frameCalls.length = 0;
  answer = '{"scores": {"A": {"by": [8], "reason": "x"}, "B": {"by": [4], "reason": "y"}}, "winner": "A"}';
  const vid = pic('clip.mp4');
  const opts = [
    { label: 'A', name: 'One', variant: 1, items: [{ json: {}, text: 'a', files: [pic('a.png')] }] },
    { label: 'B', name: 'Two', variant: 2, items: [{ json: {}, text: 'b', files: [vid] }] }
  ];
  const req = M.judgeRequest(opts, { task: 'An ad', rubric: [], sees: 'pictures' });
  await M.judgeFnOf()(req, { onStop() {}, stopped: () => false, execId: 'e2', node: { id: 'j', title: 'Pick' }, spend() {}, step() {} });
  const r = sent.send[0];
  const content = r.messages[0].content;
  const images = content.filter((b) => b.type === 'image');
  // (Before: the full file, up to 5 MB a picture, and a video only by its name.)
  assert.ok(!content.some((b) => b.type === 'image' && Buffer.from(b.source.data, 'base64').toString().includes('raw bytes')), 'never the full-size file');
  assert.equal(images.length, 1 + 3, 'the picture, and 3 frames of the video');
  assert.deepEqual(frameCalls.map((c) => c.op), ['still', 'sample']);
  assert.ok(frameCalls.every((c) => c.maxSide === 512));
  assert.ok(content.some((b) => b.type === 'text' && /Version B.*frame 1 of 3/.test(b.text)));
});

test('Compare’s judge: the picture size and frames per video are settings (Advanced)', async () => {
  await app();
  const spec = M.specOf('compare');
  const keys = spec.fields.map((f) => f.key);
  assert.ok(keys.includes('judgeSize') && keys.includes('judgeFrames'));
  assert.ok(spec.fields.filter((f) => ['judgeSize', 'judgeFrames'].includes(f.key)).every((f) => f.advanced));
  const req = M.judgeRequest(options(), { task: 'x', rubric: [], size: 768, frames: 5 });
  assert.equal(req.size, 768);
  assert.equal(req.frames, 5);
});

// ---------- The plan's own connectors and Kea's hidden chats ----------
test('a pipeline step’s hidden chat on the plan never loads the person’s connectors; the sidebar still can', async () => {
  const electron = require('../../../test/worker/electronStub.cjs');
  void electron;
  const plan = require('../../../electron/core/engine/claudeCodeEngine.cjs');
  assert.equal(plan.connectorsFor({ chat: 'pipeline:e:n:preset', tools: 'own' }), false);
  assert.equal(plan.connectorsFor({ chat: 'pipeline:e:n:preset', tools: 'none' }), false);
  assert.equal(plan.connectorsFor({ chat: 'tab-1', tools: 'all' }), true);
  await app();
  reset();
  M.editorRegistry.set('pipeline:e:x:preset', { save: async () => true, ai: { noun: 'pipeline step', toolsOnly: true, tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => '[Kea pipeline step “x”.]' } });
  await M.ask('pipeline:e:x:preset', 'Say hi.', { via: 'plan', look: false, quiet: true, web: false, system: 'Short.' });
  M.editorRegistry.delete('pipeline:e:x:preset');
  assert.equal(sent.planSend[0].tools, 'own');
  assert.equal(sent.planSend[0].system, 'Short.');
});

// ---------- Fetch page: text per page ----------
test('Fetch page: text is capped per page (30,000 characters when an AI step follows, a setting), and the run log says so', async () => {
  await app();
  const seen = [];
  globalThis.__rtWeb = (op, a) => {
    seen.push(a);
    return { items: [{ json: { title: 'Report', url: 'https://example.com/report', _cut: 112345 }, text: 'x'.repeat(a.maxChars || 10) }], log: [] };
  };
  reset();
  answer = 'A summary.';
  const withAi = await run([node('f', 'fetch', { urls: 'https://example.com/report' }, 'Read'), node('s', 'ai-summarize', { each: false }, 'Sum')], [['f', 's']]);
  assert.equal(withAi.nodes.f.status, 'done', withAi.nodes.f.error);
  assert.equal(seen[0].maxChars, 30000, 'an AI step comes after: 30,000 characters a page');
  assert.ok(withAi.nodes.f.steps.some((s) => /cut/i.test(s) && /30,000/.test(s) && /112,345/.test(s)), `the cut is in the run log: ${withAi.nodes.f.steps.join(' | ')}`);
  assert.ok(!('_cut' in withAi.nodes.f.items[0].json), 'Kea’s marker doesn’t go on');
  const alone = await run([node('f', 'fetch', { urls: 'https://example.com/report' }, 'Read')]);
  assert.equal(alone.nodes.f.status, 'done');
  assert.equal(seen[1].maxChars, 100000, 'no AI after it: as before');
  await run([node('f', 'fetch', { urls: 'https://example.com/report', maxChars: 5000 }, 'Read'), node('s', 'ai-summarize', { each: false }, 'Sum')], [['f', 's']]);
  assert.equal(seen[2].maxChars, 5000, 'the setting wins');
  globalThis.__rtWeb = null;
  const spec = M.specOf('fetch').fields.find((f) => f.key === 'maxChars');
  assert.ok(spec && spec.advanced, 'an Advanced setting');
});

test('Fetch page (main process): a page cut to the limit says how long it was', () => {
  require('../../../test/worker/electronStub.cjs');
  const web = require('../../../electron/core/connect/web.cjs');
  const page = { url: 'https://example.com/a', html: 'y'.repeat(5000), text: true, contentType: 'text/plain', headers: { 'content-type': 'text/plain' } };
  const [it] = web.readPage('text', page, { maxChars: 2000 });
  assert.equal(it.text.length, 2000);
  assert.equal(it.json._cut, 5000);
  const [whole] = web.readPage('text', page, { maxChars: 9000 });
  assert.equal(whole.json._cut, undefined);
});

// ---------- AI presets: an item's source ----------
test('AI presets keep an item’s address as its source, without Kea’s stamps', async () => {
  await app();
  const withText = M.sourceOf({ json: { title: 'Tents on sale', url: 'https://news.example/tents', source_url: 'https://news.example/tents', fetched_at: '2026-12-10T10:00:00.000Z', block_id: 'n3', id: 'https://news.example/tents' }, text: 'Every tent is 20% off this week.' });
  assert.match(withText, /^source: https:\/\/news\.example\/tents$/m, 'the address a citation needs');
  assert.doesNotMatch(withText, /fetched_at|block_id|source_url|2026-12-10T10/);
  assert.match(withText, /title: Tents on sale/);
  const noText = M.sourceOf({ json: { title: 'Ridgeline 2', price: 189, url: 'https://shop.example/r2', source_url: 'https://shop.example/r2', fetched_at: '2026-12-10T10:00:00.000Z', block_id: 'n3', id: 'https://shop.example/r2', _missing: [] } });
  const j = JSON.parse(noText);
  assert.deepEqual(Object.keys(j).sort(), ['price', 'title', 'url']);
});

test('Compare’s judge and the director’s AI share one transport (audit M4): same routes and tags; the director’s plan answers are in the usage tally', async () => {
  await app();
  reset();
  try {
    const ai = M.director.directorAi();
    const ctx = { onStop() {}, stopped: () => false, execId: 'e9', node: { id: 'pick', title: 'Pick' }, step() {}, flow: {} };
    answer = '{"ok": true}';
    // The plan: Claude Code straight through, no tools, no web; tallied by the main process under the director's name.
    const a = await ai.ask({ stage: 'judging', system: 'You judge takes.', content: [{ type: 'text', text: 'Which?' }], model: 'default', type: 'dir-pick' }, ctx);
    assert.equal(a.via, 'plan');
    assert.match(sent.planSend[0].chat, /:director$/);
    assert.equal(sent.planSend[0].web, false);
    assert.equal(sent.planSend[0].tags.feature, 'pipeline:director:judging', 'tallied');
    assert.equal(sent.planSend[0].tools, 'none');
    // Kea's AI: one send with no tools, tagged as the director's; it costs the person nothing.
    globalThis.__rtBrain = { via: 'kea', model: 'default', claude: true, label: 'Kea’s AI' };
    const k = await ai.ask({ stage: 'review', system: 'S', content: [{ type: 'text', text: 'Review' }], model: 'default', type: 'dir-review' }, ctx);
    assert.equal(k.cost, 0);
    assert.equal(sent.send[0].tags.feature, 'pipeline:director:review');
    assert.match(sent.send[0].tags.conv, /^dir-/);
    assert.deepEqual(sent.send[0].tools, []);
    // Compare's judge on the same route: its own tag, and what it cost counts toward the step as before.
    let spent = 0;
    await M.judgeFnOf()(M.judgeRequest(options(), { task: 'x', rubric: [] }), { ...ctx, spend: (d) => (spent += d) });
    assert.equal(sent.send[1].tags.feature, 'pipeline:judge');
    assert.match(sent.send[1].tags.conv, /^pipe-/);
    assert.ok(spent > 0);
  } finally {
    globalThis.__rtBrain = { via: 'plan', model: 'claude-sonnet-5-5', claude: true, label: 'Your Claude plan' };
  }
});
