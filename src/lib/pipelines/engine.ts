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
import type { Execution, Flow, FlowNode, Item, NodeExec, Pin } from './types';
import type { ExprContext } from './expr';
import { resolveDeep } from './expr';
import { fieldsOf, portsOf, specOf } from './specs';
import { blocking, inputsOf, loopBody, topoOrder, validate } from './graph';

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
}
export interface AskAnswer {
  files: string[];
  text?: string;
  /** A form's values, by field label. */
  values?: Record<string, any>;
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
}

/** What a step gives: its items, or (a step with several outputs) its items by output. */
export type RunResult = Item[] | { ports: Record<string, Item[]> };
export type RunFn = (ctx: RunCtx) => Promise<RunResult>;

/**
 * How a step behaves in a test run: 'self' (it looks at ctx.dry itself and is safe), or 'skip' (the default for a step
 * that doesn't say: it isn't run, and what comes in is passed on).
 */
export interface RunOpts {
  dry?: 'self' | 'skip';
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
   * Started by a trigger (electron/pipelineTriggers.cjs): that trigger step gives these items without running, and the
   * pipeline's other trigger steps are skipped (with the steps only they lead to).
   */
  start?: { node: string; items: Item[] };
  /** Read another pipeline for ctx.runFlow (a file path → its pipeline). */
  loadFlow?(ref: string): Promise<Flow>;
  /** Memory kept between runs, per step (Remove duplicates across runs). */
  memory?(nodeId: string): RunCtx['memory'];
  /** Waiting (tests make it instant). */
  sleep?(ms: number, stopped: () => boolean): Promise<void>;
  now?(): Date;
  /** The pipelines this one was called from (a sub-pipeline can't call itself). */
  stack?: string[];
}

export interface EngineResult {
  status: Execution['status'];
  nodes: Record<string, NodeExec>;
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

/** Split items into batches of `size`. */
export const batchesOf = <T,>(items: T[], size: number): T[][] => {
  const n = Math.max(1, Math.floor(Number(size) || 1));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
};

/** Run a pipeline. Never throws for a step's failure: the result says how it ended, and each step's record why. */
export async function executeFlow(o: EngineOptions): Promise<EngineResult> {
  const { flow } = o;
  const order = topoOrder(flow);
  const rec: Record<string, NodeExec> = {};
  for (const n of flow.nodes) rec[n.id] = o.nodes?.[n.id] ? { ...o.nodes[n.id] } : { status: 'waiting', items: [] };
  const set = (id: string, p: Partial<NodeExec>) => {
    rec[id] = { ...rec[id], ...p };
    for (const k of Object.keys(p) as (keyof NodeExec)[]) if (p[k] === undefined) delete rec[id][k];
    o.onPatch?.(id, rec[id]);
  };
  const pins = o.pins ?? flow.pins ?? {};
  const sleep = o.sleep || defaultSleep;
  const titles = Object.fromEntries(flow.nodes.map((n) => [n.title, n.id]));
  const outputs = (): Record<string, Item[]> => Object.fromEntries(Object.entries(rec).filter(([, r]) => r.status === 'done').map(([k, r]) => [k, r.items]));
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
      set(id, { status: 'done', items: stub, inCount: items.length, startedAt, endedAt: Date.now(), note: spec.cost === 'ai' ? 'Test run: the AI wasn’t asked (placeholder answer)' : spec.category === 'trigger' ? 'Test run: started with a sample item (pin sample data here to test with real data)' : 'Test run: not run (it may send or change things outside Kea); what came in was passed on', error: undefined });
      return true;
    }
    const tries = Math.max(0, Math.min(5, Number(node.config?.retries) || 0)) + 1;
    const secs = Number(node.config?.timeout) > 0 ? Number(node.config.timeout) : spec?.timeout || 0;
    const iterate = !!spec?.each?.iterate && node.config?.[spec.each.key] === true;
    let lastErr = '';
    let fatal = false;
    let result: { items: Item[]; ports?: Record<string, Item[]> } | null = null;
    for (let attempt = 1; attempt <= tries && !o.stopped() && !fatal; attempt++) {
      set(id, { status: 'running', startedAt: Date.now(), endedAt: undefined, error: undefined, note: attempt > 1 ? `Trying again (${attempt} of ${tries})…` : undefined, steps: [], attempts: attempt, items: [], ports: undefined, inCount: items.length, empty: undefined, pinned: undefined });
      let timedOut = false;
      const stops: (() => void)[] = [];
      const stopped = () => o.stopped() || timedOut;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!reg) throw new Error(`This Kea can’t run “${node.type}” steps. Update Kea, or remove the step.`);
        const work = (async () => {
          const one = async (its: Item[], byPort: Record<string, Item[]>, index?: number): Promise<RunResult> => {
            const expr: ExprContext = { items: its, outputs: outputs(), titles, now: o.now?.() || new Date(), index };
            const problems: string[] = [];
            const config = { ...node.config };
            for (const f of spec ? fieldsOf(spec) : []) if (f.expressions && config[f.key] !== undefined) config[f.key] = resolveDeep(config[f.key], expr, problems);
            if (problems.length) throw new Error(problems.join(' '));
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
              expr,
              dry: !!o.dry,
              stopped,
              onStop: (fn) => {
                stops.push(fn);
                o.host.onStop(fn);
              },
              note: (text) => set(id, { note: text }),
              step: (text) => set(id, { steps: [...(rec[id].steps || []), text].slice(-200) }),
              ask: (req) => (o.dry ? Promise.reject(new Error('A test run doesn’t stop for you. Pin sample data on this step to test past it.')) : o.host.ask(req)),
              opened: (t) => o.host.opened(t),
              sleep: (ms) => sleep(ms, stopped),
              runFlow: (ref, its2) => runSub(ref, its2, stopped),
              memory: o.memory?.(id) || memoryOf(id)
            };
            return reg.fn(ctx);
          };
          if (!iterate) return one(items, got.byPort);
          // Once for each item: {{ }} filled in for that item; the outputs together.
          const outs: Item[] = [];
          const ports: Record<string, Item[]> = {};
          let anyPorts = false;
          for (let i = 0; i < items.length; i++) {
            if (stopped()) throw new Error('Stopped.');
            if (items.length > 1) set(id, { note: `Item ${i + 1} of ${items.length}…` });
            const port = Object.entries(got.byPort).find(([, list]) => list.includes(items[i]))?.[0] || 'in';
            const r = await one([items[i]], { [port]: [items[i]] }, i);
            if (isPorts(r)) {
              anyPorts = true;
              for (const [k, v] of Object.entries(r.ports)) (ports[k] ||= []).push(...toItems(v));
            } else outs.push(...toItems(r));
          }
          return anyPorts ? { ports } : outs;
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

  const runSub = async (ref: string, items: Item[], stopped: () => boolean): Promise<Item[]> => {
    if (!o.loadFlow) throw new Error('Pipelines can’t run other pipelines here.');
    const stack = o.stack || [];
    if (stack.length >= 5) throw new Error('Pipelines run inside each other more than 5 deep. One of them probably runs itself.');
    const key = String(ref).toLowerCase();
    if (stack.includes(key)) throw new Error('This pipeline runs itself (or a pipeline that runs it), which would never end.');
    const sub = await o.loadFlow(ref);
    const errs = blocking(validate(sub));
    if (errs.length) throw new Error(`“${sub.name}” can’t run: ${errs.map((e) => e.text).join(' ')}`);
    const r = await executeFlow({ ...o, flow: sub, nodes: undefined, only: undefined, pins: undefined, onPatch: undefined, start: undefined, seed: items, stopped, stack: [...stack, key] });
    if (r.status !== 'done') {
      const bad = Object.entries(r.nodes).find(([, n]) => n.status === 'failed');
      throw new Error(`“${sub.name}” stopped${bad ? `: its step “${titleOf(sub, bad[0])}” failed (${bad[1].error})` : ''}.`);
    }
    return lastOutputs(sub, r.nodes);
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
  const need = new Set<string>([target]);
  const stack = [...inputsOf(flow, target)];
  while (stack.length) {
    const id = stack.pop()!;
    if (need.has(id)) continue;
    if (pins[id] || last?.nodes[id]?.status === 'done' || last?.nodes[id]?.empty) continue;
    need.add(id);
    stack.push(...inputsOf(flow, id));
  }
  return need;
}

/** How a port of a step is labelled (the links' item counts, the input view). */
export const portLabel = (node: FlowNode, port: string, side: 'in' | 'out') => (side === 'out' ? portsOf(node.type, node.config).outputs : portsOf(node.type, node.config).inputs).find((p) => p.id === port)?.label || port;
