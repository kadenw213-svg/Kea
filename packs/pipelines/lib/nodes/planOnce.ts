// One request on the person's own Claude plan for a pipeline step (plan-route audit 2026-12-10): the Claude Code engine
// (api.aiEngine.run, electron/core/engine) with the step's own short system prompt, the content blocks as they are
// (pictures included), no tools of Kea's, no web unless asked, and none of the person's own connectors. Not a hidden
// sidebar chat: that sent the sidebar's whole system prompt, Claude Code's WebSearch and WebFetch, and no pictures.
// Its usage is recorded by the main process, as a sidebar run's is.
import { api } from '../../../../src/core/packs/api/api';
import { uid } from '../../../../src/core/packs/api/util';
import { usageCost } from '../variants';
import { warmNextFor } from '../warmNext';
import { pipeConv } from '../untrusted';

export interface PlanOnceAnswer {
  text: string;
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number };
  turns: number;
  cost: number;
}
export async function planOnce(ctx: { onStop(fn: () => void): void; execId: string; node: { id: string; type?: string }; trigger?: string; flow?: any; file?: string | null; tabId?: string }, o: { engine?: 'claude-code' | 'codex' | 'gemini-cli' | 'antigravity' | 'api' | 'kea-account'; tag: string; content: any[]; system: string; model: string; effort?: string; feature: string; web?: false | 'search'; /** Another call of this kind follows (the director's turns): keep a spare ready. */ warmAgain?: boolean }): Promise<PlanOnceAnswer> {
  const id = uid();
  ctx.onStop(() => void api.aiEngine.stop(id));
  const shape = { system: o.system.length, lastUserText: o.content.reduce((n, b) => n + (b.type === 'text' ? String(b.text || '').length : 0), 0), images: o.content.filter((b) => b.type === 'image').length };
  const r = await api.aiEngine.run(id, {
    engine: o.engine || 'claude-code',
    chat: `pipeline:${ctx.execId}:${ctx.node.id}:${o.tag}`,
    content: o.content,
    // (Another program than Claude Code: its own model, or none for its usual one. judgeTransport.ts judgeModelOf.)
    ...(o.model ? { model: o.model } : {}),
    effort: o.effort || 'medium',
    system: o.system,
    web: o.web || false,
    tools: 'none',
    warmNext: warmNextFor(ctx, { again: !!o.warmAgain }),
    tags: { feature: o.feature, call: { feature: o.feature, reason: 'pipeline step', conv: ctx.file || ctx.tabId ? pipeConv(String(ctx.file || ctx.tabId)) : `pipe-${id}`, kind: 'panel', shape } }
  });
  if (r.stopped) throw new Error('Stopped.');
  if (r.error) throw new Error(r.error);
  const u = r.usage || { input: 0, output: 0, cached: 0, cacheWrite: 0 };
  const usage = { input: u.input - (u.cacheWrite || 0), cacheRead: u.cached, cacheWrite: u.cacheWrite || 0, output: u.output };
  return { text: r.text || '', usage, turns: r.turns || 1, cost: usageCost(o.model, { input: u.input, output: u.output, cached: u.cached }) };
}
