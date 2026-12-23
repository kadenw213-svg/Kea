// Pipelines waiting for the person, in brief (Kea P9): a tiny store the rail's Studio badge, Home, Alerts and Work's
// to-do box read without loading the pipelines code itself. waiting.ts keeps it current while pipelines run.
import { create } from 'zustand';

export interface WaitingBrief {
  /** The run's key: the pipeline's tab id, or "bg:<path>". */
  key: string;
  name: string;
  message: string;
  kind: 'compare' | 'record' | 'form' | 'files' | 'text' | 'done' | 'approve';
  since: number;
}
/** A pipeline run that failed and was set to tell the person (failAlert.ts, Kea 0.137), until dismissed. */
export interface FailedBrief {
  id: string;
  title: string;
  message: string;
  at: number;
  /** "Fix it": the pipeline file and the step that failed. */
  fix?: { path: string; stepId: string; step: string; error: string };
}
export const useWaitingStore = create<{ runs: WaitingBrief[]; failed: FailedBrief[] }>(() => ({ runs: [], failed: [] }));

export function addFailed(f: Omit<FailedBrief, 'id' | 'at'>) {
  useWaitingStore.setState((s) => ({ failed: [{ ...f, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now() }, ...s.failed].slice(0, 20) }));
}
export const dismissFailed = (id: string) => useWaitingStore.setState((s) => ({ failed: s.failed.filter((f) => f.id !== id) }));
/** "Fix it": open the pipeline with the AI asked to fix the step that failed. */
export const fixFailed = (f: FailedBrief) => {
  if (f.fix) import('./nodes/bizApp').then((m) => m.fixFailed(f.fix!)).catch(() => {});
  dismissFailed(f.id);
};

/** Jump to a waiting run (its pipeline's tab, with the question in view). */
export const jumpToWaiting = (key: string) => import('./waiting').then((m) => m.jumpToRun(key));
