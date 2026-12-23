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
// (Kea 0.147, many AI at once: three connection types cover them all. 'anthropic' and 'gemini' are those companies' own
// APIs (prompt caching; video and audio in); every other preset is the one OpenAI-compatible type with its address
// filled in. Fallback model names: the 2026-12-09 research, research/media-ai-2026-12-09.md section 3.)
const PROVIDERS = {
  anthropic: { label: 'Claude (Anthropic)', kind: 'anthropic', base: 'https://api.anthropic.com', key: 'yes', json: 'tool', keyHelp: 'platform.claude.com → API keys', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'] },
  openai: { label: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1', key: 'yes', json: 'schema', maxField: 'max_completion_tokens', org: true, keyHelp: 'platform.openai.com → API keys', models: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-5', 'gpt-5-mini'] },
  gemini: { label: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', key: 'yes', json: 'mime', keyHelp: 'aistudio.google.com → Get API key', models: ['gemini-4-carbon', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-pro', 'gemini-2.5-flash'] },
  xai: { label: 'xAI (Grok)', kind: 'openai', base: 'https://api.x.ai/v1', key: 'yes', json: 'schema', keyHelp: 'console.x.ai → API keys', models: ['grok-4.7', 'grok-4', 'grok-3-mini'] },
  mistral: { label: 'Mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', key: 'yes', json: 'object', keyHelp: 'console.mistral.ai → API keys', models: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest', 'codestral-latest'] },
  deepseek: { label: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', key: 'yes', json: 'object', keyHelp: 'platform.deepseek.com → API keys', models: ['deepseek-chat', 'deepseek-reasoner'] },
  openrouter: { label: 'OpenRouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', key: 'yes', json: 'object', keyHelp: 'openrouter.ai → Keys', models: ['openrouter/auto', 'openai/gpt-6.2-sol', 'google/gemini-3.8-flash', 'anthropic/claude-sonnet-5.5', 'meta-llama/llama-3.3-70b-instruct'] },
  groq: { label: 'Groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', key: 'yes', json: 'object', keyHelp: 'console.groq.com → API keys', models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'] },
  compatible: { label: 'Other service (OpenAI-compatible)', kind: 'openai', base: '', key: 'optional', json: 'none', keyHelp: 'the service’s own settings', models: [] },
  ollama: { label: 'Ollama (on this PC)', kind: 'ollama', base: 'http://localhost:11434', key: 'no', json: 'format', local: true, keyHelp: '', models: [] },
  lmstudio: { label: 'LM Studio (on this PC)', kind: 'openai', base: 'http://localhost:1234/v1', key: 'no', json: 'schema', local: true, keyHelp: '', models: [] },
  llamacpp: { label: 'llama.cpp server (on this PC)', kind: 'openai', base: 'http://localhost:8080/v1', key: 'optional', json: 'none', local: true, keyHelp: '', models: [] },
  local: { label: 'Other server on this PC or network', kind: 'openai', base: 'http://localhost:8080/v1', key: 'optional', json: 'none', local: true, keyHelp: '', models: [] }
};
/** The connection type a provider uses (what Settings shows): Anthropic's API, Gemini's API, or OpenAI-compatible. */
const typeOf = (provider) => {
  const k = PROVIDERS[provider]?.kind;
  return k === 'anthropic' ? 'anthropic' : k === 'gemini' ? 'gemini' : 'openai';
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

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Anthropic: how hard to think. `plain`: a server that refused these fields is asked without them. */
const anthropicEffort = (effort, plain) => (!plain && EFFORTS.includes(effort) ? { thinking: { type: 'adaptive' }, output_config: { effort } } : {});
/** A 400 that names a newer request field (an older model, or a proxy in front of Claude): asked once more without. */
const newFieldRefused = (r) => r && !r.ok && r.status === 400 && /thinking|output_config|effort|cache_control/i.test(JSON.stringify(r.body || ''));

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
    // (Audit 2026-12-14: current Claude models refuse `temperature` and a forced `tool_choice` with a 400. The tool is
    // offered and asked for in words; an answer written as JSON text is read just the same. Effort, when the caller
    // names one, goes as output_config.effort with adaptive thinking.)
    const body = { model, max_tokens: max, ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }], ...anthropicEffort(req.effort, req.plain) };
    if (wantJson) Object.assign(body, { tools: [{ name: 'give_result', description: 'Give the answer. Call this exactly once with the result.', input_schema: req.schema }], tool_choice: { type: 'auto' } });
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
  // (Gemini's free plan answers 429 "You exceeded your current quota" for a per-minute limit too: that is a wait, not
  // an empty account. Its body says which allowance ran out and how long to wait: geminiQuota.)
  if (s === 429 && (PROVIDERS[o.provider] || {}).kind === 'gemini') {
    const q = geminiQuota(o.body);
    if (q.perDay) return { code: 'quota_day', message: `You’ve used today’s ${q.free ? 'free ' : ''}Gemini requests${o.model ? ` for ${o.model}` : ''}. The allowance starts again at midnight Pacific time. Pick another Gemini model (each has its own allowance), or try again tomorrow.` };
    if (!q.billing) return { code: 'rate', message: `Gemini’s ${q.free ? 'free plan' : 'plan'} allows ${q.limit ? `${q.limit} requests a minute` : 'only so many requests a minute'}${o.model ? ` for ${o.model}` : ''}. Wait a minute and try again.` };
  }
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
/**
 * What a Gemini 429 says (pure): { retryMs (the wait it asks for, or null), perDay, perMinute, free, limit (requests
 * the allowance holds, or 0), billing (true: no quota named, the account itself is the problem) }.
 */
function geminiQuota(body) {
  const e = body && typeof body === 'object' ? (Array.isArray(body) ? body[0]?.error : body.error) || {} : {};
  const details = Array.isArray(e.details) ? e.details : [];
  const msg = String(e.message || '');
  const ids = details.flatMap((d) => (Array.isArray(d?.violations) ? d.violations : [])).map((v) => ({ id: `${v?.quotaId || ''} ${v?.quotaMetric || ''}`, value: Number(v?.quotaValue) || 0 }));
  const all = `${ids.map((v) => v.id).join(' ')} ${msg}`;
  const delay = details.map((d) => /^(\d+(?:\.\d+)?)s$/.exec(String(d?.retryDelay || ''))).find(Boolean) || /retry in (\d+(?:\.\d+)?)\s*s/i.exec(msg);
  const perDay = /PerDay|per day|daily/i.test(all);
  const perMinute = !perDay && /PerMinute|per minute/i.test(all);
  const minute = ids.find((v) => /PerMinute/i.test(v.id) && /Requests/i.test(v.id)) || ids.find((v) => /PerMinute/i.test(v.id));
  return { retryMs: delay ? Math.ceil(Number(delay[1]) * 1000) : null, perDay, perMinute, free: /free[_ -]?tier/i.test(all), limit: perDay ? 0 : (minute && minute.value) || Number((/limit:\s*(\d+)/i.exec(msg) || [])[1]) || 0, billing: !ids.length && !delay && /billing|payment|credit/i.test(msg) && !/quota/i.test(msg) };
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
 * `signal`: an outside stop (the person pressed Stop). `onStream(res)`: read a streamed answer itself (Chat
 * Completions with stream: true); it resolves the json. A busy provider (429 rate limit, 503 or 529 overloaded, 502) is
 * asked again up to `retries` times (2), after the wait it asks for (Retry-After, at most 20 seconds) or 1.5 s, 3 s.
 * Out of credit and a day's used-up allowance are never retried (some providers send them as 429).
 * `opts.maxWait` (ms, default 20,000): the longest single wait; the chat's loop passes more, since Gemini's free plan
 * asks for up to a minute.
 */
async function send(conn, request, opts = {}) {
  const retries = Math.max(0, Math.min(5, opts.retries ?? 2));
  const sleep = opts.sleep || ((ms, signal) => new Promise((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener?.('abort', () => (clearTimeout(t), r()), { once: true });
  }));
  for (let attempt = 0; ; attempt++) {
    const r = await sendOnce(conn, request, opts);
    const busy = !r.ok && !r.stopped && [429, 502, 503, 529].includes(Number(r.status)) && r.error?.code !== 'credit' && r.error?.code !== 'quota_day';
    if (!busy || attempt >= retries || opts.signal?.aborted) return r;
    const cap = Math.max(1000, Number(opts.maxWait) || 20_000);
    // (A wait longer than the caller will sit through: the answer goes back as it is, with the wait in it.)
    if (r.retryAfter != null && r.retryAfter > cap) return r;
    const wait = Math.min(cap, r.retryAfter != null ? r.retryAfter + 250 : 1500 * 2 ** attempt);
    opts.onRetry?.({ attempt: attempt + 1, wait, status: r.status, message: r.error?.message || '', quota: r.quota || null });
    await sleep(wait, opts.signal);
    if (opts.signal?.aborted) return { ok: false, stopped: true, error: { code: 'stopped', message: '' } };
  }
}
/** Retry-After as milliseconds (seconds or an HTTP date), or null. */
function retryAfterOf(res) {
  const v = res?.headers?.get?.('retry-after');
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n * 1000);
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : null;
}
async function sendOnce(conn, request, { fetch: f = globalThis.fetch, signal, model, onStream } = {}) {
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
    if (res.ok && onStream && /event-stream/i.test(String(res.headers?.get?.('content-type') || ''))) return { ok: true, json: await onStream(res) };
    const json = await bodyOf(res);
    if (!res.ok) {
      const quota = res.status === 429 && p.kind === 'gemini' ? geminiQuota(json) : null;
      return { ok: false, status: res.status, body: json, retryAfter: retryAfterOf(res) ?? (quota ? quota.retryMs : null), ...(quota ? { quota } : {}), error: explainError({ ...info, status: res.status, body: json }) };
    }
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
  if (!r.ok && PROVIDERS[conn.provider]?.kind === 'anthropic' && !req.plain && newFieldRefused(r)) {
    req = { ...req, plain: true };
    r = await send(conn, buildRequest(conn, req), { ...opts, model: req.model });
  }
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

// ---------- Conversations with tools (Kea 0.147) ----------
// The AI step that works in Kea's editors, the Web agent and every other step with tools talk in Anthropic's Messages
// shape (assistant.ts): { system, messages: [{ role, content: blocks }], tools: [{ name, description, input_schema }] }
// and read back { content: blocks, stop_reason, usage }. chat() takes that shape to any connection and gives the same
// shape back, so one tool loop runs on every provider:
//   - Anthropic: as it is, with the system prompt and tools cached (prompt caching);
//   - Gemini: contents/parts, functionDeclarations, functionCall/functionResponse; pictures, video, audio and PDFs inline;
//   - OpenAI-compatible: chat messages, function tools, tool_calls and "tool" messages, streamed as it's written.
// Media a provider can't take (video to OpenAI, say) stops with a plain sentence before anything is sent.
// Kea's own blocks beyond Anthropic's: { type: 'video' | 'audio', source: { type: 'base64', media_type, data } }.

const CHAT_MAX_TOKENS = 16000;
/** What each connection type can take in, besides text. */
const TAKES = { anthropic: { image: true, pdf: true }, gemini: { image: true, video: true, audio: true, pdf: true }, openai: { image: true }, ollama: { image: true } };
const MEDIA_WORD = { image: 'pictures', video: 'video', audio: 'sound', pdf: 'PDF files' };
/** Every kind of media in a conversation (tool results included). */
function mediaIn(messages) {
  const kinds = new Set();
  const walk = (blocks) => {
    for (const b of Array.isArray(blocks) ? blocks : []) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'image') kinds.add('image');
      else if (b.type === 'video') kinds.add('video');
      else if (b.type === 'audio') kinds.add('audio');
      else if (b.type === 'document' && /pdf/i.test(String(b.source?.media_type || 'pdf'))) kinds.add('pdf');
      else if (b.type === 'tool_result') walk(b.content);
    }
  };
  for (const m of Array.isArray(messages) ? messages : []) walk(m?.content);
  return kinds;
}
/** Why a connection can't take this conversation's media, or null. */
function mediaProblem(conn, messages) {
  const p = PROVIDERS[conn.provider];
  const can = TAKES[p.kind] || {};
  for (const k of mediaIn(messages)) {
    if (can[k]) continue;
    const who = p.label.replace(/ \(on this PC\)$/, '');
    const fix = k === 'video' || k === 'audio' ? 'Pick a Gemini model for this step under “Which AI”: Gemini can take it.' : k === 'pdf' ? 'Add a “PDF to text” step before this one, or pick a Claude or Gemini model.' : 'Pick a model that can see pictures.';
    return { code: 'media', message: `${who} can’t take ${MEDIA_WORD[k]} in Kea. ${fix}` };
  }
  return null;
}

const blocksOf = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
const dataUrl = (src) => (src?.type === 'base64' ? `data:${src.media_type || 'image/png'};base64,${src.data}` : String(src?.url || ''));
const isCustomTool = (t) => !t.type || t.type === 'custom';
/** A tool result's text and pictures. */
function resultParts(content) {
  const blocks = blocksOf(content);
  return { text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'), media: blocks.filter((b) => ['image', 'video', 'audio', 'document'].includes(b.type)) };
}
function parseArgs(s) {
  if (s && typeof s === 'object') return s;
  try {
    const v = JSON.parse(String(s || '{}'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * Anthropic: the conversation as it is; the system prompt, the tools and the conversation so far cached (top-level
 * cache_control); Kea's own extras taken off. Never `temperature` (current Claude models refuse it); effort as
 * output_config.effort with adaptive thinking (medium when the caller names none). `req.plain`: without the newer fields.
 */
function anthropicChat(conn, req, base, headers, max) {
  const tools = (req.tools || []).map((t) => ({ ...t }));
  const last = tools.map(isCustomTool).lastIndexOf(true);
  if (last >= 0) tools[last].cache_control = { type: 'ephemeral' };
  const clean = (m) => ({ role: m.role, content: Array.isArray(m.content) ? m.content.map(({ gemini_sig, ...b }) => b) : m.content });
  const body = { model: req.model, max_tokens: max, ...(req.system ? { system: [{ type: 'text', text: String(req.system), cache_control: { type: 'ephemeral' } }] } : {}), messages: (req.messages || []).map(clean), ...(tools.length ? { tools } : {}), ...(req.plain ? {} : { cache_control: { type: 'ephemeral' } }), ...anthropicEffort(EFFORTS.includes(req.effort) ? req.effort : 'medium', req.plain) };
  return { url: `${base}/v1/messages`, method: 'POST', headers, body };
}

/** OpenAI-compatible: chat messages. Tool results become "tool" messages; pictures in them follow as a user message. */
function toOpenAiMessages(system, messages) {
  const out = system ? [{ role: 'system', content: String(system) }] : [];
  const img = (b) => ({ type: 'image_url', image_url: { url: dataUrl(b.source) } });
  for (const m of messages || []) {
    const blocks = blocksOf(m.content);
    if (m.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      out.push({ role: 'assistant', content: text || (calls.length ? null : ''), ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    const after = [];
    for (const b of blocks.filter((x) => x.type === 'tool_result')) {
      const r = resultParts(b.content);
      out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: `${b.is_error ? 'Error: ' : ''}${r.text || (r.media.length ? '(The picture is in the next message.)' : '(no output)')}` });
      after.push(...r.media.filter((x) => x.type === 'image').map(img));
    }
    const parts = [...after, ...blocks.filter((b) => b.type === 'text' || b.type === 'image').map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : img(b)))];
    if (parts.length) out.push({ role: 'user', content: parts.every((x) => x.type === 'text') ? parts.map((x) => x.text).join('\n\n') : parts });
  }
  return out;
}
function openAiChat(conn, req, base, headers, max, temp, stream) {
  const p = PROVIDERS[conn.provider];
  const tools = (req.tools || []).filter(isCustomTool).map((t) => ({ type: 'function', function: { name: t.name, description: String(t.description || '').slice(0, 1024), parameters: t.input_schema || { type: 'object', properties: {} } } }));
  const body = { model: req.model, messages: toOpenAiMessages(req.system, req.messages), [p.maxField || 'max_tokens']: max, ...(tools.length ? { tools } : {}), ...(temp !== undefined ? { temperature: temp } : {}), ...(stream ? { stream: true, ...(p.local ? {} : { stream_options: { include_usage: true } }) } : {}) };
  // (Ollama speaks Chat Completions at /v1 too, tools and pictures included.)
  const url = p.kind === 'ollama' ? `${base}/v1/chat/completions` : `${base}/chat/completions`;
  return { url, method: 'POST', headers, body };
}
/** OpenAI-compatible reply → Anthropic blocks. */
function fromOpenAi(json) {
  const choice = Array.isArray(json?.choices) ? json.choices[0] : null;
  const msg = choice?.message || {};
  const c = msg.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text || '').join('') : '';
  const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const content = [...(text.trim() ? [{ type: 'text', text }] : []), ...calls.map((t, i) => ({ type: 'tool_use', id: String(t.id || `call_${i}_${Date.now().toString(36)}`), name: String(t.function?.name || ''), input: parseArgs(t.function?.arguments) }))];
  const f = choice?.finish_reason;
  const stop = calls.length ? 'tool_use' : f === 'length' ? 'max_tokens' : f === 'content_filter' ? 'refusal' : 'end_turn';
  const u = json?.usage || {};
  const cached = u.prompt_tokens_details?.cached_tokens || 0;
  return { content, stop_reason: stop, usage: { input_tokens: Math.max(0, (u.prompt_tokens || 0) - cached), output_tokens: u.completion_tokens || 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 } };
}
/** A streamed Chat Completions answer: text and tool names passed on as they arrive; resolves the whole reply's json. */
async function readOpenAiStream(res, emit = () => {}) {
  let text = '';
  let finish = null;
  let usage = null;
  const calls = [];
  const onData = (d) => {
    if (d.usage) usage = d.usage;
    const ch = Array.isArray(d.choices) ? d.choices[0] : null;
    if (!ch) return;
    if (ch.finish_reason) finish = ch.finish_reason;
    const delta = ch.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      text += delta.content;
      emit({ type: 'text', text: delta.content });
    }
    const think = delta.reasoning_content || delta.reasoning;
    if (typeof think === 'string' && think) emit({ type: 'thinking', text: think });
    for (const t of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const i = Number.isInteger(t.index) ? t.index : calls.length;
      const cur = (calls[i] = calls[i] || { id: '', function: { name: '', arguments: '' } });
      if (t.id) cur.id = t.id;
      if (t.function?.name) {
        if (!cur.function.name) emit({ type: 'tool', name: t.function.name });
        cur.function.name += cur.function.name === t.function.name ? '' : t.function.name;
      }
      if (t.function?.arguments) cur.function.arguments += t.function.arguments;
    }
  };
  let buf = '';
  const decoder = new TextDecoder();
  const lines = (chunk) => {
    buf += chunk;
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, n).trim();
      buf = buf.slice(n + 1);
      if (!line.startsWith('data:')) continue;
      const v = line.slice(5).trim();
      if (!v || v === '[DONE]') continue;
      try {
        onData(JSON.parse(v));
      } catch {}
    }
  };
  const body = res.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      lines(typeof value === 'string' ? value : decoder.decode(value, { stream: true }));
    }
  } else if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const value of body) lines(typeof value === 'string' ? value : decoder.decode(value, { stream: true }));
  } else lines(await res.text());
  lines('\n');
  return { choices: [{ message: { content: text, tool_calls: calls.filter(Boolean).map((c) => ({ ...c, type: 'function' })) }, finish_reason: finish }], usage: usage || {} };
}

/** A JSON schema Gemini's function declarations take (its OpenAPI subset): unknown keywords left out. */
function geminiSchema(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return { type: 'string' };
  const out = {};
  let type = s.type;
  if (Array.isArray(type)) {
    const real = type.filter((t) => t !== 'null');
    if (real.length < type.length) out.nullable = true;
    type = real[0] || 'string';
  }
  if (!type && s.properties) type = 'object';
  if (!type && s.items) type = 'array';
  if (type) out.type = type;
  if (typeof s.description === 'string') out.description = s.description.slice(0, 1000);
  if (Array.isArray(s.enum)) out.enum = s.enum.map(String);
  else if (s.const !== undefined) out.enum = [String(s.const)];
  if (out.enum && out.type !== 'string') out.type = 'string';
  for (const k of ['minimum', 'maximum', 'minItems', 'maxItems', 'nullable']) if (s[k] !== undefined) out[k] = s[k];
  if (s.format === 'enum' || s.format === 'date-time') out.format = s.format;
  if (type === 'object') {
    out.properties = Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, geminiSchema(v)]));
    const req = (Array.isArray(s.required) ? s.required : []).filter((k) => k in out.properties);
    if (req.length) out.required = req;
  }
  if (type === 'array') out.items = geminiSchema(s.items || { type: 'string' });
  if (Array.isArray(s.anyOf) && !type) out.anyOf = s.anyOf.map(geminiSchema);
  return out;
}
/** Gemini: contents (user / model) with parts; a tool call's name is found again for its result. */
function toGeminiContents(messages) {
  const names = new Map();
  const inline = (b) => ({ inlineData: { mimeType: b.source?.media_type || (b.type === 'video' ? 'video/mp4' : b.type === 'audio' ? 'audio/mpeg' : b.type === 'document' ? 'application/pdf' : 'image/png'), data: b.source?.data || '' } });
  const contents = [];
  for (const m of messages || []) {
    const parts = [];
    const tail = [];
    for (const b of blocksOf(m.content)) {
      if (b.type === 'text' && b.text) parts.push({ text: b.text, ...(b.gemini_sig ? { thoughtSignature: b.gemini_sig } : {}) });
      else if (['image', 'video', 'audio', 'document'].includes(b.type) && b.source?.type === 'base64') parts.push(inline(b));
      else if (b.type === 'tool_use') {
        names.set(b.id, b.name);
        parts.push({ functionCall: { name: b.name, args: b.input || {}, ...(/^gem_/.test(String(b.id)) ? {} : { id: b.id }) }, ...(b.gemini_sig ? { thoughtSignature: b.gemini_sig } : {}) });
      } else if (b.type === 'tool_result') {
        const r = resultParts(b.content);
        parts.push({ functionResponse: { name: names.get(b.tool_use_id) || 'tool', ...(/^gem_/.test(String(b.tool_use_id)) ? {} : { id: b.tool_use_id }), response: b.is_error ? { error: r.text || 'It failed.' } : { content: r.text || (r.media.length ? '(See the picture that follows.)' : '(no output)') } } });
        tail.push(...r.media.filter((x) => x.source?.type === 'base64').map(inline));
      }
    }
    parts.push(...tail);
    if (parts.length) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
  }
  return contents;
}
/**
 * How hard a Gemini model thinks, from the chosen effort (pure). Gemini 2.5 takes a token budget, later models a
 * level; older ones take neither. No effort named: nothing is sent (the model's own default). `req.plain`: nothing.
 */
function geminiThinking(model, effort) {
  if (!EFFORTS.includes(effort)) return null;
  const m = String(model || '').toLowerCase();
  const v = Number((/gemini-(\d+(?:\.\d+)?)/.exec(m) || [])[1]) || 0;
  if (v >= 3) return { includeThoughts: true, thinkingLevel: effort === 'low' ? 'low' : effort === 'medium' ? 'medium' : 'high' };
  if (v >= 2.5) {
    const pro = /pro/.test(m);
    return { includeThoughts: true, thinkingBudget: effort === 'low' ? (pro ? 1024 : 512) : effort === 'medium' ? -1 : effort === 'high' ? 16384 : pro ? 32768 : 24576 };
  }
  return null;
}
function geminiChat(conn, req, base, headers, max, temp, stream) {
  const decl = (req.tools || []).filter(isCustomTool).map((t) => ({ name: t.name, description: String(t.description || ''), parameters: geminiSchema(t.input_schema || { type: 'object', properties: {} }) }));
  const body = { ...(req.system ? { systemInstruction: { parts: [{ text: String(req.system) }] } } : {}), contents: toGeminiContents(req.messages), ...(decl.length ? { tools: [{ functionDeclarations: decl }] } : {}), generationConfig: { maxOutputTokens: max, ...(temp !== undefined ? { temperature: temp } : {}), ...(!req.plain && geminiThinking(req.model, req.effort) ? { thinkingConfig: geminiThinking(req.model, req.effort) } : {}) } };
  return { url: `${base}/models/${encodeURIComponent(req.model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, method: 'POST', headers, body };
}
/**
 * A streamed Gemini answer (streamGenerateContent, server-sent events): text and reasoning passed on as they arrive;
 * resolves the whole reply as generateContent would have given it (the parts in order, thought parts left out, the
 * last usage and finish reason), so fromGemini reads both the same way.
 */
async function readGeminiStream(res, emit = () => {}) {
  const parts = [];
  let finish = '';
  let usage = null;
  let block = null;
  const onData = (d) => {
    if (d.usageMetadata) usage = d.usageMetadata;
    if (d.promptFeedback) block = d.promptFeedback;
    const cand = Array.isArray(d.candidates) ? d.candidates[0] : null;
    if (!cand) return;
    if (cand.finishReason) finish = cand.finishReason;
    for (const part of cand.content?.parts || []) {
      if (part.thought && typeof part.text === 'string') {
        if (part.text) emit({ type: 'thinking', text: part.text });
        continue;
      }
      if (typeof part.text === 'string' && part.text) emit({ type: 'text', text: part.text });
      else if (part.functionCall?.name) emit({ type: 'tool', name: part.functionCall.name });
      parts.push(part);
    }
  };
  let buf = '';
  const decoder = new TextDecoder();
  const lines = (chunk) => {
    buf += chunk;
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, n).trim();
      buf = buf.slice(n + 1);
      if (!line.startsWith('data:')) continue;
      try {
        onData(JSON.parse(line.slice(5).trim()));
      } catch {}
    }
  };
  const body = res.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      lines(typeof value === 'string' ? value : decoder.decode(value, { stream: true }));
    }
  } else if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const value of body) lines(typeof value === 'string' ? value : decoder.decode(value, { stream: true }));
  } else lines(await res.text());
  lines('\n');
  return { candidates: [{ content: { role: 'model', parts }, finishReason: finish }], ...(usage ? { usageMetadata: usage } : {}), ...(block ? { promptFeedback: block } : {}) };
}
/** Gemini reply → Anthropic blocks (its thought signatures kept on the blocks, as Gemini needs them back). */
function fromGemini(json, emit = () => {}) {
  const cand = Array.isArray(json?.candidates) ? json.candidates[0] : null;
  const content = [];
  let n = 0;
  for (const part of cand?.content?.parts || []) {
    if (part.thought && typeof part.text === 'string') {
      emit({ type: 'thinking', text: part.text });
      continue;
    }
    if (typeof part.text === 'string' && part.text) {
      const lastB = content[content.length - 1];
      if (lastB?.type === 'text' && !part.thoughtSignature) lastB.text += part.text;
      else content.push({ type: 'text', text: part.text, ...(part.thoughtSignature ? { gemini_sig: part.thoughtSignature } : {}) });
    } else if (part.functionCall) {
      content.push({ type: 'tool_use', id: String(part.functionCall.id || `gem_${n++}_${Math.random().toString(36).slice(2, 8)}`), name: String(part.functionCall.name || ''), input: parseArgs(part.functionCall.args), ...(part.thoughtSignature ? { gemini_sig: part.thoughtSignature } : {}) });
    }
  }
  const f = String(cand?.finishReason || (json?.promptFeedback?.blockReason ? 'SAFETY' : ''));
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : f === 'MAX_TOKENS' ? 'max_tokens' : /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(f) ? 'refusal' : 'end_turn';
  const u = json?.usageMetadata || {};
  const cached = u.cachedContentTokenCount || 0;
  return { content, stop_reason: stop, usage: { input_tokens: Math.max(0, (u.promptTokenCount || 0) - cached), output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cache_read_input_tokens: cached, cache_creation_input_tokens: 0 } };
}

/** The HTTP request for one conversation turn on a connection (stream: Chat Completions streams). */
function buildChat(conn, req, { stream = false } = {}) {
  const p = PROVIDERS[conn.provider];
  if (!p) throw new Error('Kea doesn’t know that kind of AI.');
  const base = cleanBase(conn.provider, conn.baseUrl);
  if (!String(req.model || '').trim()) throw new Error('Choose a model for this connection first.');
  const max = Math.max(16, Math.min(200000, Math.round(Number(req.maxTokens || conn.maxTokens) || CHAT_MAX_TOKENS)));
  const t = req.temperature ?? conn.temperature;
  const temp = t === '' || t === null || t === undefined || !Number.isFinite(Number(t)) ? undefined : Math.max(0, Math.min(2, Number(t)));
  const headers = headersFor(conn);
  if (p.kind === 'anthropic') return anthropicChat(conn, req, base, headers, max);
  if (p.kind === 'gemini') return geminiChat(conn, req, base, headers, max, temp, stream);
  return openAiChat(conn, req, base, headers, max, temp, stream);
}

/**
 * One turn of a conversation with tools on a connection. `req`: { model, system, messages, tools, maxTokens? }.
 * `opts.emit(ev)`: { type: 'text' | 'thinking' | 'tool', … } as it's written (OpenAI-compatible streams).
 * Resolves { content, stop_reason, usage, model } in Anthropic's shape, or throws an Error with `.code` and a plain
 * message (the key scrubbed out). Media the provider can't take stops it before anything is sent (code 'media').
 */
async function chat(conn, req, opts = {}) {
  const p = PROVIDERS[conn.provider];
  const fail = (e) => Object.assign(new Error(scrub(e.message, conn.key)), { code: e.code });
  const media = mediaProblem(conn, req.messages);
  if (media) throw fail(media);
  // (Chat Completions streams as it is written; Gemini streams when the caller asks: the chat's loop does.)
  const stream = p.kind === 'openai' || p.kind === 'ollama' || (p.kind === 'gemini' && opts.stream === true);
  const reader = p.kind === 'gemini' ? readGeminiStream : readOpenAiStream;
  let streamed = false;
  let r = await send(conn, buildChat(conn, req, { stream }), { ...opts, model: req.model, onStream: stream ? (res) => ((streamed = p.kind === 'gemini'), reader(res, opts.emit)) : undefined });
  // (A Gemini model that doesn't take the thinking setting: asked once more without it.)
  if (!r.ok && p.kind === 'gemini' && !req.plain && r.status === 400 && /thinking/i.test(JSON.stringify(r.body || ''))) return chat(conn, { ...req, plain: true }, opts);
  // (A server that won't stream, or doesn't take stream_options: asked once more, plainly.)
  if (!r.ok && stream && r.status === 400 && /stream/i.test(JSON.stringify(r.body || ''))) r = await send(conn, buildChat(conn, req, { stream: false }), { ...opts, model: req.model });
  if (!r.ok && p.kind === 'anthropic' && !req.plain && newFieldRefused(r)) r = await send(conn, buildChat(conn, { ...req, plain: true }), { ...opts, model: req.model });
  if (!r.ok) {
    if (r.stopped) throw Object.assign(new Error('Stopped.'), { code: 'stopped' });
    throw Object.assign(fail(r.error), r.quota ? { quota: r.quota } : {}, r.retryAfter != null ? { retryAfter: r.retryAfter } : {});
  }
  const out = p.kind === 'anthropic' ? { content: Array.isArray(r.json?.content) ? r.json.content : [], stop_reason: r.json?.stop_reason || 'end_turn', usage: { input_tokens: r.json?.usage?.input_tokens || 0, output_tokens: r.json?.usage?.output_tokens || 0, cache_read_input_tokens: r.json?.usage?.cache_read_input_tokens || 0, cache_creation_input_tokens: r.json?.usage?.cache_creation_input_tokens || 0 } } : p.kind === 'gemini' ? fromGemini(r.json, streamed ? undefined : opts.emit) : fromOpenAi(r.json);
  if (!out.content.length && out.stop_reason === 'refusal') throw fail({ code: 'blocked', message: `${p.label} declined to answer this (its safety filter). Try rewording the step, or another model.` });
  if (!out.content.length && out.stop_reason === 'max_tokens') throw fail({ code: 'length', message: `${req.model} used up its answer length before answering. Raise “Longest answer” for this connection under Advanced.` });
  if (!out.content.length) throw fail({ code: 'empty', message: `${p.label.replace(/ \(on this PC\)$/, '')} gave back an empty answer. Try again, or pick another model.` });
  return { ...out, model: req.model };
}

// ---------- Research with the provider's own web search (Kea 0.155: Make your own class on any AI) ----------
// Two providers search the web inside their own API, checked in their docs on 2026-12-10:
//   - Google Gemini: "Grounding with Google Search", generateContent with tools [{ google_search: {} }] (current models;
//     older ones used google_search_retrieval). The sources are candidates[0].groundingMetadata.groundingChunks[].web
//     { uri, title }, the searches groundingMetadata.webSearchQueries.
//   - OpenAI: the Responses API (POST /v1/responses) with tools [{ type: 'web_search' }]; the answer is the message
//     item's output_text, its sources url_citation annotations ({ url, title }). (Chat Completions searches only with
//     special search models, so Kea uses the Responses API for this one call.)
// Any other provider has no web search here: searchKind() is '' and Kea reads open textbooks itself instead
// (scholar/classAi.cjs).
/** Which web search a connection's API has: 'gemini', 'openai', 'anthropic' (Claude's own tool, through chat), or ''. */
function searchKind(conn) {
  const p = PROVIDERS[conn?.provider];
  if (!p) return '';
  if (p.kind === 'gemini') return 'gemini';
  if (p.kind === 'anthropic') return 'anthropic';
  if (conn.provider === 'openai') return 'openai';
  return '';
}
/** The HTTP request for one searched answer. `req`: { model, system, prompt, maxTokens? }. */
function searchRequest(conn, req) {
  const kind = searchKind(conn);
  if (kind !== 'gemini' && kind !== 'openai') throw Object.assign(new Error(`${PROVIDERS[conn?.provider]?.label || 'This AI'} can’t search the web through its API.`), { code: 'nosearch' });
  const base = cleanBase(conn.provider, conn.baseUrl);
  const model = String(req.model || '').trim();
  if (!model) throw new Error('Choose a model for this connection first.');
  const max = Math.max(256, Math.min(64000, Math.round(Number(req.maxTokens || conn.maxTokens) || 8000)));
  const headers = headersFor(conn);
  const system = String(req.system || '').trim();
  if (kind === 'gemini')
    return { url: `${base}/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', headers, body: { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts: [{ text: String(req.prompt || '') }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: max } } };
  return { url: `${base}/responses`, method: 'POST', headers, body: { model, ...(system ? { instructions: system } : {}), input: String(req.prompt || ''), tools: [{ type: 'web_search' }], max_output_tokens: max } };
}
/** A searched answer → { text, sources: [{ url, title }], queries, usage } (usage in Anthropic's shape). */
function parseSearch(kind, json) {
  const sources = [];
  const add = (url, title) => {
    const u = String(url || '').trim();
    if (/^https?:\/\//i.test(u) && !sources.some((s) => s.url === u)) sources.push({ url: u.slice(0, 500), title: String(title || '').trim().slice(0, 200) });
  };
  if (kind === 'gemini') {
    const cand = Array.isArray(json?.candidates) ? json.candidates[0] : null;
    const text = (cand?.content?.parts || []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    const meta = cand?.groundingMetadata || {};
    for (const ch of Array.isArray(meta.groundingChunks) ? meta.groundingChunks : []) if (ch?.web) add(ch.web.uri, ch.web.title);
    const u = json?.usageMetadata || {};
    const cached = u.cachedContentTokenCount || 0;
    return { text, sources, queries: Array.isArray(meta.webSearchQueries) ? meta.webSearchQueries.map(String).slice(0, 20) : [], usage: { input_tokens: Math.max(0, (u.promptTokenCount || 0) - cached), output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cache_read_input_tokens: cached, cache_creation_input_tokens: 0 } };
  }
  const out = Array.isArray(json?.output) ? json.output : [];
  const parts = out.filter((o) => o?.type === 'message').flatMap((o) => (Array.isArray(o.content) ? o.content : [])).filter((c) => c?.type === 'output_text');
  const text = typeof json?.output_text === 'string' && json.output_text ? json.output_text : parts.map((c) => String(c.text || '')).join('');
  for (const c of parts) for (const a of Array.isArray(c.annotations) ? c.annotations : []) if (a?.type === 'url_citation') add(a.url, a.title);
  const queries = out.filter((o) => o?.type === 'web_search_call').flatMap((o) => [o.action?.query, ...(Array.isArray(o.action?.queries) ? o.action.queries : [])]).filter(Boolean).map(String);
  const u = json?.usage || {};
  const cached = u.input_tokens_details?.cached_tokens || 0;
  return { text, sources, queries, usage: { input_tokens: Math.max(0, (u.input_tokens || 0) - cached), output_tokens: u.output_tokens || 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 } };
}
/**
 * One answer written with the provider's own web search (Gemini or OpenAI). Resolves { text, sources, queries, usage,
 * model } or throws an Error with `.code` ('nosearch' for a provider without it) and a plain message (key scrubbed).
 */
async function searchAnswer(conn, req, opts = {}) {
  const kind = searchKind(conn);
  const r = await send(conn, searchRequest(conn, req), { ...opts, model: req.model });
  if (!r.ok) {
    if (r.stopped) throw Object.assign(new Error('Stopped.'), { code: 'stopped' });
    throw Object.assign(new Error(scrub(r.error?.message || 'The search didn’t work.', conn.key)), { code: r.error?.code || 'search', status: r.status });
  }
  const got = parseSearch(kind, r.json);
  if (!got.text.trim()) throw Object.assign(new Error(`${PROVIDERS[conn.provider].label} gave back an empty answer to the search.`), { code: 'empty' });
  return { ...got, model: req.model };
}

module.exports = { PROVIDERS, DEFAULT_MAX_TOKENS, searchKind, searchRequest, parseSearch, searchAnswer, typeOf, chat, buildChat, toOpenAiMessages, toGeminiContents, geminiSchema, fromOpenAi, fromGemini, readOpenAiStream, readGeminiStream, geminiQuota, geminiThinking, mediaIn, mediaProblem, cleanBase, privateHost, scrub, hintOf, headersFor, buildRequest, modelsRequest, parseModels, parseReply, jsonIn, fitSchema, explainError, send, complete, listModels, testConnection };
