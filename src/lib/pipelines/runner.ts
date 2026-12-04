// Pipelines: the run engine (Kea 0.131). Runs a pipeline's nodes in dependency order (graph.ts topoOrder), one at a
// time, each with the items of the nodes linked into it, and records the run as an execution: per node its status
// (waiting / running / done / needs you / failed / skipped), items, notes, AI steps and errors. Each node may be retried
// and may carry on when it fails (its Advanced settings). A run can pause for the person ("needs you": a checkpoint, or
// an Input with nothing set) and be stopped at any time (the AI turn stops too). A stopped or failed run can be
// continued: the nodes that finished keep their results and the rest run again.
//
// The editor shows the live run from this store, keeps the last one in the file (lastRun), and the last N go into a
// sidecar beside the pipeline (<name>.kearuns, format.ts).
import { create } from 'zustand';
import { api } from '../api';
import { useTabs, toast, editorRegistry } from '../../store';
import { setting } from '../settings';
import { uid } from '../util';
import { addRun, parseRuns, runsPathOf, serializeRuns } from './format';
import { blocking, inputsOf, topoOrder, validate } from './graph';
import { resolveDeep, type ExprContext } from './expr';
import { fieldsOf, specOf } from './specs';
import { nodeDef, documentsFolder, type AskAnswer, type AskRequest, type RunCtx } from './runtime';
import type { Execution, Flow, Item, NodeExec } from './types';
import './nodes';

/** A question waiting for the person (shown in the run log with Done). */
export interface PendingAsk extends AskRequest {
  nodeId: string;
  answer(a: AskAnswer): void;
}
interface LiveRun {
  exec: Execution;
  ask?: PendingAsk;
}
export const usePipelineRuns = create<{ runs: Record<string, LiveRun> }>(() => ({ runs: {} }));

const live = new Map<string, { stopped: boolean; stops: (() => void)[]; reject?: (e: Error) => void }>();
export const isRunning = (tabId: string) => live.has(tabId);

function setRun(tabId: string, fn: (r: LiveRun) => LiveRun) {
  usePipelineRuns.setState((s) => {
    const cur = s.runs[tabId];
    return cur ? { runs: { ...s.runs, [tabId]: fn(cur) } } : s;
  });
}
const patchNode = (tabId: string, id: string, p: Partial<NodeExec>) =>
  setRun(tabId, (r) => ({ ...r, exec: { ...r.exec, nodes: { ...r.exec.nodes, [id]: { ...r.exec.nodes[id], ...p } } } }));
const execOf = (tabId: string) => usePipelineRuns.getState().runs[tabId]?.exec;

/** Where a pipeline's steps put new files: its own setting, else its folder, else Documents. */
export async function workFolder(tabId: string, flow: Flow): Promise<string> {
  if (flow.settings?.folder) return flow.settings.folder;
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (t?.path) return t.path.replace(/[\\/][^\\/]*$/, '');
  if (t?.folder) return t.folder;
  return documentsFolder();
}

/** Keep a finished (or paused) run in the history beside the pipeline. */
async function remember(tabId: string, exec: Execution) {
  const path = useTabs.getState().tabs.find((t) => t.id === tabId)?.path;
  if (!path || !/\.keaflow$/i.test(path)) return;
  const file = runsPathOf(path);
  const keep = Math.max(1, Number(setting('pipelines.keepRuns')) || 20);
  const old = (await api.fileExists(file).catch(() => false)) ? parseRuns(new TextDecoder().decode((await api.readFile(file)).data)) : [];
  await api.writeFile(file, new TextEncoder().encode(serializeRuns(addRun(old, exec, keep), keep))).catch(() => {});
}
/** The runs kept beside a pipeline file, newest first. */
export async function runHistory(path: string | null): Promise<Execution[]> {
  if (!path) return [];
  const file = runsPathOf(path);
  if (!(await api.fileExists(file).catch(() => false))) return [];
  return parseRuns(new TextDecoder().decode((await api.readFile(file).catch(() => ({ data: new Uint8Array() }))).data));
}

export interface RunOptions {
  /** What started it ("manual", "ai"). */
  trigger?: string;
  /** Continue this earlier run: its finished nodes keep their results. */
  resume?: Execution | null;
  /** Called with each change to the run (the editor keeps it as lastRun). */
  onChange?(exec: Execution): void;
  /**
   * Started by a trigger (Kea 0.133, electron/pipelineTriggers.cjs): that trigger step gives these items without
   * running, and the pipeline's other trigger steps are skipped (with the steps only they lead to).
   */
  start?: { node: string; items: Item[] };
}

/**
 * Run a pipeline in its tab. Resolves with the finished execution. Throws (in plain words) when it can't start: a loop,
 * a missing setting, or a run already going.
 */
export async function runPipeline(tabId: string, flow: Flow, opts: RunOptions = {}): Promise<Execution> {
  if (live.has(tabId)) throw new Error('This pipeline is already running.');
  const errors = blocking(validate(flow));
  if (errors.length) throw new Error(errors.map((e) => e.text).join(' '));
  const order = topoOrder(flow);
  const state = { stopped: false, stops: [] as (() => void)[] } as { stopped: boolean; stops: (() => void)[]; reject?: (e: Error) => void };
  live.set(tabId, state);
  const prev = opts.resume;
  const exec: Execution = {
    id: uid(),
    trigger: opts.trigger || 'manual',
    status: 'running',
    startedAt: Date.now(),
    nodes: Object.fromEntries(flow.nodes.map((n) => [n.id, prev?.nodes[n.id]?.status === 'done' ? { ...prev.nodes[n.id], note: 'Kept from the earlier run' } : { status: 'waiting' as const, items: [] }]))
  };
  usePipelineRuns.setState((s) => ({ runs: { ...s.runs, [tabId]: { exec } } }));
  const off = usePipelineRuns.subscribe((s, p) => {
    const e = s.runs[tabId]?.exec;
    if (e && e !== p.runs[tabId]?.exec) opts.onChange?.(e);
  });
  opts.onChange?.(exec);
  const folder = await workFolder(tabId, flow);
  const openedTabs = new Set<string>();
  const outputs: Record<string, Item[]> = {};
  for (const [id, n] of Object.entries(exec.nodes)) if (n.status === 'done') outputs[id] = n.items;
  const titles = Object.fromEntries(flow.nodes.map((n) => [n.title, n.id]));
  let failed = false;
  try {
    for (const id of order) {
      if (state.stopped) break;
      const node = flow.nodes.find((n) => n.id === id)!;
      if (execOf(tabId)?.nodes[id]?.status === 'done') continue;
      const def = nodeDef(node.type);
      const spec = specOf(node.type);
      if (opts.start && spec?.category === 'trigger') {
        if (id === opts.start.node) {
          outputs[id] = opts.start.items;
          patchNode(tabId, id, { status: 'done', items: opts.start.items, startedAt: Date.now(), endedAt: Date.now() });
        } else patchNode(tabId, id, { status: 'skipped', error: 'Another trigger started this run.' });
        continue;
      }
      // A step runs only when every step linked into it finished (or failed but is set to carry on).
      const srcs = inputsOf(flow, id);
      const blocked = srcs.find((s) => {
        const st = execOf(tabId)?.nodes[s];
        const carryOn = flow.nodes.find((n) => n.id === s)?.config?.onError === 'continue';
        return !st || st.status === 'skipped' || (st.status === 'failed' && !carryOn) || st.status === 'waiting';
      });
      if (blocked) {
        patchNode(tabId, id, { status: 'skipped', error: `“${flow.nodes.find((n) => n.id === blocked)?.title}” didn’t finish.` });
        continue;
      }
      const items = srcs.flatMap((s) => outputs[s] || []);
      const expr: ExprContext = { items, outputs, titles, now: new Date() };
      // {{ }} references in the settings that allow them.
      const problems: string[] = [];
      const config = { ...node.config };
      for (const f of spec ? fieldsOf(spec) : []) if (f.expressions && config[f.key] !== undefined) config[f.key] = resolveDeep(config[f.key], expr, problems);
      const tries = Math.max(0, Math.min(5, Number(node.config.retries) || 0)) + 1;
      let lastErr = '';
      let result: Item[] | null = null;
      for (let attempt = 1; attempt <= tries && !state.stopped; attempt++) {
        patchNode(tabId, id, { status: 'running', startedAt: Date.now(), endedAt: undefined, error: undefined, note: attempt > 1 ? `Trying again (${attempt} of ${tries})…` : undefined, steps: [], attempts: attempt, items: [] });
        setRun(tabId, (r) => ({ ...r, exec: { ...r.exec, status: 'running' } }));
        try {
          if (!def) throw new Error(`This Kea can’t run “${node.type}” steps. Update Kea, or remove the step.`);
          if (problems.length) throw new Error(problems.join(' '));
          const ctx: RunCtx = {
            flow,
            node,
            config,
            items,
            execId: exec.id,
            trigger: exec.trigger,
            tabId,
            folder,
            expr,
            stopped: () => state.stopped,
            onStop: (fn) => state.stops.push(fn),
            note: (text) => patchNode(tabId, id, { note: text }),
            step: (text) => patchNode(tabId, id, { steps: [...(execOf(tabId)?.nodes[id]?.steps || []), text].slice(-200) }),
            opened: (t) => openedTabs.add(t),
            ask: (req) => askPerson(tabId, id, req, state)
          };
          result = await def.run(ctx);
          break;
        } catch (err: any) {
          lastErr = state.stopped ? 'Stopped.' : String(err?.message || err).replace(/^Error: /, '');
        }
      }
      if (result && !state.stopped) {
        outputs[id] = result;
        patchNode(tabId, id, { status: 'done', items: result, note: undefined, endedAt: Date.now() });
        continue;
      }
      patchNode(tabId, id, { status: 'failed', error: lastErr || 'Stopped.', note: undefined, endedAt: Date.now() });
      if (state.stopped) break;
      if (node.config.onError === 'continue') {
        outputs[id] = [];
        continue;
      }
      failed = true;
      break;
    }
  } finally {
    const end = execOf(tabId) || exec;
    const nodes = Object.fromEntries(Object.entries(end.nodes).map(([k, n]) => [k, n.status === 'waiting' || n.status === 'running' || n.status === 'needs' ? { ...n, status: n.status === 'waiting' ? ('skipped' as const) : ('failed' as const), note: undefined, ...(n.status !== 'waiting' ? { error: 'Stopped.' } : {}) } : n]));
    const finalExec: Execution = { ...end, nodes, status: state.stopped ? 'stopped' : failed ? 'failed' : 'done', endedAt: Date.now() };
    setRun(tabId, () => ({ exec: finalExec }));
    off();
    opts.onChange?.(finalExec);
    live.delete(tabId);
    remember(tabId, finalExec).catch(() => {});
    // Files the run opened in the background close again when Settings → Pipelines says so (unsaved ones stay).
    // (A run a trigger started always closes them: nobody is watching, and a schedule would pile up tabs.)
    if (opts.start || setting('pipelines.closeOpened')) for (const t of openedTabs) if (!useTabs.getState().tabs.find((x) => x.id === t)?.dirty) useTabs.getState().closeTab(t);
    const name = useTabs.getState().tabs.find((t) => t.id === tabId)?.name?.replace(/\.keaflow$/i, '') || 'The pipeline';
    if (finalExec.status === 'done') toast(`${name} finished.`, 'success');
    else if (finalExec.status === 'failed') toast(`${name} stopped: a step failed. See the run log.`, 'error');
  }
  return execOf(tabId) || exec;
}

/** Pause the run until the person answers (Done in the run log). */
function askPerson(tabId: string, nodeId: string, req: AskRequest, state: { stopped: boolean; reject?: (e: Error) => void }): Promise<AskAnswer> {
  return new Promise<AskAnswer>((resolve, reject) => {
    state.reject = reject;
    const answer = (a: AskAnswer) => {
      state.reject = undefined;
      setRun(tabId, (r) => ({ exec: { ...r.exec, status: 'running', nodes: { ...r.exec.nodes, [nodeId]: { ...r.exec.nodes[nodeId], status: 'running', note: undefined } } } }));
      resolve(a);
    };
    setRun(tabId, (r) => ({ ask: { ...req, nodeId, answer }, exec: { ...r.exec, status: 'needs', nodes: { ...r.exec.nodes, [nodeId]: { ...r.exec.nodes[nodeId], status: 'needs', note: req.message } } } }));
    const e = execOf(tabId);
    if (e) remember(tabId, e).catch(() => {});
    if (setting('pipelines.notify') !== false) {
      const name = useTabs.getState().tabs.find((t) => t.id === tabId)?.name?.replace(/\.keaflow$/i, '') || 'A pipeline';
      toast(`${name} needs you: ${req.message}`);
    }
  });
}

/** Stop a pipeline's run (and the AI turn or job it's on). */
export function stopPipeline(tabId: string) {
  const s = live.get(tabId);
  if (!s) return;
  s.stopped = true;
  for (const f of s.stops.splice(0)) {
    try {
      f();
    } catch {}
  }
  s.reject?.(new Error('Stopped.'));
  setRun(tabId, (r) => ({ exec: r.exec }));
}

// A pipeline's tab closing stops its run.
useTabs.subscribe((s, p) => {
  if (s.tabs === p.tabs) return;
  for (const id of live.keys()) if (!s.tabs.some((t) => t.id === id)) stopPipeline(id);
});

// For Kea's own end-to-end checks (the screenshot harness).
(window as any).__keaPipelines = { usePipelineRuns, runPipeline, stopPipeline, isRunning, editorRegistry };
