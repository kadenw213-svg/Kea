// One way to send "look at these and judge" to the step's AI (audit 2026-12-11 M4): Compare's judge (studio.ts), the
// director's AI (directorAsk.ts: Pick the best take in both its "scores" and "pairwise" modes, the keyframe and
// reference judges, and Review the cut) all go through here. Before, Compare and the director each had their own copy
// of the routing below, and the director's Claude-plan requests weren't in the usage tally.
// The routes:
//   - the person's own Claude plan: Claude Code straight through, no tools (planOnce.ts);
//   - Kea's AI, their Claude API key or their own connection: one assistant.send with no tools.
// Each answer's usage goes to the usage tally (usageTally.cjs, the one place tokens are counted), and comes back here
// with the dollars it cost at list price; the caller decides what counts toward the step (pipelines/usage.ts).
import { api } from '../../../../src/core/packs/api/api';
import { uid } from '../../../../src/core/packs/api/util';
import { capModel } from '../../../../src/core/packs/api/assistant';
import { brainConn, factsOf, parseBrain, KEA_FACTS, LOCAL_FACTS } from '../../../../src/core/packs/api/brains';
import type { StepBrain } from '../../../../src/core/packs/api/brainRoute';
import { claudeFor } from './ownRoute';
import { planOnce } from './planOnce';
import { usageCost } from '../variants';
import { pipeConv } from '../untrusted';
import { useTabs } from '../../../../src/core/packs/api/store';

/** What the step's AI can take in (pictures, video). */
export function factsFor(b: StepBrain) {
  if (b.via === 'kea') return KEA_FACTS;
  if (b.via === 'local') return LOCAL_FACTS;
  if (b.via === 'own') {
    const c = brainConn(b.model);
    return factsOf(String(parseBrain(b.model).model || ''), c?.type || 'openai', !!c?.local);
  }
  return factsOf(b.model === 'default' ? 'claude-opus-5-5' : b.model);
}

/** The model id a request goes out with on this route (Opus unless the step's AI says otherwise). */
export function judgeModelOf(b: StepBrain): string {
  // (A program other than Claude Code runs its own model: brainRoute.ts gives it, or "default" for its usual one.)
  if (b.via === 'plan' && b.engine && b.engine !== 'claude-code') return b.model === 'default' ? '' : b.model;
  const claude = capModel(claudeFor(b.model === 'default' ? 'claude-opus-5-5' : b.model, 'claude-opus-5-5'));
  if (b.via === 'plan') return /^claude-fable/.test(b.model) ? 'claude-fable-5-2' : claude;
  return b.via === 'own' ? b.model : claude;
}

export interface JudgeSend {
  system: string;
  /** Content blocks: text, images (and video for an AI that takes it), already filtered for this AI. */
  content: any[];
  effort?: string;
  /** The usage tally's feature ("pipeline:judge", "pipeline:director:judging"). */
  feature: string;
  /** Names the plan route's session ("judge", "director") and the conversation's prefix ("pipe", "dir"). */
  tag: string;
  conv: string;
  /** What the error says when the AI gives nothing back. */
  noAnswer?: string;
  /** Another call of this kind follows soon (the director's turns): keep a spare ready on the plan route. */
  warmAgain?: boolean;
}
export interface JudgeAnswer {
  text: string;
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number };
  turns: number;
  ms: number;
  model: string;
  via: StepBrain['via'];
  /** At list price; on Kea's AI the person pays nothing, and the caller decides whether that counts. */
  cost: number;
}

type Ctx = { onStop(fn: () => void): void; stopped(): boolean; execId: string; node: { id: string }; file?: string | null; tabId?: string };
/** The pipeline's own conversation id (a hash of its file, as the builder chat and the AI step use), or '' when the run doesn't say which pipeline it is. */
function convOf(ctx: Ctx): string {
  let path = ctx.file || '';
  try {
    if (!path && ctx.tabId) path = useTabs.getState().tabs.find((t) => t.id === ctx.tabId)?.path || '';
  } catch {}
  return path || ctx.tabId ? pipeConv(path || ctx.tabId!) : '';
}

export async function sendJudge(b: StepBrain, req: JudgeSend, ctx: Ctx): Promise<JudgeAnswer> {
  const t0 = Date.now();
  const model = judgeModelOf(b);
  if (b.via === 'plan') {
    const a = await planOnce(ctx, { engine: b.engine, tag: req.tag, content: req.content, system: req.system, model, effort: req.effort || 'medium', feature: req.feature, warmAgain: req.warmAgain });
    return { text: a.text, usage: a.usage, turns: a.turns, ms: Date.now() - t0, model, via: 'plan', cost: a.cost };
  }
  const reqId = uid();
  ctx.onStop(() => void api.assistant.stop(reqId));
  const r = await api.assistant.send(reqId, { via: b.via === 'own' ? 'own' : b.via === 'kea' ? 'kea' : 'api', kind: 'panel', tags: { feature: req.feature, reason: 'pipeline step', conv: convOf(ctx) || `${req.conv}-${reqId}` }, model, effort: req.effort || 'medium', system: req.system, messages: [{ role: 'user', content: req.content }], tools: [] });
  if (ctx.stopped()) throw new Error('Stopped.');
  if (r.error || !r.content) throw new Error(r.error || req.noAnswer || 'The AI didn’t answer. Try again.');
  const u = r.usage || {};
  const usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
  const used = r.model || model;
  if (r.usage) api.usage?.add({ feature: req.feature, byModel: { [used]: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite } }, tools: [] }).catch(() => {});
  return { text: r.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n'), usage, turns: Number(u.turns) || 1, ms: Date.now() - t0, model: used, via: b.via, cost: usageCost(used, { input: usage.input + usage.cacheWrite, output: usage.output, cached: usage.cacheRead }) };
}
