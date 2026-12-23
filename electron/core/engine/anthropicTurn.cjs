// One model call in Anthropic's Messages API, streamed, for the API loop (apiLoop.cjs): the person's own Claude API
// key (apiEngine.cjs) and Kea's AI through the Kea account server's relay, which speaks the same API
// (keaAccountEngine.cjs). The request is what Kea has always sent Claude: adaptive thinking with a summary, the effort,
// the system prompt, tools and conversation cached, tool inputs streamed, and a refusal re-run on another model
// inside the same request where the model allows it.
'use strict';
const Anthropic = require('@anthropic-ai/sdk');

// The models whose refusals can be re-run on another model inside the same request (server-side fallback).
const FALLBACK = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The request body for one call (pure). `req`: { model, effort, system, messages, tools }; `maxTokens`. */
function paramsOf(req, maxTokens) {
  const clean = (m) => ({ role: m.role, content: Array.isArray(m.content) ? m.content.map(({ gemini_sig, ...b }) => b) : m.content });
  const params = {
    model: req.model,
    max_tokens: maxTokens,
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort: EFFORTS.includes(req.effort) ? req.effort : 'medium' },
    // The system prompt, tools and conversation so far are cached, so each new step pays full price only for what's new.
    cache_control: { type: 'ephemeral' },
    ...(req.system ? { system: req.system } : {}),
    // (Kea's own tools stream their input; a server tool such as web search takes no such field.)
    tools: (req.tools || []).map((t) => (t.type && t.type !== 'custom' ? t : { ...t, eager_input_streaming: true })),
    messages: (req.messages || []).map(clean)
  };
  if (FALLBACK.has(req.model)) Object.assign(params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  return params;
}

/**
 * One call on `client` (an Anthropic SDK client: the API itself, or the Kea account's relay).
 * → { content, stop_reason, usage, model }. Throws the SDK's error (the caller says it in plain words); a stop
 * (`signal`) throws an error with code 'stopped'.
 */
async function turn(client, req, { emit = () => {}, signal, maxTokens = 64000 } = {}) {
  const params = paramsOf(req, maxTokens);
  for (let attempt = 0; ; attempt++) {
    const stream = client.beta.messages.stream(params);
    const onStop = () => stream.abort();
    signal?.addEventListener?.('abort', onStop, { once: true });
    if (signal?.aborted) stream.abort();
    try {
      for await (const ev of stream) {
        if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use') emit({ type: 'tool', name: ev.content_block.name });
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') emit({ type: 'text', text: ev.delta.text });
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'thinking_delta') emit({ type: 'thinking', text: ev.delta.thinking });
      }
      const msg = await stream.finalMessage();
      return { content: msg.content, stop_reason: msg.stop_reason, usage: msg.usage, model: msg.model, params };
    } catch (err) {
      if (signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw Object.assign(new Error('Stopped.'), { code: 'stopped' });
      // A tool's input that couldn't be read at all (not an API error): the call is made again, twice at most.
      if (!(err instanceof Anthropic.APIError) && /json/i.test(String(err?.message)) && attempt < 2) continue;
      throw err;
    } finally {
      signal?.removeEventListener?.('abort', onStop);
    }
  }
}

module.exports = { turn, paramsOf, Anthropic, FALLBACK };
