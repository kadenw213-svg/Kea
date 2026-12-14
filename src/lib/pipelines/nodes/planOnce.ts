// One request on the person's own Claude plan for a pipeline step (plan-route audit 2026-12-10): Claude Code straight
// through assistant.planSend, as the director does (directorAsk.ts), with the step's own short system prompt, the
// content blocks as they are (pictures included), no tools of Kea's, no web unless asked, and none of the person's own
// connectors. Not a hidden sidebar chat: that sent the sidebar's 18,002-character system prompt, Claude Code's
// WebSearch and WebFetch, and no pictures. Its usage goes to the Usage view as a sidebar run's does.
import { api } from '../../api';
import { uid } from '../../util';
import { usageCost } from '../variants';
import { warmNextFor } from '../warmNext';
import { pipeConv } from '../untrusted';

export interface PlanOnceAnswer {
  text: string;
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number };
  turns: number;
  cost: number;
}
export async function planOnce(ctx: { onStop(fn: () => void): void; execId: string; node: { id: string; type?: string }; trigger?: string; flow?: any; file?: string | null; tabId?: string }, o: { tag: string; content: any[]; system: string; model: string; effort?: string; feature: string; web?: false | 'search'; /** Another call of this kind follows (the director's turns): keep a spare ready. */ warmAgain?: boolean }): Promise<PlanOnceAnswer> {
  const id = uid();
  let text = '';
  const off = api.assistant.onPlanEvent(({ id: rid, ev }) => {
    if (rid !== id) return;
    if (ev.type === 'assistant' && !ev.parent_tool_use_id) for (const b of ev.message?.content || []) if (b.type === 'text' && b.text) text = b.text;
    if (ev.type === 'result' && ev.usage) {
      const shape = { system: o.system.length, lastUserText: o.content.reduce((n, b) => n + (b.type === 'text' ? String(b.text || '').length : 0), 0), images: o.content.filter((b) => b.type === 'image').length };
      api.usage?.add({ feature: o.feature, ev, model: o.model, tools: [], call: { feature: o.feature, reason: 'pipeline step', conv: ctx.file || ctx.tabId ? pipeConv(String(ctx.file || ctx.tabId)) : `pipe-${id}`, kind: 'panel', shape } }).catch(() => {});
    }
  });
  ctx.onStop(() => void api.assistant.planStop(id));
  try {
    const r = await api.assistant.planSend(id, { tabId: `pipeline:${ctx.execId}:${ctx.node.id}:${o.tag}`, content: o.content, model: o.model, effort: o.effort || 'medium', system: o.system, web: o.web || false, connectors: false, warmNext: warmNextFor(ctx, { again: !!o.warmAgain }) });
    if (r.stopped) throw new Error('Stopped.');
    if (r.error) throw new Error(r.error);
    const u = r.usage || {};
    const usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
    return { text, usage, turns: r.turns || 1, cost: usageCost(o.model, { input: usage.input + usage.cacheWrite, output: usage.output, cached: usage.cacheRead }) };
  } finally {
    off();
  }
}
