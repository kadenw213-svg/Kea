// "Your own AI" (Kea 0.137): the providers a person can connect with their own key or their own AI server, and how to
// talk to each one. Pure (no Electron, no store): every function takes what it needs, and fetch is passed in, so
// test/ownai/providers.test.mjs checks the request shapes, the model lists, the JSON answers and the error wording
// against a stand-in fetch, never a real provider.
//
// Four ways of talking cover every provider:
//   - 'anthropic': the Messages API (x-api-key);
//   - 'openai': Chat Completions, which OpenAI, xAI, Mistral, DeepSeek, OpenRouter, LM Studio and most other servers
//     speak (Bearer key, optional);
//   - 'gemini': Google's generateContent (x-goog-api-key);
//   - 'ollama': Ollama's own /api/chat and /api/tags.
// Text in, text out. For Extract and Classify the answer is JSON: the provider's JSON mode where it has one, the prompt
// asks for JSON either way, and the answer is checked against the schema here.
// A key goes only in the request header to the provider's own address. It never goes in a URL, an error message or a
// log line: scrub() takes it (and anything shaped like a key) out of every message a provider sends back.
'use strict';

/**
 * The providers. `kind`: how to talk to it. `key`: 'yes' (needed), 'optional' or 'no'. `json`: its JSON mode ('tool',
 * 'schema', 'object', 'mime', 'format', or 'none': prompt only). `models`: a fallback list of current models, used when
 * the provider's own list can't be read (people can always type another name).
 */
const PROVIDERS = {
  anthropic: { label: 'Claude (Anthropic)', kind: 'anthropic', base: 'https://api.anthropic.com', key: 'yes', json: 'tool', keyHelp: 'console.anthropic.com → API keys', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'] },
  openai: { label: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1', key: 'yes', json: 'schema', maxField: 'max_completion_tokens', org: true, keyHelp: 'platform.openai.com → API keys', models: ['gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-4.1', 'gpt-4.1-mini'] },
  gemini: { label: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', key: 'yes', json: 'mime', keyHelp: 'aistudio.google.com → Get API key', models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'] },
  xai: { label: 'xAI (Grok)', kind: 'openai', base: 'https://api.x.ai/v1', key: 'yes', json: 'schema', keyHelp: 'console.x.ai → API keys', models: ['grok-4', 'grok-3', 'grok-3-mini'] },
  mistral: { label: 'Mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', key: 'yes', json: 'object', keyHelp: 'console.mistral.ai → API keys', models: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest', 'codestral-latest'] },
  deepseek: { label: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', key: 'yes', json: 'object', keyHelp: 'platform.deepseek.com → API keys', models: ['deepseek-chat', 'deepseek-reasoner'] },
  openrouter: { label: 'OpenRouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', key: 'yes', json: 'object', keyHelp: 'openrouter.ai → Keys', models: ['openrouter/auto', 'openai/gpt-5', 'google/gemini-2.5-pro', 'anthropic/claude-sonnet-4.5', 'meta-llama/llama-3.3-70b-instruct'] },
  compatible: { label: 'Other service (OpenAI-compatible)', kind: 'openai', base: '', key: 'optional', json: 'none', keyHelp: 'the service’s own settings', models: [] },
  ollama: { label: 'Ollama (on this PC)', kind: 'ollama', base: 'http://localhost:11434', key: 'no', json: 'format', local: true, keyHelp: '', models: [] },
  lmstudio: { label: 'LM Studio (on this PC)', kind: 'openai', base: 'http://localhost:1234/v1', key: 'no', json: 'schema', local: true, keyHelp: '', models: [] },
  local: { label: 'Other server on this PC or network', kind: 'openai', base: 'http://localhost:8080/v1', key: 'optional', json: 'none', local: true, keyHelp: '', models: [] }
};

const DEFAULT_TIMEOUT = 120; // seconds; a local server gets more (a model loading for the first time is slow)
const LOCAL_TIMEOUT = 300;
const DEFAULT_MAX_TOKENS = 4096;

// ---------- Addresses ----------
/** Whether a host is this PC, a private network address, a Tailscale address or a .local name (http is fine there). */
function privateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.localhost')) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return /^f[cd][0-9a-f]{2}:/.test(h); // IPv6 private (fc00::/7)
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

/**
 * A connection's base address, checked and tidied: https (http only for this PC or a private network), no user name
 * or password in it, no trailing slash, and the part Kea adds itself taken off (Ollama's /api or /v1, Anthropic's /v1).
 * Throws a plain sentence.
 */
function cleanBase(provider, raw) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error('Kea doesn’t know that kind of AI.');
  const text = String(raw || '').trim() || p.base;
  if (!text) throw new Error('Type the service’s address (for example https://api.example.com/v1).');
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `${p.local ? 'http' : 'https'}://${text}`);
  } catch {
    throw new Error('That address isn’t a web address. It looks like https://api.example.com/v1.');
  }
  if (u.username || u.password) throw new Error('Put the key in the key box, not in the address.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && privateHost(u.hostname))) throw new Error('Kea only sends your key over a secure (https) address. Plain http is allowed only for this PC or your own network.');
  if (u.search || u.hash) throw new Error('Leave out anything after ? or # in the address.');
  let path = u.pathname.replace(/\/+$/, '');
  if (p.kind === 'ollama') path = path.replace(/\/(api|v1)$/i, '');
  if (p.kind === 'anthropic') path = path.replace(/\/v1$/i, '');
  if (p.kind === 'openai') path = path.replace(/\/chat\/completions$/i, '');
  return `${u.protocol}//${u.host}${path}`;
}

// ---------- Keys never leave in words ----------
/** A message with the key, and anything shaped like a key, replaced by ****. */
function scrub(text, key) {
  let s = String(text ?? '');
  const k = String(key || '');
  if (k.length >= 4) s = s.split(k).join('****');
  // (Some providers echo part of a wrong key back: "Incorrect API key provided: sk-abc***xyz".)
  return s
    .replace(/\b(sk|pk|rk|xai|gsk|AIza)[-_A-Za-z0-9*]{8,}/g, '****')
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer ****')
    .replace(/([?&](key|api_key|apikey|token)=)[^&\s"']+/gi, '$1****');
}
/** "****abcd" (or **** for a short one). */
const hintOf = (key) => (String(key || '').length >= 8 ? `****${String(key).slice(-4)}` : key ? '****' : '');

// ---------- Requests ----------
/** The headers for a connection (its key in the provider's own header). */
function headersFor(conn) {
  const p = PROVIDERS[conn.provider];
  const h = { 'content-type': 'application/json' };
  const key = String(conn.key || '');
  if (p.kind === 'anthropic') {
    h['anthropic-version'] = '2023-06-01';
    if (key) h['x-api-key'] = key;
  } else if (p.kind === 'gemini') {
    if (key) h['x-goog-api-key'] = key;
  } else if (key) h.authorization = `Bearer ${key}`;
  if (p.org && conn.org) h['OpenAI-Organization'] = String(conn.org);
  if (p.org && conn.project) h['OpenAI-Project'] = String(conn.project);
  if (conn.provider === 'openrouter') h['X-Title'] = 'Kea';
  return h;
}

const JSON_LINE = 'Answer with one JSON object only, no other text.';

/**
 * The HTTP request for one answer: { url, method, headers, body }. `req`: { model, system, prompt, schema?,
 * maxTokens?, temperature?, jsonMode? (default true when there's a schema) }.
 */
function buildRequest(conn, req) {
  const p = PROVIDERS[conn.provider];
  if (!p) throw new Error('Kea doesn’t know that kind of AI.');
  const base = cleanBase(conn.provider, conn.baseUrl);
  const model = String(req.model || '').trim();
  if (!model) throw new Error('Choose a model for this connection first.');
  const max = Math.max(16, Math.min(200000, Math.round(Number(req.maxTokens || conn.maxTokens) || DEFAULT_MAX_TOKENS)));
  const t = req.temperature ?? conn.temperature;
  const temp = t === '' || t === null || t === undefined || !Number.isFinite(Number(t)) ? undefined : Math.max(0, Math.min(2, Number(t)));
  const wantJson = !!req.schema && req.jsonMode !== false;
  const system = [String(req.system || '').trim(), req.schema ? JSON_LINE : ''].filter(Boolean).join('\n\n');
  const prompt = String(req.prompt || '');
  const headers = headersFor(conn);
  if (p.kind === 'anthropic') {
    const body = { model, max_tokens: max, ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }], ...(temp !== undefined ? { temperature: temp } : {}) };
    if (wantJson) Object.assign(body, { tools: [{ name: 'give_result', description: 'Give the answer. Call this exactly once with the result.', input_schema: req.schema }], tool_choice: { type: 'tool', name: 'give_result' } });
    return { url: `${base}/v1/messages`, method: 'POST', headers, body };
  }
  if (p.kind === 'gemini') {
    const gen = { maxOutputTokens: max, ...(temp !== undefined ? { temperature: temp } : {}), ...(wantJson ? { responseMimeType: 'application/json' } : {}) };
    const body = { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: gen };
    return { url: `${base}/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', headers, body };
  }
  const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
  if (p.kind === 'ollama') {
    const body = { model, messages, stream: false, options: { num_predict: max, ...(temp !== undefined ? { temperature: temp } : {}) }, ...(wantJson ? { format: req.schema } : {}) };
    return { url: `${base}/api/chat`, method: 'POST', headers, body };
  }
  const body = { model, messages, [p.maxField || 'max_tokens']: max, ...(temp !== undefined ? { temperature: temp } : {}) };
  if (wantJson && p.json === 'schema') body.response_format = { type: 'json_schema', json_schema: { name: 'result', schema: req.schema, strict: false } };
  else if (wantJson && p.json === 'object') body.response_format = { type: 'json_object' };
  return { url: `${base}/chat/completions`, method: 'POST', headers, body };
}

/** The request that lists a connection's models (GET), or null when the provider has no list. */
function modelsRequest(conn) {
  const p = PROVIDERS[conn.provider];
  const base = cleanBase(conn.provider, conn.baseUrl);
  const headers = headersFor(conn);
  delete headers['content-type'];
  if (p.kind === 'anthropic') return { url: `${base}/v1/models?limit=100`, method: 'GET', headers };
  if (p.kind === 'gemini') return { url: `${base}/models?pageSize=200`, method: 'GET', headers };
  if (p.kind === 'ollama') return { url: `${base}/api/tags`, method: 'GET', headers };
  return { url: `${base}/models`, method: 'GET', headers };
}

// Models in a list that can't answer a chat (pictures, speech, embeddings, moderation): left out.
const NOT_CHAT = /(^|[-_/])(embed|embedding|text-embedding|tts|whisper|transcribe|dall-e|image|imagen|veo|audio|realtime|moderation|omni-moderation|search|aqa|davinci|babbage|computer-use|sora|rerank|ocr|guard)/i;

/** A provider's model list as [{ id, label }], chat models only, sorted. */
function parseModels(provider, json) {
  const p = PROVIDERS[provider];
  let out = [];
  if (p.kind === 'gemini') {
    out = (Array.isArray(json?.models) ? json.models : [])
      .filter((m) => !Array.isArray(m?.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => ({ id: String(m?.name || '').replace(/^models\//, ''), label: String(m?.displayName || '') }));
  } else if (p.kind === 'ollama') {
    out = (Array.isArray(json?.models) ? json.models : []).map((m) => ({ id: String(m?.name || m?.model || ''), label: m?.details?.parameter_size ? `${m.name} · ${m.details.parameter_size}` : '' }));
  } else {
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    out = list
      .filter((m) => !(m?.capabilities && m.capabilities.completion_chat === false)) // (Mistral marks its embedding models)
      .map((m) => ({ id: String(m?.id || ''), label: String(m?.display_name || m?.name || '') }));
  }
  const seen = new Set();
  return out
    .filter((m) => m.id && !NOT_CHAT.test(m.id) && !seen.has(m.id) && seen.add(m.id))
    .map((m) => ({ id: m.id, label: m.label && m.label !== m.id ? m.label : m.id }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** One answer's parts: { text, data (a tool's input, Anthropic), usage: { input, output }, stop }. */
function parseReply(provider, json) {
  const p = PROVIDERS[provider];
  if (p.kind === 'anthropic') {
    const content = Array.isArray(json?.content) ? json.content : [];
    const text = content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
    const use = content.find((b) => b?.type === 'tool_use' && b.name === 'give_result');
    return { text, data: use && use.input && typeof use.input === 'object' ? use.input : null, usage: { input: json?.usage?.input_tokens || 0, output: json?.usage?.output_tokens || 0 }, stop: json?.stop_reason || '' };
  }
  if (p.kind === 'gemini') {
    const cand = Array.isArray(json?.candidates) ? json.candidates[0] : null;
    const text = (cand?.content?.parts || []).filter((x) => typeof x?.text === 'string' && !x.thought).map((x) => x.text).join('');
    const stop = String(cand?.finishReason || (json?.promptFeedback?.blockReason ? 'SAFETY' : ''));
    return { text, data: null, usage: { input: json?.usageMetadata?.promptTokenCount || 0, output: json?.usageMetadata?.candidatesTokenCount || 0 }, stop: stop === 'MAX_TOKENS' ? 'length' : stop === 'SAFETY' || stop === 'PROHIBITED_CONTENT' ? 'blocked' : stop };
  }
  if (p.kind === 'ollama') {
    return { text: String(json?.message?.content || ''), data: null, usage: { input: json?.prompt_eval_count || 0, output: json?.eval_count || 0 }, stop: json?.done_reason === 'length' ? 'length' : json?.done_reason || '' };
  }
  const choice = Array.isArray(json?.choices) ? json.choices[0] : null;
  const c = choice?.message?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text || '').join('') : '';
  return { text, data: null, usage: { input: json?.usage?.prompt_tokens || 0, output: json?.usage?.completion_tokens || 0 }, stop: choice?.finish_reason === 'content_filter' ? 'blocked' : choice?.finish_reason || '' };
}

// ---------- JSON answers ----------
/** The first JSON object in a text answer (a ```json fence, or the first {...}), or null. */
function jsonIn(text) {
  const s = String(text || '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  const body = fenced ? fenced[1] : s;
  // (Reasoning models on a local server may think out loud first: <think>…</think>.)
  const clean = body.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const start = clean.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < clean.length; i++) {
    const ch = clean[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        const v = JSON.parse(clean.slice(start, i + 1));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * An answer checked against the schema it was asked for: only the schema's keys (a key that differs only in case or
 * spacing is matched), each missing one as null. { data, missing: [keys], ok } where ok means at least one of the
 * required keys was there (an answer with none of them is not an answer).
 */
function fitSchema(data, schema) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { data: null, missing: Object.keys(schema?.properties || {}), ok: false };
  const props = schema?.properties || {};
  const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
  const byNorm = new Map(Object.keys(data).map((k) => [norm(k), k]));
  const out = {};
  const missing = [];
  for (const k of Object.keys(props)) {
    const src = k in data ? k : byNorm.get(norm(k));
    if (src === undefined) {
      missing.push(k);
      out[k] = props[k]?.type === 'array' ? [] : null;
    } else out[k] = data[src];
  }
  const req = Array.isArray(schema?.required) && schema.required.length ? schema.required : Object.keys(props);
  return { data: out, missing, ok: req.some((k) => !missing.includes(k)) };
}

// ---------- Errors in plain words ----------
/** The provider's own message from an error body (any of the usual shapes), scrubbed. */
function messageOf(body, key) {
  if (!body) return '';
  if (typeof body === 'string') return scrub(body.slice(0, 400), key);
  const e = body.error;
  const m = typeof e === 'string' ? e : e?.message || body.message || body.detail || (Array.isArray(body) && body[0]?.error?.message) || '';
  return scrub(String(typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 400), key);
}

/**
 * What went wrong, in words the person can act on: { code, message }. `o`: { provider, base, model, status?, body?,
 * cause? (a thrown fetch error), timeout? (seconds, when it timed out), key? (only to scrub it out) }.
 * Codes: key, denied, credit, model, rate, server, offline, local_down, timeout, blocked, bad_request.
 */
function explainError(o) {
  const p = PROVIDERS[o.provider] || { label: 'The AI service' };
  const who = p.label.replace(/ \(on this PC\)$/, '');
  const where = scrub(o.base || p.base || '', o.key);
  if (o.timeout) return { code: 'timeout', message: `${who} didn’t answer within ${o.timeout} seconds.${p.local ? ' A model loading for the first time can be slow: try again, or raise the time limit under Advanced.' : ' Try again, or raise the time limit under Advanced.'}` };
  if (o.cause) {
    const c = String(o.cause?.cause?.code || o.cause?.code || o.cause?.message || o.cause);
    if (p.local || privateHostOf(where)) {
      const start = o.provider === 'ollama' ? ' Open the Ollama app (or run “ollama serve”), then try again.' : o.provider === 'lmstudio' ? ' Open LM Studio, start its server (Developer → Start server), then try again.' : ' Start the server, then try again.';
      return { code: 'local_down', message: `${who} isn’t running at ${where}.${start}` };
    }
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(c)) return { code: 'offline', message: `Kea couldn’t reach ${who}. Check your internet connection, and the address under Advanced.` };
    return { code: 'offline', message: `Kea couldn’t reach ${who}: ${scrub(c, o.key).slice(0, 200)}` };
  }
  const s = Number(o.status) || 0;
  const m = messageOf(o.body, o.key);
  const raw = `${m} ${o.body && typeof o.body === 'object' ? JSON.stringify(o.body).slice(0, 2000) : ''}`;
  const model = o.model ? `“${o.model}”` : 'that model';
  if (/insufficient[_ ]quota|insufficient[_ ]balance|credit balance|out of credits?|exceeded your current quota|billing|payment required|requires more credits|no credits/i.test(raw) || s === 402)
    return { code: 'credit', message: `Your ${who} account is out of credit or has no billing set up. Add credit on the provider’s website, then try again.` };
  if (s === 401 || /api[_ ]key[_ ]invalid|api key not valid|invalid[_ ]api[_ ]key|incorrect api key|invalid x-api-key|authentication|unauthorized|no auth credentials/i.test(raw))
    return { code: 'key', message: `${who} didn’t accept the key. Check it in Settings → AI → Your own AI${p.keyHelp ? ` (${p.keyHelp})` : ''}.` };
  if (s === 404 || /model[_ ]not[_ ]found|no such model|model .*(not found|does not exist|doesn’t exist|not exist|is not supported|unknown)|unknown model|invalid model|not a valid model/i.test(raw))
    return { code: 'model', message: o.provider === 'ollama' ? `Ollama doesn’t have the model ${model} on this PC. Download it first (in a terminal: ollama pull ${o.model || 'model-name'}), or pick another model.` : `${who} doesn’t have the model ${model}, or your key can’t use it. Pick another model, or check the name.` };
  if (s === 403) return { code: 'denied', message: `${who} refused: your key isn’t allowed to do this${m ? ` (${m.slice(0, 160)})` : ''}. Check the key’s permissions on the provider’s website.` };
  if (s === 429) return { code: 'rate', message: `${who} says you’ve hit your rate limit. Wait a minute and try again, or check your limits on the provider’s website.` };
  if (s >= 500) return { code: 'server', message: `${who} is having trouble right now (error ${s}). Try again in a moment.` };
  return { code: 'bad_request', message: `${who} couldn’t take that request${s ? ` (error ${s})` : ''}${m ? `: ${m}` : '.'}` };
}
function privateHostOf(url) {
  try {
    return privateHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

// ---------- Calling ----------
/** Read a response body as JSON, or text when it isn't JSON. */
async function bodyOf(res) {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Send one request with a time limit. Resolves { ok: true, json } or { ok: false, error: { code, message }, status }.
 * `signal`: an outside stop (the person pressed Stop).
 */
async function send(conn, request, { fetch: f = globalThis.fetch, signal, model } = {}) {
  const p = PROVIDERS[conn.provider];
  const timeout = Math.max(5, Math.min(1800, Number(conn.timeout) || (p.local ? LOCAL_TIMEOUT : DEFAULT_TIMEOUT)));
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => ((timedOut = true), ctl.abort()), timeout * 1000);
  const onStop = () => ctl.abort();
  signal?.addEventListener?.('abort', onStop);
  const info = { provider: conn.provider, base: conn.baseUrl || p.base, model, key: conn.key };
  try {
    const res = await f(request.url, { method: request.method, headers: request.headers, ...(request.body ? { body: JSON.stringify(request.body) } : {}), signal: ctl.signal });
    const json = await bodyOf(res);
    if (!res.ok) return { ok: false, status: res.status, body: json, error: explainError({ ...info, status: res.status, body: json }) };
    // (Some servers answer 200 with { error } inside.)
    if (json && typeof json === 'object' && json.error && !json.choices && !json.content && !json.candidates && !json.message && !json.models && !json.data) return { ok: false, status: 400, body: json, error: explainError({ ...info, status: 400, body: json }) };
    return { ok: true, json };
  } catch (err) {
    if (signal?.aborted) return { ok: false, stopped: true, error: { code: 'stopped', message: '' } };
    if (timedOut) return { ok: false, error: explainError({ ...info, timeout }) };
    return { ok: false, error: explainError({ ...info, cause: err }) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onStop);
  }
}

/** Whether a refused request looks like it was the JSON mode the server didn't take (so it's sent once more without). */
const jsonModeRefused = (r) => r && !r.ok && r.status === 400 && /response_format|json_schema|json_object|format|schema|tool_choice|responseMimeType|not supported|unsupported|unknown (field|parameter)|extra inputs/i.test(JSON.stringify(r.body || ''));

/**
 * One answer from a connection. `conn`: { provider, key, baseUrl, org, project, timeout, maxTokens, temperature }.
 * `req`: { model, system, prompt, schema? }. Resolves { text, data (checked against the schema), usage, model } or
 * throws an Error with `.code` and a plain message.
 */
async function complete(conn, req, opts = {}) {
  const fail = (e) => Object.assign(new Error(e.message), { code: e.code });
  let r = await send(conn, buildRequest(conn, req), { ...opts, model: req.model });
  if (!r.ok && req.schema && jsonModeRefused(r)) r = await send(conn, buildRequest(conn, { ...req, jsonMode: false }), { ...opts, model: req.model });
  if (!r.ok) throw fail(r.error);
  const got = parseReply(conn.provider, r.json);
  const who = PROVIDERS[conn.provider].label;
  if (got.stop === 'blocked' && !got.text && !got.data) throw fail({ code: 'blocked', message: `${who} declined to answer this (its safety filter). Try rewording the step, or another model.` });
  let data = null;
  if (req.schema) {
    let fit = fitSchema(got.data || jsonIn(got.text), req.schema);
    // (One more try when the answer wasn't the JSON asked for: small local models sometimes miss it the first time.)
    if (!fit.ok && !opts.noRetry) {
      const again = await send(conn, buildRequest(conn, { ...req, prompt: `${req.prompt}\n\nYour last answer wasn’t a JSON object with the keys asked for. ${JSON_LINE}` }), { ...opts, model: req.model });
      if (again.ok) {
        const g2 = parseReply(conn.provider, again.json);
        fit = fitSchema(g2.data || jsonIn(g2.text), req.schema);
        if (fit.ok) Object.assign(got, { text: g2.text, usage: { input: got.usage.input + g2.usage.input, output: got.usage.output + g2.usage.output } });
      }
    }
    if (!fit.ok) throw fail({ code: 'json', message: `${who} (${req.model}) didn’t answer in the form Kea asked for. Try again, or pick a larger model for this step.` });
    data = fit.data;
  }
  if (!got.text.trim() && !data) {
    if (got.stop === 'length') throw fail({ code: 'length', message: `${req.model} used up its answer length before answering (some models spend it thinking first). Raise “Longest answer” for this connection under Advanced.` });
    throw fail({ code: 'empty', message: `${who} gave back an empty answer. Try again, or pick another model.` });
  }
  return { text: got.text, data, usage: got.usage, model: req.model };
}

/** The models a connection offers: live from the provider when it has a list, else the fallback. { models, live, error? } */
async function listModels(conn, opts = {}) {
  const p = PROVIDERS[conn.provider];
  let r;
  try {
    r = await send(conn, modelsRequest(conn), opts);
  } catch (e) {
    r = { ok: false, error: { code: 'bad_request', message: scrub(e?.message || e, conn.key) } };
  }
  const fallback = p.models.map((id) => ({ id, label: id }));
  if (!r.ok) return { models: fallback, live: false, error: r.error?.message || '', code: r.error?.code };
  const models = parseModels(conn.provider, r.json);
  return models.length ? { models, live: true } : { models: fallback, live: false, error: p.local ? `${p.label.replace(/ \(on this PC\)$/, '')} has no models yet. Download one in it first.` : '' };
}

/**
 * Test a connection with one tiny request ("Reply with OK", a few tokens). Without a model, the first one in its list.
 * Resolves { ok, model, text?, error?, code? }.
 */
async function testConnection(conn, opts = {}) {
  let model = String(conn.model || '').trim();
  if (!model) {
    const l = await listModels(conn, opts);
    if (!l.live && l.code && l.code !== 'bad_request') return { ok: false, error: l.error, code: l.code };
    model = l.models[0]?.id || '';
    if (!model) return { ok: false, error: l.error || 'Kea couldn’t find a model to test with. Type a model name first.', code: 'model' };
  }
  try {
    const r = await complete({ ...conn, maxTokens: Math.max(16, Math.min(64, Number(conn.testTokens) || 16)), temperature: undefined }, { model, system: '', prompt: 'Reply with the word OK.' }, opts);
    return { ok: true, model, text: r.text.slice(0, 40) };
  } catch (e) {
    // (A reasoning model may spend 16 tokens thinking: the key and model still worked.)
    if (e.code === 'length' || e.code === 'empty') return { ok: true, model, text: '' };
    return { ok: false, model, error: e.message, code: e.code };
  }
}

module.exports = { PROVIDERS, DEFAULT_MAX_TOKENS, cleanBase, privateHost, scrub, hintOf, headersFor, buildRequest, modelsRequest, parseModels, parseReply, jsonIn, fitSchema, explainError, send, complete, listModels, testConnection };
