// Pipelines: the run engine itself (Kea 0.133), pure: no app imports, so the tests run whole pipelines with it.
// runner.ts wraps it for the app (the live run in the editor, the runs history, toasts); runtime.ts gives nodes the
// app's helpers.
//
// What it does, step by step in dependency order (graph.ts topoOrder):
// - Port routing: each link carries only the items of the output it leaves from (If's "true", Route by's rules…) into
//   the input it goes to (Merge's "Input 1"/"Input 2"). A step whose links bring nothing (the branch that wasn't
//   taken) is skipped as "nothing came down this branch" without failing, and the steps after it the same way.
// - "For each item or once with all": a step whose type lets the engine iterate (spec.each.iterate) and is set to "for
//   each" runs once per item, with {{ }} filled in for that item; otherwise it gets every item at once.
// - Loop over items: the steps after its "Each batch" output run once per batch; its "Done" output gives what the last
//   of those steps made, all batches together.
// - Per step: pinned sample output instead of running, a time limit, retries, carry on when it fails, a test run
//   ("dry": AI steps stubbed or real, steps that reach outside Kea not run, files only in a scratch folder).
// - Partial runs ("Run this step"): only the steps asked for run; the others keep what the earlier run gave.
// - Sub-pipelines: ctx.runFlow runs another pipeline with items and returns what its last steps gave.
import type { Execution, Flow, FlowNode, Item, NodeExec, Pin, SubRun } from './types';
import type { ExprContext } from './expr';
import { resolveDeep } from './expr';
import { fieldsOf, portsOf, specOf } from './specs';
import { blocking, inputsOf, loopBody, topoOrder, validate } from './graph';
import { oneAtATime, pool, tagVariant, variantConfig, variantsOf } from './variants';
import type { ApproveAsk, ApproveAnswer } from './approval';
import { addUsage, mergeUsage, runUsage, serviceOf, type UsagePart } from './usage';
import { missingParams } from './params';
import { phoneAware } from './phoneApproval';

/** What the pipeline asks the person for (a checkpoint, or an Input with nothing set). */
export interface AskRequest {
  message: string;
  /** Offer a file picker; `needFiles`: Done waits for at least one. */
  attach?: boolean;
  needFiles?: boolean;
  /** Files offered at first (an Input's own files). */
  files?: string[];
  /** Ask for typed text instead (an Input in text mode). */
  text?: { label: string; value?: string };
  /** Ask for a form's fields instead (Manual start with a form; triggerSpecs.ts parseFormFields). */
  form?: { label: string; kind: string; required: boolean; options?: string[] }[];
  /** Pick one of several versions (a Compare step, nodes/compare.ts): the side-by-side view. */
  compare?: CompareAsk;
  /** Do a task with a teleprompter (nodes/task.ts): the script, and recording straight into a file. */
  teleprompter?: TeleprompterAsk;
  /** Approve or reject what a step is about to send or write (approval.ts): the editable preview card. */
  approve?: ApproveAsk;
}
/** What the Compare view shows: each version (labelled A, B, C… when blind), its items, time and cost. */
export interface CompareAsk {
  blind: boolean;
  options: { label: string; name: string; items: Item[]; ms?: number; cost?: number; error?: string }[];
  /** An AI judge's scores and reasons (when it judged first and the person confirms). */
  judge?: { winner: string; scores: Record<string, { total: number; reason: string }> };
}
export interface TeleprompterAsk {
  script: string;
  camera: boolean;
  mic: boolean;
  /** Scroll speed (words per minute). */
  speed: number;
  /** Where a recording is saved, and its name (no extension). */
  folder: string;
  name: string;
}
export interface AskAnswer {
  files: string[];
  text?: string;
  /** A form's values, by field label. */
  values?: Record<string, any>;
  /** The version picked in a Compare view (its label). */
  pick?: string;
  /** The answer to an approval card: each row approved or rejected, with any edits (approval.ts). */
  approval?: ApproveAnswer;
  /** Who decided, when the card also went to the phone (phoneApproval.ts), and the short reply typed with it. */
  phone?: { by: string; reply?: string; device?: string };
}

export interface RunCtx {
  flow: Flow;
  node: FlowNode;
  /** The node's settings with {{ }} references filled in. */
  config: Record<string, any>;
  /** Everything linked into this node, in link order (for a step run for each item: that one item). */
  items: Item[];
  /** The same items by the input they came into ("in", or Merge's "in1", "in2"…). */
  inputs: Record<string, Item[]>;
  /** For a step run once for each item: which one (from 0). */
  index?: number;
  execId: string;
  trigger: string;
  /** The pipeline's tab. */
  tabId: string;
  /** Where new files go (Pipeline settings, else the pipeline's folder, else Documents; a scratch folder in a test run). */
  folder: string;
  /** This pipeline's own file ('' when unsaved; a sub-pipeline: its own file). Kea 0.167.1: its research reports. */
  file?: string;
  expr: ExprContext;
  /** A test run: send nothing, write only into `folder`, don't wait for the person. */
  dry?: boolean;
  stopped(): boolean;
  /** Called when the run is stopped or the step runs out of time (stop the AI turn, cancel a job). */
  onStop(fn: () => void): void;
  /** What the node is doing now, for the run log. */
  note(text: string): void;
  /** One line of what it did (an AI tool call), for the run log. */
  step(text: string): void;
  /** Pause with "needs you" until the person answers. Rejects if the run is stopped. */
  ask(req: AskRequest): Promise<AskAnswer>;
  /** A tab the run opened (closed afterwards when Settings → Pipelines says so). */
  opened(tabId: string): void;
  /** Wait (ends early with an error when the run is stopped). */
  sleep(ms: number): Promise<void>;
  /** Run another pipeline (a file path) with these items; resolves with what its last steps gave. */
  runFlow(ref: string, items: Item[]): Promise<Item[]>;
  /** Values kept between runs for this step (Remove duplicates "across runs"). */
  memory: { get(key: string): any; set(key: string, value: any): void };
  /** Which version of the step this is (Variants, from 1), when it tries several. */
  variant?: number;
  /**
   * What this step has just spent (dollars at API prices): counts toward its versions' spend cap and the pipeline's
   * daily spending limit. A negative amount gives back part of a reservation (a job that cost less, or failed).
   */
  spend?(dollars: number): void;
  /**
   * Before a paid job: hold `dollars` against the versions' spend cap and the pipeline's daily spending limit. Returns
   * '' (held: settle later with spend(actual - held)) or why not, in plain words (nothing is held then).
   */
  reserve?(dollars: number): string;
  /** What may still be spent under those caps (Infinity when there are none). */
  spendLeft?(): number;
  /** What it used besides money (Kea 0.143, usage.ts): AI tokens, and AI requests or outside calls it counts itself. */
  track?(u: { tokens?: number; ai?: number; api?: number }): void;
  /** Settings that held [[research:…]], as they were before it was filled in (untrusted.ts guardedField). */
  plain?: Record<string, string>;
  /** Fills in [[research:<slug>]] from this pipeline's reports, when the host can read them. */
  research?(text: string): Promise<string>;
}

/** How many pipelines deep "Run a pipeline" may go (a pipeline calling one that calls one…). */
export const MAX_DEPTH = 5;

/** A pipeline's daily spending limit by default (dollars at API prices; Pipeline settings → Advanced; 0: none). */
export const DAILY_SPEND_DEFAULT = 10;

/** An item a step couldn't handle, with why (its "Failed" output). */
export const failedItem = (it: Item, err: any): Item => ({ ...it, json: { ...(it.json || {}), _error: String(err?.message || err || 'It failed.').replace(/^Error: /, '') } });

/** What a step gives: its items, or (a step with several outputs) its items by output. */
export type RunResult = Item[] | { ports: Record<string, Item[]> };
export type RunFn = (ctx: RunCtx) => Promise<RunResult>;

/**
 * How a step behaves in a test run: 'self' (it looks at ctx.dry itself and is safe), or 'skip' (the default for a step
 * that doesn't say: it isn't run, and what comes in is passed on).
 */
export interface RunOpts {
  dry?: 'self' | 'skip';
  /** It spends money (Search, the Web agent, Generate): the pipeline's daily spending limit applies, as to AI steps. */
  paid?: boolean;
}

const runFns = new Map<string, { fn: RunFn; opts: RunOpts }>();
/** Give a node type its run function (nodes/*.ts). */
export function registerRun(type: string, fn: RunFn, opts: RunOpts = {}) {
  runFns.set(type, { fn, opts });
}
export function runOf(type: string) {
  return runFns.get(type) || null;
}
/** A node type with its run function: the declaration from specs.ts plus what it does. */
export interface NodeDef extends NonNullable<ReturnType<typeof specOf>> {
  run: RunFn;
}
export function nodeDef(type: string): NodeDef | null {
  const spec = specOf(type);
  const r = runFns.get(type);
  return spec && r ? { ...spec, run: r.fn } : null;
}

/** Thrown by Stop and error: the run fails at once, with no retry and no "carry on". */
export class StopRunError extends Error {
  fatal = true;
}

/** The parts of a step's context that come from where it runs (the app, or a test). */
export type HostCtx = Pick<RunCtx, 'tabId' | 'folder' | 'ask' | 'opened'> & { onStop(fn: () => void): void };

export interface EngineOptions {
  flow: Flow;
  execId: string;
  trigger: string;
  /** Each step's record to start from (a resumed run keeps its finished steps; a partial run keeps all). */
  nodes?: Record<string, NodeExec>;
  host: HostCtx;
  /** Told about every change to a step's record. */
  onPatch?(id: string, rec: NodeExec): void;
  stopped(): boolean;
  /** Only these steps run (a partial run); the rest keep their records. */
  only?: Set<string>;
  /** A test run. `dryAi`: 'stub' (default) answers AI steps with a placeholder; 'real' runs them. */
  dry?: boolean;
  dryAi?: 'stub' | 'real';
  /** Pinned output by step id (default: the flow's own pins). */
  pins?: Record<string, Pin>;
  /** Items handed to the pipeline (a sub-pipeline's "When used by another pipeline" step). */
  seed?: Item[];
  /**
   * Started by a trigger (electron/core/jobs/pipelineTriggers.cjs): that trigger step gives these items without running, and the
   * pipeline's other trigger steps are skipped (with the steps only they lead to).
   */
  start?: { node: string; items: Item[] };
  /**
   * Read another pipeline for ctx.runFlow (a file path → its pipeline). `from`: the file of the pipeline that calls it,
   * so a name without a folder is found beside the caller (audit 2026-12-09: 3 deep, it was looked for beside the first).
   */
  loadFlow?(ref: string, from?: string): Promise<Flow>;
  /** This pipeline's own file, when it has one (a sub-pipeline: the file it was called by). */
  self?: string;
  /**
   * Prompt audit 2026-12-14 M3: fills in [[research:<slug>]] (a report's digest) and [[research:<slug>#<section>]] in a
   * text setting, from the reports beside `file`. Only the AI step did this; now every step's text settings do.
   */
  research?(text: string, file: string): Promise<string>;
  /** Memory kept between runs, per step (Remove duplicates across runs). */
  memory?(nodeId: string): RunCtx['memory'];
  /** Waiting (tests make it instant). */
  sleep?(ms: number, stopped: () => boolean): Promise<void>;
  now?(): Date;
  /** The pipelines this one was called from (a sub-pipeline can't call itself). */
  stack?: string[];
  /** How deep pipelines may call pipelines (default MAX_DEPTH). */
  maxDepth?: number;
  /**
   * The pipeline's daily spending limit (runner.ts keeps what it spent today): paid steps don't start once it's used
   * up, and paid jobs are held against it. Audit M6: there was no cap across runs (60 trigger runs an hour).
   */
  budget?: { limit: number; left(): number; add(dollars: number): void };
}

export interface EngineResult {
  status: Execution['status'];
  nodes: Record<string, NodeExec>;
  /** Why the run couldn't start at all (a trigger that isn't in the pipeline). */
  error?: string;
}

const clip = (s: any, n = 80) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const titleOf = (flow: Flow, id: string) => flow.nodes.find((n) => n.id === id)?.title || id;

/** Make anything a step returned into proper items (a plain object is one item's json). */
export function toItems(v: any): Item[] {
  const list = Array.isArray(v) ? v : v == null ? [] : [v];
  return list
    .filter((x) => x !== undefined)
    .map((x) => {
      if (x && typeof x === 'object' && !Array.isArray(x) && x.json && typeof x.json === 'object' && !Array.isArray(x.json))
        return { json: x.json, ...(Array.isArray(x.files) ? { files: x.files.filter((f: any) => typeof f === 'string') } : {}), ...(typeof x.text === 'string' ? { text: x.text } : {}) };
      if (x && typeof x === 'object' && !Array.isArray(x)) return { json: x };
      return { json: { value: x } };
    });
}
const isPorts = (r: any): r is { ports: Record<string, Item[]> } => !!r && !Array.isArray(r) && typeof r === 'object' && r.ports && typeof r.ports === 'object';

/** The default wait: in short slices, so a stop ends it at once. */
async function defaultSleep(ms: number, stopped: () => boolean) {
  const end = Date.now() + Math.max(0, ms);
  while (Date.now() < end) {
    if (stopped()) throw new Error('Stopped.');
    await new Promise((r) => setTimeout(r, Math.min(250, end - Date.now())));
  }
}

/** The items each of a step's links brings, by input, and whether it can run yet. */
function gather(flow: Flow, rec: Record<string, NodeExec>, id: string) {
  const byPort: Record<string, Item[]> = {};
  const all: Item[] = [];
  let blocked: string | null = null;
  let carried = false;
  const edges = flow.edges.filter((e) => e.to === id);
  for (const e of edges) {
    const st = rec[e.from];
    const src = flow.nodes.find((n) => n.id === e.from);
    let items: Item[] = [];
    // (A loop that's running hands its current batch to the steps after "Each batch".)
    if (st?.status === 'running' && e.fromPort === 'loop' && st.ports) items = st.ports.loop || [];
    else if (!st || st.status === 'waiting' || st.status === 'running' || st.status === 'needs') blocked ??= e.from;
    else if (st.status === 'failed') {
      if (src?.config?.onError === 'continue') carried = true;
      else blocked ??= e.from;
    } else if (st.status === 'skipped') {
      if (!st.empty) blocked ??= e.from;
    } else if (st.status === 'done') {
      const port = e.fromPort || 'out';
      items = st.ports ? st.ports[port] || [] : port === 'out' ? st.items : [];
    }
    const to = e.toPort || 'in';
    (byPort[to] ||= []).push(...items);
    all.push(...items);
  }
  return { byPort, all, blocked, carried, links: edges.length };
}

/**
 * What a called pipeline gives back: what its "Give back" steps gave when it has any (a branch whose Give back didn't
 * run gives nothing back), else what its last steps (nothing after them) gave, in run order.
 */
export function givenBack(flow: Flow, nodes: Record<string, NodeExec>): Item[] {
  const rets = flow.nodes.filter((n) => n.type === 'flowReturn');
  if (!rets.length) return lastOutputs(flow, nodes);
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  const ids = new Set(rets.map((n) => n.id));
  return order.filter((id) => ids.has(id) && nodes[id]?.status === 'done').flatMap((id) => nodes[id].items);
}

/** What a sub-pipeline gives back: what its last steps (nothing after them) gave, in run order. */
export function lastOutputs(flow: Flow, nodes: Record<string, NodeExec>): Item[] {
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  const hasOut = new Set(flow.edges.map((e) => e.from));
  return order.filter((id) => !hasOut.has(id) && nodes[id]?.status === 'done').flatMap((id) => nodes[id].items);
}

const nameOfPath = (p: string) => String(p).split(/[\\/]/).pop() || String(p);
/**
 * Why files that came in can't be used: they aren't there any more (or ''). Audit 2026-12-09: Save, Convert and the AI
 * step failed with "ENOENT: no such file or directory, stat 'C:\…'" (runtime.ts checkFilesThere).
 */
export function goneText(gone: string[]): string {
  if (!gone.length) return '';
  const one = gone.length === 1;
  return `${one ? `${nameOfPath(gone[0])} isn’t` : `${gone.length} files aren’t`} there any more: ${one ? 'it was' : 'they were'} moved, renamed or deleted after an earlier step gave ${one ? 'it' : 'them'}${one ? '' : ` (${gone.slice(0, 3).map(nameOfPath).join(', ')}${gone.length > 3 ? '…' : ''})`}. Put ${one ? 'it' : 'them'} back, or run the pipeline again from the start.`;
}
/** A "Run a pipeline" reference as a file path: a bare name is beside the pipeline that calls it. */
export function refPath(ref: string, from?: string): string {
  let p = String(ref || '').trim();
  if (!p) return p;
  if (!/^[a-zA-Z]:[\\/]|^[\\/]/.test(p) && from && /[\\/]/.test(from)) p =`${from.replace(/[\\/][^\\/]*$/, '')}${from.includes('\\') ? '\\' : '/'}${p}`;
  return /\.keaflow$/i.test(p) ? p : `${p}.keaflow`;
}

/** Split items into batches of `size`. */
export const batchesOf = <T,>(items: T[], size: number): T[][] => {
  const n = Math.max(1, Math.floor(Number(size) || 1));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
};

/**
 * Why a trigger can't start this pipeline (or ''): its step isn't in this version (audit M1: a trigger from the draft
 * that isn't in the published version), or it isn't a trigger.
 */
export function startProblem(flow: Flow, node: string): string {
  const n = flow.nodes.find((x) => x.id === node);
  if (!n) return 'The trigger that fired isn’t in the version of this pipeline that runs (the published one). Publish the pipeline again, or turn that trigger off.';
  if (specOf(n.type) && specOf(n.type)!.category !== 'trigger') return `“${n.title}” isn’t a trigger step in the version that runs. Publish the pipeline again.`;
  return '';
}

/** Run a pipeline. Never throws for a step's failure: the result says how it ended, and each step's record why. */
export async function executeFlow(o: EngineOptions): Promise<EngineResult> {
  const { flow } = o;
  const order = topoOrder(flow);
  const rec: Record<string, NodeExec> = {};
  for (const n of flow.nodes) rec[n.id] = o.nodes?.[n.id] ? { ...o.nodes[n.id] } : { status: 'waiting', items: [] };
  // A trigger that isn't in this pipeline: nothing runs, and the run fails saying why (it doesn't end "done").
  const bad = o.start ? startProblem(flow, o.start.node) : '';
  if (bad) {
    for (const n of flow.nodes) {
      rec[n.id] = { status: 'skipped', items: [], note: bad };
      o.onPatch?.(n.id, rec[n.id]);
    }
    return { status: 'failed', nodes: rec, error: bad };
  }
  const set = (id: string, p: Partial<NodeExec>) => {
    rec[id] = { ...rec[id], ...p };
    for (const k of Object.keys(p) as (keyof NodeExec)[]) if (p[k] === undefined) delete rec[id][k];
    o.onPatch?.(id, rec[id]);
  };
  const pins = o.pins ?? flow.pins ?? {};
  const sleep = o.sleep || defaultSleep;
  const titles = Object.fromEntries(flow.nodes.map((n) => [n.title, n.id]));
  // (A Loop that's going counts as its current batch, so the steps inside it can use {{ $node["Loop"].json… }} for the
  // item they're on. Audit 2026-12-09: it failed with "“One at a time” hasn’t run before this step. Link it in before
  // this one.", though it was linked right before.)
  const outputs = (): Record<string, Item[]> => Object.fromEntries(Object.entries(rec).flatMap(([k, r]) => (r.status === 'done' ? [[k, r.items]] : r.status === 'running' && r.ports?.loop ? [[k, r.ports.loop]] : [])));
  const inLoop = new Set<string>();
  for (const n of flow.nodes) if (n.type === 'loop') loopBody(flow, n.id).forEach((x) => inLoop.add(x));

  /** One step, once (with its retries and time limit). Returns false when the run must stop. */
  const runStep = async (id: string, got: ReturnType<typeof gather>): Promise<boolean> => {
    const node = flow.nodes.find((n) => n.id === id)!;
    const spec = specOf(node.type);
    const reg = runOf(node.type);
    const items = got.all;
    const startedAt = Date.now();
    // Pinned sample data stands in for the step.
    const pin = pins[id];
    if (pin) {
      set(id, { status: 'done', items: pin.items, ports: pin.ports, pinned: true, inCount: items.length, startedAt, endedAt: Date.now(), note: 'Pinned data (not run)', error: undefined, empty: undefined });
      return true;
    }
    // A test run: AI steps answered with a placeholder (unless the person chose real ones); steps that may send or
    // change things outside Kea aren't run, and what came in is passed on.
    if (o.dry && spec && ((spec.cost === 'ai' && o.dryAi !== 'real') || (spec.cost !== 'ai' && reg?.opts.dry !== 'self'))) {
      const each = spec.each && node.config?.[spec.each.key] === true;
      const what = clip(spec.summary?.(node.config) || spec.title, 90);
      const stub: Item[] =
        spec.category === 'trigger' && !items.length
          ? [{ json: { trigger: node.type, testRun: true } }]
          : spec.cost === 'ai'
          ? (each ? items : [items[0] || { json: {} }]).map((it, i) => ({ json: { ...(it?.json || {}), step: node.title, testRun: true }, ...(it?.files ? { files: it.files } : {}), text: `(Test run: the AI would do “${what}”${each ? ` for item ${i + 1}` : ''}.)` }))
          : items;
      // (A step trying versions gives one placeholder set per version, tagged, so a Compare after it has something to show.)
      const vs = spec.cost === 'ai' ? variantsOf(node.config) : null;
      if (vs) stub.splice(0, stub.length, ...vs.rows.flatMap((r, k) => stub.map((it) => tagVariant({ ...it, text: it.text ? `${it.text} (${r.label})` : it.text }, k + 1, r.label, { ms: 0, cost: 0 }))));
      // (Audit 2026-12-09: an AI step with several outputs (AI: Classify's classes) gave its placeholder on none of them,
      // so a test run skipped every step after it as "nothing came down this branch". Each output gets it now, so every
      // branch is tried.)
      const outs = spec.cost === 'ai' ? portsOf(node.type, node.config).outputs : [];
      const ports = outs.length > 1 ? Object.fromEntries(outs.map((p) => [p.id, stub.map((it) => ({ ...it, json: { ...it.json, testBranch: p.label } }))])) : undefined;
      if (ports) {
        set(id, { status: 'done', items: Object.values(ports).flat(), ports, inCount: items.length, startedAt, endedAt: Date.now(), note: 'Test run: the AI wasn’t asked (placeholder answer, sent down every output so each branch is tried)', error: undefined });
        return true;
      }
      set(id, { status: 'done', items: stub, inCount: items.length, startedAt, endedAt: Date.now(), note:spec.cost === 'ai' ? 'Test run: the AI wasn’t asked (placeholder answer)' : spec.category === 'trigger' ? 'Test run: started with a sample item (pin sample data here to test with real data)' : 'Test run: not run (it may send or change things outside Kea); what came in was passed on', error: undefined });
      return true;
    }
    // A paid step (AI, Search, the Web agent, Generate) doesn't start once the pipeline's daily spending limit is used up.
    if ((spec?.cost === 'ai' || reg?.opts.paid) && o.budget && o.budget.limit > 0 && o.budget.left() <= 1e-9) {
      set(id, { status: 'failed', error: `This pipeline reached its daily spending limit ($${o.budget.limit.toFixed(2)} a day), so “${node.title}” didn’t run. It runs again tomorrow, or raise the limit in Pipeline settings → Advanced.`, startedAt, endedAt: Date.now(), inCount: items.length });
      failed = true;
      return false;
    }
    const tries = Math.max(0, Math.min(5, Number(node.config?.retries) || 0)) + 1;
    const secs = Number(node.config?.timeout) > 0 ? Number(node.config.timeout) : spec?.timeout || 0;
    const iterate = !!spec?.each?.iterate && node.config?.[spec.each.key] === true;
    const vplan = variantsOf(node.config);
    let lastErr = '';
    let fatal = false;
    let result: { items: Item[]; ports?: Record<string, Item[]> } | null = null;
    for (let attempt = 1; attempt <= tries && !o.stopped() && !fatal; attempt++) {
      set(id, { status: 'running', startedAt: Date.now(), endedAt: undefined, error: undefined, note: attempt > 1 ? `Trying again (${attempt} of ${tries})…` : undefined, steps: [], attempts: attempt, items: [], ports: undefined, inCount: items.length, empty: undefined, pinned: undefined, variants: undefined });
      let timedOut = false;
      const stops: (() => void)[] = [];
      const stopped = () => o.stopped() || timedOut;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!reg) throw new Error(`This Kea can’t run “${node.type}” steps. Update Kea, or remove the step.`);
        /** What one version of the step has (Variants): its number, settings, stop switch and spend. */
        interface Version {
          n: number;
          config: Record<string, any>;
          stopped(): boolean;
          onStop(fn: () => void): void;
          spend(d: number): void;
          /** What the versions may still spend together (Infinity with no cap). */
          left(): number;
          ask: RunCtx['ask'];
        }
        const askOnce: RunCtx['ask'] = (req) => (o.dry ? Promise.reject(new Error('A test run doesn’t stop for you. Pin sample data on this step to test past it.')) : o.host.ask(req));
        /**
         * Variants: the step's versions side by side, at most `parallel` at once, under one spend cap. Each version's
         * items are tagged with it; a version that fails (or never starts because of the cap) gives one item saying
         * why, so a Compare after it shows it; only when every version fails does the step fail.
         */
        const runVersions = async (plan: NonNullable<typeof vplan>, whole: (v?: Version) => Promise<RunResult>): Promise<RunResult> => {
          const asks = oneAtATime(askOnce);
          let spent = 0;
          let capHit = false;
          const state = plan.rows.map(() => ({ stopped: false, stops: [] as (() => void)[], spent: 0, status: 'waiting' as 'waiting' | 'running' | 'done' | 'failed' | 'skipped', ms: 0, error: '' }));
          const show = () =>
            set(id, {
              note: `Versions: ${['running', 'waiting', 'done', 'failed'].map((s) => [s, state.filter((x) => x.status === s).length] as const).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(', ')}${spent ? ` · $${spent.toFixed(2)} so far` : ''}`,
              variants: plan.rows.map((r, k) => ({ label: r.label, status: state[k].status, ...(state[k].ms ? { ms: state[k].ms } : {}), ...(state[k].spent ? { cost: Math.round(state[k].spent * 10000) / 10000 } : {}), ...(state[k].error ? { error: state[k].error } : {}) }))
            });
          const stopVersion = (k: number) => {
            state[k].stopped = true;
            for (const f of state[k].stops.splice(0))
              try {
                f();
              } catch {}
          };
          show();
          const results = await pool(
            plan.count,
            plan.parallel,
            async (k) => {
              const t0 = Date.now();
              state[k].status = 'running';
              show();
              try {
                const r = await whole({
                  n: k + 1,
                  config: variantConfig(node.config, plan.rows[k]),
                  stopped: () => stopped() || state[k].stopped,
                  onStop: (fn) => state[k].stops.push(fn),
                  spend: (d) => {
                    if (!d || !Number.isFinite(d)) return;
                    state[k].spent = Math.max(0, state[k].spent + d);
                    spent = Math.max(0, spent + d);
                    if (d > 0 && plan.cap > 0 && spent >= plan.cap - 1e-9 && !capHit) {
                      capHit = true;
                      plan.rows.forEach((_, j) => state[j].status === 'running' && j !== k && stopVersion(j));
                    }
                    show();
                  },
                  left: () => (plan.cap > 0 ? Math.max(0, plan.cap - spent) : Infinity),
                  ask: asks
                });
                state[k].status = 'done';
                return r;
              } catch (e: any) {
                state[k].status = 'failed';
                state[k].error = capHit && state[k].stopped ? `Stopped: the versions reached their spend cap ($${plan.cap.toFixed(2)}).` : String(e?.message || e).replace(/^Error: /, '');
                throw new Error(state[k].error);
              } finally {
                state[k].ms = Date.now() - t0;
                show();
              }
            },
            (k) => {
              if (stopped()) return false;
              if (capHit) {
                state[k].status = 'skipped';
                state[k].error = `Not run: the versions reached their spend cap ($${plan.cap.toFixed(2)}) first.`;
                return false;
              }
              return true;
            }
          );
          show();
          if (stopped()) throw new Error('Stopped.');
          const out: Item[] = [];
          const ports: Record<string, Item[]> = {};
          const failures: Item[] = [];
          let anyPorts = false;
          results.forEach((res, k) => {
            const label = plan.rows[k].label;
            const extra = { ms: state[k].ms, cost: state[k].spent };
            if (res.started && res.ok) {
              if (isPorts(res.value)) {
                anyPorts = true;
                for (const [p, x] of Object.entries(res.value.ports)) (ports[p] ||= []).push(...toItems(x).map((it) => tagVariant(it, k + 1, label, extra)));
              } else out.push(...toItems(res.value).map((it) => tagVariant(it, k + 1, label, extra)));
            } else {
              const why = state[k].error || 'It didn’t run.';
              failures.push(tagVariant({ json: { variantError: why } }, k + 1, label, extra));
            }
          });
          // (A version that failed shows as one item saying why: after the others, on the step's first output.)
          if (anyPorts) (ports[portsOf(node.type, node.config).outputs[0]?.id || 'out'] ||= []).push(...failures);
          else out.push(...failures);
          if (!results.some((r) => r.started && r.ok)) throw new Error(`Every version failed. ${plan.rows.map((r, k) => `${r.label}: ${state[k].error}`).join(' ')}`);
          set(id, { note: undefined });
          return anyPorts ? { ports } : out;
        };
        // What the step spends and uses, kept on its record (usage.ts): money through spend/reserve, tokens through
        // track, and each AI request or outside call it makes (a test run's outside steps send nothing, so they don't count).
        // (Named when it's counted: a step's AI may be found only once it starts, Kea 0.147 "AI · OpenAI".)
        const service = () => serviceOf(node.type, node.config, (flow.settings as any)?.ai);
        const kind: 'ai' | 'api' | '' = spec?.cost === 'ai' ? 'ai' : spec && (spec.cost === 'outside' || reg.opts.paid || spec.category === 'web') && node.config?.provider !== 'local' ? 'api' : '';
        const use = (part: Partial<UsagePart>) => set(id, { usage: addUsage(rec[id].usage, part, service()) });
        const work = (async () => {
          const one = async (its: Item[], byPort: Record<string, Item[]>, index?: number, v?: Version): Promise<RunResult> => {
            const expr: ExprContext = { items: its, outputs: outputs(), titles, now: o.now?.() || new Date(), index };
            const problems: string[] = [];
            const config = { ...(v ? v.config : node.config) };
            for (const f of spec ? fieldsOf(spec) : []) if (f.expressions && config[f.key] !== undefined) config[f.key] = resolveDeep(config[f.key], expr, problems);
            if (problems.length) throw new Error(problems.join(' '));
            // (M3: after the {{ }} values, so a report's own text is never read as a reference; only in the person's
            // settings that hold text. What a setting was before is kept for the steps that mark outside values.)
            const plain: Record<string, string> = {};
            if (o.research)
              for (const f of spec ? fieldsOf(spec) : []) {
                const val = config[f.key];
                if ((f.type !== 'longtext' && !f.expressions) || typeof val !== 'string' || !/\[\[research:/i.test(val)) continue;
                plain[f.key] = val;
                config[f.key] = await o.research(val, o.self || '');
              }
            const ctx: RunCtx = {
              flow,
              node,
              config,
              items: its,
              inputs: byPort,
              index,
              execId: o.execId,
              trigger: o.trigger,
              tabId: o.host.tabId,
              folder: o.host.folder,
              file: o.self || '',
              plain,
              ...(o.research ? { research: (t: string) => o.research!(t, o.self || '') } : {}),
              expr,
              dry: !!o.dry,
              stopped: v ? v.stopped : stopped,
              onStop: (fn) => {
                stops.push(fn);
                o.host.onStop(fn);
                v?.onStop(fn);
              },
              note: (text) => (v ? undefined : set(id, { note: text })),
              step: (text) => set(id, { steps: [...(rec[id].steps || []), v ? `[${vplan!.rows[v.n - 1].label}] ${text}` : text].slice(-200) }),
              // ("Ask me on my phone", 2026-12-11: an approval card also goes to the phone when the step says so.)
              ask: phoneAware(v ? v.ask : askOnce, config, node.title),
              opened: (t) => o.host.opened(t),
              sleep: (ms) => sleep(ms, v ? v.stopped : stopped),
              runFlow: (ref, its2) => runSub(ref, its2, v ? v.stopped : stopped, id),
              // (A test run has its own memory, empty at the start: audit 2026-12-09, "Remove duplicates across runs" in a
              // test run used what the real runs had seen and kept nothing.)
              memory: (!o.dry && o.memory?.(id)) || memoryOf(id),
              ...(v ? { variant: v.n } : {}),
              spend: (d) => {
                v?.spend(d);
                o.budget?.add(d);
                if (d && Number.isFinite(d)) use({ cost: d });
              },
              reserve: (d) => {
                if (!(d > 0)) return '';
                const vLeft = v ? v.left() : Infinity;
                const bLeft = o.budget && o.budget.limit > 0 ? o.budget.left() : Infinity;
                if (d > vLeft + 1e-9) return `This would take the versions past their spend cap ($${(vplan?.cap || 0).toFixed(2)} together), so it wasn’t sent.`;
                if (d > bLeft + 1e-9) return `This would take the pipeline past its daily spending limit ($${o.budget!.limit.toFixed(2)} a day; Pipeline settings → Advanced), so it wasn’t sent.`;
                v?.spend(d);
                o.budget?.add(d);
                use({ cost: d });
                return '';
              },
              spendLeft: () => Math.min(v ? v.left() : Infinity, o.budget && o.budget.limit > 0 ? Math.max(0, o.budget.left()) : Infinity),
              track: (u) => use({ tokens: u?.tokens, ai: u?.ai, api: u?.api })
            };
            if (kind === 'ai' || (kind === 'api' && !o.dry)) use({ [kind]: 1 });
            return reg.fn(ctx);
          };
          /** The step once (for each item, or once with all). */
          const whole = async (v?: Version): Promise<RunResult> => {
            if (!iterate) return one(items, got.byPort, undefined, v);
            // Once for each item: {{ }} filled in for that item; the outputs together.
            const outs: Item[] = [];
            const ports: Record<string, Item[]> = {};
            let anyPorts = false;
            // ("If it still fails → Failed output": an item that fails goes out of "Failed" and the rest carry on.)
            const fails: Item[] | null = node.config?.onError === 'items' ? [] : null;
            // Several items at once (Kea 0.137): a step whose runs share nothing (spec.each.parallel), with "Items at
            // once" above 1. The results are put back in the items' order, so the next steps see the same list.
            const width = spec?.each?.parallel ? Math.max(1, Math.min(8, Math.round(Number(node.config?.parallel ?? 3)) || 1)) : 1;
            if (width > 1 && items.length > 1) {
              const done: (RunResult | { failed: Item } | undefined)[] = new Array(items.length);
              let next = 0;
              let finished = 0;
              let firstErr: any = null;
              const worker = async () => {
                while (!firstErr) {
                  const i = next++;
                  if (i >= items.length) return;
                  if (v ? v.stopped() : stopped()) throw new Error('Stopped.');
                  const port = Object.entries(got.byPort).find(([, list]) => list.includes(items[i]))?.[0] || 'in';
                  try {
                    done[i] = await one([items[i]], { [port]: [items[i]] }, i, v);
                  } catch (err: any) {
                    if (!fails || (v ? v.stopped() : stopped()) || err?.fatal) {
                      firstErr ||= err;
                      return;
                    }
                    done[i] = { failed: failedItem(items[i], err) };
                    set(id, { steps: [...(rec[id].steps || []), `✗ Item ${i + 1}: ${String(err?.message || err).replace(/^Error: /, '')}`].slice(-200) });
                  }
                  finished++;
                  if (!v) set(id, { note: `${finished} of ${items.length} done (${width} at once)…` });
                }
              };
              await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
              if (firstErr) throw firstErr;
              for (const r of done) {
                if (!r) continue;
                if ('failed' in (r as any) && fails) {
                  fails.push((r as any).failed);
                  continue;
                }
                if (isPorts(r as RunResult)) {
                  anyPorts = true;
                  for (const [k, x] of Object.entries((r as any).ports)) (ports[k] ||= []).push(...toItems(x as any));
                } else outs.push(...toItems(r as RunResult));
              }
              if (fails) return { ports: { ...(anyPorts ? ports : { out: outs }), failed: fails } };
              return anyPorts ? { ports } : outs;
            }
            for (let i = 0; i < items.length; i++) {
              if (v ? v.stopped() : stopped()) throw new Error('Stopped.');
              if (items.length > 1 && !v) set(id, { note: `Item ${i + 1} of ${items.length}…` });
              const port = Object.entries(got.byPort).find(([, list]) => list.includes(items[i]))?.[0] || 'in';
              let r: RunResult;
              try {
                r = await one([items[i]], { [port]: [items[i]] }, i, v);
              } catch (err: any) {
                if (!fails || (v ? v.stopped() : stopped()) || err?.fatal) throw err;
                fails.push(failedItem(items[i], err));
                set(id, { steps: [...(rec[id].steps || []), `✗ Item ${i + 1}: ${String(err?.message || err).replace(/^Error: /, '')}`].slice(-200) });
                continue;
              }
              if (isPorts(r)) {
                anyPorts = true;
                for (const [k, x] of Object.entries(r.ports)) (ports[k] ||= []).push(...toItems(x));
              } else outs.push(...toItems(r));
            }
            if (fails) return { ports: { ...(anyPorts ? ports : { out: outs }), failed: fails } };
            return anyPorts ? { ports } : outs;
          };
          if (!vplan) return whole();
          return runVersions(vplan, whole);
        })();
        work.catch(() => {});
        const r = await (secs > 0
          ? Promise.race([
              work,
              new Promise<never>((_, rej) => {
                timer = setTimeout(() => {
                  timedOut = true;
                  for (const f of stops.splice(0))
                    try {
                      f();
                    } catch {}
                  rej(new Error(`It took longer than its time limit (${secs >= 120 ? `${Math.round(secs / 60)} min` : `${secs} s`}), so it was stopped. Raise “Time limit” under Advanced if it needs longer.`));
                }, secs * 1000);
              })
            ])
          : work);
        if (isPorts(r)) {
          const ports = Object.fromEntries(Object.entries(r.ports).map(([k, v]) => [k, toItems(v)]));
          result = { items: Object.values(ports).flat(), ports };
        } else result = { items: toItems(r) };
        break;
      } catch (err: any) {
        lastErr = o.stopped() ? 'Stopped.' : String(err?.message || err).replace(/^Error: /, '');
        if (err?.fatal) fatal = true;
      } finally {
        clearTimeout(timer);
      }
    }
    if (result && !o.stopped()) {
      set(id, { status: 'done', items: result.items, ports: result.ports, note: undefined, endedAt: Date.now() });
      return true;
    }
    // ("If it still fails → Failed output", run once with all items: everything that came in goes out of "Failed".)
    if (!o.stopped() && !fatal && node.config?.onError === 'items' && items.length) {
      const failedItems = items.map((it) => failedItem(it, lastErr));
      set(id, { status: 'done', items: failedItems, ports: { out: [], failed: failedItems }, note: undefined, error: undefined, steps: [...(rec[id].steps || []), `✗ ${lastErr} (${items.length === 1 ? 'the item went' : `all ${items.length} items went`} out of “Failed”)`].slice(-200), endedAt: Date.now() });
      return true;
    }
    set(id, { status: 'failed', error: lastErr || 'Stopped.', note: undefined, endedAt: Date.now() });
    if (o.stopped()) return false;
    if (!fatal && node.config?.onError === 'continue') return true;
    failed = true;
    return false;
  };

  const memories = new Map<string, Map<string, any>>();
  const memoryOf = (id: string): RunCtx['memory'] => {
    if (!memories.has(id)) memories.set(id, new Map());
    const m = memories.get(id)!;
    return { get: (k) => m.get(k), set: (k, v) => void m.set(k, v) };
  };

  /**
   * "Run a pipeline": another pipeline with these items, like calling a function. It gives back what its "Give back"
   * steps gave (or, with none, what its last steps gave). The call is kept on the calling step's record (`calls`,
   * shown nested in the run log), and what it spent is added to the calling step's usage.
   */
  const runSub = async (ref: string, items: Item[], stopped: () => boolean, callerId?: string): Promise<Item[]> => {
    if (!o.loadFlow) throw new Error('Pipelines can’t run other pipelines here.');
    const stack = o.stack || [];
    const max = Math.max(1, Math.floor(Number(o.maxDepth) || MAX_DEPTH));
    if (stack.length >= max) throw new Error(`Pipelines call each other more than ${max} deep here, so Kea stopped. One of them probably calls itself through another pipeline.`);
    // (Known by its full path, so "B", "B.keaflow" and C:\…\B.keaflow are the same pipeline to the loop check.)
    const here = refPath(ref, o.self);
    const key = here.replace(/\//g, '\\').toLowerCase();
    if (stack.includes(key) || (o.self && refPath(o.self).replace(/\//g, '\\').toLowerCase() === key)) throw new Error('This pipeline calls itself (or a pipeline that calls it), which would never end.');
    const sub = await o.loadFlow(ref, o.self);
    const errs = blocking(validate(sub));
    if (errs.length) throw new Error(`“${sub.name}” can’t run: ${errs.map((e) => e.text).join(' ')}`);
    const missing = missingParams(sub, items);
    if (missing) throw new Error(missing);
    const t0 = Date.now();
    const titleIn = (sid: string) => titleOf(sub, sid);
    const r = await executeFlow({
      ...o,
      flow: sub,
      nodes: undefined,
      only: undefined,
      pins: undefined,
      start: undefined,
      seed: items,
      stopped,
      stack: [...stack, key],
      self: here,
      research: o.research,
      // (Its steps' memory between runs is its own: audit 2026-12-09, a called pipeline's "Remove duplicates across
      // runs" shared the caller's memory when their step ids matched (n2 and n2), and dropped every item.)
      memory: o.memory ? (nid: string) => o.memory!(`${key}#${nid}`) : undefined,
      // (What it's doing shows on the calling step while it runs.)
      onPatch: callerId ? (sid, srec) => srec.status === 'running' && rec[callerId]?.status === 'running' && set(callerId, { note: `${sub.name} › ${titleIn(sid)}${srec.note ? `: ${clip(srec.note, 60)}` : '…'}` }) : undefined
    });
    if (callerId && rec[callerId]) {
      let order: string[];
      try {
        order = topoOrder(sub);
      } catch {
        order = sub.nodes.map((n) => n.id);
      }
      const spent = runUsage(r.nodes);
      const bad = Object.entries(r.nodes).find(([, n]) => n.status === 'failed');
      const call: SubRun = {
        file: ref,
        name: sub.name,
        status: r.status === 'running' || r.status === 'needs' ? 'stopped' : r.status,
        ms: Date.now() - t0,
        ...(bad ? { error: `${titleIn(bad[0])}: ${bad[1].error || 'failed'}` } : {}),
        steps: order
          .filter((sid) => r.nodes[sid])
          .map((sid) => {
            const n = r.nodes[sid];
            const sn = sub.nodes.find((x) => x.id === sid)!;
            return { id: sid, title: sn.title, type: sn.type, status: n.status, ...(n.error ? { error: clip(n.error, 300) } : {}), ...(n.note && n.status !== 'done' ? { note: clip(n.note, 160) } : {}), ...(n.inCount !== undefined ? { inCount: n.inCount } : {}), ...(n.status === 'done' ? { outCount: n.items.length } : {}), ...(n.usage?.cost ? { cost: n.usage.cost } : {}), ...(n.calls?.length ? { calls: n.calls.slice(-5) } : {}) };
          }),
        ...(spent.cost || spent.ai || spent.api || spent.tokens ? { usage: spent } : {})
      };
      set(callerId, { calls: [...(rec[callerId].calls || []), call].slice(-20), ...(call.usage ? { usage: mergeUsage(rec[callerId].usage, call.usage) } : {}) });
    }
    if (r.status !== 'done') {
      const bad = Object.entries(r.nodes).find(([, n]) => n.status === 'failed');
      throw new Error(`“${sub.name}” stopped${bad ? `: its step “${titleOf(sub, bad[0])}” failed (${String(bad[1].error || '').replace(/\.+$/, '')})` : ''}.`);
    }
    return givenBack(sub, r.nodes);
  };

  /** A Loop over items: its "Each batch" steps once per batch, then "Done" with what they gave. */
  const runLoop = async (id: string, got: ReturnType<typeof gather>): Promise<boolean> => {
    const node = flow.nodes.find((n) => n.id === id)!;
    const mine = loopBody(flow, id);
    // (A loop inside this one runs its own steps.)
    const nested = new Set<string>();
    for (const x of mine) if (flow.nodes.find((n) => n.id === x)?.type === 'loop') loopBody(flow, x).forEach((y) => nested.add(y));
    const body = order.filter((x) => mine.has(x) && !nested.has(x));
    const batches = batchesOf(got.all, Number(node.config?.batchSize) || 1);
    const startedAt = Date.now();
    const acc: Record<string, Item[]> = Object.fromEntries(body.map((b) => [b, []]));
    const runs: Record<string, number> = {};
    const hasOutInBody = new Set(flow.edges.filter((e) => body.includes(e.from) && body.includes(e.to)).map((e) => e.from));
    const lasts = body.filter((b) => !hasOutInBody.has(b));
    const collected: Item[] = [];
    set(id, { status: 'running', startedAt, inCount: got.all.length, items: [], error: undefined });
    for (let i = 0; i < batches.length; i++) {
      if (o.stopped()) break;
      set(id, { status: 'running', note: `Batch ${i + 1} of ${batches.length}`, ports: { loop: batches[i], done: [] } });
      for (const b of body) {
        rec[b] = { status: 'waiting', items: [] };
        const g = gather(flow, rec, b);
        if (g.blocked) {
          set(b, { status: 'skipped', error: `“${titleOf(flow, g.blocked)}” didn’t finish.` });
          continue;
        }
        if (g.links && !g.all.length && !g.carried) {
          set(b, { status: 'skipped', empty: true, note: 'Nothing came down this branch, so it didn’t run.' });
          continue;
        }
        if (flow.nodes.find((n) => n.id === b)?.type === 'loop') {
          if (!(await runLoop(b, g))) return false;
        } else if (!(await runStep(b, g))) {
          set(id, { status: 'failed', error: `Batch ${i + 1}: “${titleOf(flow, b)}” failed.`, endedAt: Date.now(), note: undefined });
          return false;
        }
        runs[b] = (runs[b] || 0) + 1;
        acc[b].push(...(rec[b].status === 'done' ? rec[b].items : []));
      }
      for (const b of lasts) if (rec[b].status === 'done') collected.push(...rec[b].items);
    }
    if (o.stopped()) return false;
    for (const b of body) set(b, { status: runs[b] ? 'done' : rec[b].status, items: acc[b], note: runs[b] ? `Ran ${runs[b]} time${runs[b] === 1 ? '' : 's'} (once for each batch)` : rec[b].note });
    set(id, { status: 'done', items: collected, ports: { loop: got.all, done: collected }, note: `${batches.length} batch${batches.length === 1 ? '' : 'es'}`, endedAt: Date.now() });
    return true;
  };

  let failed = false;
  for (const id of order) {
    if (o.stopped()) break;
    if (inLoop.has(id)) continue;
    if (o.only && !o.only.has(id)) continue;
    if (!o.only && rec[id]?.status === 'done') continue;
    const node = flow.nodes.find((n) => n.id === id)!;
    const got = gather(flow, rec, id);
    if (o.start && specOf(node.type)?.category === 'trigger') {
      if (id === o.start.node) set(id, { status: 'done', items: o.start.items, inCount: 0, startedAt: Date.now(), endedAt: Date.now(), note: undefined, error: undefined });
      else set(id, { status: 'skipped', empty: true, items: [], note: 'Another trigger started this run.' });
      continue;
    }
    // A sub-pipeline's own start gets the items it was called with.
    if (node.type === 'flowInput' && o.seed && !pins[id]) {
      set(id, { status: 'done', items: o.seed, inCount: o.seed.length, startedAt: Date.now(), endedAt: Date.now(), note: undefined, error: undefined });
      continue;
    }
    if (got.blocked) {
      set(id, { status: 'skipped', error: `“${titleOf(flow, got.blocked)}” didn’t finish.`, note: undefined });
      continue;
    }
    if (got.links && !got.all.length && !got.carried) {
      set(id, { status: 'skipped', empty: true, items: [], ports: undefined, error: undefined, note: 'Nothing came down this branch, so it didn’t run.' });
      continue;
    }
    const ok = node.type === 'loop' && !pins[id] ? await runLoop(id, got) : await runStep(id, got);
    if (!ok) {
      if (!o.stopped()) failed = true;
      break;
    }
  }
  // What didn't get to run.
  for (const n of flow.nodes) {
    const r = rec[n.id];
    if (o.only && !o.only.has(n.id)) continue;
    if (r.status === 'waiting') set(n.id, { status: 'skipped', note: undefined });
    else if (r.status === 'running' || r.status === 'needs') set(n.id, { status: 'failed', error: 'Stopped.', note: undefined });
  }
  return { status: o.stopped() ? 'stopped' : failed ? 'failed' : 'done', nodes: rec };
}

/** Which input each link into a step comes from (for the step's input view). */
export function inputItems(flow: Flow, run: Pick<Execution, 'nodes'>, id: string): Item[] {
  return gather(flow, run.nodes, id).all;
}

/** Steps that must run again for "Run this step": the step, and every step before it with nothing saved to use. */
export function partialSet(flow: Flow, last: Pick<Execution, 'nodes'> | null, target: string, pins: Record<string, Pin> = {}): Set<string> {
  // (A step inside a Loop runs only as part of its Loop: the Loop goes in too, or nothing would run. Audit L6.)
  const loops = flow.nodes.filter((n) => n.type === 'loop').map((n) => ({ id: n.id, body: loopBody(flow, n.id) }));
  const need = new Set<string>();
  const stack: string[] = [];
  const add = (id: string) => {
    if (need.has(id)) return;
    need.add(id);
    stack.push(...inputsOf(flow, id));
    for (const l of loops) if (l.body.has(id)) add(l.id);
  };
  add(target);
  while (stack.length) {
    const id = stack.pop()!;
    if (need.has(id)) continue;
    if (pins[id] || last?.nodes[id]?.status === 'done' || last?.nodes[id]?.empty) continue;
    add(id);
  }
  return need;
}

/** How a port of a step is labelled (the links' item counts, the input view). */
