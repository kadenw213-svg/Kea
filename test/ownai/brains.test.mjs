// Many AI at once and "Which AI" (Kea 0.147). No real provider, key, network or AI credit: local stand-in servers speak
// each API shape (Anthropic messages, Gemini generateContent, OpenAI chat completions with tools and streaming).
//   node --test test/ownai/brains.test.mjs
// - main process (electron/core/engine/ownAiProviders.cjs, ownAi.cjs): model lists and key checks, tool loops on all three shapes,
//   streaming, 429 retry, media a provider can't take, keys never in a message, steps naming a provider, recognized keys
//   from Connections becoming connections;
// - the picker's options and states (src/lib/brains.ts): connected brains, "Connect …" when missing, Claude by default
//   with "Which AI does what" per kind of task and per pipeline, prices and the usage ledger per provider;
// - routing per step in a real pipeline run (stand-in app), with no silent fallback;
// - the pipeline AI builder setting a step's AI, and a kind's AI for a pipeline.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../pipelines/stubBundle.mjs';

const require = createRequire(import.meta.url);
const P = require('../../electron/core/engine/ownAiProviders.cjs');
const O = require('../../electron/core/engine/ownAi.cjs');
O._test.setGate(() => true);

const KEY = 'sk-test-STANDIN-9876543210abcdQRST';
const hits = [];
let server;
let base = '';
const json = (res, status, body, headers = {}) => (res.writeHead(status, { 'content-type': 'application/json', ...headers }), res.end(JSON.stringify(body)));
let rateOnce = false;

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      const u = req.url;
      // ---- Anthropic ----
      if (u.startsWith('/anth/')) {
        if (req.headers['x-api-key'] !== KEY) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${req.headers['x-api-key']}` } });
        if (u.startsWith('/anth/v1/models')) return json(res, 200, { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5' }] });
        const last = body.messages[body.messages.length - 1];
        const gotResult = Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result');
        if (body.tools?.length && !gotResult) return json(res, 200, { content: [{ type: 'tool_use', id: 'tu_1', name: 'add', input: { a: 2, b: 3 } }], stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50 } });
        return json(res, 200, { content: [{ type: 'text', text: gotResult ? 'The sum is 5.' : 'OK' }], stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 5 } });
      }
      // ---- Gemini ----
      if (u.startsWith('/gem/')) {
        if (req.headers['x-goog-api-key'] !== KEY) return json(res, 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } });
        if (u.startsWith('/gem/v1beta/models?')) return json(res, 200, { models: [{ name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] }] });
        const lastC = body.contents[body.contents.length - 1];
        const gotResult = lastC.parts.some((p) => p.functionResponse);
        if (body.tools && !gotResult) return json(res, 200, { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'add', args: { a: 2, b: 3 } }, thoughtSignature: 'sig-1' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 6 } });
        const sawVideo = body.contents.some((c) => c.parts.some((p) => p.inlineData?.mimeType === 'video/mp4'));
        return json(res, 200, { candidates: [{ content: { role: 'model', parts: [{ text: gotResult ? 'The sum is 5.' : sawVideo ? 'I watched the clip.' : 'OK' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 4 } });
      }
      // ---- OpenAI-compatible ----
      if (u.startsWith('/oa/')) {
        if (req.headers.authorization !== `Bearer ${KEY}`) return json(res, 401, { error: { message: `Incorrect API key provided: ${String(req.headers.authorization).slice(7)}`, code: 'invalid_api_key' } });
        if (u === '/oa/v1/models') return json(res, 200, { data: [{ id: 'gpt-6.2-sol' }, { id: 'gpt-6-luna' }, { id: 'text-embedding-3-large' }, { id: 'dall-e-3' }] });
        if (rateOnce) {
          rateOnce = false;
          return json(res, 429, { error: { message: 'Rate limit reached for requests' } }, { 'retry-after': '0' });
        }
        const gotResult = body.messages.some((m) => m.role === 'tool');
        if (!body.stream) return json(res, 200, { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 1 } });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (d) => res.write(`data: ${JSON.stringify(d)}\n\n`);
        if (body.tools?.length && !gotResult) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', function: { name: 'add', arguments: '{"a":2,' } }] } }] });
          send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"b":3}' } }] }, finish_reason: 'tool_calls' }] });
        } else {
          send({ choices: [{ delta: { content: gotResult ? 'The sum ' : 'O' } }] });
          send({ choices: [{ delta: { content: gotResult ? 'is 5.' : 'K' }, finish_reason: 'stop' }] });
        }
        send({ choices: [], usage: { prompt_tokens: 70, completion_tokens: 8 } });
        res.end('data: [DONE]\n\n');
        return;
      }
      json(res, 404, { error: 'not found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const conns = () => ({
  anthropic: { provider: 'anthropic', key: KEY, baseUrl: `${base}/anth` },
  gemini: { provider: 'gemini', key: KEY, baseUrl: `${base}/gem/v1beta` },
  openai: { provider: 'openai', key: KEY, baseUrl: `${base}/oa/v1` }
});
const MODEL = { anthropic: 'claude-sonnet-5-5', gemini: 'gemini-3.8-flash', openai: 'gpt-6.2-sol' };
const TOOLS = [{ name: 'add', description: 'Add two numbers.', input_schema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'], additionalProperties: false } }];
const noLeak = (s) => assert.ok(!String(s).includes(KEY) && !String(s).includes(KEY.slice(0, 14)), `no key in: ${s}`);

// ---------- Main process: the three API shapes ----------
test('model lists: each shape read live with the key in its own header (never the address), chat models only', async () => {
  for (const [id, c] of Object.entries(conns())) {
    hits.length = 0;
    const r = await P.listModels(c);
    assert.equal(r.live, true, `${id}: ${r.error}`);
    assert.ok(r.models.length >= 1, id);
    assert.ok(!r.models.some((m) => /embed|dall-e/.test(m.id)), `${id}: chat models only`);
    for (const h of hits) assert.ok(!h.url.includes(KEY), 'never in the address');
  }
  assert.deepEqual((await P.listModels(conns().openai)).models.map((m) => m.id), ['gpt-6-luna', 'gpt-6.2-sol']);
});

test('checking a key: one tiny request works on each; a wrong key fails in plain words without the key', async () => {
  for (const [id, c] of Object.entries(conns())) {
    const ok = await P.testConnection({ ...c, model: MODEL[id] });
    assert.equal(ok.ok, true, `${id}: ${ok.error}`);
    const bad = await P.testConnection({ ...c, key: `${KEY}x`, model: MODEL[id] });
    assert.equal(bad.ok, false, id);
    assert.equal(bad.code, 'key', `${id}: ${bad.error}`);
    noLeak(bad.error);
  }
});

test('a tool loop runs on all three: tool call in, result back, final answer, in Anthropic’s shape', async () => {
  for (const [id, c] of Object.entries(conns())) {
    hits.length = 0;
    const events = [];
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'What is 2 + 3? Use the tool.' }] }];
    const r1 = await P.chat(c, { model: MODEL[id], system: 'You add.', messages, tools: TOOLS }, { emit: (e) => events.push(e) });
    assert.equal(r1.stop_reason, 'tool_use', id);
    const use = r1.content.find((b) => b.type === 'tool_use');
    assert.equal(use.name, 'add', id);
    assert.deepEqual(use.input, { a: 2, b: 3 }, id);
    messages.push({ role: 'assistant', content: r1.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: '5' }] });
    const r2 = await P.chat(c, { model: MODEL[id], system: 'You add.', messages, tools: TOOLS }, { emit: (e) => events.push(e) });
    assert.equal(r2.stop_reason, 'end_turn', id);
    assert.equal(r2.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), 'The sum is 5.', id);
    assert.ok(r1.usage.input_tokens > 0 && r1.usage.output_tokens > 0, `${id}: usage`);
    const sent = hits.filter((h) => h.method === 'POST').map((h) => h.body);
    if (id === 'anthropic') {
      assert.equal(sent[0].system[0].cache_control.type, 'ephemeral', 'system prompt cached');
      assert.equal(sent[0].tools[0].cache_control.type, 'ephemeral', 'tools cached');
      assert.equal(r1.usage.cache_read_input_tokens, 50);
    }
    if (id === 'gemini') {
      assert.equal(sent[0].tools[0].functionDeclarations[0].name, 'add');
      assert.equal(sent[0].tools[0].functionDeclarations[0].parameters.additionalProperties, undefined, 'Gemini’s schema subset');
      assert.equal(use.gemini_sig, 'sig-1');
      const back = sent[1].contents;
      assert.equal(back[1].parts[0].thoughtSignature, 'sig-1', 'the thought signature goes back');
      assert.equal(back[2].parts[0].functionResponse.name, 'add', 'the result names its call');
    }
    if (id === 'openai') {
      assert.equal(sent[0].stream, true, 'streamed');
      assert.equal(sent[0].tools[0].function.name, 'add');
      assert.equal(sent[1].messages.find((m) => m.role === 'tool').tool_call_id, 'call_9');
      assert.ok(events.some((e) => e.type === 'tool' && e.name === 'add'), 'the tool shows as it’s written');
      assert.ok(events.filter((e) => e.type === 'text').length >= 2, 'text streams in pieces');
    }
  }
});

test('busy (429): asked again after the wait it gives, then it answers', async () => {
  rateOnce = true;
  hits.length = 0;
  const retries = [];
  const r = await P.chat(conns().openai, { model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'hi' }] }, { onRetry: (x) => retries.push(x) });
  assert.equal(r.content[0].text, 'OK');
  assert.equal(retries.length, 1);
  assert.equal(retries[0].status, 429);
  assert.equal(hits.filter((h) => h.method === 'POST').length, 2);
});

test('media: video goes to Gemini inline; to OpenAI it stops in plain words before anything is sent', async () => {
  const video = { type: 'video', source: { type: 'base64', media_type: 'video/mp4', data: Buffer.from('fake mp4').toString('base64') } };
  const messages = [{ role: 'user', content: [video, { type: 'text', text: 'Judge the clip.' }] }];
  const g = await P.chat(conns().gemini, { model: 'gemini-3.8-flash', messages });
  assert.equal(g.content[0].text, 'I watched the clip.');
  hits.length = 0;
  await assert.rejects(P.chat(conns().openai, { model: 'gpt-6.2-sol', messages }), (e) => e.code === 'media' && /can’t take video/.test(e.message) && /Gemini/.test(e.message));
  assert.equal(hits.length, 0, 'nothing sent');
  // (Pictures in a tool result reach OpenAI as a picture message after the tool message.)
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' } };
  const m = P.toOpenAiMessages('', [{ role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'look', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [img] }] }]);
  assert.equal(m[1].role, 'tool');
  assert.equal(m[2].content[0].image_url.url, 'data:image/png;base64,iVBOR');
});

// ---------- Main process: the store, the gate and Connections ----------
function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-brains-'));
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() };
  return O._test.makeStore({ file: () => path.join(dir, 'ai-connections.bin'), safe });
}

test('a step’s turn on a connection named by provider ("own:openai:…") runs there; one not connected says what to connect', async () => {
  const s = store();
  s.save({ provider: 'openai', key: KEY, baseUrl: `${base}/oa/v1`, name: 'My OpenAI' });
  const r = await O._test.chatTurn({ model: 'own:openai:gpt-6.2-sol', system: '', messages: [{ role: 'user', content: 'hi' }], tools: [] }, { store: s });
  assert.equal(r.content[0].text, 'OK');
  assert.match(r.model, /^own:[0-9a-f]{12}:gpt-6\.2-sol$/, 'the connection it ran on');
  const gone = await O._test.chatTurn({ model: 'own:gemini:gemini-3.8-flash', messages: [] }, { store: s });
  assert.equal(gone.code, 'gone');
  assert.match(gone.error, /Google Gemini, which isn’t connected on this PC.*Connect Google Gemini/);
  O._test.setGate(() => false);
  try {
    const plus = await O._test.chatTurn({ model: 'own:openai:gpt-6.2-sol', messages: [] }, { store: s });
    assert.equal(plus.code, 'plus');
  } finally {
    O._test.setGate(() => true);
  }
});

test('a recognized AI key pasted in Connections becomes a connection once (Kea Plus rules as for any)', () => {
  const s = store();
  const a = O._test.adoptKey(s, 'gemini', KEY);
  assert.equal(a.added, true);
  assert.equal(s.list()[0].provider, 'gemini');
  assert.equal(s.list()[0].type, 'gemini');
  assert.ok(!JSON.stringify(s.list()).includes(KEY), 'the page never gets the key');
  assert.equal(O._test.adoptKey(s, 'gemini', KEY).added, false, 'not twice');
  assert.equal(O._test.adoptKey(s, 'elevenlabs', 'whatever-key-123456').added, false, 'not an AI provider');
  O._test.setGate(() => false);
  try {
    const no = O._test.adoptKey(s, 'openai', KEY);
    assert.equal(no.added, false);
    assert.match(no.note, /Kea Plus/);
  } finally {
    O._test.setGate(() => true);
  }
  assert.equal(s.list().length, 1);
});

test('an AI key pasted in Connections is kept once: the AI connection names it, so replacing or removing it there changes both (audit H4)', () => {
  // A stand-in Connections store, by name.
  const conns = { 'OpenAI key': KEY };
  const creds = { secret: (n) => conns[n] ?? null, replace: (n, k) => (conns[n] = k), all: () => Object.entries(conns).map(([name, secret]) => ({ name, secret })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-brains-'));
  const file = path.join(dir, 'ai-connections.bin');
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() };
  const raw = () => JSON.parse(safe.decryptString(fs.readFileSync(file)));
  const s = O._test.makeStore({ file: () => file, safe, creds });
  const a = O._test.adoptKey(s, 'openai', KEY, 'OpenAI key');
  assert.equal(a.added, true);
  assert.equal(raw()[0].key, '', 'no second copy of the key');
  assert.equal(raw()[0].credential, 'OpenAI key');
  assert.equal(s.get(a.connection.id).key, KEY, 'it uses the Connection’s key');
  assert.equal(s.list()[0].credential, 'OpenAI key');
  assert.ok(!JSON.stringify(s.list()).includes(KEY));
  // Replaced in Connections: the AI connection uses the new key at once.
  conns['OpenAI key'] = 'sk-rotated-NEWKEY-0000000000wxyz';
  assert.equal(s.resolve('openai').key, 'sk-rotated-NEWKEY-0000000000wxyz');
  assert.equal(s.list()[0].hint, P.hintOf('sk-rotated-NEWKEY-0000000000wxyz'));
  // Replaced in Your own AI: it goes into the Connection, still one copy.
  s.save({ id: a.connection.id, key: 'sk-typed-here-1111111111abcd' });
  assert.equal(conns['OpenAI key'], 'sk-typed-here-1111111111abcd');
  assert.equal(raw()[0].key, '');
  // Pasted again: not added twice.
  assert.equal(O._test.adoptKey(s, 'openai', conns['OpenAI key'], 'OpenAI key').added, false);
  // Removed in Connections: the AI connection made from it goes too.
  delete conns['OpenAI key'];
  assert.deepEqual(s.forgetCredential('openai KEY'), [a.connection.id]);
  assert.equal(s.list().length, 0);
});

test('AI connections saved before the link: an exact copy of a Connection’s key now names it; a different key is left alone (audit H4)', () => {
  const conns = { 'OpenAI key': KEY, 'Gemini key': 'AIza-other-key-1234567890' };
  const creds = { secret: (n) => conns[n] ?? null, replace: (n, k) => (conns[n] = k), all: () => Object.entries(conns).map(([name, secret]) => ({ name, secret })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-brains-'));
  const file = path.join(dir, 'ai-connections.bin');
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() };
  const raw = () => JSON.parse(safe.decryptString(fs.readFileSync(file)));
  // As 0.152 saved them: each with its own copy.
  const old = O._test.makeStore({ file: () => file, safe });
  const copy = old.save({ provider: 'openai', key: KEY, name: 'OpenAI' });
  const mine = old.save({ provider: 'gemini', key: 'AIza-changed-since-0000000', name: 'Gemini' });
  const s = O._test.makeStore({ file: () => file, safe, creds });
  assert.equal(s.linkCopies(creds.all()), 1);
  const after = raw();
  assert.deepEqual([after.find((c) => c.id === copy.id).credential, after.find((c) => c.id === copy.id).key], ['OpenAI key', '']);
  assert.equal(after.find((c) => c.id === mine.id).key, 'AIza-changed-since-0000000', 'a key that differs keeps its own');
  assert.equal(after.find((c) => c.id === mine.id).credential, undefined);
  assert.equal(s.get(copy.id).key, KEY, 'still works');
  assert.equal(s.linkCopies(creds.all()), 0, 'once');
});

// ---------- The picker (src/lib/brains.ts) ----------
let B;
const env = (o = {}) => ({
  usual: 'kea',
  signedIn: true,
  plusAllowed: true,
  planReady: false,
  planAllowed: true,
  claudeKey: false,
  connections: [
    { id: 'c1', name: 'My OpenAI', provider: 'openai', providerLabel: 'OpenAI', type: 'openai', local: false, models: [{ id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' }, { id: 'gpt-6-luna', label: 'gpt-6-luna' }] },
    { id: 'c2', name: 'Google Gemini', provider: 'gemini', providerLabel: 'Google Gemini', type: 'gemini', local: false, models: [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }] }
  ],
  providers: [
    { id: 'openai', label: 'OpenAI', local: false },
    { id: 'gemini', label: 'Google Gemini', local: false },
    { id: 'xai', label: 'xAI (Grok)', local: false },
    { id: 'ollama', label: 'Ollama (on this PC)', local: true }
  ],
  locals: [{ key: 'llm/light', label: 'Qwen 2.5 1.5B' }],
  pipelineDefault: 'default',
  ...o
});
before(async () => {
  B = await bundleWith(`export * from '${src('src/lib/brains.ts')}';`);
});

test('the builder’s own AI choice with Kea Plus off: the usual AI builds, and the chat says why (audit M9)', () => {
  assert.deepEqual(B.builderChoice('default', false), { use: false, notice: '' });
  assert.deepEqual(B.builderChoice('own:openai:gpt-6.2-sol', true), { use: true, notice: '' });
  const own = B.builderChoice('own:openai:gpt-6.2-sol', false);
  assert.equal(own.use, false);
  assert.match(own.notice, /^Building on Kea’s AI: your own AI .*needs Kea Plus/);
  assert.match(B.builderChoice('plan:claude-opus-5-5', false).notice, /your Claude plan/);
  // (Plus not known yet: as before, the choice is used.)
  assert.equal(B.builderChoice('own:openai:gpt-6.2-sol', undefined).use, true);
});

test('Gemini Flash’s text price doubles on 1 January 2027 (audit M7); Flash-Lite and others don’t', () => {
  const before = Date.parse('2026-12-31T12:00:00Z');
  const after = Date.parse('2027-01-01T00:00:00Z');
  assert.deepEqual(B.factsOf('gemini-3.8-flash', 'gemini', false, before).price, { in: 0.75, out: 3.75 });
  assert.deepEqual(B.factsOf('gemini-3.8-flash', 'gemini', false, after).price, { in: 1.5, out: 7.5 });
  assert.deepEqual(B.factsOf('gemini-3.1-flash-lite', 'gemini', false, after).price, { in: 0.25, out: 1.5 });
  assert.deepEqual(B.factsOf('gemini-4-carbon', 'gemini', false, after).price, { in: 4, out: 20 });
});

test('the picker’s options: Kea’s AI, each connection’s models with abilities and a rough price, models on this PC', () => {
  const g = B.brainGroups(env(), 'ai-write');
  assert.deepEqual(g.map((x) => x.id), ['kea', 'own:c1', 'own:c2', 'local']);
  const ids = g.flatMap((x) => x.options.map((o) => o.id));
  // (Kea 0.155: in the form that follows the person to other PCs: the provider, and the connection's own name.)
  assert.ok(ids.includes('own:openai@My%20OpenAI:gpt-6.2-sol') && ids.includes('own:gemini:gemini-3.8-flash') && ids.includes('local:llm/light'), ids.join(' '));
  const gem = g[2].options[0];
  assert.ok(gem.badges.includes('video') && gem.badges.includes('vision'), 'Gemini takes video in');
  assert.match(gem.price, /^(about \$|under \$)/);
  assert.ok(g[1].options.find((o) => o.id === 'own:openai@My%20OpenAI:gpt-6-luna').badges.includes('cheap'));
  // (Two connections that would share one reference keep their ids, so each stays its own choice.)
  const twin = env({ connections: [...env().connections, { ...env().connections[0], id: 'c3' }] });
  assert.ok(B.brainGroups(twin, 'ai').flatMap((x) => x.options.map((o) => o.id)).includes('own:c3:gpt-6.2-sol'));
  assert.equal(g[0].options[0].price, 'Included with your Kea account');
  // (With the plan signed in and an API key saved, they're there too; without Kea Plus only Kea's AI and this PC.)
  assert.deepEqual(B.brainGroups(env({ planReady: true, claudeKey: true }), 'ai').map((x) => x.id).slice(0, 3), ['kea', 'plan', 'claude']);
  assert.deepEqual(B.brainGroups(env({ plusAllowed: false }), 'ai').map((x) => x.id), ['kea', 'local']);
});

test('Claude can do every task: nothing Claude is ever greyed out; only other AIs that can’t use tools are', () => {
  for (const t of ['ai', 'ai-write', 'ai-classify', 'ai-extract', 'ai-summarize', 'ai-guidelines', 'compare', 'search', 'webagent']) {
    const g = B.brainGroups(env({ planReady: true, claudeKey: true }), t, { judgeSees: 'video' });
    for (const o of g.filter((x) => ['kea', 'plan', 'claude'].includes(x.id)).flatMap((x) => x.options)) assert.equal(o.disabled, '', `${t}: ${o.id}`);
  }
  const search = B.brainGroups(env(), 'search');
  // (Kea 0.186: every AI can search: one that can't by itself uses Kea's own web search.)
  assert.equal(search[1].options[0].disabled, '');
  assert.match(B.brainGroups(env(), 'ai').find((x) => x.id === 'local').options[0].disabled, /tools/);
  assert.equal(B.brainGroups(env(), 'ai').find((x) => x.id === 'own:c1').options[0].disabled, '', 'GPT can use the editors’ tools');
});

test('“Connect …” when a step names an AI that isn’t here: by provider, a removed one, the plan, Kea Plus', () => {
  const x = B.describeBrain('own:xai:grok-4.7', env());
  assert.equal(x.connected, false);
  assert.deepEqual(x.connect, { kind: 'own', provider: 'xai', label: 'Connect xAI (Grok)' });
  assert.equal(B.describeBrain('own:ollama:llama3.2', env()).connect.label, 'Set up Ollama');
  assert.equal(B.describeBrain('own:deadbeef0000:gpt-5', env()).connect.kind, 'removed');
  assert.equal(B.describeBrain('plan:claude-opus-5-5', env()).connect.kind, 'plan');
  assert.equal(B.describeBrain('plan:claude-opus-5-5', env({ planReady: true })).connected, true);
  assert.equal(B.describeBrain('own:c1:gpt-6.2-sol', env({ plusAllowed: false })).connect.kind, 'plus');
  const ok = B.describeBrain('own:openai:gpt-6.2-sol', env());
  assert.equal(ok.connected, true, 'a provider id finds its connection');
  assert.equal(ok.sub, 'My OpenAI');
});

test('Which AI does what: Claude by default for every kind; Settings per kind; a pipeline’s own over it; a step over both', () => {
  assert.deepEqual(B.TASK_KINDS.map((k) => k.id), ['writing', 'sorting', 'extracting', 'summarizing', 'judging', 'directing', 'web', 'building']);
  // (Kea 0.149: Direct a video's storyboard and review are Directing; its picking steps are Judging.)
  assert.equal(B.kindOf('dir-storyboard').id, 'directing');
  assert.equal(B.kindOf('dir-pick').id, 'judging');
  assert.equal(B.kindOf('ai-write').id, 'writing');
  assert.equal(B.kindOf('ai').id, 'writing');
  assert.equal(B.kindOf('ai-classify').id, 'sorting');
  assert.equal(B.kindOf('compare').id, 'judging');
  assert.equal(B.kindOf('webagent').id, 'web');
  assert.equal(B.describeBrain('default', env(), 'writing').label, 'Default (Writing → Claude)');
  assert.equal(B.describeBrain('default', env(), 'sorting').label, 'Default (Sorting & classifying → Claude)');
  const kinds = { writing: 'default', sorting: 'own:c1:gpt-6-luna' };
  assert.equal(B.describeBrain('default', env({ kinds }), 'writing').label, 'Default (Writing → Claude)');
  assert.equal(B.describeBrain('default', env({ kinds }), 'sorting').label, 'Default (Sorting & classifying → gpt-6-luna · My OpenAI)');
  assert.equal(B.describeBrain('default', env({ kinds, flowKinds: { sorting: 'own:c2:gemini-3.8-flash' } }), 'sorting').label, 'Default (Sorting & classifying → gemini-3.8-flash · Google Gemini)');
  assert.equal(B.kindDefault('writing', { kinds: { writing: 'kea' }, flowKinds: { writing: 'own:c1:gpt-6.2-sol' }, all: 'claude-haiku-5-5' }), 'own:c1:gpt-6.2-sol');
  assert.equal(B.kindDefault('writing', { kinds: { writing: 'own:c1:gpt-6.2-sol' }, all: 'claude-haiku-5-5' }), 'own:c1:gpt-6.2-sol');
  assert.equal(B.kindDefault('sorting', { kinds: { writing: 'own:c1:gpt-6.2-sol' }, all: 'claude-haiku-5-5' }), 'claude-haiku-5-5', 'the older single default still counts');
  assert.equal(B.kindDefault('sorting', {}), 'default', 'Claude on the usual route');
  // (A not-connected default is shown as such, not quietly replaced.)
  assert.equal(B.describeBrain('default', env({ kinds: { writing: 'own:xai:grok-4.7' } }), 'writing').connected, false);
});

test('routes, prices and the usage ledger name per provider', () => {
  assert.deepEqual(B.routeOfBrain('default', 'kea'), { via: 'kea', model: 'default' });
  assert.deepEqual(B.routeOfBrain('kea', 'plan'), { via: 'kea', model: 'default' });
  assert.deepEqual(B.routeOfBrain('plan:claude-fable-5-2', 'kea'), { via: 'plan', model: 'claude-fable-5-2' });
  assert.deepEqual(B.routeOfBrain('own:c1:gpt-6.2-sol', 'kea'), { via: 'own', model: 'own:c1:gpt-6.2-sol' });
  assert.deepEqual(B.routeOfBrain('claude-haiku-5-5', 'api'), { via: 'api', model: 'claude-haiku-5-5' });
  // gpt-6.2-sol: $2 in / $10 out per million.
  assert.equal(B.ownCost('own:c1:gpt-6.2-sol', { input: 1e6, output: 1e5 }, { type: 'openai', local: false }), 3);
  assert.equal(B.ownCost('own:c9:llama3.2', { input: 1e6, output: 1e6 }, { type: 'openai', local: true }), 0, 'your own PC is free');
  B.setBrainLookup((raw) => (raw.includes(':c1:') ? { type: 'openai', local: false, providerLabel: 'OpenAI', name: 'My OpenAI', provider: 'openai' } : null), (kind) => (kind === 'sorting' ? 'own:c1:gpt-6-luna' : 'default'));
  assert.equal(B.aiServiceOf('own:c1:gpt-6.2-sol'), 'AI · OpenAI');
  assert.equal(B.aiServiceOf('plan:claude-opus-5-5'), 'AI · your Claude plan');
  assert.equal(B.aiServiceOf('kea'), 'AI');
  assert.equal(B.aiServiceOf('default', 'ai-classify'), 'AI · OpenAI', 'a step on Default counts under its kind’s AI');
  assert.equal(B.aiServiceOf('default', 'ai-write'), 'AI');
});

// ---------- Routing per step in a real run (stand-in app) ----------
const S = { calls: [], claude: [], settings: {}, plan: true };
const STUBS = {
  'src/lib/api': `export const api = {
    ownAi: async (op, args) => { const S = globalThis.__B; S.calls.push({ op, args });
      if (op === 'list') return { connections: [{ id: 'c1', name: 'My OpenAI', provider: 'openai', providerLabel: 'OpenAI', type: 'openai', local: false, customModels: [] }], providers: [{ id: 'openai', label: 'OpenAI', local: false }, { id: 'gemini', label: 'Google Gemini', local: false }], allowed: true, claudePlan: true };
      if (op === 'complete') return { text: 'From GPT', data: null, usage: { input: 1000000, output: 100000 }, model: args.model, provider: 'openai', connection: 'My OpenAI' };
      return {}; },
    assistant: { send: async (id, req) => { globalThis.__B.claude.push(req); return { content: [{ type: 'text', text: 'From Claude' }], usage: { input_tokens: 1, output_tokens: 1 }, model: 'claude-sonnet-5-5' }; }, stop: async () => true, planStatus: async () => ({ loggedIn: globalThis.__B.plan }) },
    usage: { add: async () => {} },
    pipelinesLocal: async () => ({})
  };`,
  'src/store': `export const editorRegistry = new Map(); export const ask = async () => 'ok'; export const toast = () => {}; export const useTabs = { getState: () => ({ tabs: [] }) }; export const prompt = async () => null;`,
  'src/lib/save': `export const silently = (f) => f();`,
  'src/lib/open': `export const openPaths = async () => {};`,
  'src/lib/google': `export {};`,
  'src/lib/assistant': `export const ask = async () => {}; export const stop = () => {}; export const onKea = () => true; export const onOwnPlan = () => false; export const capModel = (m) => m;`,
  'src/core/settings': `export const setting = (k) => globalThis.__B.settings[k]; export const useSettings = () => undefined; export const openSettings = () => {};`,
  'src/components/assistant/assistantStore': `export const useAssistant = { getState: () => ({ chats: {}, set() {} }) }; export const chatOf = () => ({ items: [], usage: {} });`
};
let R;
before(async () => {
  globalThis.__B = S;
  R = await bundleWith(`export * from '${src('src/lib/pipelines/pure.ts')}'; export * from '${src('src/lib/ownAi.ts')}'; import '${src('src/lib/pipelines/nodes/presets.ts')}';`, STUBS);
});
const flowOf = (nodes, settings) => ({ v: 1, name: 'T', ...(settings ? { settings } : {}), nodes: nodes.map(([id, type, config = {}]) => ({ id, type, title: id, x: 0, y: 0, config: { ...R.defaultConfig(type), ...config } })), edges: nodes.slice(1).map((n, i) => ({ from: nodes[i][0], to: n[0] })) });
const run = (flow) => R.executeFlow({ flow, execId: 'x', trigger: 'test', host: { tabId: 't', folder: os.tmpdir(), ask: async () => ({ files: [] }), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {}, seed: [{ json: {}, text: 'A customer asks about the refund policy.' }] });
const reset = (settings = {}) => Object.assign(S, { calls: [], claude: [], settings, plan: true });
const WRITE = ['w', 'ai-write', { instructions: 'Reply kindly.' }];
const SUM = ['s', 'ai-summarize', {}];

test('each step on its own AI in one run: writing on GPT (Which AI does what), summarizing on Claude (default)', async () => {
  reset({ 'pipelines.ai.writing': 'own:c1:gpt-6.2-sol' });
  const r = await run(flowOf([['in', 'flowInput'], WRITE, SUM]));
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.equal(r.nodes.w.items[0].text, 'From GPT');
  assert.equal(S.calls.find((c) => c.op === 'complete').args.model, 'own:c1:gpt-6.2-sol');
  assert.equal(S.claude.length, 1, 'only the summary went to Claude');
  assert.equal(S.claude[0].via, 'kea', 'Claude on the usual route (Kea’s AI)');
  // (Usage per provider: GPT's list price on the writing step, under "AI · OpenAI".)
  assert.ok(r.nodes.w.usage.by['AI · OpenAI'], JSON.stringify(r.nodes.w.usage));
  assert.equal(r.nodes.w.usage.by['AI · OpenAI'].cost, 3);
  assert.ok(r.nodes.s.usage.by.AI);
});

test('a pipeline’s own choice beats Settings; a step’s own choice beats both', async () => {
  reset({ 'pipelines.ai.writing': 'own:c1:gpt-6.2-sol' });
  let r = await run(flowOf([['in', 'flowInput'], WRITE], { ai: { writing: 'kea' } }));
  assert.equal(r.nodes.w.items[0].text, 'From Claude', 'the pipeline says Claude for writing');
  reset({});
  r = await run(flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'Hi', model: 'own:openai:gpt-6-luna' }]], { ai: { writing: 'kea' } }));
  assert.equal(r.nodes.w.items[0].text, 'From GPT');
  assert.equal(S.calls.find((c) => c.op === 'complete').args.model, 'own:c1:gpt-6-luna', 'a provider id runs on that provider’s connection');
});

test('no silent fallback: an AI that isn’t connected stops the step with what to connect, and nothing goes to Claude', async () => {
  reset({});
  let r = await run(flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'Hi', model: 'own:gemini:gemini-3.8-flash' }]]));
  assert.equal(r.nodes.w.status, 'failed');
  assert.match(r.nodes.w.error, /Google Gemini, which isn’t connected on this PC.*Connect Google Gemini/);
  assert.equal(S.claude.length, 0);
  reset({ 'pipelines.ai.writing': 'own:gemini:gemini-3.8-flash' });
  r = await run(flowOf([['in', 'flowInput'], WRITE]));
  assert.equal(r.nodes.w.status, 'failed', 'a kind’s default that isn’t connected stops too');
  assert.equal(S.claude.length, 0);
  reset({});
  S.plan = false;
  r = await run(flowOf([['in', 'flowInput'], ['w', 'ai-write', { instructions: 'Hi', model: 'plan:claude-opus-5-5' }]]));
  assert.equal(r.nodes.w.status, 'failed');
  assert.match(r.nodes.w.error, /Claude plan, which isn’t connected/);
  assert.equal(S.claude.length, 0);
});

// ---------- The pipeline AI builder ----------
let A;
before(async () => {
  A = await bundleWith(`export * from '${src('src/lib/pipelines/aiTools.ts')}';`);
});
const CHOICES = [
  { id: 'kea', label: 'Kea’s AI', sub: 'Kea picks the Claude model' },
  { id: 'own:c1:gpt-6.2-sol', label: 'gpt-6.2-sol', sub: 'My OpenAI', provider: 'openai' },
  { id: 'own:c1:gpt-6-luna', label: 'gpt-6-luna', sub: 'My OpenAI', provider: 'openai' }
];
test('the builder sets a step’s AI by name; one not connected is set and flagged; a kind for the whole pipeline', () => {
  const f0 = { v: 1, name: 'T', nodes: [], edges: [] };
  let { flow, done } = A.applyChanges(f0, [{ op: 'add', id: 'write', type: 'ai-write', config: { instructions: 'Hi', model: 'GPT' } }], { brains: CHOICES });
  assert.equal(flow.nodes[0].config.model, 'own:c1:gpt-6.2-sol');
  assert.match(done[0], /Which AI: gpt-6\.2-sol \(My OpenAI\)/);
  ({ flow, done } = A.applyChanges(flow, [{ op: 'update', node: 'write', config: { model: 'gpt-6-luna' } }], { brains: CHOICES }));
  assert.equal(flow.nodes[0].config.model, 'own:c1:gpt-6-luna');
  ({ flow, done } = A.applyChanges(flow, [{ op: 'update', node: 'write', config: { model: 'Gemini' } }], { brains: CHOICES }));
  assert.equal(flow.nodes[0].config.model, 'own:gemini:gemini-3.8-flash');
  assert.match(done[0], /isn’t connected on this PC yet: the step shows “Connect …”/);
  ({ flow } = A.applyChanges(flow, [{ op: 'update', node: 'write', config: { model: 'Claude Haiku' } }], { brains: CHOICES }));
  assert.equal(flow.nodes[0].config.model, 'claude-haiku-5-5');
  ({ flow } = A.applyChanges(flow, [{ op: 'update', node: 'write', config: { model: 'Kea' } }], { brains: CHOICES }));
  assert.equal(flow.nodes[0].config.model, 'kea');
  ({ flow, done } = A.applyChanges(flow, [{ op: 'settings', ai: { writing: 'GPT', sorting: 'kea' } }], { brains: CHOICES }));
  assert.deepEqual(flow.settings.ai, { writing: 'own:c1:gpt-6.2-sol', sorting: 'kea' });
  assert.throws(() => A.applyChanges(flow, [{ op: 'settings', ai: { poems: 'GPT' } }], { brains: CHOICES }), /isn’t a kind of task/);
  assert.throws(() => A.applyChanges(flow, [{ op: 'update', node: 'write', config: { model: 'a very clever robot' } }], { brains: CHOICES }), /pipeline_ai_choices/);
});

test('the builder’s guide and tools: Which AI only when asked; pipeline_ai_choices lists what’s connected', async () => {
  assert.match(A.howto('services-and-connections'), /Which AI/);
  assert.match(A.howto('services-and-connections'), /never change which AI a step uses unless the person asks/);
  assert.doesNotMatch(A.PIPELINE_GUIDE, /Claude|KeaC/);
  const tools = A.pipelineTools({ get: () => ({ v: 1, name: 'T', nodes: [], edges: [] }), commit() {}, run: async () => '', dryRun: async () => ({}), lastRun: () => null, brains: () => CHOICES });
  const out = await tools.find((t) => t.name === 'pipeline_ai_choices').run({});
  assert.match(out, /own:c1:gpt-6\.2-sol: gpt-6\.2-sol \(My OpenAI\)/);
  assert.match(out, /Change a step’s AI only when the person asks/);
});
