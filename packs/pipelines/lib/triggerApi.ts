// Pipelines, triggers on this PC (Kea 0.133): the page's side of the trigger service (electron/core/jobs/pipelineTriggers.cjs),
// typed. Kept here rather than in lib/api/ so the pipeline code stays in one place. (Connections, the saved keys and
// sign-ins, are the core's: core/connect/credentials.ts.)
import { api } from '../../../src/core/packs/api/api';
import { publishedOf } from './versions';
import { parseFlow } from './format';
import type { Flow, Item } from './types';

export interface TriggerStatus {
  type: string;
  lastFired: string | null;
  nextRun: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  note: string;
}
export interface PipelineStatus {
  known: boolean;
  active: boolean;
  missing: boolean;
  name: string;
  triggers: Record<string, TriggerStatus>;
  background: boolean;
}
export interface ActivePipeline {
  path: string;
  name: string;
  active: boolean;
  missing: boolean;
  error: string | null;
  triggers: ({ node: string; type: string; title: string } & Partial<TriggerStatus>)[];
}
export interface TriggerLogEntry {
  at: string;
  path?: string;
  name?: string;
  node?: string;
  type?: string;
  /** on, off, fired, done, failed, skipped, paused, error */
  what: string;
  text: string;
}
export interface FireEvent {
  id: string;
  path: string;
  node: string;
  type: string;
  items: Item[];
  at: string;
  /** A run sent from another of the person's PCs (type "remote"): the pipeline as it was sent, and from where. */
  flow?: string;
  from?: string;
}

type Res<T> = { ok: true; value: T } | { ok: false; error: string };

interface TriggerBridge {
  setActive(path: string, on: boolean): Promise<Res<PipelineStatus>>;
  status(path: string): Promise<PipelineStatus>;
  list(): Promise<ActivePipeline[]>;
  log(n?: number): Promise<TriggerLogEntry[]>;
  forget(path: string): Promise<Res<boolean>>;
  sample(path: string, node: string): Promise<Item[] | null>;
  pickGoogle(kind: 'form' | 'sheet'): Promise<Res<{ id: string; name: string; questions?: string[]; tabs?: string[]; warning?: string } | null>>;
  /** Google's consent for the New email trigger: reading Gmail (with `modify`, also changing it). Kea 0.139. */
  mailAccess(modify: boolean): Promise<Res<{ read: boolean; modify: boolean }>>;
  hello(): Promise<boolean>;
  took(id: string): Promise<boolean>;
  needs(id: string, message: string, name: string): Promise<boolean>;
  finished(id: string, r: { status: string; error?: string; files?: string[] }): Promise<boolean>;
  notify(a: { title: string; body: string; path?: string }): Promise<boolean>;
  /** A real run failed: start the "When another pipeline fails" triggers that match (electron/core/jobs/pipelineTriggers.cjs). */
  failed(info: { path: string; name: string; step: string; error: string; trigger: string; triggered: boolean; runId: string }): Promise<number>;
  onFire(cb: (ev: FireEvent) => void): () => void;
  onChanged(cb: () => void): () => void;
  onFocus(cb: (path: string) => void): () => void;
  /** Stop a run (one sent from another PC, stopped there). Older preloads don't have it. */
  onStop?(cb: (id: string) => void): () => void;
}
const noop = async () => null as any;
const missingBridge = new Proxy({}, { get: (_t, k) => (k === 'onFire' || k === 'onChanged' || k === 'onFocus' ? () => () => {} : noop) });
/** The trigger service (an older preload without it gets harmless no-ops). */
export const triggers: TriggerBridge = ((api as any).pipelineTriggers || missingBridge) as TriggerBridge;

/** Unwrap a { ok, value | error } answer: the value, or throw the error's plain words. */
export async function must<T>(p: Promise<Res<T>>): Promise<T> {
  const r = await p;
  if (!r) throw new Error('This Kea can’t do that yet. Update Kea.');
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

/**
 * The version of a pipeline that triggers run (Kea 0.135): the published one (versions.ts, the .keaversions sidecar),
 * so edits stay a draft until Publish. A pipeline never published (one made before drafts existed) runs its saved file,
 * so nothing that already ran stops running.
 */
export async function publishedFlow(path: string): Promise<Flow> {
  const pub = await publishedOf(path).catch(() => null);
  if (pub) return pub;
  const f = await api.readFile(path);
  return parseFlow(f.data, path.split(/[\\/]/).pop()?.replace(/\.keaflow$/i, '') || 'Pipeline');
}

/** "3 min ago", "in 2 h" for trigger times. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const d = Date.parse(iso) - now;
  const a = Math.abs(d);
  const words = a < 45_000 ? 'a moment' : a < 3_600_000 ? `${Math.round(a / 60_000)} min` : a < 86_400_000 ? `${Math.round(a / 3_600_000)} h` : `${Math.round(a / 86_400_000)} days`;
  if (a < 45_000) return d < 0 ? 'just now' : 'in a moment';
  return d < 0 ? `${words} ago` : `in ${words}`;
}
