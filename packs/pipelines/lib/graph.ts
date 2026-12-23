// Pipelines: the graph itself (Kea 0.131). Which order the steps run in, whether a link would make a loop, what reaches
// a step, and what's wrong with a pipeline, in plain words. Pure, so it's tested directly (packs/pipelines/test/).
import type { Flow, FlowEdge, FlowNode } from './types';
import { fieldShown, fieldsOf, isTrigger, portsOf, specOf } from './specs';
import { variantProblems } from './variants';
import { paidSteps } from './planGate';

const incoming = (edges: FlowEdge[], id: string) => edges.filter((e) => e.to === id).map((e) => e.from);
const outgoing = (edges: FlowEdge[], id: string) => edges.filter((e) => e.from === id).map((e) => e.to);

/** The steps that feed straight into `id`, in the order their links were made. */
export function inputsOf(flow: Pick<Flow, 'edges'>, id: string): string[] {
  return incoming(flow.edges, id);
}

/** Every step whose result can reach `id` (all the steps before it, however far back). */
export function upstreamOf(flow: Pick<Flow, 'edges'>, id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...incoming(flow.edges, id)];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...incoming(flow.edges, n));
  }
  return seen;
}

/** Every step that comes after `id`. */
export function downstreamOf(flow: Pick<Flow, 'edges'>, id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...outgoing(flow.edges, id)];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...outgoing(flow.edges, n));
  }
  return seen;
}

/** A loop in the pipeline, as the step ids around it (first id repeated at the end), or null if there's none. */
export function findCycle(flow: Pick<Flow, 'nodes' | 'edges'>): string[] | null {
  const state = new Map<string, 1 | 2>(); // 1 on the path, 2 finished
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    path.push(id);
    for (const next of outgoing(flow.edges, id)) {
      const s = state.get(next);
      if (s === 1) return [...path.slice(path.indexOf(next)), next];
      if (!s) {
        const found = visit(next);
        if (found) return found;
      }
    }
    path.pop();
    state.set(id, 2);
    return null;
  };
  for (const n of flow.nodes)
    if (!state.get(n.id)) {
      const c = visit(n.id);
      if (c) return c;
    }
  return null;
}

/** Would linking `from` → `to` make a loop (or link a step to itself)? */
export function wouldCycle(flow: Pick<Flow, 'edges'>, from: string, to: string): boolean {
  return from === to || upstreamOf(flow, from).has(to);
}

/**
 * The order steps run in: every step after all the steps that feed it. Among steps that could go next, the one
 * further left on the canvas (then higher up) goes first, so the order matches how the pipeline reads. Throws on a loop.
 */
export function topoOrder(flow: Pick<Flow, 'nodes' | 'edges'>): string[] {
  const ids = new Set(flow.nodes.map((n) => n.id));
  const left = new Map(flow.nodes.map((n) => [n.id, incoming(flow.edges, n.id).filter((x) => ids.has(x)).length]));
  const pos = new Map(flow.nodes.map((n, i) => [n.id, { x: n.x, y: n.y, i }]));
  const byPlace = (a: string, b: string) => pos.get(a)!.x - pos.get(b)!.x || pos.get(a)!.y - pos.get(b)!.y || pos.get(a)!.i - pos.get(b)!.i;
  const ready = flow.nodes.filter((n) => left.get(n.id) === 0).map((n) => n.id);
  const out: string[] = [];
  while (ready.length) {
    ready.sort(byPlace);
    const id = ready.shift()!;
    out.push(id);
    for (const next of outgoing(flow.edges, id)) {
      if (!left.has(next)) continue;
      const k = left.get(next)! - 1;
      left.set(next, k);
      if (k === 0) ready.push(next);
    }
  }
  if (out.length !== flow.nodes.length) throw new Error('The pipeline goes round in a loop, so it has no order to run in.');
  return out;
}

export interface Problem {
  /** The step it's about (none: the whole pipeline). */
  node?: string;
  /** 'error' stops a run; 'warning' is worth knowing but the run can go. */
  level: 'error' | 'warning';
  text: string;
}

const named = (n: FlowNode) => `“${n.title || specOf(n.type)?.title || n.type}”`;

/** Can `from`'s port link into `to`'s port? A plain-words reason when not, else null. */
export function linkProblem(flow: Pick<Flow, 'nodes' | 'edges'>, e: FlowEdge): string | null {
  const a = flow.nodes.find((n) => n.id === e.from);
  const b = flow.nodes.find((n) => n.id === e.to);
  if (!a || !b) return `There’s no step “${!a ? e.from : e.to}”.`;
  if (a.id === b.id) return 'A step can’t feed itself.';
  const sa = specOf(a.type) && portsOf(a.type, a.config);
  const sb = specOf(b.type) && portsOf(b.type, b.config);
  if (sa && !sa.outputs.some((p) => p.id === (e.fromPort || 'out'))) return `${named(a)} has no output “${e.fromPort || 'out'}”${sa.outputs.length ? ` (its outputs: ${sa.outputs.map((p) => p.id).join(', ')})` : ''}.`;
  if (sb && !sb.inputs.length) return `${named(b)} starts the pipeline, so nothing can link into it.`;
  if (sb && !sb.inputs.some((p) => p.id === (e.toPort || 'in'))) return `${named(b)} has no input “${e.toPort || 'in'}” (its inputs: ${sb.inputs.map((p) => p.id).join(', ')}).`;
  if (flow.edges.some((x) => x.from === e.from && x.to === e.to && (x.fromPort || 'out') === (e.fromPort || 'out') && (x.toPort || 'in') === (e.toPort || 'in'))) return 'Those steps are already linked.';
  if (wouldCycle(flow, e.from, e.to)) return `Linking ${named(a)} into ${named(b)} would make a loop.`;
  return null;
}

/** What's wrong with a pipeline before it runs, in plain words. Errors stop a run; warnings don't. */
export function validate(flow: Flow): Problem[] {
  const out: Problem[] = [];
  if (!flow.nodes.length) return [{ level: 'error', text: 'The pipeline has no steps yet. Add a step, or describe what you want in the sidebar.' }];
  // (Paid steps and no daily spending limit typed in yet: the runner won't start it; planGate.ts.)
  if (paidSteps(flow).length && (flow.settings?.dailySpend === undefined || flow.settings?.dailySpend === null)) out.push({ level: 'warning', text: 'Set a daily spending limit before it runs: it uses paid services (Pipeline settings). 0 means no limit.' });
  const cycle = findCycle(flow);
  if (cycle) {
    const names = cycle.map((id) => flow.nodes.find((n) => n.id === id)).filter(Boolean).map((n) => named(n!));
    out.push({ level: 'error', text: `The steps ${names.join(' → ')} go round in a loop. Remove one of those links.` });
  }
  for (const n of flow.nodes) {
    const spec = specOf(n.type);
    if (!spec) {
      out.push({ node: n.id, level: 'error', text: `${named(n)} is a kind of step this Kea doesn’t have (“${n.type}”). Update Kea, or remove it.` });
      continue;
    }
    const ins = inputsOf(flow, n.id);
    const c = n.config || {};
    if (isTrigger(n.type) && ins.length) out.push({ node: n.id, level: 'warning', text: `${named(n)} starts the pipeline, so what links into it is ignored.` });
    for (const f of fieldsOf(spec)) {
      if (!f.required || !fieldShown(f, c)) continue;
      const v = c[f.key];
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)) out.push({ node: n.id, level: 'error', text: `${named(n)} needs “${f.label}”.` });
    }
    for (const t of variantProblems(c)) out.push({ node: n.id, level: 'warning', text: `${named(n)} ${t}` });
    if (c.variants && isTrigger(n.type)) out.push({ node: n.id, level: 'warning', text: `${named(n)} starts the pipeline, so it can’t try versions.` });
    for (const p of spec.check?.(c, { inputs: ins.length }) || []) {
      const text = `${named(n)} ${p.text}`;
      if (!out.some((x) => x.node === n.id && x.text.startsWith(named(n)) && x.level === p.level && x.text === text)) out.push({ node: n.id, level: p.level, text });
    }
  }
  // Links to ports a step no longer has (a Route by rule removed), and steps both inside and after a loop.
  for (const e of flow.edges) {
    const a = flow.nodes.find((n) => n.id === e.from);
    const b = flow.nodes.find((n) => n.id === e.to);
    if (!a || !b || !specOf(a.type) || !specOf(b.type)) continue;
    const pa = portsOf(a.type, a.config);
    const pb = portsOf(b.type, b.config);
    if (!pa.outputs.some((p) => p.id === (e.fromPort || 'out'))) out.push({ node: a.id, level: 'error', text: `${named(a)} links out of an output it doesn’t have any more (“${e.fromPort || 'out'}”). Remove that link or link it from one of: ${pa.outputs.map((p) => p.label).join(', ')}.` });
    if (pb.inputs.length && !pb.inputs.some((p) => p.id === (e.toPort || 'in'))) out.push({ node: b.id, level: 'error', text: `${named(b)} has a link into an input it doesn’t have (“${e.toPort || 'in'}”). Link it into one of: ${pb.inputs.map((p) => p.label).join(', ')}.` });
  }
  for (const n of flow.nodes) {
    if (n.type !== 'loop' || cycle) continue;
    const body = loopBody(flow, n.id);
    const after = new Set<string>();
    for (const e of flow.edges) if (e.from === n.id && e.fromPort === 'done') [e.to, ...downstreamOf(flow, e.to)].forEach((x) => after.add(x));
    const both = [...body].filter((x) => after.has(x)).map((x) => flow.nodes.find((m) => m.id === x)!);
    if (both.length) out.push({ node: n.id, level: 'error', text: `${both.map(named).join(', ')} ${both.length === 1 ? 'is' : 'are'} both inside ${named(n)} (after “Each batch”) and after it (after “Done”). A step is either repeated for each batch or runs once at the end: remove one of the links.` });
  }
  // Duplicate errors from a required field and the type's own check say the same thing twice: keep one per field.
  const seen = new Set<string>();
  const uniq = out.filter((p) => {
    const k = `${p.node}|${p.level}|${p.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!flow.nodes.some((n) => isTrigger(n.type)) && !flow.nodes.every((n) => !specOf(n.type)))
    uniq.push({ level: 'warning', text: 'The pipeline has no start step. Steps with nothing linked into them start it when you press Run.' });
  return uniq;
}

/** The steps a Loop repeats: everything after its "Each batch" output. */
export function loopBody(flow: Pick<Flow, 'edges'>, loopId: string): Set<string> {
  const body = new Set<string>();
  for (const e of flow.edges) if (e.from === loopId && e.fromPort === 'loop') [e.to, ...downstreamOf(flow, e.to)].forEach((x) => body.add(x));
  body.delete(loopId);
  return body;
}

/** Only the problems that stop a run. */
export const blocking = (problems: Problem[]) => problems.filter((p) => p.level === 'error');

/**
 * Tidy the canvas: each step one column to the right of the furthest step that feeds it; steps in the same column
 * stacked. Returns new positions (ids → x, y); a loop leaves positions as they are.
 */
export function autoLayout(flow: Pick<Flow, 'nodes' | 'edges'>, opts: { x0?: number; y0?: number; dx?: number; dy?: number } = {}): Record<string, { x: number; y: number }> {
  const { x0 = 80, y0 = 160, dx = 280, dy = 150 } = opts;
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    return Object.fromEntries(flow.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  }
  const col = new Map<string, number>();
  for (const id of order) col.set(id, Math.max(0, ...incoming(flow.edges, id).map((p) => (col.get(p) ?? -1) + 1)));
  const rows = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const id of order) {
    const c = col.get(id)!;
    const r = rows.get(c) || 0;
    rows.set(c, r + 1);
    out[id] = { x: x0 + c * dx, y: y0 + r * dy };
  }
  return out;
}
