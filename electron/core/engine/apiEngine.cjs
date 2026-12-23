// The API key engine: a chat on AI the person connected themselves in Settings → AI → Your own AI (ownAi.cjs): a
// Claude, Gemini or OpenAI key, any OpenAI-compatible service, or a model on this PC (Ollama, LM Studio). Kea's own
// loop runs it in the main process (apiLoop.cjs): the lean tool list through the registry and the gate, the
// conversation kept here for resume, streaming, usage per feature. Each request goes from this PC straight to the
// provider with the person's own key, which never leaves the main process; nothing goes through the Kea account.
//
// A run names its model as "own:<connection>:<model>" (the connection's id on this PC, or its provider, as pipelines
// and shared files write it: aiRef.cjs). What differs by provider:
//   - Claude (Anthropic's API): streamed with reasoning, the prompt cached, Anthropic's own web search as a tool;
//   - Gemini: streamed (streamGenerateContent), thinking set from the effort, and its free plan's limits handled: a
//     per-minute 429 is waited for as long as Gemini says and asked again, later requests are paced to the allowance
//     it named, and a used-up day says so in plain words (never "out of credit");
//   - OpenAI-compatible and Ollama: Chat Completions, streamed.
'use strict';
const { app } = require('electron');
const L = require('./apiLoop.cjs');
const A = require('./anthropicTurn.cjs');
const P = require('./ownAiProviders.cjs');
const { Anthropic } = A;

const ID = 'api';
const own = () => require('./ownAi.cjs');
const setting = (k, d) => {
  try {
    return require('../settings.cjs').get(k, d);
  } catch {
    return d;
  }
};
const nameOf = (conn) => String(P.PROVIDERS[conn.provider]?.label || 'The AI service').replace(/ \(on this PC\)$/, '');

/** An Anthropic SDK error in words the person can act on, with the loop's code. */
function explainAnthropic(err, conn) {
  const who = nameOf(conn);
  const said = P.scrub(String(err?.message || err).replace(/^\d+\s*/, '').slice(0, 300), conn.key);
  if (err instanceof Anthropic.AuthenticationError) return { code: 'key', message: `${who} didn’t accept the key. Check it in Settings → AI → Your own AI (platform.claude.com → API keys).` };
  if (err instanceof Anthropic.PermissionDeniedError) return { code: 'denied', message: `Your key isn’t allowed to use ${err?.model || 'this model'}. Pick another model, or check the key’s permissions on the provider’s website.` };
  if (err instanceof Anthropic.NotFoundError) return { code: 'model', message: `${who} doesn’t have that model, or your key can’t use it. Pick another model.` };
  if (err instanceof Anthropic.RateLimitError) return { code: 'rate', message: `${who} says you’ve hit your rate or spending limit. Wait a minute, or check your limits on the provider’s website.` };
  if (err instanceof Anthropic.BadRequestError) return /credit balance/i.test(said) ? { code: 'credit', message: `Your ${who} account is out of credit. Add some on the provider’s website (Billing), then try again.` } : { code: 'bad_request', message: `${who} couldn’t take that request: ${said}` };
  if (err instanceof Anthropic.InternalServerError) return { code: 'server', message: `${who} is having trouble right now (a server error). Try again in a moment.` };
  if (err instanceof Anthropic.APIConnectionError) return { code: 'offline', message: `Kea couldn’t reach ${who}. Check your internet connection.` };
  return { code: 'failed', message: said || `${who} gave no answer.` };
}

/** The connection and model a run names: { conn, model } or { error, code }. */
function resolve(spec) {
  const raw = String(spec.model || '');
  const brain = raw.startsWith('own:') ? raw : spec.connection && raw ? `own:${spec.connection}:${raw}` : '';
  const ref = own().parseModelId(brain);
  if (!ref) return { error: 'Choose which of your AI models Kea uses in Settings → AI.', code: 'model' };
  const why = own().gateFor('own');
  if (why) return { error: why, code: 'denied' };
  let conn = null;
  try {
    conn = own().connFor(brain);
  } catch {}
  if (!conn) {
    const p = P.PROVIDERS[require('./aiRef.cjs').splitRef(ref.conn).provider];
    return { error: p ? `${p.label.replace(/ \(on this PC\)$/, '')} isn’t connected on this PC. Connect it in Settings → AI → Your own AI, or pick another AI.` : 'That AI connection was removed from this PC. Pick another AI in Settings → AI.', code: 'key' };
  }
  return { conn, model: ref.model };
}

/** What answers a model call for a run: the connection's provider, in its own way of talking. */
function providerFor(spec, conn, model, deps = {}) {
  const p = P.PROVIDERS[conn.provider] || {};
  const kind = p.kind;
  const who = nameOf(conn);
  const paceKey = kind === 'gemini' ? `gemini:${conn.id || conn.name}:${model}` : '';
  const base = {
    engine: ID,
    label: `${model} · ${conn.name || who}`,
    name: who,
    model,
    key: `${conn.id || conn.provider}:${model}`,
    usageName: `own:${conn.provider}:${model}`,
    callModel: String(model).replace(/[^A-Za-z0-9.-]+/g, '-').toLowerCase(),
    route: 'api',
    webTool: kind === 'anthropic' && !!spec.web,
    paceKey,
    // (Settings → AI → Advanced: "Gemini requests a minute". 0: as many as Gemini takes, slowed only once it says.)
    perMinute: () => (kind === 'gemini' ? Math.max(0, Number(setting('ai.geminiPerMinute', 0)) || 0) : 0)
  };
  if (kind === 'anthropic') {
    return {
      ...base,
      async turn(req, o) {
        let client;
        try {
          client = deps.anthropic ? deps.anthropic(conn) : new Anthropic({ apiKey: conn.key, ...(conn.baseUrl ? { baseURL: P.cleanBase(conn.provider, conn.baseUrl) } : {}), maxRetries: 2 });
        } catch (e) {
          throw Object.assign(new Error(String(e?.message || e)), { code: 'failed' });
        }
        try {
          return await A.turn(client, req, { ...o, maxTokens: Math.max(1024, Math.min(64000, Number(conn.maxTokens) || 64000)) });
        } catch (err) {
          if (err?.code === 'stopped') throw err;
          const e = explainAnthropic(err, conn);
          throw Object.assign(new Error(e.message), { code: e.code });
        }
      }
    };
  }
  return {
    ...base,
    async turn(req, o) {
      // (Gemini's free plan asks for a wait of up to a minute: waited out, four times at most.)
      const patient = kind === 'gemini' ? { retries: 4, maxWait: 70_000 } : {};
      const r = await P.chat(conn, { model, system: req.system, messages: req.messages, tools: req.tools, effort: req.effort }, { fetch: deps.fetch || globalThis.fetch, emit: o.emit, signal: o.signal, onRetry: o.onRetry, stream: true, ...patient, ...(deps.sleep ? { sleep: deps.sleep } : {}) });
      return r;
    }
  };
}

let deps = {};
async function start(id, spec, emit = () => {}) {
  const r = resolve(spec);
  if (r.error) {
    emit({ type: 'error', kind: L.kindOf(r.code), message: r.error });
    return { error: r.error, errorKind: L.kindOf(r.code) };
  }
  return L.start(id, spec, emit, providerFor(spec, r.conn, r.model, deps));
}
const stop = (id) => L.stop(ID, id);

/** Whether an API key (or a model on this PC) is connected. */
async function status() {
  let n = 0;
  try {
    n = (await own().call('list')).connections?.length || 0;
  } catch {}
  return { installed: true, loggedIn: n > 0, method: n ? `${n} connection${n === 1 ? '' : 's'} of your own` : '', version: '', help: n ? '' : 'Connect an AI of your own in Settings → AI → Your own AI: an API key (Gemini’s is free), or a model on this PC.' };
}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/**
 * The models of every connection, without asking any provider: each connection's chosen model, the names typed by
 * hand and the provider's usual ones, as "own:<connection>:<model>". (The window can ask a provider for its live list.)
 */
async function models() {
  let list = [];
  try {
    list = (await own().call('list')).connections || [];
  } catch {}
  const out = [];
  for (const c of list) {
    const p = P.PROVIDERS[c.provider] || {};
    const names = [...new Set([c.model, ...(c.customModels || []), ...(p.models || [])].filter(Boolean))];
    const thinks = p.kind === 'anthropic' || p.kind === 'gemini';
    names.forEach((m, i) => out.push({ id: `own:${c.id}:${m}`, name: `${m} · ${c.name}`, connection: c.id, provider: c.provider, efforts: thinks ? EFFORTS : [], effort: thinks ? 'medium' : '', isDefault: !out.length && i === 0, vision: !!(P.PROVIDERS[c.provider] && p.kind !== 'openai') || /gpt|vision|llava|gemma|pixtral/i.test(m) }));
  }
  return out;
}

function register() {
  app.on('before-quit', () => L.stopAll(ID));
  L.sweepSessions(ID);
}

module.exports = { id: ID, capabilities: { ...L.capabilities }, start, stop, usage: () => L.usage(ID), status, models, register, resolve, _test: { providerFor, explainAnthropic, setDeps: (o) => (deps = { ...o }) } };
