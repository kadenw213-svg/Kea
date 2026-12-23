// Pipelines, triggers on this PC (Kea 0.133): the page's end of the trigger service. The service in the main process
// (electron/core/jobs/pipelineTriggers.cjs) decides when a trigger fires and sends the event here; this opens the pipeline in a
// background tab (the screen stays as it was), runs the saved file with phase 1's runner, starting from that trigger
// with the event's items, and reports how it ended. Runs of one pipeline go one after another; at most 3 pipelines run
// at once. A run that stops at a checkpoint tells the person with a Windows notification when Kea isn't in front.
// Loaded once at start (App.tsx).
import { useTabs } from '../../../src/core/packs/api/store';
import { publishedFlow, triggers, type FireEvent } from './triggerApi';
import { startProblem } from './engine';
import { parseFlow } from './format';
import type { Execution } from './types';

const MAX_AT_ONCE = 3;
const WORDS: Record<string, string> = { schedule: 'the schedule', folder: 'a new file', gform: 'a Google Form response', gsheet: 'a new sheet row', school: 'a school event', calendar: 'a calendar event', webhook: 'a webhook call', keaform: 'a Kea form answer' };
const queues = new Map<string, FireEvent[]>();
/** The tab each event's run is going in (so a run sent from another PC can be stopped from there). */
const tabsOf = new Map<string, string>();
const running = new Set<string>();
const keyOf = (p: string) => p.toLowerCase();
const nameOf = (p: string) => (p.split(/[\\/]/).pop() || 'Pipeline').replace(/\.keaflow$/i, '');

function enqueue(ev: FireEvent) {
  const k = keyOf(ev.path);
  if (!queues.has(k)) queues.set(k, []);
  if (queues.get(k)!.some((x) => x.id === ev.id)) return;
  queues.get(k)!.push(ev);
  next();
}
function next() {
  for (const [k, q] of queues) {
    if (running.size >= MAX_AT_ONCE) return;
    if (running.has(k) || !q.length) continue;
    const ev = q.shift()!;
    running.add(k);
    runEvent(ev)
      .catch(() => {})
      .finally(() => {
        running.delete(k);
        next();
      });
  }
}

async function runEvent(ev: FireEvent) {
  if (!(await triggers.took(ev.id))) return;
  let exec: Execution | null = null;
  let error = '';
  let opened = false;
  let tabId = '';
  const sent = ev.type === 'remote';
  try {
    const [{ runPipeline, isRunning }, { openQuietly }] = await Promise.all([import('./runner'), import('./runtime')]);
    // (A run sent from another PC runs the pipeline as it was sent there, from its start, like the Run button.)
    const flow = sent ? parseFlow(ev.flow || '', nameOf(ev.path)) : await publishedFlow(ev.path);
    // (Audit M1: a trigger that isn't in the version that runs would skip every step and end "done" having done nothing.)
    const why = sent ? '' : startProblem(flow, ev.node);
    if (why) throw new Error(why);
    ({ tabId, opened } = await openQuietly(ev.path));
    tabsOf.set(ev.id, tabId);
    // (A run the person started by hand finishes first.)
    for (let i = 0; isRunning(tabId) && i < 3600; i++) await new Promise((r) => setTimeout(r, 1000));
    exec = await runPipeline(tabId, flow, sent ? { trigger: `sent from ${ev.from || 'another PC'}` } : { trigger: WORDS[ev.type] || ev.type, start: { node: ev.node, items: ev.items } });
  } catch (e: any) {
    error = String(e?.message || e);
  }
  const status = exec?.status || 'failed';
  if (!error && exec && status !== 'done') error = Object.values(exec.nodes).find((n) => n.status === 'failed')?.error || '';
  // The files the run's steps gave (not the files that started it): the trigger service ignores the ones written during
  // the run, so a pipeline that saves into its own watched folder doesn't start itself again (audit M3).
  const inputs = new Set(ev.items.flatMap((i) => i.files || []).map((f) => f.toLowerCase()));
  const files = exec ? [...new Set(Object.entries(exec.nodes).filter(([id]) => id !== ev.node).flatMap(([, n]) => n.items.flatMap((i) => i.files || [])))].filter((f) => !inputs.has(f.toLowerCase())) : [];
  tabsOf.delete(ev.id);
  await triggers.finished(ev.id, { status, error, files }).catch(() => {});
  // The pipeline's own tab, opened for the run in the background, closes again (a run that failed is in its runs, in
  // Pipelines and in Alerts with "Fix it"; no error screen pops up). With unsaved changes it shows instead.
  if (opened) {
    const t = useTabs.getState().tabs.find((x) => x.id === tabId);
    if (t && t.background) t.dirty ? useTabs.getState().reveal(tabId, false) : useTabs.getState().closeTab(tabId);
    else if (t && status === 'done' && !t.dirty && useTabs.getState().activeId !== tabId) useTabs.getState().closeTab(tabId);
  }
}

let stop: (() => void) | null = null;
/** Start listening for trigger events (once). What it returns stops listening (the Pipelines pack turned off). */
export function startTriggerDispatch(): () => void {
  if (stop) return stop;
  let on = true;
  const offs: ((() => void) | void)[] = [];
  stop = () => {
    on = false;
    for (const off of offs) off?.();
    stop = null;
  };
  offs.push(triggers.onFire(enqueue));
  // Stopped on the PC that sent it: a waiting run leaves the queue; a going one stops like the Stop button.
  offs.push(triggers.onStop?.((id) => {
    for (const q of queues.values()) {
      const i = q.findIndex((x) => x.id === id);
      if (i >= 0) {
        const [ev] = q.splice(i, 1);
        // (Taken first, so the main process knows it and tells the PC that sent it.)
        triggers.took(ev.id).then(() => triggers.finished(ev.id, { status: 'stopped', error: 'Stopped from the PC that sent it.', files: [] })).catch(() => {});
        return;
      }
    }
    const tabId = tabsOf.get(id);
    if (tabId) import('./runner').then(({ stopPipeline }) => stopPipeline(tabId));
  }));
  offs.push(triggers.onFocus(async (p) => {
    const { openPaths } = await import('../../../src/core/packs/api/open');
    await openPaths([p]);
  }));
  // A run waiting for the person: a Windows notification when Kea isn't in front (any run, by hand or by a trigger).
  import('./runner').then(({ usePipelineRuns }) => {
    const told = new Set<string>();
    if (!on) return;
    offs.push(usePipelineRuns.subscribe((s) => {
      for (const [tabId, r] of Object.entries(s.runs)) {
        const k = `${r.exec.id}:${r.ask?.nodeId || ''}`;
        if (r.exec.status !== 'needs' || !r.ask || told.has(k)) continue;
        told.add(k);
        const path = useTabs.getState().tabs.find((t) => t.id === tabId)?.path || '';
        if (!document.hasFocus() || document.hidden) triggers.notify({ title: `${path ? nameOf(path) : 'A pipeline'} needs you`, body: r.ask.message, path }).catch(() => {});
      }
    }));
  });
  // Ready: the service hands over every event waiting (it may have opened this window just for them).
  setTimeout(() => on && triggers.hello().catch(() => {}), 1500);
  return stop;
}

// For Kea's own end-to-end checks (the screenshot harness).
(window as any).__keaTriggers = { triggers, queues, running, openSettings: (s: string) => import('../../../src/core/packs/api/settings').then((m) => m.openSettings(s)) };
