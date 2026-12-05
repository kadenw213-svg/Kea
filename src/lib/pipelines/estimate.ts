// Pipelines: the usage estimate shown before a run (Kea 0.133): how many AI steps will run (for each item: times the
// items expected, from the last run), a rough cost from this PC's own usage history (api.usage.summary: what an AI
// step has cost on average), and which steps reach outside Kea. Generate steps (Kea 0.136) add what they'd spend on the
// person's own provider accounts, from their price cards (genPrices.ts). Pure, so it's tested directly.
import type { Execution, Flow } from './types';
import { specOf } from './specs';
import { topoOrder } from './graph';
import { variantsOf } from './variants';

export interface RunEstimate {
  /** AI requests (one AI step on one item is one). */
  aiRuns: number;
  /** Steps that use AI, with how many times each runs. */
  aiSteps: { id: string; title: string; times: number; guessed: boolean }[];
  /** Steps that send or fetch outside Kea. */
  outside: { id: string; title: string }[];
  /** Rough cost at API prices (dollars), or null when there's no history to go on. */
  cost: number | null;
  /** Steps that spend money on the person's own outside accounts (Generate steps), each with its estimate. */
  paid: { id: string; title: string; dollars: number | null; text: string }[];
  /** What the paid steps would spend at most, together (dollars); null when one of them can't be priced. */
  spend: number | null;
  /** In plain words. */
  text: string;
}

/** Average cost of one AI step run (dollars), from usage history: total cost of AI steps ÷ AI step runs. */
export const DEFAULT_STEP_COST = 0.08;

export function estimateRun(flow: Flow, last?: Pick<Execution, 'nodes'> | null, perStep: number | null = DEFAULT_STEP_COST): RunEstimate {
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  const aiSteps: RunEstimate['aiSteps'] = [];
  const outside: RunEstimate['outside'] = [];
  const paid: RunEstimate['paid'] = [];
  for (const id of order) {
    const n = flow.nodes.find((x) => x.id === id)!;
    const spec = specOf(n.type);
    if (!spec || flow.pins?.[id]) continue;
    // (A Generate step "On this PC", Kea 0.137, neither reaches outside Kea nor spends anything.)
    const onPc = n.config?.provider === 'local';
    // (Web and idea-source steps, Kea 0.133, and Generate steps, 0.136, reach outside Kea too.)
    if (!onPc && (spec.cost === 'outside' || spec.category === 'web' || spec.category === 'ideas' || spec.spend)) outside.push({ id, title: n.title });
    // (A Compare whose AI judges asks it once, or twice when it checks in reverse order too.)
    if (n.type === 'compare' && /judge/i.test(String(n.config?.mode || ''))) aiSteps.push({ id, title: n.title, times: n.config?.swap === false ? 1 : 2, guessed: false });
    const each = !!spec.each && n.config?.[spec.each.key] === true;
    const seen = last?.nodes[id]?.inCount;
    if (spec.spend && !onPc) {
      try {
        const s = spec.spend(n.config || {}, each ? Math.max(1, seen ?? 1) : 1);
        paid.push({ id, title: n.title, dollars: s.dollars, text: s.text });
      } catch {
        paid.push({ id, title: n.title, dollars: null, text: 'can’t be estimated' });
      }
    }
    if (spec.cost !== 'ai') continue;
    const max = Number(n.config?.maxItems) || Infinity;
    // (Variants: each version is a run of its own.)
    const times = (each ? Math.min(max, Math.max(1, seen ?? 1)) : 1) * (variantsOf(n.config)?.count || 1);
    aiSteps.push({ id, title: n.title, times, guessed: each && seen === undefined });
  }
  const aiRuns = aiSteps.reduce((a, s) => a + s.times, 0);
  const cost = perStep == null ? null : Math.round(aiRuns * perStep * 100) / 100;
  const spend = paid.some((p) => p.dollars === null) ? null : Math.round(paid.reduce((a, p) => a + (p.dollars || 0), 0) * 100) / 100;
  const parts: string[] = [];
  if (aiRuns) parts.push(`about ${aiRuns} AI request${aiRuns === 1 ? '' : 's'}${aiSteps.some((s) => s.guessed) ? ' (more if more items come in)' : ''}${cost != null ? `, roughly $${cost < 0.01 ? '0.01' : cost.toFixed(2)} at API prices` : ''}`);
  if (outside.length) parts.push(`${outside.length} step${outside.length === 1 ? '' : 's'} that reach${outside.length === 1 ? 'es' : ''} outside Kea (${outside.map((o) => `“${o.title}”`).join(', ')})`);
  let text = parts.length ? `This run uses ${parts.join(' and ')}.` : 'This run uses no AI and nothing outside Kea.';
  if (paid.length)
    text += ` On your own provider accounts (not Kea’s): ${paid.map((p) => `“${p.title}” ${p.text}`).join('; ')}${spend !== null ? `. At most about $${spend.toFixed(2)} in all; each step stops at its spending limit.` : '.'}`;
  return { aiRuns, aiSteps, outside, cost, paid, spend, text };
}
