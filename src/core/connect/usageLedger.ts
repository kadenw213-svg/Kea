// Pipelines: the usage ledger on this PC (Kea 0.143). Each finished run adds what it spent (usage.ts) to one row per
// pipeline per day, kept in this PC's storage (about a year). The Usage view (packs/pipelines/ui/flow/UsageView.tsx) reads it.
import { create } from 'zustand';
import { addToLedger, runUsage, type LedgerRow } from '../../../packs/pipelines/lib/usage';
import type { Execution } from '../../../packs/pipelines/lib/types';

const KEY = 'kea.pipelines.usage';
function load(): LedgerRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((r) => r && typeof r.day === 'string' && typeof r.key === 'string') : [];
  } catch {
    return [];
  }
}
export const useUsageLedger = create<{ rows: LedgerRow[] }>(() => ({ rows: load() }));

/** Add a finished run (runner.ts calls this for every run, test runs that spent nothing aside). */
export function recordRun(path: string | null, name: string, exec: Execution) {
  try {
    const file = path ? (path.split(/[\\/]/).pop() || path).replace(/\.keaflow$/i, '') : '';
    const rows = addToLedger(load(), { path, name: file || name || 'Unsaved pipeline', status: exec.status, at: exec.startedAt || Date.now(), usage: runUsage(exec), dry: !!exec.dry });
    try {
      localStorage.setItem(KEY, JSON.stringify(rows));
    } catch {}
    useUsageLedger.setState({ rows });
  } catch {}
}

/** Forget all of it (the Usage view's Advanced). */
export function clearLedger() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
  useUsageLedger.setState({ rows: [] });
}
