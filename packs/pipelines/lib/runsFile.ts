// Pipelines: the runs history beside a pipeline (<name>.kearuns, format.ts), kept by runner.ts. Saves to one file go
// one after another (audit L7: a run in the tab and a trigger run of the same file, or the save when a run pauses for
// the person and the one at its end, each read the file, added their run and wrote it back, so one was lost).
import { api } from '../../../src/core/packs/api/api';
import { addRun, parseRuns, runsPathOf, serializeRuns } from './format';
import type { Execution } from './types';

const queues = new Map<string, Promise<void>>();
/** Run `fn` after every earlier save to the same file has finished. */
function oneAtATime(file: string, fn: () => Promise<void>): Promise<void> {
  const key = file.toLowerCase();
  const next = (queues.get(key) || Promise.resolve()).then(fn, fn);
  const done = next.catch(() => {});
  queues.set(key, done);
  done.then(() => {
    if (queues.get(key) === done) queues.delete(key);
  });
  return next;
}

/** Keep a finished (or paused) run in the history beside the pipeline. */
export function rememberRun(path: string | null, exec: Execution, keep: number): Promise<void> {
  if (!path || !/\.keaflow$/i.test(path)) return Promise.resolve();
  const file = runsPathOf(path);
  return oneAtATime(file, async () => {
    const old = (await api.fileExists(file).catch(() => false)) ? parseRuns(new TextDecoder().decode((await api.readFile(file)).data)) : [];
    await api.writeFile(file, new TextEncoder().encode(serializeRuns(addRun(old, exec, keep), keep))).catch(() => {});
  });
}
