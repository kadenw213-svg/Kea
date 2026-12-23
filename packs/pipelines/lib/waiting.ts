// Pipelines waiting for the person (Kea P9): every run stopped at a checkpoint (a Checkpoint, a Compare that asks,
// "Do a task: record", an Input or a form), wherever it runs: in an open pipeline's tab or in the background (a
// trigger). Studio, Alerts, Work's to-do box and Home (only while something waits) list them, each with a button that
// jumps to the waiting run. Also what "Tell me" steps said (shown in Studio and Alerts until dismissed), and the
// system notification when a run starts waiting.
import { useMemo } from 'react';
import { create } from 'zustand';
import { useTabs } from '../../../src/core/packs/api/store';
import { usePipelineRuns, type PendingAsk } from './runner';
import { useWaitingStore, type WaitingBrief } from './waitingStore';

export interface WaitingRun extends WaitingBrief {
  ask: PendingAsk;
}

const nameOf = (key: string) => {
  if (key.startsWith('bg:')) return key.slice(3).split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '');
  return useTabs.getState().tabs.find((t) => t.id === key)?.name?.replace(/\.keaflow$/i, '') || 'A pipeline';
};
const kindOf = (a: PendingAsk): WaitingRun['kind'] => (a.approve ? 'approve' : a.compare ? 'compare' : a.teleprompter ? 'record' : a.form ? 'form' : a.text ? 'text' : a.needFiles ? 'files' : 'done');

/** Every run waiting for the person, oldest first. */
export function waitingRuns(runs = usePipelineRuns.getState().runs): WaitingRun[] {
  return Object.entries(runs)
    .filter(([, r]) => r.exec.status === 'needs' && r.ask)
    .map(([key, r]) => ({ key, name: nameOf(key), message: r.ask!.message, kind: kindOf(r.ask!), since: r.exec.startedAt, ask: r.ask! }))
    .sort((a, b) => a.since - b.since);
}

// The brief list the rail, Home, Alerts and Work read (waitingStore.ts), kept current. (After this module and the
// runner have both loaded: they import each other.)
queueMicrotask(() =>
  usePipelineRuns.subscribe((s, p) => {
    if (s.runs === p.runs) return;
    const next = waitingRuns(s.runs).map(({ ask: _a, ...b }) => b);
    const cur = useWaitingStore.getState().runs;
    if (next.length !== cur.length || next.some((x, i) => x.key !== cur[i].key || x.message !== cur[i].message)) useWaitingStore.setState({ runs: next });
  })
);

/** The waiting runs, kept current. */
export function useWaitingRuns(): WaitingRun[] {
  const runs = usePipelineRuns((s) => s.runs);
  const tabs = useTabs((s) => s.tabs);
  return useMemo(() => waitingRuns(runs), [runs, tabs]);
}

/** Jump to a waiting run: its pipeline's tab with the Runs panel open at the question; a background run opens in Studio. */
export function jumpToRun(key: string) {
  if (!key.startsWith('bg:') && useTabs.getState().tabs.some((t) => t.id === key)) {
    useTabs.getState().setActive(key);
    setTimeout(() => window.dispatchEvent(new CustomEvent('kea:pipeline-show-run', { detail: { tabId: key } })), 30);
    return;
  }
  useStudio.setState({ open: key });
  import('../ui/studio/studioNav').then((m) => m.openStudio()).catch(() => {});
}

// ---------- "Tell me" ----------
export interface Told {
  id: string;
  title: string;
  message: string;
  files: string[];
  tabId: string;
  at: number;
}
export const useStudio = create<{ told: Told[]; open: string | null }>(() => ({ told: [], open: null }));
export function addTold(t: Omit<Told, 'id' | 'at'>) {
  useStudio.setState((s) => ({ told: [{ ...t, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now() }, ...s.told].slice(0, 30) }));
}
export const dismissTold = (id: string) => useStudio.setState((s) => ({ told: s.told.filter((t) => t.id !== id) }));
