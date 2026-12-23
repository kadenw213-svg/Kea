// "Your own AI" (Kea 0.137): the provider layer (electron/core/engine/ownAiProviders.cjs) and the connections store and gate
// (electron/core/engine/ownAi.cjs), against a stand-in fetch. No real provider, key or network is ever used.
//   node --test test/ownai/providers.test.mjs
// - each provider's request (address, headers, body) and where its key goes;
// - reading each provider's model list (chat models only), and the fallback list when it can't be read;
// - JSON answers for Extract and Classify (JSON mode, prompt-only, fences, retry, schema check);
// - errors in plain words (wrong key, no credit, unknown model, local server not running, time limit);
// - keys never in the saved file in plain text, never in what the page gets, never in an error or a log line;
// - the gate (ownAiAllowed, claudePlanAllowed) and the address checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../electron/core/engine/ownAiProviders.cjs');
const O = require('../../electron/core/engine/ownAi.cjs');
// (The Kea Plus gate itself is tested in test/plus/plus.test.mjs; here it's open unless a test closes it.)
O._test.setGate(() => true);

const KEY = 'sk-test-SECRET-1234567890abcdWXYZ';

/** A stand-in fetch: `answer(url, init)` → { status, body } (body: object or text). Records every call. */
function fakeFetch(answer) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const a = await answer(url, init, calls.length);
    if (a instanceof Error) throw a;
    const text = typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {});
    return { ok: (a.status || 200) < 400, status: a.status || 200, text: async () => text };
  };
  f.calls = calls;
  return f;
}
const conn = (provider, extra = {}) => ({ provider, key: P.PROVIDERS[provider].key === 'no' ? '' : KEY, baseUrl: '', ...extra });
const REQ = { model: 'm-1', system: 'Be brief.', prompt: 'Hello there' };
const SCHEMA = { type: 'object', properties: { total: { type: ['number', 'null'] }, vendor: { type: ['string', 'null'] } }, required: ['total', 'vendor'] };

// ---------- Request shapes ----------
test('Anthropic: Messages API, key in x-api-key, version header; never temperature or a forced tool (current models refuse both)', () => {
  const r = P.buildRequest(conn('anthropic'), { ...REQ, maxTokens: 300, temperature: 0.3 });
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.headers['x-api-key'], KEY);
  assert.equal(r.headers['anthropic-version'], '2023-06-01');
  assert.equal(r.headers.authorization, undefined);
  assert.deepEqual(r.body, { model: 'm-1', max_tokens: 300, system: 'Be brief.', messages: [{ role: 'user', content: 'Hello there' }] });
  // Effort, when the caller names one: output_config.effort with adaptive thinking; without those fields when asked plainly.
  const e = P.buildRequest(conn('anthropic'), { ...REQ, effort: 'high' });
  assert.deepEqual(e.body.output_config, { effort: 'high' });
  assert.deepEqual(e.body.thinking, { type: 'adaptive' });
  assert.equal(P.buildRequest(conn('anthropic'), { ...REQ, effort: 'high', plain: true }).body.thinking, undefined);
  const j = P.buildRequest(conn('anthropic'), { ...REQ, schema: SCHEMA });
  assert.equal(j.body.tools[0].name, 'give_result');
  assert.deepEqual(j.body.tools[0].input_schema, SCHEMA);
  assert.deepEqual(j.body.tool_choice, { type: 'auto' });
  assert.equal(j.body.temperature, undefined);
  assert.match(j.body.system, /JSON object only/);
  // A base address with /v1 isn't doubled.
  assert.equal(P.buildRequest(conn('anthropic', { baseUrl: 'https://proxy.example.com/v1/' }), REQ).url, 'https://proxy.example.com/v1/messages');
});

test('OpenAI: Chat Completions, Bearer key, organization and project headers, max_completion_tokens, json_schema', () => {
  const r = P.buildRequest(conn('openai', { org: 'org-1', project: 'proj_2' }), { ...REQ, schema: SCHEMA });
  assert.equal(r.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(r.headers.authorization, `Bearer ${KEY}`);
  assert.equal(r.headers['OpenAI-Organization'], 'org-1');
  assert.equal(r.headers['OpenAI-Project'], 'proj_2');
  assert.deepEqual(r.body.messages, [{ role: 'system', content: 'Be brief.\n\nAnswer with one JSON object only, no other text.' }, { role: 'user', content: 'Hello there' }]);
  assert.equal(r.body.max_completion_tokens, P.DEFAULT_MAX_TOKENS);
  assert.equal(r.body.max_tokens, undefined);
  assert.equal(r.body.temperature, undefined, 'no temperature unless the person set one (reasoning models refuse it)');
  assert.deepEqual(r.body.response_format, { type: 'json_schema', json_schema: { name: 'result', schema: SCHEMA, strict: false } });
});

test('xAI, Mistral, DeepSeek, OpenRouter, LM Studio, other servers: their addresses, max_tokens, and each one’s JSON mode', () => {
  const cases = [
    ['xai', 'https://api.x.ai/v1/chat/completions', 'json_schema'],
    ['mistral', 'https://api.mistral.ai/v1/chat/completions', 'json_object'],
    ['deepseek', 'https://api.deepseek.com/v1/chat/completions', 'json_object'],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'json_object'],
    ['lmstudio', 'http://localhost:1234/v1/chat/completions', 'json_schema'],
    ['local', 'http://localhost:8080/v1/chat/completions', undefined]
  ];
  for (const [id, url, mode] of cases) {
    const r = P.buildRequest(conn(id), { ...REQ, schema: SCHEMA });
    assert.equal(r.url, url, id);
    assert.equal(r.body.max_tokens, P.DEFAULT_MAX_TOKENS, id);
    assert.equal(r.body.response_format?.type, mode, id);
  }
  assert.equal(P.buildRequest(conn('lmstudio'), REQ).headers.authorization, undefined, 'no key, no header');
  assert.equal(P.buildRequest(conn('openrouter'), REQ).headers['X-Title'], 'Kea');
  // Any OpenAI-compatible service: its own address (with /chat/completions pasted by mistake, tidied), key optional.
  const c = P.buildRequest({ provider: 'compatible', baseUrl: 'https://llm.example.org/v1/chat/completions', key: '' }, REQ);
  assert.equal(c.url, 'https://llm.example.org/v1/chat/completions');
  assert.equal(c.headers.authorization, undefined);
  assert.throws(() => P.buildRequest({ provider: 'compatible', baseUrl: '', key: '' }, REQ), /Type the service’s address/);
});

test('Gemini: generateContent, key in x-goog-api-key (never in the address), system instruction, JSON by MIME type', () => {
  const r = P.buildRequest(conn('gemini'), { ...REQ, model: 'gemini-2.5-flash', schema: SCHEMA, temperature: 0 });
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.ok(!r.url.includes(KEY));
  assert.equal(r.headers['x-goog-api-key'], KEY);
  assert.deepEqual(r.body.contents, [{ role: 'user', parts: [{ text: 'Hello there' }] }]);
  assert.match(r.body.systemInstruction.parts[0].text, /^Be brief\./);
  assert.deepEqual(r.body.generationConfig, { maxOutputTokens: P.DEFAULT_MAX_TOKENS, temperature: 0, responseMimeType: 'application/json' });
});

test('Ollama: its own /api/chat, not streamed, the schema as format, the limit as num_predict; a pasted /v1 is tidied', () => {
  const r = P.buildRequest({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1', maxTokens: 500 }, { ...REQ, model: 'llama3.2:3b', schema: SCHEMA });
  assert.equal(r.url, 'http://localhost:11434/api/chat');
  assert.equal(r.body.stream, false);
  assert.equal(r.body.model, 'llama3.2:3b');
  assert.deepEqual(r.body.format, SCHEMA);
  assert.deepEqual(r.body.options, { num_predict: 500 });
  assert.equal(P.modelsRequest({ provider: 'ollama', baseUrl: '' }).url, 'http://localhost:11434/api/tags');
});

test('addresses: https only, except this PC and your own network; no user name or key in the address', () => {
  assert.equal(P.cleanBase('compatible', 'api.example.com/v1/'), 'https://api.example.com/v1');
  assert.equal(P.cleanBase('local', '192.168.1.20:8080/v1'), 'http://192.168.1.20:8080/v1');
  assert.equal(P.cleanBase('ollama', 'http://100.101.1.2:11434'), 'http://100.101.1.2:11434', 'a Tailscale address is your own network');
  assert.throws(() => P.cleanBase('compatible', 'http://api.example.com/v1'), /secure \(https\)/);
  assert.throws(() => P.cleanBase('openai', 'https://me:pw@api.example.com'), /not in the address/);
  assert.throws(() => P.cleanBase('openai', 'https://api.example.com/v1?key=abc'), /after \? or #/);
});

// ---------- Model lists ----------
test('model lists: each provider’s shape, chat models only, sorted, no duplicates', () => {
  assert.deepEqual(P.parseModels('openai', { data: [{ id: 'gpt-5' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'dall-e-3' }, { id: 'gpt-4.1-mini' }, { id: 'tts-1' }, { id: 'gpt-5' }] }).map((m) => m.id), ['gpt-4.1-mini', 'gpt-5']);
  assert.deepEqual(P.parseModels('anthropic', { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }] }), [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }]);
  assert.deepEqual(
    P.parseModels('gemini', { models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }, { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] }] }),
    [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }]
  );
  assert.deepEqual(P.parseModels('ollama', { models: [{ name: 'qwen2.5:7b', details: { parameter_size: '7.6B' } }, { name: 'nomic-embed-text:latest' }] }), [{ id: 'qwen2.5:7b', label: 'qwen2.5:7b · 7.6B' }]);
  assert.deepEqual(P.parseModels('mistral', { data: [{ id: 'mistral-large-latest', capabilities: { completion_chat: true } }, { id: 'mistral-embed', capabilities: { completion_chat: false } }] }).map((m) => m.id), ['mistral-large-latest']);
  assert.deepEqual(P.parseModels('openrouter', { data: [{ id: 'openai/gpt-5', name: 'OpenAI: GPT-5' }] }), [{ id: 'openai/gpt-5', label: 'OpenAI: GPT-5' }]);
  assert.deepEqual(P.parseModels('lmstudio', { object: 'list', data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'text-embedding-nomic-embed-text-v1.5' }] }).map((m) => m.id), ['qwen2.5-7b-instruct']);
  assert.deepEqual(P.parseModels('openai', null), []);
});

test('listing models: live from the provider (its key in the header), else Kea’s fallback list with the reason', async () => {
  const f = fakeFetch((url) => (url.includes('/models') ? { body: { data: [{ id: 'grok-4' }, { id: 'grok-3-mini' }] } } : { status: 500 }));
  const live = await P.listModels(conn('xai'), { fetch: f });
  assert.equal(f.calls[0].url, 'https://api.x.ai/v1/models');
  assert.equal(f.calls[0].init.method, 'GET');
  assert.equal(f.calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual([live.live, live.models.map((m) => m.id)], [true, ['grok-3-mini', 'grok-4']]);
  const down = await P.listModels(conn('openai'), { fetch: fakeFetch(() => ({ status: 401, body: { error: { message: `Incorrect API key provided: ${KEY.slice(0, 8)}***WXYZ` } } })) });
  assert.equal(down.live, false);
  assert.deepEqual(down.models.map((m) => m.id), P.PROVIDERS.openai.models);
  assert.match(down.error, /didn’t accept the key/);
  const g = await P.listModels(conn('gemini'), { fetch: fakeFetch(() => ({ body: { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] } })) });
  assert.deepEqual(g.models.map((m) => m.id), ['gemini-2.5-flash']);
});

// ---------- Answers ----------
test('answers: the text and token counts from each provider’s reply', async () => {
  const replies = {
    anthropic: { content: [{ type: 'text', text: 'Hi!' }], usage: { input_tokens: 5, output_tokens: 2 }, stop_reason: 'end_turn' },
    openai: { choices: [{ message: { content: 'Hi!' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } },
    gemini: { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'Hi!' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } },
    ollama: { message: { role: 'assistant', content: 'Hi!' }, done: true, prompt_eval_count: 5, eval_count: 2 }
  };
  for (const id of ['anthropic', 'openai', 'gemini', 'ollama', 'deepseek']) {
    const body = replies[id] || replies.openai;
    const r = await P.complete(conn(id), REQ, { fetch: fakeFetch(() => ({ body })) });
    assert.deepEqual([r.text, r.usage], ['Hi!', { input: 5, output: 2 }], id);
  }
});

test('JSON answers: Anthropic’s tool input; JSON mode text; a fenced answer; key names matched loosely; missing ones null', async () => {
  const a = await P.complete(conn('anthropic'), { ...REQ, schema: SCHEMA }, { fetch: fakeFetch(() => ({ body: { content: [{ type: 'tool_use', name: 'give_result', input: { total: 12.5, vendor: 'Acme' } }], usage: {} } })) });
  assert.deepEqual(a.data, { total: 12.5, vendor: 'Acme' });
  const o = await P.complete(conn('openai'), { ...REQ, schema: SCHEMA }, { fetch: fakeFetch(() => ({ body: { choices: [{ message: { content: '{"total": 3, "vendor": "B"}' } }] } })) });
  assert.deepEqual(o.data, { total: 3, vendor: 'B' });
  const fenced = await P.complete(conn('local'), { ...REQ, schema: SCHEMA }, { fetch: fakeFetch(() => ({ body: { choices: [{ message: { content: '<think>hmm {not json}</think>Sure:\n```json\n{"Total": 9, "extra": 1}\n```' } }] } })) });
  assert.deepEqual(fenced.data, { total: 9, vendor: null }, 'only the schema’s keys; "Total" matched; vendor missing → null');
  assert.deepEqual(P.jsonIn('Answer: {"class": "Urgent", "reason": "a \\"quoted\\" } brace"} trailing'), { class: 'Urgent', reason: 'a "quoted" } brace' });
  assert.equal(P.jsonIn('no json here'), null);
  assert.deepEqual(P.fitSchema({ class: 'Normal' }, { type: 'object', properties: { class: {}, reason: {} }, required: ['class', 'reason'] }), { data: { class: 'Normal', reason: null }, missing: ['reason'], ok: true });
});

test('JSON answers: asked once more when it isn’t JSON; a server that refuses JSON mode is asked again without it; then a plain error', async () => {
  const f = fakeFetch((_u, _i, n) => ({ body: { choices: [{ message: { content: n === 1 ? 'The total is 4.' : '{"total": 4, "vendor": "Shop"}' } }] } }));
  const r = await P.complete(conn('mistral'), { ...REQ, schema: SCHEMA }, { fetch: f });
  assert.deepEqual(r.data, { total: 4, vendor: 'Shop' });
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1].body.messages[1].content, /wasn’t a JSON object/);
  const g = fakeFetch((_u, init) => (JSON.parse(init.body).response_format ? { status: 400, body: { error: { message: "Unsupported value: 'response_format.type' is not supported with this model." } } } : { body: { choices: [{ message: { content: '{"total": 1, "vendor": "x"}' } }] } }));
  const r2 = await P.complete(conn('openai'), { ...REQ, schema: SCHEMA }, { fetch: g });
  assert.deepEqual(r2.data, { total: 1, vendor: 'x' });
  assert.equal(g.calls.length, 2);
  assert.equal(g.calls[1].body.response_format, undefined);
  await assert.rejects(P.complete(conn('openai'), { ...REQ, schema: SCHEMA }, { fetch: fakeFetch(() => ({ body: { choices: [{ message: { content: 'Sorry, no.' } }] } })) }), (e) => e.code === 'json' && /didn’t answer in the form Kea asked for/.test(e.message));
});

// ---------- Errors ----------
test('errors in plain words: wrong key, no credit, unknown model, rate limit, server trouble, blocked, used up its length', async () => {
  const cases = [
    ['openai', 401, { error: { message: `Incorrect API key provided: ${KEY}.`, code: 'invalid_api_key' } }, 'key', /OpenAI didn’t accept the key\. Check it in Settings → AI → Your own AI/],
    ['gemini', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, 'key', /Google Gemini didn’t accept the key/],
    ['openai', 429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.', code: 'insufficient_quota' } }, 'credit', /out of credit/],
    ['deepseek', 402, { error: { message: 'Insufficient Balance' } }, 'credit', /Your DeepSeek account is out of credit/],
    ['anthropic', 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'credit', /Claude \(Anthropic\) account is out of credit/],
    ['openrouter', 402, { error: { message: 'This request requires more credits' } }, 'credit', /OpenRouter account/],
    ['openai', 404, { error: { message: 'The model `gpt-9` does not exist or you do not have access to it.', code: 'model_not_found' } }, 'model', /doesn’t have the model “m-1”/],
    ['ollama', 404, { error: "model 'm-1' not found" }, 'model', /ollama pull m-1/],
    ['mistral', 429, { message: 'Requests rate limit exceeded' }, 'rate', /rate limit/],
    ['xai', 503, 'Service Unavailable', 'server', /having trouble right now \(error 503\)/],
    ['openai', 403, { error: { message: 'Project does not have access' } }, 'denied', /refused/]
  ];
  for (const [id, status, body, code, re] of cases) {
    await assert.rejects(P.complete(conn(id), REQ, { fetch: fakeFetch(() => ({ status, body })) }), (e) => {
      assert.equal(e.code, code, `${id} ${status}: ${e.message}`);
      assert.match(e.message, re);
      assert.ok(!e.message.includes(KEY) && !e.message.includes(KEY.slice(0, 12)), 'never the key');
      return true;
    });
  }
  await assert.rejects(P.complete(conn('gemini'), REQ, { fetch: fakeFetch(() => ({ body: { candidates: [{ finishReason: 'SAFETY' }] } })) }), (e) => e.code === 'blocked');
  await assert.rejects(P.complete(conn('openai'), REQ, { fetch: fakeFetch(() => ({ body: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } })) }), (e) => e.code === 'length' && /Longest answer/.test(e.message));
});

test('errors: a local server that isn’t running, no internet, and the time limit', async () => {
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  await assert.rejects(P.complete(conn('ollama'), REQ, { fetch: fakeFetch(() => refused) }), (e) => e.code === 'local_down' && /Ollama isn’t running at http:\/\/localhost:11434\. Open the Ollama app/.test(e.message));
  await assert.rejects(P.complete(conn('lmstudio'), REQ, { fetch: fakeFetch(() => refused) }), (e) => e.code === 'local_down' && /LM Studio isn’t running.*Start server/.test(e.message));
  const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  await assert.rejects(P.complete(conn('openai'), REQ, { fetch: fakeFetch(() => offline) }), (e) => e.code === 'offline' && /Check your internet connection/.test(e.message));
  // The time limit: a fetch that waits until it's stopped.
  const slow = async (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(P.complete(conn('openai', { timeout: 0.01 }), REQ, { fetch: slow }), (e) => e.code === 'timeout' && /within 5 seconds/.test(e.message));
});

test('scrub: the key, anything shaped like a key, and Bearer tokens never appear in a message', () => {
  const s = P.scrub(`bad key ${KEY} and sk-proj-abcdefghijklmnop, AIzaSyD-abcdefghijklmnopqrstu, Authorization: Bearer abc.def ?key=zzz`, KEY);
  assert.ok(!s.includes(KEY) && !s.includes('sk-proj-abc') && !s.includes('AIzaSyD') && !s.includes('abc.def') && !s.includes('zzz'), s);
  assert.equal(P.hintOf(KEY), '****WXYZ');
  assert.equal(P.hintOf('abc'), '****');
});

test('Test connection: one tiny request on the chosen model, or the first one the server lists', async () => {
  const f = fakeFetch((url) => (url.endsWith('/api/tags') ? { body: { models: [{ name: 'phi4:latest' }] } } : { body: { message: { content: 'OK' }, done: true } }));
  const r = await P.testConnection({ provider: 'ollama', baseUrl: '' }, { fetch: f });
  assert.deepEqual([r.ok, r.model, r.text], [true, 'phi4:latest', 'OK']);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].body.options.num_predict, 16, 'a tiny request');
  const bad = await P.testConnection(conn('anthropic', { model: 'claude-haiku-5-5' }), { fetch: fakeFetch(() => ({ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } })) });
  assert.deepEqual([bad.ok, bad.code], [false, 'key']);
});

// ---------- The store and the page's requests ----------
/** A stand-in for safeStorage: reversible, but the file never holds the plain text. */
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').toString('base64').split('').reverse().join(''), 'utf8'), decryptString: (b) => Buffer.from(b.toString('utf8').split('').reverse().join(''), 'base64').toString('utf8') };

function tmpStore(s = safe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ownai-'));
  const file = path.join(dir, 'ai-connections.bin');
  return { dir, file, store: O._test.makeStore({ file: () => file, safe: s }) };
}

test('keys are saved encrypted, never given back to the page, and never written to logs', async () => {
  const { dir, file, store } = tmpStore();
  const logged = [];
  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;
  console.log = console.error = console.warn = (...a) => logged.push(a.join(' '));
  try {
    const saved = await O._test.op('save', { provider: 'openai', name: 'My OpenAI', key: KEY, model: 'gpt-5' }, { store, fetch: fakeFetch(() => ({})) });
    assert.ok(saved.connection.id);
    const bytes = fs.readFileSync(file);
    assert.ok(!bytes.toString('utf8').includes(KEY) && !bytes.toString('latin1').includes(KEY), 'not in the file in plain text');
    assert.ok(!bytes.toString('utf8').includes('My OpenAI'), 'the whole file is encrypted');
    const listed = await O._test.op('list', {}, { store });
    assert.ok(!JSON.stringify(listed).includes(KEY), 'the list never has the key');
    assert.equal(listed.connections[0].hint, '****WXYZ');
    assert.equal(listed.connections[0].hasKey, true);
    // A refused request: the provider echoes the key back; the page and the log never see it.
    const f = fakeFetch(() => ({ status: 401, body: { error: { message: `Incorrect API key provided: ${KEY}` } } }));
    const r = await O._test.op('complete', { model: `own:${saved.connection.id}:gpt-5`, system: '', prompt: 'hi' }, { store, fetch: f });
    assert.equal(r.code, 'key');
    assert.ok(!JSON.stringify(r).includes(KEY));
    assert.equal(f.calls[0].init.headers.authorization, `Bearer ${KEY}`, 'the key goes only in the provider’s header');
    assert.ok(!f.calls[0].url.includes(KEY));
    const t = await O._test.op('test', { id: saved.connection.id }, { store, fetch: f });
    assert.ok(!JSON.stringify(t).includes(KEY));
    // Changing the name keeps the key; nothing in settings ever holds it (a step saves "own:<id>:<model>" only).
    await O._test.op('save', { id: saved.connection.id, name: 'Renamed' }, { store });
    assert.equal(store.get(saved.connection.id).key, KEY);
    assert.ok(!logged.some((l) => l.includes(KEY)), 'nothing logged with the key');
  } finally {
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the store refuses to save without Windows’ protection (never in plain text), and checks what it’s given', async () => {
  const off = tmpStore({ isEncryptionAvailable: () => false });
  const r = await O._test.op('save', { provider: 'openai', key: KEY }, { store: off.store });
  assert.match(r.error, /won’t save AI connections/);
  assert.equal(fs.existsSync(off.file), false);
  const { dir, store } = tmpStore();
  try {
    assert.match((await O._test.op('save', { provider: 'openai' }, { store })).error, /Paste your OpenAI API key/);
    assert.match((await O._test.op('save', { provider: 'nope' }, { store })).error, /Choose which AI/);
    assert.match((await O._test.op('save', { provider: 'compatible', baseUrl: 'http://example.com' }, { store })).error, /secure \(https\)/);
    const ol = await O._test.op('save', { provider: 'ollama' }, { store });
    assert.equal(ol.connection.local, true);
    assert.equal(ol.connection.hasKey, false);
    // A model name typed by hand is remembered; removing deletes it all.
    await O._test.op('addModel', { id: ol.connection.id, model: 'llama3.2:3b' }, { store });
    assert.deepEqual(store.list()[0].customModels, ['llama3.2:3b']);
    assert.equal((await O._test.op('remove', { id: ol.connection.id }, { store })).removed, true);
    assert.equal(store.list().length, 0);
    assert.match((await O._test.op('complete', { model: `own:${ol.connection.id}:x` }, { store })).error, /was removed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a step’s request runs on the connection it names, with the model after the id (colons and all)', async () => {
  const { dir, store } = tmpStore();
  try {
    const c = (await O._test.op('save', { provider: 'ollama' }, { store })).connection;
    assert.deepEqual(O.parseModelId(`own:${c.id}:llama3.2:3b`), { conn: c.id, model: 'llama3.2:3b' });
    assert.equal(O.parseModelId('claude-opus-5-5'), null);
    const f = fakeFetch(() => ({ body: { message: { content: '{"class":"Urgent","reason":"x"}' }, done: true } }));
    const schema = { type: 'object', properties: { class: { type: 'string', enum: ['Urgent', 'Other'] }, reason: { type: 'string' } }, required: ['class', 'reason'] };
    const r = await O._test.op('complete', { model: `own:${c.id}:llama3.2:3b`, system: 's', prompt: 'p', schema }, { store, fetch: f });
    assert.equal(f.calls[0].body.model, 'llama3.2:3b');
    assert.deepEqual(r.data, { class: 'Urgent', reason: 'x' });
    assert.equal(r.provider, 'ollama');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- The gate ----------
test('gate: with Kea Plus every own-AI path is open; the Claude plan can be switched off remotely', async () => {
  assert.equal(O.ownAiAllowed(), true);
  assert.equal(O.gateFor('own'), '');
  assert.equal(O.gateFor('api'), '');
  assert.equal(O.gateFor('plan'), '');
  assert.match(O.KEA_PLUS_TEXT, /^Kea Plus — \$5 a month — lets you connect any AI of your own/);
  const listed = await O._test.op('list', {}, { store: tmpStore().store });
  assert.deepEqual([listed.allowed, listed.claudePlan, listed.plusText], [true, true, O.KEA_PLUS_TEXT]);
  // The account server's "noClaudePlan" switch: the plan path closes, nothing else does, and Scholar falls back to Kea's AI.
  O._test.setPlanOff(true);
  try {
    assert.equal(O.claudePlanAllowed(), false);
    assert.match(O.gateFor('plan'), /switched off/);
    assert.equal(O.gateFor('api'), '');
    assert.equal(O.gateFor('own'), '');
  } finally {
    O._test.setPlanOff(false);
  }
});

test('gate: without Kea Plus every own-AI path refuses in plain words with the way to get it, and nothing is saved or sent', async () => {
  O._test.setGate(() => false);
  const { store } = tmpStore();
  try {
    for (const p of ['own', 'api', 'plan']) assert.match(O.gateFor(p), /part of Kea Plus.*Settings → Accounts & cloud → Kea Plus/s, p);
    const listed = await O._test.op('list', {}, { store });
    assert.equal(listed.allowed, false);
    const f = fakeFetch(() => ({ body: {} }));
    const saved = await O._test.op('save', { provider: 'openai', key: KEY }, { store, fetch: f });
    assert.equal(saved.code, 'plus');
    assert.equal(store.list().length, 0, 'nothing saved');
    const tested = await O._test.op('test', { provider: 'openai', key: KEY }, { store, fetch: f });
    assert.deepEqual([tested.ok, tested.code], [false, 'plus']);
    const done = await O._test.op('complete', { model: 'own:abc:gpt-5', prompt: 'hi' }, { store, fetch: f });
    assert.equal(done.code, 'plus');
    assert.equal(f.calls.length, 0, 'no request to any provider');
  } finally {
    O._test.setGate(() => true);
  }
});
