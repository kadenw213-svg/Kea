// The Claude Assistant: a sidebar in every editor that talks to Claude with the student's own Anthropic API key.
// The key is kept here, in the main process, encrypted with Windows' own keychain (safeStorage), and sent only to
// api.anthropic.com. The window runs the conversation (it holds the editors' tools); each turn of it is one streamed
// request made here, with its text, reasoning summary and tool calls passed back as they arrive.
const { app, ipcMain, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');

const keyFile = () => path.join(app.getPath('userData'), 'assistant-key.bin');
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
// The models the sidebar may ask Kea's AI for (the relay allows Opus only for the sidebar, KeaC 0.21).
const KEA_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'];
// The models whose refusals can be re-run on another model inside the same request (server-side fallback).
const FALLBACK = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);

function readKey() {
  try {
    const raw = fs.readFileSync(keyFile());
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
  } catch {
    return '';
  }
}
function writeKey(key) {
  if (!key) return fs.rmSync(keyFile(), { force: true });
  fs.writeFileSync(keyFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key) : Buffer.from(key, 'utf8'));
}
const client = (key = readKey()) => new Anthropic({ apiKey: key, maxRetries: 2 });

// Kea's own AI (the default, owner's decision 2026-11-28): the same requests, sent through the Kea account server's AI
// relay (KeaC POST /v1/ai/v1/messages, feature aiRelay), which runs them on Kea's API credits and counts them against
// the person's allowance. Nothing to set up; the person's own Claude is the advanced choice.
const hub = () => require('../account/hub.cjs');
/** A client for the relay, or an { error, code } saying why there's none. `kind`: what the call is for (x-kea-kind). */
// Research labels on every call through Kea's AI (KeaC 0.22, docs/protocol.md "Research labels"): which feature, why
// that model, which conversation, which Kea. Counts and labels only; never anything the person wrote.
const tagValue = (v, n) => String(v ?? '').replace(/[^\w .:/+#-]/g, '').trim().slice(0, n);
function tagHeaders(tags) {
  const out = { 'x-kea-app': tagValue(`desktop/${require('electron').app.getVersion()}`, 40) };
  if (tags?.feature) out['x-kea-feature'] = tagValue(tags.feature, 60);
  if (tags?.reason) out['x-kea-reason'] = tagValue(tags.reason, 80);
  if (tags?.conv) out['x-kea-conv'] = tagValue(tags.conv, 80);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}
async function keaClient(kind = 'panel', tags = null) {
  // (On the person's own Claude plan nothing they ask goes through the Kea account server, Kea 0.137: every caller
  // already takes the plan's own way, and this is the backstop.)
  try {
    // (Kea 0.186: nor on another AI the person connected: that one runs everything.)
    if (require('./claudeRoute.cjs').provider() === 'own') return { error: 'Kea’s AI is set to run on another AI you connected (Settings → AI & tools → Your own AI), so this didn’t go through Kea’s servers. Try again.', code: 'own_ai' };
    if (require('./claudeRoute.cjs').provider() === 'plan') return { error: 'Kea’s AI is set to run on your own Claude plan (Settings → AI), so this didn’t go through Kea’s servers. Try again.', code: 'own_plan' };
  } catch {}
  if (!hub().signedIn()) return { error: 'Sign in to your Kea account to use AI features (Sign in, at the bottom left).', code: 'signin' };
  const org = require('../../hubOrg.cjs');
  const feats = await org.accountFeatures().catch(() => []);
  if (!feats.includes('aiRelay') && org.accountUnreachable?.()) return { error: 'Kea can’t reach your Kea account right now, so its AI features are paused. Check your internet connection; if it’s fine, Kea’s server may be down for a moment. Try again shortly.', code: 'offline' };
  if (!feats.includes('aiRelay')) return { error: 'Kea’s AI features aren’t available from your Kea account server yet. Try again later, or choose your own Claude in Settings → AI (Advanced).', code: 'old_server' };
  let labels = {};
  try {
    labels = tagHeaders(tags);
  } catch {}
  return { client: new Anthropic({ apiKey: 'kea-account', baseURL: `${hub().url()}/v1/ai`, defaultHeaders: { authorization: `Bearer ${hub()._token()}`, 'x-kea-kind': kind, ...labels }, maxRetries: 1 }) };
}
/** What the relay said when it refused or failed, in its own plain words (never naming the model or its maker). */
function explainKea(err) {
  if (err instanceof Anthropic.APIUserAbortError) return { error: '' };
  const body = err?.error && typeof err.error === 'object' ? err.error : null;
  // (overflow: Kea's owner lets this account carry on on the owner's own plan when the AI credits are out: Teach and
  // practice then go through the shared queue instead. KeaC 0.19+.)
  if (body && typeof body.error === 'string') return { error: body.error, code: body.code || null, retryAt: body.retryAt || null, overflow: body.overflow === true };
  if (err instanceof Anthropic.AuthenticationError) return { error: 'Your Kea account sign-in has expired. Sign in again (Sign in, at the bottom left).', code: 'signin' };
  if (err instanceof Anthropic.APIConnectionError) return { error: 'Kea couldn’t reach your Kea account. Check your internet connection, then try again.', code: 'offline' };
  if (err instanceof Anthropic.InternalServerError || err?.status === 529) return { error: 'The AI service is busy right now. Try again in a moment.', code: 'busy' };
  if (err instanceof Anthropic.BadRequestError) return { error: `That request couldn’t be handled: ${String(body?.error?.message || err.message || '').replace(/^\d+\s*/, '').slice(0, 300)}` };
  return { error: String(err?.message || err) };
}

/** What went wrong, in words the student can act on. */
function explain(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Claude didn’t accept your API key. Check it in the Assistant’s settings (console.anthropic.com → API keys).';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Your API key isn’t allowed to use this model. Pick another model in the Assistant’s settings.';
  if (err instanceof Anthropic.NotFoundError) return 'Claude doesn’t know that model. Pick another one in the Assistant’s settings.';
  if (err instanceof Anthropic.RateLimitError) return 'Claude says you’ve hit your rate or spending limit. Wait a minute, or check your limits at console.anthropic.com.';
  if (err instanceof Anthropic.BadRequestError) {
    const m = String(err.message || '');
    if (/credit balance/i.test(m)) return 'Your Anthropic account is out of credit. Add some at console.anthropic.com → Billing.';
    return `Claude couldn’t take that request: ${m.replace(/^\d+\s*/, '').slice(0, 300)}`;
  }
  if (err instanceof Anthropic.InternalServerError) return 'Claude is having trouble right now (a server error). Try again in a moment.';
  if (err instanceof Anthropic.APIConnectionError) return 'Kea couldn’t reach Claude. Check your internet connection.';
  if (err instanceof Anthropic.APIUserAbortError) return '';
  return String(err?.message || err);
}

const running = new Map();
/** One call on the person's own AI connection, for the per-call report (counts and labels only; route "api"). */
function ownCall(req, r, ms) {
  try {
    if (!r || (!r.usage && !r.error)) return;
    const u = r.usage || {};
    const model = String(r.model || req?.model || '').split(':').slice(2).join(':') || 'own';
    require('../governor/usageTally.cjs').addCall({
      route: 'api', kind: req?.kind || 'panel', feature: req?.tags?.feature, reason: req?.tags?.reason, conv: req?.tags?.conv, model: model.replace(/[^A-Za-z0-9.-]+/g, '-'),
      input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens,
      ms, stop: r.error ? 'error' : r.stop_reason, toolCalls: (r.content || []).filter((b) => b.type === 'tool_use').length, toolsSent: (req?.tools || []).length, effort: req?.effort
    });
  } catch {}
}
// Developer aid: KEA_ASSISTANT_FAKE=script.cjs answers each turn from a script ({ messages, tools } → a message, with
// events sent as it goes), so the panel and the editors' tools can be tested without an API key or any cost.
// Development copies only: an installed Kea never runs a script named by an environment variable.
const fake = !app.isPackaged && process.env.KEA_ASSISTANT_FAKE ? require(path.resolve(process.env.KEA_ASSISTANT_FAKE)) : null;
const { handleApp } = require('../ipc/ipcGuard.cjs');

function register() {
  handleApp(ipcMain, 'assistant:status', () => {
    const key = fake ? 'fake-key-test' : readKey();
    return { hasKey: !!key, hint: key ? `…${key.slice(-4)}` : '', models: MODELS };
  });
  // A new key is checked with a free call (looking up a model) before it's kept.
  handleApp(ipcMain, 'assistant:set-key', async (_e, key) => {
    key = String(key || '').trim();
    if (!key) {
      writeKey('');
      return { ok: true };
    }
    const gate = require('./ownAi.cjs').gateFor('api');
    if (gate) return { ok: false, error: gate };
    try {
      // Listing models works for any valid key, whichever models its organisation may use.
      await client(key).models.list({ limit: 1 });
      writeKey(key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: explain(err) };
    }
  });

  // One turn of the conversation, streamed: { model, effort, system, messages, tools }. Events go back to the window as
  // 'assistant:event' { id, type: 'text' | 'thinking' | 'tool', ... }; the promise resolves with the finished message.
  // A thumbs up or down on an answer or a lesson (Research, KeaC 0.22): { conv, feature, rating: 1 | -1 | 0, reason? }.
  // An older Kea account server doesn't know it: nothing happens.
  handleApp(ipcMain, 'ai:rate', async (_e, r) => {
    if (!hub().signedIn() || !r || typeof r.conv !== 'string') return false;
    const reason = ['wrong', 'missed', 'too_long', 'too_short', 'off_topic', 'confusing', 'slow'].includes(r.reason) ? r.reason : undefined;
    return hub()
      .req('POST', '/v1/ai/rating', { conv: tagValue(r.conv, 80), feature: tagValue(r.feature, 60), rating: [1, -1, 0].includes(r.rating) ? r.rating : 0, ...(reason ? { reason } : {}) })
      .then(() => true)
      .catch(() => false);
  });
  handleApp(ipcMain, 'assistant:send', async (e, id, req) => {
    // (Kea 0.147, req.via 'own': one of the person's own AI connections, "own:<connection>:<model>". ownAi.cjs takes the
    // request in this same shape to Anthropic's, Gemini's or an OpenAI-compatible API and gives the answer back in it,
    // so every tool loop runs on any provider. Its key never leaves the main process.)
    if (req?.via === 'own') {
      const ctl = new AbortController();
      running.set(id, { abort: () => ctl.abort() });
      const wc = e.sender;
      const began = Date.now();
      try {
        const r = await require('./ownAi.cjs').chat(req, { emit: (ev) => !wc.isDestroyed() && wc.send('assistant:event', { id, ...ev }), signal: ctl.signal });
        // (2026-12-14: a call on one of the person's own connections is kept for the per-call report like one on their
        // Claude key; the model is the provider's own name for it, never the connection's.)
        ownCall(req, r, Date.now() - began);
        return r;
      } finally {
        running.delete(id);
      }
    }
    if (fake) return fake(req, (ev) => e.sender.send('assistant:event', { id, ...ev }));
    // (req.via 'kea': through the Kea account's AI relay; otherwise the person's own API key.)
    const viaKea = req.via === 'kea';
    let api;
    if (viaKea) {
      const k = await keaClient(req.kind || 'panel', req.tags || null);
      if (k.error) return { error: k.error, code: k.code };
      api = k.client;
    } else {
      // (Your own Anthropic key is one of the own-AI paths behind Kea Plus: ownAi.cjs gateFor, open to everyone for now.)
      const gate = require('./ownAi.cjs').gateFor('api');
      if (gate) return { error: gate, code: 'plus' };
      const key = readKey();
      if (!key) return { error: 'Add your Claude API key first.' };
      api = client(key);
    }
    const wc = e.sender;
    const send = (ev) => !wc.isDestroyed() && wc.send('assistant:event', { id, ...ev });
    // (Through Kea, the model is the funnel's tier (Kea 0.117, from the AI audit, tested side by side): Haiku for small
    // jobs on a highlighted passage, Sonnet for everything ordinary, Opus for the heaviest reading and judgment. The
    // relay holds it to what the owner allows: an older Kea account server, or Opus switched off, answers with Sonnet.)
    const model = viaKea ? (KEA_MODELS.includes(req.model) ? req.model : 'claude-sonnet-5-5') : MODELS.includes(req.model) ? req.model : MODELS[0];
    const params = {
      model,
      max_tokens: viaKea ? 32000 : 64000,
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: req.effort || 'medium' },
      // The system prompt, tools and conversation so far are cached, so each new turn pays full price only for what's new.
      cache_control: { type: 'ephemeral' },
      system: req.system,
      // (Kea's own tools stream their input; a server tool such as web search (a pipeline's Search step) takes no such field.)
      tools: (req.tools || []).map((t) => (t.type && t.type !== 'custom' ? t : { ...t, eager_input_streaming: true })),
      messages: req.messages
    };
    if (FALLBACK.has(model)) Object.assign(params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    const started = Date.now();
    try {
      const stream = api.beta.messages.stream(params);
      running.set(id, stream);
      for await (const ev of stream) {
        if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use') send({ type: 'tool', name: ev.content_block.name });
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') send({ type: 'text', text: ev.delta.text });
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'thinking_delta') send({ type: 'thinking', text: ev.delta.thinking });
      }
      const msg = await stream.finalMessage();
      // (Kea 0.126: a call on the person's own key, kept for the per-call report: Kea's own AI is counted by the relay.)
      if (!viaKea) {
        try {
          const { shapeOf, compactShape } = require('./aiShape.cjs');
          const u = msg.usage || {};
          require('../governor/usageTally.cjs').addCall({
            route: 'api', kind: req.kind || 'panel', feature: req.tags?.feature, reason: req.tags?.reason, conv: req.tags?.conv, model: msg.model || model,
            input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens,
            ms: Date.now() - started, stop: msg.stop_reason, toolCalls: (msg.content || []).filter((b) => b.type === 'tool_use').length, toolsSent: params.tools.length,
            shape: compactShape(shapeOf(params)), effort: params.output_config.effort
          });
        } catch {}
      }
      return { content: msg.content, stop_reason: msg.stop_reason, usage: msg.usage, model: msg.model };
    } catch (err) {
      // A tool's input that couldn't be read at all (not an API error): the window sends the turn again.
      if (!(err instanceof Anthropic.APIError) && !(err instanceof Anthropic.APIUserAbortError) && /json/i.test(String(err?.message))) return { retry: true };
      if (viaKea) return { ...explainKea(err), stopped: err instanceof Anthropic.APIUserAbortError };
      return { error: explain(err), stopped: err instanceof Anthropic.APIUserAbortError };
    } finally {
      running.delete(id);
    }
  });
  // What part of the window looks like (an editor's area), for Claude to see: at most 1568 px on the long side.
  handleApp(ipcMain, 'assistant:capture', async (e, rect) => {
    // The page's CSS pixels, scaled by Kea's zoom (Settings → Appearance → Size of everything) to the window's own units.
    const z = e.sender.getZoomFactor();
    const r = { x: Math.round(rect.x * z), y: Math.round(rect.y * z), width: Math.max(1, Math.round(rect.width * z)), height: Math.max(1, Math.round(rect.height * z)) };
    let img = await e.sender.capturePage(r);
    const { width, height } = img.getSize();
    const k = Math.min(1, 1280 / Math.max(width, height)); // enough to judge a layout; fewer tokens per look
    if (k < 1) img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' });
    return { dataUrl: img.toDataURL(), width: img.getSize().width, height: img.getSize().height };
  });
  handleApp(ipcMain, 'assistant:stop', (_e, id) => {
    running.get(id)?.abort();
    return true;
  });
}

module.exports = { register, keaClient, explainKea, ownKey: () => readKey(), _test: { ownCall } };
