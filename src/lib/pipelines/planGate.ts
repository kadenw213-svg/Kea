// AI in pipelines needs the person's own AI (Kea 0.167.1, the owner, 2026-12-13; 0.167.2: their own API key counts
// too, it costs Kea nothing either): building a pipeline with the
// sidebar, running its AI steps (writing, judging, the video-editing director steps, web search and the web agent), and
// research runs. Steps without AI run as always. Pure: the runner and the sidebar ask it.
import type { Flow, FlowNode } from './types';
import { specOf } from './specs';

/** The note people see, in the owner's words: why, plainly. */
export const PLAN_NOTE =
  'AI in pipelines needs your own AI: your Claude plan, your own AI key, or any other AI you’ve connected (OpenAI, Gemini…). Why: building and running AI pipelines takes a lot of AI, and the AI included with Kea would cost me far more than I can cover. The only other way would be a cheaper, weaker AI, and that would make pipelines worse for everyone. Connect yours in Settings → AI & tools → Your own AI. Steps that don’t use AI still run as they are.';

/** Step types that call an AI though their cost kind says "outside" (web search and the web agent ask the AI too). */
const AI_TYPES = new Set(['search', 'webagent']);

/** The steps of a pipeline that use AI. */
export function aiSteps(flow: Pick<Flow, 'nodes'>): FlowNode[] {
  return (flow.nodes || []).filter((n) => (AI_TYPES.has(n.type) || specOf(n.type)?.cost === 'ai'));
}

/** Why this run can't start ('' when it can): AI steps that would really run, without the Claude plan. */
export function planProblem(flow: Pick<Flow, 'nodes'>, onPlan: boolean, test: { dry?: boolean; dryAi?: string } = {}): string {
  if (onPlan) return '';
  if (test.dry && test.dryAi !== 'real') return '';
  const ai = aiSteps(flow);
  if (!ai.length) return '';
  return `${PLAN_NOTE} (In this pipeline: ${ai
    .slice(0, 4)
    .map((n) => `“${n.title || n.type}”`)
    .join(', ')}${ai.length > 4 ? ` and ${ai.length - 4} more` : ''}.)`;
}

// ---------- The daily spending limit: the person's own choice (the owner, 2026-12-13: "make user select and input") ----------
/** Steps that spend money on outside services (generation, the video director's paid parts). */
export function paidSteps(flow: Pick<Flow, 'nodes'>): FlowNode[] {
  return (flow.nodes || []).filter((n) => /^(gen|dir)-/.test(n.type));
}
export const SPEND_NOTE = 'Set this pipeline’s daily spending limit first: it uses paid services (Pipeline settings → Daily spending limit). Type the most it may spend in one day; 0 means no limit.';
/** Why it can't run yet ('' when it can): paid steps and no limit the person typed. */
export function spendProblem(flow: Pick<Flow, 'nodes' | 'settings'>, test: { dry?: boolean } = {}): string {
  if (test.dry) return '';
  const set = flow.settings?.dailySpend;
  return paidSteps(flow).length && (set === undefined || set === null || (set as any) === '') ? SPEND_NOTE : '';
}
