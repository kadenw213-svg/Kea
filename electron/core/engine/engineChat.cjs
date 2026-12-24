// One plain call on an engine that is a program on this PC (Codex, Gemini CLI, Antigravity CLI), shaped like a call
// on one of the person's own connections (ownAi.cjs chat): system, messages in, Anthropic-shaped content and usage
// out. It is what lets a feature that makes its own single calls (a pack's lessons, questions, marking) run on
// whichever engine is chosen in Settings → AI, through the adapter, without knowing the engine.
//
// - The model is named "own:@<engine>:<model>" ("own:@codex:auto"): the "@" marks an engine, never a connection.
// - No tools: a run with `tools: 'none'`, so the program gets none of Kea's and asks for nothing. A caller's own tool
//   list is left out (the program couldn't call them); the call is told so in words.
// - A conversation is sent as one message: the earlier turns written out, then the last one.
// - The adapter records what the run used under the caller's feature (tags.feature, else "engine:call").
// No Electron in here.
'use strict';

const ENGINES = { codex: 'Codex', 'gemini-cli': 'Gemini CLI', antigravity: 'Antigravity' };
const MARK = '@';

/** "own:@codex:gpt-5" → { engine: 'codex', model: 'gpt-5' } ('' for auto), or null when it names no engine. */
function parse(brain) {
  const m = /^own:@([a-z-]+):(.*)$/.exec(String(brain || ''));
  if (!m || !ENGINES[m[1]]) return null;
  return { engine: m[1], model: m[2] === 'auto' ? '' : m[2] };
}
const brainFor = (engine, model) => (ENGINES[engine] ? `own:${MARK}${engine}:${model || 'auto'}` : '');
/** What stands in for a connection: enough for a name and a usage row; never a key. */
const connection = (brain) => {
  const p = parse(brain);
  return p ? { id: `${MARK}${p.engine}`, name: ENGINES[p.engine], label: ENGINES[p.engine], provider: p.engine, engine: p.engine, viaEngine: true } : null;
};

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content || [])
        .map((b) => (b?.type === 'text' ? b.text : b?.type === 'tool_result' ? (typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x?.text || '').join('\n')) : ''))
        .filter(Boolean)
        .join('\n');
/** The message the engine gets: earlier turns written out, then the last message's own blocks (its pictures too). */
function contentFor(messages = []) {
  const list = messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant'));
  if (!list.length) return [{ type: 'text', text: '' }];
  const last = list[list.length - 1];
  const earlier = list.slice(0, -1);
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : (last.content || []).filter((b) => b && (b.type === 'text' || b.type === 'image')).map(({ cache_control, ...b }) => b);
  if (!earlier.length) return blocks.length ? blocks : [{ type: 'text', text: textOf(last.content) }];
  const told = earlier.map((m) => `${m.role === 'user' ? 'Asked' : 'You answered'}:\n${textOf(m.content)}`).join('\n\n');
  return [{ type: 'text', text: `Earlier in this conversation:\n\n${told}\n\nNow:` }, ...(blocks.length ? blocks : [{ type: 'text', text: textOf(last.content) }])];
}

/**
 * One call. req: { model: 'own:@<engine>:<model>', system, messages, tools?, effort?, tags? }; o: { emit, signal, adapter? }.
 * → { content: [{ type: 'text', text }], stop_reason, usage: { input_tokens, output_tokens }, model, provider, connection }
 *   or { error, code } / { error: '', stopped: true }, as ownAi.cjs chat answers.
 */
async function chat(req = {}, o = {}) {
  const p = parse(req.model);
  if (!p) return { error: 'That isn’t one of Kea’s engines.', code: 'model' };
  const adapter = o.adapter || require('./adapter.cjs');
  const system = `${String(req.system || '')}${Array.isArray(req.tools) && req.tools.length ? '\n\nNo tools are available in this call: answer from what you were given, and never write a tool call.' : ''}`;
  let run;
  try {
    run = adapter.start({
      engine: p.engine,
      chat: `call:${require('crypto').randomUUID()}`,
      system,
      content: contentFor(req.messages),
      tools: 'none',
      ...(p.model ? { model: p.model } : {}),
      ...(req.effort ? { effort: req.effort } : {}),
      tags: { feature: req.tags?.feature || 'engine:call', ...(req.tags?.call ? { call: req.tags.call } : {}) }
    });
  } catch (e) {
    return { error: String(e?.message || e), code: 'engine' };
  }
  let streamed = '';
  const off = run.on((ev) => {
    if (ev.type === 'text' && ev.delta) {
      streamed += ev.delta;
      o.emit?.({ type: 'text', text: ev.delta });
    } else if (ev.type === 'thinking' && ev.delta) o.emit?.({ type: 'thinking', text: ev.delta });
  });
  const stop = () => {
    try {
      run.stop();
    } catch {}
  };
  if (o.signal) {
    if (o.signal.aborted) stop();
    else o.signal.addEventListener('abort', stop, { once: true });
  }
  let out;
  try {
    out = await run.done;
  } finally {
    off();
    o.signal?.removeEventListener?.('abort', stop);
  }
  if (out?.stopped || o.signal?.aborted) return { error: '', stopped: true };
  if (!out || out.error) return { error: String(out?.error || 'No answer came back.'), code: out?.errorKind || 'engine' };
  const text = String(out.text || streamed || '');
  if (!text.trim()) return { error: `${ENGINES[p.engine]} gave back an empty answer. Try again, or pick another AI in Settings → AI.`, code: 'empty' };
  return {
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    usage: { input_tokens: Number(out.usage?.input) || 0, output_tokens: Number(out.usage?.output) || 0, cache_read_input_tokens: Number(out.usage?.cached) || 0 },
    model: req.model,
    provider: p.engine,
    connection: ENGINES[p.engine],
    counted: true
  };
}

module.exports = { chat, parse, brainFor, connection, contentFor, ENGINES };
