// School on any AI (Kea 0.186): when Settings → AI is set to an API key or a model on this PC that isn't a Claude key
// (engineChoice.cjs route() 'own'), every Scholar AI feature runs on the one model chosen there ("own:<connection>:<model>"):
// OpenAI, Gemini, Grok, OpenRouter, any OpenAI-compatible service or a model on this PC. Nothing then goes to Claude
// Code, the Kea account's AI or Kea's shared Claude: each request goes from this PC straight to that connection
// (../ownAi.cjs chat, Anthropic's message shapes for every provider), with Kea Plus as for every own connection.
//
// This file is the one place the Scholar code asks "is that the route?", gets a client for it, makes one call on it
// (ask), and counts what it used:
//   - active(), brain(), problem(), label(): the setting, and why it can't run right now, in plain words.
//   - client(): the Anthropic-SDK-shaped client direct.cjs's reply() takes (classAi.cjs client()), on the chosen model.
//   - ask(): one call. Other providers have no structured output Kea can rely on, so a JSON answer is asked for in
//     words with the schema, read leniently (a code fence, thinking out loud, text around it), and asked for once more
//     with what was wrong when it can't be read.
//   - tally(): the day's total under the model's provider and name, and one per-call row under the call's own feature
//     name (counts only), as for every AI tool.
'use strict';

const deps = {
  settings: () => require('../settings.cjs'),
  choice: () => require('./engineChoice.cjs'),
  classAi: () => require('../../../packs/school/main/classAi.cjs'),
  P: () => require('./ownAiProviders.cjs'),
  tally: () => require('../governor/usageTally.cjs'),
};
const ai = () => deps.classAi().deps;

const NO_MODEL = 'Choose which of your AI models Kea uses in Settings → AI.';

/** Whether AI features run on one of the person's own connections (not Claude, not Kea's AI). */
function active() {
  try {
    return deps.choice().route() === 'own';
  } catch {
    return false;
  }
}
/** Whether the chosen AI is a program on this PC run one call at a time (Codex, Gemini CLI, Antigravity CLI): no agent runs on it. */
function viaEngine() {
  try {
    return !!deps.choice().viaEngine();
  } catch {
    return false;
  }
}
/** The chosen model, "own:<connection>:<model>", or ''. */
function brain() {
  try {
    return deps.choice().ownModel();
  } catch {
    return '';
  }
}
/** Why the chosen AI can't run on this PC right now (plain words), or ''. */
function problem() {
  const b = brain();
  if (!b) {
    const g = ai().gate();
    return g || NO_MODEL;
  }
  return deps.classAi().problem(b).replace(/This class is made with (.+?) on (.+?), which isn’t connected on this PC\..*$/, 'Kea is set to run on $1 ($2), which isn’t connected on this PC. Connect it in Settings → Connections, or pick another AI in Settings → AI.').replace(/^The AI connection chosen for this class was removed from this PC\..*$/, 'The AI connection Kea is set to run on was removed from this PC. Pick another AI in Settings → AI.');
}
/** The AI's name for wording ("OpenAI", "Ollama"), or "your AI". */
function label() {
  try {
    const b = brain();
    if (!b) return 'your AI';
    // (The model and the connection's own name, as Settings shows it: "gpt-5 · OpenAI".)
    const c = ai().connFor?.(b);
    if (c?.viaEngine) return c.name;
    const model = b.slice(b.indexOf(':', 4) + 1);
    if (c?.name && model) return `${model} · ${c.name}`;
    return deps.classAi().providerName(b).replace(/^Your own AI$/, 'your AI');
  } catch {
    return 'your AI';
  }
}
/** Whether the chosen AI is a model on this PC or the home network (so it needs no internet). */
function local() {
  try {
    if (!active()) return false;
    const conn = ai().connFor(brain());
    return !!(conn && deps.P().PROVIDERS[conn.provider]?.local);
  } catch {
    return false;
  }
}
/** How its use is counted in the day's totals: provider and model, never the connection's name. */
function usageName(b = brain()) {
  try {
    const R = require('./aiRef.cjs');
    const p = R.parseOwn(b);
    const conn = ai().connFor(b);
    return `own:${conn?.provider || R.splitRef(p.ref).provider || 'ai'}:${p.model}`;
  } catch {
    return 'own:ai';
  }
}
/** The model's name in a per-call row (letters, digits, dots and dashes: what the per-call report keeps). */
const callModel = (b = brain()) => {
  try {
    return String(require('./aiRef.cjs').parseOwn(b).model || 'own').replace(/[^A-Za-z0-9.-]+/g, '-').toLowerCase();
  } catch {
    return 'own';
  }
};

/** The client direct.cjs's reply() takes: { client, kea: false, own } or { error, code }. */
function client() {
  const why = problem();
  if (why) return { error: why, code: ai().gate() ? 'plus' : brain() ? 'gone' : 'nomodel' };
  return deps.classAi().client(brain());
}

// ---------- One call ----------
const systemText = (system) => (Array.isArray(system) ? system.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n\n') : String(system || ''));
/** A conversation's messages without Anthropic-only extras (cache points), blocks kept. */
const plainMessages = (messages) =>
  (messages || []).map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : (m.content || []).map((b) => (b && typeof b === 'object' ? (({ cache_control, ...rest }) => rest)(b) : b)) }));
const withNote = (messages, note) => {
  if (!note || !messages.length) return messages;
  const last = messages[messages.length - 1];
  return [...messages.slice(0, -1), { ...last, content: typeof last.content === 'string' ? `${last.content}${note}` : [...last.content, { type: 'text', text: note.trim() }] }];
};

/**
 * The JSON value in an answer: the first object (a ```json fence, thinking out loud before it, text around it), or an
 * array when the answer is one. { value } or { error: what was wrong, in words the model can act on }.
 */
function readJson(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  if (!s.trim()) return { error: 'The reply was empty.' };
  const obj = deps.P().jsonIn(s);
  if (obj) return { value: obj };
  const body = (/```(?:json)?\s*([\s\S]*?)```/.exec(s) || [null, s])[1];
  const at = body.search(/[[{]/);
  if (at < 0) return { error: 'The reply had no JSON in it.' };
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  try {
    return { value: JSON.parse(body.slice(at, end + 1)) };
  } catch (e) {
    return { error: `The JSON couldn’t be parsed: ${String(e?.message || e).slice(0, 200)}` };
  }
}
/** The note that asks for JSON in words (no structured output on other providers), with the schema when there is one. */
function jsonNote(schema, note) {
  const base = note || '\n\nReply with only one JSON object, nothing before or after it, and no code fence.';
  if (!schema || typeof schema !== 'object') return base;
  let s = '';
  try {
    s = JSON.stringify(schema);
  } catch {}
  // (A very large schema would crowd a small model's context: its field names are in the instructions already.)
  return s && s.length <= 6000 ? `${base}\n\nThe JSON must follow this JSON Schema (every required field present; an unused text field is "", an unused list is [], an unused number is 0):\n${s}` : base;
}
const sumUsage = (a, u) => {
  for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) a[k] = (a[k] || 0) + (Number(u?.[k]) || 0);
  return a;
};

/**
 * One call on the chosen AI.
 *   system, messages (Anthropic's shapes), maxTokens, effort
 *   json: the answer is one JSON value; schema: its JSON Schema (asked for in words); note: the words that ask for it
 *   onText(whole): the answer so far, as it streams; signal: stops it
 * Resolves { text, json?, usage: { byModel }, raw, stop, model } or { error, code, stopped?, usage? }.
 */
async function ask({ system = '', messages = [], maxTokens = 0, effort = 'medium', json = false, schema = null, note = '', onText = null, signal = null, retry = true } = {}) {
  const why = problem();
  if (why) return { error: why, code: ai().gate() ? 'plus' : brain() ? 'gone' : 'nomodel' };
  const b = brain();
  const conn = ai().connFor(b);
  const name = usageName(b);
  const raw = {};
  const usageOut = () => ({ byModel: { [name]: { input: raw.input_tokens || 0, output: raw.output_tokens || 0, cacheRead: raw.cache_read_input_tokens || 0, cacheWrite: raw.cache_creation_input_tokens || 0 } } });
  const OWN_MAX = deps.classAi().OWN_MAX_TOKENS;
  let convo = withNote(plainMessages(messages), json ? jsonNote(schema, note) : '');
  for (let attempt = 0; ; attempt++) {
    let whole = '';
    const r = await ai().chat(
      { model: b, system: systemText(system), messages: convo, maxTokens: conn?.maxTokens ? undefined : Math.min(OWN_MAX, Number(maxTokens) || OWN_MAX), effort },
      {
        signal: signal || undefined,
        emit: (ev) => {
          if (ev?.type !== 'text' || !onText) return;
          whole += String(ev.text || '');
          try {
            onText(whole);
          } catch {}
        },
      }
    ).catch((e) => ({ error: String(e?.message || e), code: e?.code || null }));
    if (r?.stopped) return { error: 'Stopped.', code: 'stopped', stopped: true, usage: usageOut(), raw };
    if (!r || r.error) return { error: `${label()}: ${String(r?.error || 'No answer came back.').slice(0, 300)}`, code: r?.code || 'own', usage: usageOut(), raw };
    sumUsage(raw, r.usage);
    const text = (r.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('');
    // (A provider that doesn't stream, Gemini or a server that refused to: the whole answer at once.)
    if (onText && !whole && text) {
      try {
        onText(text);
      } catch {}
    }
    const stop = r.stop_reason || 'end_turn';
    if (!json) return { text, usage: usageOut(), raw, stop, model: name };
    const got = stop === 'max_tokens' ? { error: 'The reply was cut off before the JSON ended. Write it again, shorter where you can.' } : readJson(text);
    let value = got.value;
    if (value !== undefined && schema?.properties && value && !Array.isArray(value)) {
      const fit = deps.P().fitSchema(value, schema);
      if (!fit.ok) (value = undefined), (got.error = `The JSON had none of the fields asked for (${Object.keys(schema.properties).slice(0, 12).join(', ')}).`);
    }
    if (value !== undefined) return { text, json: value, usage: usageOut(), raw, stop, model: name };
    if (!retry || attempt >= 1) return { error: stop === 'max_tokens' ? 'The answer was cut short.' : 'The answer couldn’t be read.', code: stop === 'max_tokens' ? 'cut' : 'unreadable', text, usage: usageOut(), raw, stop, model: name };
    // Once more, with what was wrong: weaker models often add a sentence or a fence the first time.
    convo = [...convo, { role: 'assistant', content: text || '(empty)' }, { role: 'user', content: `${got.error} Reply again with only the one JSON document, complete and valid: nothing before or after it, no code fence, no comments.` }];
  }
}

/**
 * Count a call: the day's total under `day` (a long-standing name like study.teach, or the feature), and one per-call
 * row under `feature`. `usage`: { byModel } as ask() gives it, or one model's { input, output, cacheRead, cacheWrite }.
 * Counts and labels only. Never throws.
 */
function tally(day, feature, usage, { kind = 'study', conv = null, ms = null, stop = null, effort = null, toolCalls = 0, tools = [], calls = 1 } = {}) {
  try {
    const T = deps.tally();
    const by = usage?.byModel || (usage ? { [usageName()]: usage } : null);
    // (A program's run is already in the day's total: the adapter counted it as it ended. Its per-call row is below.)
    if (by && Object.keys(by).length && !viaEngine()) T.record(day || feature, by, tools, calls);
    const sum = Object.values(by || {}).reduce((a, u) => ({ input: a.input + (u.input || 0), output: a.output + (u.output || 0), cacheRead: a.cacheRead + (u.cacheRead || 0), cacheWrite: a.cacheWrite + (u.cacheWrite || 0) }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    if (feature) T.addCall({ route: 'api', kind, feature, conv: conv || undefined, model: callModel(), ...sum, ms, toolCalls: toolCalls || tools.length, stop: stop || null, effort: effort || undefined });
  } catch {}
}

module.exports = { active, viaEngine, brain, problem, label, local, usageName, callModel, client, ask, tally, readJson, NO_MODEL, _test: { deps, jsonNote, plainMessages, withNote } };
