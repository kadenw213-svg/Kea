// Pipelines waiting for the person, in brief (Kea P9): a tiny store the rail's Studio badge, Home, Alerts and Work's
// to-do box read without loading the pipelines code itself. waiting.ts keeps it current while pipelines run.
import { create } from 'zustand';

export interface WaitingBrief {
  /** The run's key: the pipeline's tab id, or "bg:<path>". */
  key: string;
  name: string;
  message: string;
  kind: 'compare' | 'record' | 'form' | 'files' | 'text' | 'done';
  since: number;
}
export const useWaitingStore = create<{ runs: WaitingBrief[] }>(() => ({ runs: [] }));

/** Jump to a waiting run (its pipeline's tab, with the question in view). */
export const jumpToWaiting = (key: string) => import('./waiting').then((m) => m.jumpToRun(key));
