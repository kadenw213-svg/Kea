// Kea's own loop for an AI that is reached over an API and has no program of its own: an API key (apiEngine.cjs:
// Anthropic, Gemini, OpenAI-compatible services, models on this PC) and the Kea account (keaAccountEngine.cjs: Kea's
// AI, through the Kea account server). It runs in the main process, behind the adapter (adapter.cjs), and does what a
// command-line engine's program does for itself:
//   - the conversation is kept here under a session id (in memory and in the profile's engine-sessions folder), so a
//     chat is resumed with the id alone and goes on when the window closes;
//   - Kea's tools come from the one registry in the lean list (the pinned tools, find_tools and use_tool), listed
//     again every step because an editor's tools change with its file, and every call goes through the one gate
//     (tools/index.cjs call()), in this process: no tool server and no token are involved;
//   - the words and the reasoning are sent on as they stream; each model call's tokens are an event;
//   - a busy provider is waited for and asked again (Gemini's free plan asks for up to a minute), requests are paced
//     to the allowance the provider named, and quota and sign-in failures come back in plain words with the
//     adapter's kinds (limit, signed_out, failed);
//   - a long conversation is trimmed, and past a size limit its older part is summarised (history.cjs);
//   - what a run used is recorded per feature for the usage menu and the Kea account's usage reports.
// What differs between the two engines is the `provider` each gives start(): who answers one model call.
// (Kea Suite plans/kea/rethink/build-plan.md 1.1 and Stage 3; docs/contracts/stage3.md section 5.)
'use strict';
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./cliEngine.cjs');
const H = require('./history.cjs');

const MAX_STEPS = 40;
const tools = () => require('../tools/index.cjs');
const claude = () => require('./claudeCodeEngine.cjs');
const setting = (k, d) => {
  try {
    return require('../settings.cjs').get(k, d);
  } catch {
    return d;
  }
};

// ---------- Conversations, kept in the main process ----------
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEEP_DAYS = 30;
const mem = new Map(); // "<engine>/<session>" -> { id, engine, chat, model, messages, at }
const sessionDir = (engine) => path.join(app.getPath('userData'), 'engine-sessions', String(engine));
const sessionFile = (engine, id) => path.join(sessionDir(engine), `${id}.json`);
/** A saved conversation, or null: not on this PC (any more). */
function loadSession(engine, id) {
  if (!SESSION.test(String(id || ''))) return null;
  const key = `${engine}/${id}`;
  if (mem.has(key)) return mem.get(key);
  try {
    const s = JSON.parse(fs.readFileSync(sessionFile(engine, id), 'utf8'));
    if (!s || !Array.isArray(s.messages)) return null;
    mem.set(key, s);
    return s;
  } catch {
    return null;
  }
}
function saveSession(s) {
  s.at = Date.now();
  mem.set(`${s.engine}/${s.id}`, s);
  if (mem.size > 60) mem.delete(mem.keys().next().value);
  try {
    fs.mkdirSync(sessionDir(s.engine), { recursive: true });
    const tmp = `${sessionFile(s.engine, s.id)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s));
    fs.renameSync(tmp, sessionFile(s.engine, s.id));
  } catch {}
}
/** Conversations nobody carried on for a month leave the profile (once per start, per engine). */
function sweepSessions(engine) {
  try {
    const dir = sessionDir(engine);
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > KEEP_DAYS * 864e5) fs.rmSync(p, { force: true });
    }
  } catch {}
}

// ---------- Pacing: staying under a requests-a-minute allowance ----------
const sent = new Map(); // pace key -> [times of the last minute's requests]
const learned = new Map(); // pace key -> requests a minute the provider said it allows
/**
 * Wait until one more request fits in the minute. `perMinute`: the allowance (0: none known, no waiting).
 * `onWait(ms)`: told before a wait. Resolves false when stopped while waiting.
 */
async function pace(key, perMinute, { signal, onWait = () => {}, sleep = wait, now = Date.now } = {}) {
  const n = Math.max(0, Math.floor(Number(perMinute) || 0));
  if (!key || !n) return true;
  for (;;) {
    const t = now();
    const recent = (sent.get(key) || []).filter((x) => t - x < 60_000);
    if (recent.length < n) {
      recent.push(t);
      sent.set(key, recent);
      return true;
    }
    const ms = Math.max(250, recent[0] + 60_000 - t + 100);
    onWait(ms);
    await sleep(ms, signal);
    if (signal && signal.aborted) return false;
  }
}
function wait(ms, signal) {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
    signal?.addEventListener?.('abort', () => (clearTimeout(t), r()), { once: true });
  });
}
const seconds = (ms) => `${Math.max(1, Math.round(ms / 1000))} second${Math.round(ms / 1000) === 1 ? '' : 's'}`;

// ---------- One run ----------
const runs = new Map(); // engine id -> createRuns()
const runsOf = (engine) => runs.get(engine) || runs.set(engine, C.createRuns()).get(engine);

const used = (u) => ({ input: (Number(u?.input_tokens) || 0) + (Number(u?.cache_creation_input_tokens) || 0), output: Number(u?.output_tokens) || 0, cached: Number(u?.cache_read_input_tokens) || 0, cacheWrite: Number(u?.cache_creation_input_tokens) || 0 });
const textIn = (content) => (Array.isArray(content) ? content.filter((b) => b && b.type === 'text' && b.text).map((b) => b.text).join('') : '');
/** A tool's result as the block that goes back to the model (a picture with its words). */
function resultBlock(use, out) {
  if (!out.ok) return { type: 'tool_result', tool_use_id: use.id, is_error: true, content: out.text };
  const m = out.image && /^data:([^;]+);base64,(.+)$/s.exec(String(out.image.dataUrl || ''));
  if (m) return { type: 'tool_result', tool_use_id: use.id, content: [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }, { type: 'text', text: out.text }] };
  return { type: 'tool_result', tool_use_id: use.id, content: out.text };
}
/** Reasoning belongs to the model that wrote it: left out when the conversation moves to another model. */
const withoutReasoning = (messages) =>
  messages.map((m) => (m.role === 'assistant' && Array.isArray(m.content) ? { ...m, content: m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking').map(({ gemini_sig, ...b }) => b) } : m)).map((m) => (Array.isArray(m.content) && !m.content.length ? { ...m, content: [{ type: 'text', text: '(thinking)' }] } : m));

/** The adapter's kind for a provider's error code. */
const kindOf = (code) => (['rate', 'credit', 'quota_day', 'allowance', 'limit', 'budget'].includes(code) ? 'limit' : ['key', 'signin', 'denied', 'signed_out'].includes(code) ? 'signed_out' : 'failed');

/**
 * One turn on `provider`, as the adapter's engine.start: resolves the Outcome.
 *   provider {
 *     engine       'api' | 'kea-account'
 *     label        the AI's name for words ("gpt-5 · OpenAI", "Kea’s AI")
 *     model        the model's own name
 *     key          what a conversation's reasoning belongs to (connection and model)
 *     usageName    the model's name in the day's totals ("own:openai:gpt-5", or a Claude model for Kea's AI)
 *     route        'api' (a per-call row is kept for the usage report) or null (the Kea account counts its own calls)
 *     webTool      true: the provider's own web search is a tool Kea adds (Anthropic's); else Kea's web_search is listed
 *     paceKey, perMinute()   pacing (Gemini's free plan); note(quota): what a refused call said about the allowance
 *     turn(req, { emit, signal, onRetry })   one model call → { content, stop_reason, usage, model } (Anthropic's
 *                  shapes), or throws an Error with .code and plain words
 *   }
 */
async function start(id, spec, emit, provider) {
  const engine = provider.engine;
  const R = runsOf(engine);
  R.begin(id);
  const chat = String(spec.chat || '');
  const scope = { ...claude().scopeOf(spec), ...(spec.web && !provider.webTool && (spec.tools || 'all') !== 'none' ? { search: true } : {}) };
  // The conversation so far.
  let session;
  if (spec.resume) {
    const old = loadSession(engine, spec.resume);
    if (!old) {
      const error = 'That conversation isn’t on this PC any more. Start a new one.';
      emit({ type: 'error', kind: 'failed', message: error });
      return { error, errorKind: 'failed' };
    }
    session = spec.fork ? { ...old, id: crypto.randomUUID(), messages: [...old.messages] } : old;
  } else session = { id: crypto.randomUUID(), engine, chat, model: provider.key, messages: [] };
  if (session.model !== provider.key) {
    session.messages = withoutReasoning(session.messages);
    session.model = provider.key;
  }
  if (R.cancelledEarly(id)) return { session: spec.resume || null, stopped: true };
  const ctl = new AbortController();
  let toolCall = '';
  const handle = {
    stopped: false,
    stop() {
      ctl.abort();
      if (toolCall) tools().stop(toolCall);
    }
  };
  R.set(id, handle);
  emit({ type: 'started', engine, session: session.id });

  const started = Date.now();
  const content = Array.isArray(spec.content) ? spec.content : [{ type: 'text', text: String(spec.content || '') }];
  const messages = [...session.messages, { role: 'user', content }];
  const total = { input: 0, output: 0, cached: 0, cacheWrite: 0 };
  const names = [];
  let calls = 0;
  let said = '';
  let sentTools = 0;
  let lastStop = '';
  let failure = null; // { kind, text }
  const keep = () => {
    // (A conversation that ends on the person's message, or on a tool call nobody answered, can't be carried on:
    // it is closed off in words.)
    const last = messages[messages.length - 1];
    if (last && last.role === 'user') messages.push({ role: 'assistant', content: [{ type: 'text', text: handle.stopped ? '(Stopped before answering.)' : '(No answer: it failed.)' }] });
    session.messages = messages;
    saveSession(session);
  };
  const say = (text) => emit({ type: 'wait', message: text });

  try {
    for (let step = 0; step < MAX_STEPS && !handle.stopped; step++) {
      // The tools, listed again every step: an editor's are rebuilt as its file changes.
      const defs = scope.none ? [] : (await tools().list(scope, { mode: 'lean' })).map((t) => ({ name: t.id, description: t.description, input_schema: t.input_schema }));
      if (spec.web && provider.webTool) defs.push({ type: 'web_search_20260209', name: 'web_search', max_uses: 5 });
      sentTools = defs.length;
      await compactIfLong(messages, provider, spec, total, ctl.signal, emit).catch(() => {});
      if (handle.stopped) break;
      const key = provider.paceKey || '';
      const ok = await pace(key, learned.get(key) || (provider.perMinute ? provider.perMinute() : 0), { signal: ctl.signal, onWait: (ms) => say(`${provider.name || provider.label} allows only so many requests a minute. Waiting ${seconds(ms)}…`) });
      if (!ok || handle.stopped) break;
      const msg = `m${calls}-${id.slice(0, 6)}`;
      let streamedText = false;
      let streamedThinking = false;
      let r;
      try {
        r = await provider.turn(
          { model: provider.model, effort: spec.effort, system: String(spec.system || ''), messages: setting('assistant.trimHistory', true) === false ? messages : H.compactHistory(messages), tools: defs, tags: claude().tagsOf(spec) },
          {
            signal: ctl.signal,
            emit: (ev) => {
              if (handle.stopped || !ev) return;
              if (ev.type === 'text' && ev.text) (streamedText = true), emit({ type: 'text', id: msg, delta: String(ev.text) });
              else if (ev.type === 'thinking' && ev.text) (streamedThinking = true), emit({ type: 'thinking', id: msg, delta: String(ev.text) });
            },
            onRetry: (x) => {
              // (What the provider said about its allowance is kept: the next requests are paced to it.)
              if (x && x.quota && x.quota.perMinute && x.quota.limit && key) learned.set(key, x.quota.limit);
              say(x && x.status === 429 ? `${provider.name || provider.label} is at its limit for the moment${x.quota && x.quota.limit ? ` (${x.quota.limit} requests a minute${x.quota.free ? ' on the free plan' : ''})` : ''}. Trying again in ${seconds((x && x.wait) || 1000)}…` : `${provider.name || provider.label} is busy. Trying again in ${seconds((x && x.wait) || 1000)}…`);
            }
          }
        );
      } catch (e) {
        if (handle.stopped || ctl.signal.aborted || e?.code === 'stopped') break;
        if (e?.quota && e.quota.perMinute && e.quota.limit && key) learned.set(key, e.quota.limit);
        failure = { kind: kindOf(e?.code), text: String(e?.message || e).slice(0, 600) || `${provider.label} gave no answer.`, code: e?.code || 'failed' };
        break;
      }
      if (handle.stopped) break;
      calls++;
      const u = used(r.usage);
      for (const k of Object.keys(total)) total[k] += u[k];
      emit({ type: 'usage', id: msg, input: u.input, output: u.output, cached: u.cached, context: u.input + u.cached + u.output });
      const blocks = Array.isArray(r.content) ? r.content : [];
      lastStop = r.stop_reason || 'end_turn';
      // (A provider that doesn't stream gives the whole message at once.)
      if (!streamedThinking) for (const b of blocks) if (b.type === 'thinking' && b.thinking) emit({ type: 'message', id: msg, thinking: b.thinking });
      if (!streamedText && textIn(blocks)) emit({ type: 'message', id: msg, text: textIn(blocks) });
      if (textIn(blocks)) said = textIn(blocks);
      // The answer goes back unchanged (reasoning blocks included), as the APIs require.
      messages.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '(no answer)' }] });
      if (lastStop === 'refusal') {
        failure = { kind: 'failed', text: `${provider.label} declined this request.`, code: 'refusal' };
        break;
      }
      const uses = blocks.filter((b) => b.type === 'tool_use');
      // (A turn the API paused in the middle of its own web searches is continued as it is.)
      if (lastStop === 'pause_turn' && !uses.length) continue;
      if (!uses.length) {
        if (lastStop === 'max_tokens') emit({ type: 'message', id: `${msg}-cut`, text: '\n\n(That answer was cut short: it ran out of room. Ask it to continue.)' });
        break;
      }
      if (lastStop === 'max_tokens') {
        // Every tool call needs a result, or the next message in this conversation is refused.
        messages.push({ role: 'user', content: uses.map((x) => ({ type: 'tool_result', tool_use_id: x.id, is_error: true, content: 'Not run: the answer was cut off before this call was complete.' })) });
        failure = { kind: 'failed', text: 'The answer was too long and got cut off. Ask for a smaller step.', code: 'cut' };
        break;
      }
      // Tools run one at a time (they change the same file), and all their results go back together.
      const results = [];
      for (const use of uses) {
        if (handle.stopped) {
          results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'Stopped before this ran.' });
          continue;
        }
        names.push(use.name);
        emit({ type: 'tool', id: use.id, name: use.name, title: await titleOf(scope, use.name), input: use.input || {}, own: false });
        toolCall = crypto.randomUUID();
        const out = await Promise.race([tools().call(scope, use.name, use.input, { chat, callId: toolCall }), new Promise((res) => ctl.signal.addEventListener('abort', () => res({ ok: false, text: 'Stopped.' }), { once: true }))]);
        toolCall = '';
        if (!handle.stopped) emit({ type: 'tool-result', id: use.id, ok: !!out.ok, text: C.short(out.text), ...(out.image && out.image.dataUrl ? { image: out.image.dataUrl } : {}) });
        results.push(resultBlock(use, out));
      }
      messages.push({ role: 'user', content: results });
      if (step === MAX_STEPS - 1) failure = { kind: 'failed', text: `It stopped after ${MAX_STEPS} steps. Say “continue” to let it go on.`, code: 'steps' };
    }
  } catch (e) {
    failure = { kind: 'failed', text: String(e?.message || e).slice(0, 600), code: 'failed' };
  }
  R.clear(id, handle);
  keep();
  const ms = Date.now() - started;
  const usage = { ...total };
  record(provider, spec, { usage, names, calls, ms, stop: handle.stopped ? 'stopped' : failure ? `error:${failure.code}` : lastStop || 'end_turn', sentTools });
  if (handle.stopped) {
    emit({ type: 'stopped' });
    return { session: session.id, stopped: true };
  }
  if (failure) {
    emit({ type: 'error', kind: failure.kind, message: failure.text });
    return { session: session.id, error: failure.text, errorKind: failure.kind, usage, turns: calls, steps: names.length };
  }
  emit({ type: 'done', usage: { input: usage.input, output: usage.output, cached: usage.cached }, turns: calls, steps: names.length });
  return { session: session.id, usage, turns: calls, steps: names.length, text: said };
}

/** A tool's few words for the chat's step line. */
async function titleOf(scope, name) {
  try {
    const r = await tools().registry.get(scope, String(name));
    if (r && r.title) return r.title;
  } catch {}
  return String(name).replace(/[_-]+/g, ' ');
}

/**
 * A conversation past Settings → AI → Advanced "Summarise the conversation past" (150,000 tokens by default): the
 * older part becomes one summary from the same AI; the newest two turns stay as they were. `messages` is changed in
 * place. (No summary: the usual trimming of old tool results still applies.)
 */
async function compactIfLong(messages, provider, spec, total, signal, emit) {
  const limit = Math.max(20, Number(setting('assistant.compactAtK', 150)) || 150) * 1000;
  if (H.tokensOfMessages(messages) < limit) return;
  const cut = H.splitForCompact(messages);
  if (!cut) return;
  const r = await provider.turn({ model: provider.model, effort: 'low', system: H.COMPACT_SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: H.transcriptOf(cut.old) }] }], tools: [], tags: { feature: 'assistant', call: { feature: 'sidebar:compact', reason: 'compact - conversation too long', kind: 'panel' } } }, { signal, emit: () => {} });
  const u = used(r.usage);
  for (const k of Object.keys(total)) total[k] += u[k];
  const text = textIn(r.content).trim();
  if (!text) return;
  messages.splice(0, messages.length, ...H.withSummary(text, cut.recent));
  emit({ type: 'tool', id: `compact-${Date.now().toString(36)}`, name: 'compact', title: 'Summarised the earlier conversation to make room', input: {}, own: true });
}

// ---------- What a run used ----------
const dayCounts = new Map();
const dayCount = (engine) => dayCounts.get(engine) || dayCounts.set(engine, C.dayCount(engine)).get(engine);
function record(provider, spec, r) {
  try {
    const T = require('../governor/usageTally.cjs');
    const t = claude().tagsOf(spec);
    const u = r.usage || {};
    // (The tally's input is what wasn't written to or read from the cache.)
    const row = { input: Math.max(0, (u.input || 0) - (u.cacheWrite || 0)), output: u.output || 0, cacheRead: u.cached || 0, cacheWrite: u.cacheWrite || 0 };
    if (row.input || row.output || row.cacheRead || row.cacheWrite) {
      T.record(t.feature, { [provider.usageName]: row }, r.names.slice(0, 200), r.calls || 1);
      dayCount(provider.engine).add({ requests: r.calls || 1, input: (u.input || 0) + (u.cached || 0), output: u.output || 0 });
    }
    // (One row for the per-call report, counts and labels only. Kea's AI is counted by the Kea account itself.)
    if (provider.route) T.addCall({ route: provider.route, engine: provider.engine, kind: t.call.kind, feature: t.call.feature, reason: t.call.reason, conv: t.call.conv, model: provider.callModel || provider.model, ...row, ms: r.ms, toolCalls: r.names.length, toolsSent: r.sentTools, stop: r.stop, effort: spec?.effort, shape: t.call.shape || null });
  } catch {}
}

const stop = (engine, id) => runsOf(engine).stop(id);
const stopAll = (engine) => runsOf(engine).stopAll();
const usage = (engine) => ({ day: dayCount(engine).read() });

// (No program of its own: no sub-agents, no file tools of its own, nothing to hand a tool server to. Every tool it has
// is Kea's, so every call asks Kea's gate.)
const capabilities = { followUps: true, toolSearch: false, streamsText: true, subAgents: false, ownFileTools: false, usageWindows: false, perRunMcp: false, asksThroughKea: true, vision: true };

module.exports = { start, stop, stopAll, usage, capabilities, sweepSessions, kindOf, pace, _test: { loadSession, saveSession, resultBlock, withoutReasoning, learned, sent, used, compactIfLong, MAX_STEPS } };
