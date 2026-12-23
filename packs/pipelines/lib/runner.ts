// Pipelines: running a pipeline in the app (Kea 0.133). The engine (engine.ts, pure) does the work: dependency order,
// port routing, for-each, loops, pins, time limits, retries, test runs, partial runs and sub-pipelines. This wraps it
// for the app: the live run each editor shows (a zustand store by tab), pausing for the person ("needs you": a
// checkpoint, or an Input with nothing set), Stop (the AI turn stops too), continuing a stopped or failed run, the runs
// history beside the pipeline (<name>.kearuns, format.ts) and the toasts at the end.
import { create } from 'zustand';
import { api } from '../../../src/core/packs/api/api';
import { useTabs, toast, editorRegistry } from '../../../src/core/packs/api/store';
import { setting } from '../../../src/core/packs/api/settings';
import { uid } from '../../../src/core/packs/api/util';
import { parseFlow, parseRuns, runsPathOf } from './format';
import { rememberRun } from './runsFile';
import { blocking, validate } from './graph';
import { executeFlow, partialSet, startProblem, DAILY_SPEND_DEFAULT, type AskAnswer, type AskRequest, type RunCtx } from './engine';
import { documentsFolder } from './runtime';
import { runSandboxed } from '../../../src/core/packs/api/sandbox';
import { failureNotice } from './failAlert';
import { recordRun } from '../../../src/core/packs/api/usageLedger';
import { planProblem, spendProblem } from './planGate';
import { expandResearch } from './plannerTools';
import { aiProvider } from '../../../src/core/packs/api/plus';

/** The run gates (planGate.ts), replaceable only by tests that run AI pipelines against a stand-in AI. */
// (onPlan: the person's own AI, their Claude plan or their own key; never Kea's included AI.)
const gates = { onPlan: () => aiProvider() !== 'kea', needLimit: true };
export function setRunGates(g: Partial<typeof gates>) {
  Object.assign(gates, g);
}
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

/** Pipelines open in an editor, by tab: what's on screen (a sub-pipeline step runs that, even unsaved). */
export const openFlows = new Map<string, () => Flow>();

function setRun(tabId: string, fn: (r: LiveRun) => LiveRun) {
  usePipelineRuns.setState((s) => {
    const cur = s.runs[tabId];
    return cur ? { runs: { ...s.runs, [tabId]: fn(cur) } } : s;
  });
}
const execOf = (tabId: string) => usePipelineRuns.getState().runs[tabId]?.exec;

const pathOf = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || null;
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

/** Where a pipeline's steps put new files: its own setting, else its folder, else Documents. */
export async function workFolder(tabId: string, flow: Flow, path?: string | null): Promise<string> {
  if (flow.settings?.folder) return flow.settings.folder;
  const p = path ?? pathOf(tabId);
  if (p) return dirOf(p);
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (t?.folder) return t.folder;
  return documentsFolder();
}

/** Keep a finished (or paused) run in the history beside the pipeline (saves to one file go one after another). */
function remember(path: string | null, exec: Execution) {
  return rememberRun(path, exec, Math.max(1, Number(setting('pipelines.keepRuns')) || 20));
}
/** The runs kept beside a pipeline file, newest first. */
export async function runHistory(path: string | null): Promise<Execution[]> {
  if (!path) return [];
  const file = runsPathOf(path);
  if (!(await api.fileExists(file).catch(() => false))) return [];
  return parseRuns(new TextDecoder().decode((await api.readFile(file).catch(() => ({ data: new Uint8Array() }))).data));
}

/** Read another pipeline for a "Run a pipeline" step: a full path, or a name beside this pipeline. */
export async function loadFlowFile(ref: string, base: string | null): Promise<Flow> {
  let p = String(ref || '').trim();
  if (!/^[a-zA-Z]:[\\/]|^[\\/]{2}|^\//.test(p) && base) p = `${dirOf(base)}${base.includes('\\') ? '\\' : '/'}${p}`;
  if (!/\.keaflow$/i.test(p)) p += '.keaflow';
  // (An open pipeline runs as it is on screen, even before it's saved.)
  const open = useTabs.getState().tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
  const shown = open && openFlows.get(open.id);
  if (shown) return shown();
  if (!(await api.fileExists(p).catch(() => false))) {
    // (Kea 0.143: moved to another folder of My pipelines, or saved on another PC where the folder has another path:
    // found by its file name there, when only one pipeline has it.)
    const { findInLibrary } = await import('./library');
    const found = await findInLibrary(p.split(/[\\/]/).pop() || '');
    if (!found) throw new Error(`Kea can’t find the pipeline ${p.split(/[\\/]/).pop()}. It may have been moved or renamed: choose it again on the step.`);
    p = found;
    const moved = useTabs.getState().tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
    if (moved && openFlows.get(moved.id)) return openFlows.get(moved.id)!();
  }
  return parseFlow((await api.readFile(p)).data, p.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, ''));
}

/**
 * The pipeline's daily spending limit (Pipeline settings → Advanced) and what it has spent today on this PC, all its runs
 * together (audit M6). Kept by day in localStorage, like the steps' memory.
 */
function budgetFor(path: string | null, flow: Flow): EngineBudget {
  const raw = flow.settings?.dailySpend;
  const limit = raw === undefined || raw === null || (raw as any) === '' ? DAILY_SPEND_DEFAULT : Math.max(0, Number(raw) || 0);
  const day = new Date().toISOString().slice(0, 10);
  const key = `kea.pipelines.spend:${(path || 'unsaved').toLowerCase()}:${day}`;
  const read = () => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  };
  return {
    limit,
    left: () => (limit > 0 ? limit - read() : Infinity),
    add: (d) => {
      try {
        localStorage.setItem(key, String(Math.max(0, read() + d)));
      } catch {}
    }
  };
}
type EngineBudget = NonNullable<Parameters<typeof executeFlow>[0]['budget']>;

/** Values kept between runs for one step (Remove duplicates across runs), on this PC. */
function memoryFor(path: string | null, nodeId: string): RunCtx['memory'] {
  const key = `kea.pipelines.memory:${(path || 'unsaved').toLowerCase()}:${nodeId}`;
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(key) || '{}') || {};
    } catch {
      return {};
    }
  };
  return {
    get: (k) => read()[k],
    set: (k, v) => {
      try {
        localStorage.setItem(key, JSON.stringify({ ...read(), [k]: v }));
      } catch {}
    }
  };
}

export interface RunOptions {
  /** What started it ("manual", "ai", "test"…). */
  trigger?: string;
  /** Continue this earlier run: its finished nodes keep their results. */
  resume?: Execution | null;
  /** "Run this step": run this step (and what it needs that has no saved output), keeping the rest of `resume`. */
  step?: string;
  /** A test run: nothing sent, files only in a scratch folder; AI steps stubbed unless `dryAi` is 'real'. */
  dry?: boolean;
  dryAi?: 'stub' | 'real';
  /** The pipeline's file (default: its tab's). */
  path?: string | null;
  /** Called with each change to the run (the editor keeps it as lastRun). */
  onChange?(exec: Execution): void;
  /** No toast at the end (the AI's test runs). */
  quiet?: boolean;
  /**
   * Started by a trigger (Kea 0.133, electron/core/jobs/pipelineTriggers.cjs): that trigger step gives these items without
   * running, and the pipeline's other trigger steps are skipped (with the steps only they lead to).
   */
  start?: { node: string; items: Item[] };
}

/**
 * Run a pipeline in its tab (or under any key, for a pipeline with no tab). Resolves with the finished execution.
 * Throws (in plain words) when it can't start: a loop, a missing setting, or a run already going.
 */
export async function runPipeline(tabId: string, flow: Flow, opts: RunOptions = {}): Promise<Execution> {
  if (live.has(tabId)) throw new Error('This pipeline is already running.');
  const errors = blocking(validate(flow));
  if (errors.length) throw new Error(errors.map((e) => e.text).join(' '));
  const notStart = opts.start ? startProblem(flow, opts.start.node) : '';
  if (notStart) throw new Error(notStart);
  // (AI steps need the person's own Claude plan: planGate.ts, the owner 2026-12-13. A test run with the AI stubbed is fine.)
  const noPlan = planProblem(flow, gates.onPlan(), { dry: opts.dry, dryAi: opts.dryAi });
  if (noPlan) throw new Error(noPlan);
  const noLimit = gates.needLimit ? spendProblem(flow, { dry: opts.dry }) : '';
  if (noLimit) throw new Error(noLimit);
  const state = { stopped: false, stops: [] as (() => void)[] } as { stopped: boolean; stops: (() => void)[]; reject?: (e: Error) => void };
  live.set(tabId, state);
  const path = opts.path !== undefined ? opts.path : pathOf(tabId);
  const prev = opts.resume;
  const only = opts.step ? partialSet(flow, prev || null, opts.step, flow.pins) : undefined;
  // (A step kept from an earlier run spent nothing in this one: usage.ts counts each run's own spending once.)
  const kept = (was: NodeExec): NodeExec => {
    const { usage: _u, calls: _c, ...rest } = was;
    return rest;
  };
  const start: Record<string, NodeExec> = Object.fromEntries(
    flow.nodes.map((n) => {
      const was = prev?.nodes[n.id];
      if (only) return [n.id, only.has(n.id) ? { status: 'waiting' as const, items: [] } : was ? kept(was) : { status: 'skipped' as const, items: [] }];
      return [n.id, was?.status === 'done' && !opts.dry ? { ...kept(was), note: 'Kept from the earlier run' } : { status: 'waiting' as const, items: [] }];
    })
  );
  const exec: Execution = { id: uid(), trigger: opts.trigger || (opts.dry ? 'test' : 'manual'), status: 'running', startedAt: Date.now(), nodes: start, ...(opts.dry ? { dry: true } : {}), ...(only ? { partial: [...only] } : {}) };
  usePipelineRuns.setState((s) => ({ runs: { ...s.runs, [tabId]: { exec } } }));
  const off = usePipelineRuns.subscribe((s, p) => {
    const e = s.runs[tabId]?.exec;
    if (e && e !== p.runs[tabId]?.exec) opts.onChange?.(e);
  });
  opts.onChange?.(exec);
  const openedTabs = new Set<string>();
  let result: Execution['status'] = 'failed';
  // (Audit 2026-12-09: the run is kept in the history as it goes, each time a step ends, so a run Kea closed in the
  // middle of (a restart for an update, a crash) shows how far it got and can be continued, instead of vanishing with
  // what it had already done. A run read back while it was going shows as stopped: format.ts cleanExecution.)
  let ended = false;
  let checkpoint: ReturnType<typeof setTimeout> | undefined;
  const keepGoing = () => {
    if (ended || opts.dry || !path || checkpoint) return;
    checkpoint = setTimeout(() => {
      checkpoint = undefined;
      const e = execOf(tabId);
      if (!ended && e) remember(path, e).catch(() => {});
    }, 1500);
  };
  try {
    const folder = opts.dry ? (await api.testRunFolder?.().catch(() => '')) || (await workFolder(tabId, flow, path)) : await workFolder(tabId, flow, path);
    const r = await executeFlow({
      flow,
      execId: exec.id,
      trigger: exec.trigger,
      nodes: start,
      only,
      start: opts.start,
      dry: opts.dry,
      dryAi: opts.dryAi,
      stopped: () => state.stopped,
      host: { tabId, folder, ask: (req) => askPerson(tabId, path, req, state), opened: (t) => openedTabs.add(t), onStop: (fn) => state.stops.push(fn) },
      onPatch: (id, rec) => {
        setRun(tabId, (cur) => ({ ...cur, exec: { ...cur.exec, status: cur.exec.status === 'needs' && rec.status === 'running' ? 'running' : cur.exec.status, nodes: { ...cur.exec.nodes, [id]: rec } } }));
        if (rec.status === 'done' || rec.status === 'failed') keepGoing();
      },
      loadFlow: (ref, from) => loadFlowFile(ref, from || path),
      ...(path ? { self: path } : {}),
      // (M3: [[research:<slug>]] in any step's text settings, from the reports beside the pipeline.)
      research: (text, file) => expandResearch(text, file),
      memory: (id) => memoryFor(path, id),
      // (A test run with the AI stubbed spends nothing; one with the real AI counts.)
      ...(opts.dry && opts.dryAi !== 'real' ? {} : { budget: budgetFor(path, flow) })
    });
    result = r.status;
    setRun(tabId, (cur) => ({ exec: { ...cur.exec, nodes: { ...cur.exec.nodes, ...r.nodes } } }));
  } catch (err: any) {
    toast(String(err?.message || err), 'error');
  } finally {
    ended = true;
    clearTimeout(checkpoint);
    const end = execOf(tabId) || exec;
    const finalExec: Execution = { ...end, status: state.stopped ? 'stopped' : result, endedAt: Date.now() };
    setRun(tabId, () => ({ exec: finalExec }));
    off();
    opts.onChange?.(finalExec);
    live.delete(tabId);
    // (Awaited, below: the Runs list re-reads the history as soon as the run ends, and read before this write it showed
    // the mid-run checkpoint as "Stopped" (video test 2026-12-20).)
    const saved = remember(path, finalExec).catch(() => {});
    // What it spent goes into the usage ledger on this PC (core/connect/usageLedger.ts; the Usage view).
    recordRun(path, flow.name || '', finalExec);
    // "When this pipeline fails, tell me" (failAlert.ts, nodes/bizApp.ts).
    if (finalExec.status === 'failed' && !opts.dry) import('./nodes/bizApp').then((m) => m.onRunEnded({ tabId, path, flow, exec: finalExec, triggered: !!opts.start })).catch(() => {});
    // "When another pipeline fails" triggers in other pipelines (integSpecs.ts, electron/core/jobs/pipelineTriggers.cjs).
    if (finalExec.status === 'failed' && !opts.dry) import('./nodes/integApp').then((m) => m.reportFailed({ path, flow, exec: finalExec, trigger: opts.trigger, triggered: !!opts.start && opts.trigger !== 'chat' })).catch(() => {});
    // Files the run opened in the background close again when Settings → Pipelines says so (unsaved ones stay).
    // (A run a trigger started always closes them: nobody is watching, and a schedule would pile up tabs.)
    // (Kea 0.137: they were opened in the background, so none is on screen: a saved one closes, one with unsaved
    // changes shows in the tab bar without taking the screen. A file the person opened themselves keeps the old rule.)
    for (const t of openedTabs) {
      const tab = useTabs.getState().tabs.find((x) => x.id === t);
      if (!tab) continue;
      if (tab.background) tab.dirty ? useTabs.getState().reveal(t, false) : useTabs.getState().closeTab(t);
      else if ((opts.start || setting('pipelines.closeOpened')) && !tab.dirty) useTabs.getState().closeTab(t);
    }
    const name = useTabs.getState().tabs.find((t) => t.id === tabId)?.name?.replace(/\.keaflow$/i, '') || flow.name || 'The pipeline';
    if (!opts.quiet) {
      if (finalExec.status === 'done') toast(`${name} ${opts.dry ? 'test run ' : ''}finished.`, 'success');
      // (A failure notice says it with the step and the error instead: failAlert.ts.)
      else if (finalExec.status === 'failed' && !failureNotice(flow, finalExec, !!opts.start)) toast(`${name} stopped: a step failed. See the run log.`, 'error');
    }
    await saved;
  }
  return execOf(tabId) || exec;
}

/** Pause the run until the person answers (Done in the run log). */
function askPerson(tabId: string, path: string | null, req: AskRequest, state: { stopped: boolean; reject?: (e: Error) => void }): Promise<AskAnswer> {
  return new Promise<AskAnswer>((resolve, reject) => {
    state.reject = reject;
    const nodeId = Object.entries(execOf(tabId)?.nodes || {}).find(([, n]) => n.status === 'running')?.[0] || '';
    const answer = (a: AskAnswer) => {
      state.reject = undefined;
      setRun(tabId, (r) => ({ exec: { ...r.exec, status: 'running', nodes: { ...r.exec.nodes, [nodeId]: { ...r.exec.nodes[nodeId], status: 'running', note: undefined } } } }));
      resolve(a);
    };
    setRun(tabId, (r) => ({ ask: { ...req, nodeId, answer }, exec: { ...r.exec, status: 'needs', nodes: { ...r.exec.nodes, [nodeId]: { ...r.exec.nodes[nodeId], status: 'needs', note: req.message } } } }));
    const e = execOf(tabId);
    if (e) remember(path, e).catch(() => {});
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
  for (const id of live.keys()) if (!id.startsWith('bg:') && !s.tabs.some((t) => t.id === id)) stopPipeline(id);
});

/**
 * Run a pipeline file with no tab open (triggers, P4): its published version when it has one, else the file.
 * The live run is kept under "bg:<path>" in usePipelineRuns.
 */
export async function runFile(path: string, opts: Omit<RunOptions, 'path'> & { usePublished?: boolean } = {}): Promise<Execution> {
  const { publishedOf } = await import('./versions');
  const flow = (opts.usePublished !== false && (await publishedOf(path))) || parseFlow((await api.readFile(path)).data, path.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, ''));
  return runPipeline(`bg:${path.toLowerCase()}`, flow, { ...opts, path });
}
// (Audit 2026-12-11 L3: the window.__keaPipelines test hook is gone. Nothing used it, and it let any script in the page
// run pipelines without the editor.)

// ("Ask me on my phone", 2026-12-11: the phone channel, once the app has loaded the runner.)
queueMicrotask(() => import('../../../src/core/packs/api/phoneApprovals').then((m) => m.wirePhoneApprovals()).catch(() => {}));
