// The pointing call: one message to the person's own AI, with no tools, through the engine adapter (so it runs on
// Claude Code, Codex, Gemini CLI, Antigravity CLI or one of their own connections alike). Its usage is recorded under
// the feature "school:reading".
//
// Kea's own included AI is never used for this: reading class pages is background work, and the included AI is the
// last resort for what a person asks for. With it chosen, or with no AI connected, there is no `ask` at all and the
// reader keeps code's own reading as suggestions (reading/read.cjs).
// No Electron in here: the adapter is handed in.
'use strict';

const FEATURE = 'school:reading';

/** choice: { engine, model, effort } (core engineChoice.chosen()). → async ({ system, prompt }) → text | null, or null when there is no AI to ask. */
function askOn(adapter, choice, o = {}) {
  const engine = String(choice?.engine || '');
  if (!engine || engine === 'kea-account') return null;
  return async ({ system, prompt }) => {
    let run;
    try {
      run = adapter.start({
        engine,
        chat: `call:${require('crypto').randomUUID()}`,
        system,
        content: [{ type: 'text', text: prompt }],
        tools: 'none',
        connectors: false,
        ...(choice.model ? { model: choice.model } : {}),
        // (Pointing at lines is a small, exact job: it doesn't need the person's usual effort.)
        effort: o.effort || 'low',
        tags: { feature: FEATURE }
      });
    } catch (e) {
      o.log?.(`The AI couldn’t be started: ${String(e?.message || e).slice(0, 200)}`);
      return null;
    }
    let streamed = '';
    const off = run.on((ev) => {
      if (ev.type === 'text' && (ev.delta || ev.text)) streamed += ev.delta || ev.text;
    });
    let out;
    try {
      out = await run.done;
    } finally {
      off();
    }
    if (!out || out.error || out.stopped) {
      o.log?.(`The AI gave no answer: ${String(out?.error || 'stopped').slice(0, 200)}`);
      return null;
    }
    o.used?.(out.usage || null);
    return String(out.text || streamed || '') || null;
  };
}

module.exports = { askOn, FEATURE };
