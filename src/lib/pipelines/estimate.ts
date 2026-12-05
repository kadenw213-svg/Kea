// Pipelines: the usage estimate shown before a run (Kea 0.133): how many AI steps will run (for each item: times the
// items expected, from the last run), a rough cost from this PC's own usage history (api.usage.summary: what an AI
// step has cost on average), and which steps reach outside Kea. Pure, so it's tested directly.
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
  for (const id of order) {
    const n = flow.nodes.find((x) => x.id === id)!;
    const spec = specOf(n.type);
    if (!spec || flow.pins?.[id]) continue;
    // (Web and idea-source steps, Kea 0.133, reach outside Kea too.)
    if (spec.cost === 'outside' || spec.category === 'web' || spec.category === 'ideas') outside.push({ id, title: n.title });
    // (A Compare whose AI judges asks it once, or twice when it checks in reverse order too.)
    if (n.type === 'compare' && /judge/i.test(String(n.config?.mode || ''))) aiSteps.push({ id, title: n.title, times: n.config?.swap === false ? 1 : 2, guessed: false });
    if (spec.cost !== 'ai') continue;
    const each = !!spec.each && n.config?.[spec.each.key] === true;
    const seen = last?.nodes[id]?.inCount;
    const max = Number(n.config?.maxItems) || Infinity;
    // (Variants: each version is a run of its own.)
    const times = (each ? Math.min(max, Math.max(1, seen ?? 1)) : 1) * (variantsOf(n.config)?.count || 1);
    aiSteps.push({ id, title: n.title, times, guessed: each && seen === undefined });
  }
  const aiRuns = aiSteps.reduce((a, s) => a + s.times, 0);
  const cost = perStep == null ? null : Math.round(aiRuns * perStep * 100) / 100;
  const parts: string[] = [];
  if (aiRuns) parts.push(`about ${aiRuns} AI request${aiRuns === 1 ? '' : 's'}${aiSteps.some((s) => s.guessed) ? ' (more if more items come in)' : ''}${cost != null ? `, roughly $${cost < 0.01 ? '0.01' : cost.toFixed(2)} at API prices` : ''}`);
  if (outside.length) parts.push(`${outside.length} step${outside.length === 1 ? '' : 's'} that reach${outside.length === 1 ? 'es' : ''} outside Kea (${outside.map((o) => `“${o.title}”`).join(', ')})`);
  const text = parts.length ? `This run uses ${parts.join(' and ')}.` : 'This run uses no AI and nothing outside Kea.';
  return { aiRuns, aiSteps, outside, cost, text };
}
