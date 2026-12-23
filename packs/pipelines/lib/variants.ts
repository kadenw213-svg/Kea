// Pipelines: Variants (Kea P8). Any step can "try versions": 2–6 runs of the same step, each with some settings changed
// (the prompt's wording, the model, any field), run side by side up to a limit (3 at once by default) under one spend
// cap for all of them. The engine (engine.ts) runs them; every item a version gives is tagged `variant: n` (from 1)
// with its label, time and cost, so a Compare step (nodes/compare.ts) can put them side by side and keep the winner.
// Pure: no app imports, so the tests drive it directly.
//
// Stored on the step as config.variants:
//   { count: 3, vary: ['prompt'], rows: [{ label: 'Energetic', set: { prompt: '…' } }, …], parallel: 3, cap: 2 }
// A version's empty value keeps the step's own setting.
import type { FlowNode, Item } from './types';
import { brainConn, ownCost } from '../../../src/core/packs/api/brains';

export const VARIANT_MIN = 2;
export const VARIANT_MAX = 6;
/** How many versions run at once, unless the step says otherwise. */
export const DEFAULT_PARALLEL = 3;
/** The spend cap for all versions together (dollars at API prices), unless the step says otherwise. */
export const DEFAULT_CAP = 2;
export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export interface VariantRow {
  label?: string;
  /** The settings this version changes (field key → value). */
  set?: Record<string, any>;
}
export interface VariantsConfig {
  count?: number;
  /** The settings the versions change (the table's columns). */
  vary?: string[];
  rows?: VariantRow[];
  /** At most this many at once (1: one after another). */
  parallel?: number;
  /** Stop starting (and stop) versions once they have spent this much together, in dollars. 0: no cap. */
  cap?: number;
}
export interface VariantPlan {
  count: number;
  vary: string[];
  rows: { label: string; set: Record<string, any> }[];
  parallel: number;
  cap: number;
}

/** What a step's versions are, or null when it runs once (no versions, or fewer than 2). */
export function variantsOf(config: Record<string, any> | undefined | null): VariantPlan | null {
  const v = config?.variants as VariantsConfig | undefined;
  if (!v || typeof v !== 'object') return null;
  const count = Math.floor(Number(v.count) || 0);
  if (count < VARIANT_MIN) return null;
  const n = Math.min(VARIANT_MAX, count);
  const vary = Array.isArray(v.vary) ? v.vary.filter((k) => typeof k === 'string' && k && k !== 'variants') : [];
  const rows = Array.from({ length: n }, (_, i) => {
    const r = Array.isArray(v.rows) ? v.rows[i] : undefined;
    const set: Record<string, any> = {};
    for (const [k, val] of Object.entries(r?.set && typeof r.set === 'object' ? r.set : {})) if (k !== 'variants' && val !== undefined && val !== null && val !== '') set[k] = val;
    return { label: String(r?.label || '').trim() || `Version ${i + 1}`, set };
  });
  const parallel = Math.max(1, Math.min(VARIANT_MAX, Math.floor(Number(v.parallel) || DEFAULT_PARALLEL)));
  const cap = v.cap === undefined || v.cap === null || (v.cap as any) === '' ? DEFAULT_CAP : Math.max(0, Number(v.cap) || 0);
  return { count: n, vary, rows, parallel, cap };
}

/** A version's settings: the step's own, with that version's changes on top (and no versions of its own). */
export function variantConfig(config: Record<string, any>, row: { set: Record<string, any> }): Record<string, any> {
  const out = { ...config, ...row.set };
  delete out.variants;
  return out;
}

/** Tag an item as coming from version n (from 1). */
export function tagVariant(item: Item, n: number, label: string, extra: { ms?: number; cost?: number } = {}): Item {
  return { ...item, json: { ...(item.json || {}), variant: n, variantLabel: label, ...(extra.ms !== undefined ? { variantMs: extra.ms } : {}), ...(extra.cost !== undefined ? { variantCost: Math.round(extra.cost * 10000) / 10000 } : {}) } };
}

/** A new step's versions (the Variants switch): the step's current values in each row, to change. */
export function startVariants(node: Pick<FlowNode, 'config'>, count = 3, vary: string[] = ['prompt']): VariantsConfig {
  const keys = vary.filter((k) => node.config?.[k] !== undefined);
  return {
    count,
    vary: keys,
    rows: Array.from({ length: count }, (_, i) => ({ label: `Version ${i + 1}`, set: Object.fromEntries(keys.map((k) => [k, node.config[k]])) })),
    parallel: DEFAULT_PARALLEL,
    cap: DEFAULT_CAP
  };
}

/** Problems with a step's versions, in plain words (for validate). */
export function variantProblems(config: Record<string, any> | undefined): string[] {
  const v = config?.variants;
  if (!v || typeof v !== 'object') return [];
  const out: string[] = [];
  const count = Number(v.count) || 0;
  if (count > VARIANT_MAX) out.push(`tries ${count} versions; at most ${VARIANT_MAX} are allowed.`);
  if (count >= VARIANT_MIN && Array.isArray(v.rows) && v.rows.length < Math.min(VARIANT_MAX, count)) out.push(`has ${count} versions but only ${v.rows.length} row${v.rows.length === 1 ? '' : 's'} of changes; the others use the step’s own settings.`);
  return out;
}

/**
 * Run `count` jobs, at most `limit` at once, in order of starting. `canStart(i)` is asked before each job starts (a
 * spend cap or a stop says no): a job that doesn't start is reported as { started: false }. Never throws: each job's
 * result or error is in its slot.
 */
export async function pool<T>(count: number, limit: number, job: (i: number) => Promise<T>, canStart: (i: number) => boolean = () => true): Promise<({ started: false } | { started: true; ok: true; value: T } | { started: true; ok: false; error: any })[]> {
  const out: any[] = new Array(count);
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const i = next++;
      if (!canStart(i)) {
        out[i] = { started: false };
        continue;
      }
      try {
        out[i] = { started: true, ok: true, value: await job(i) };
      } catch (error) {
        out[i] = { started: true, ok: false, error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, count)) }, worker));
  return out;
}

/** One at a time: wraps an async function so calls wait for the one before (versions asking the person). */
export function oneAtATime<A extends any[], R>(fn: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  let last: Promise<any> = Promise.resolve();
  return (...a: A) => {
    const p = last.then(() => fn(...a));
    last = p.catch(() => {});
    return p;
  };
}

/** A shuffled order 0…n-1 (blind comparing). `rng` is Math.random unless a test passes its own. */
export function blindOrder(n: number, rng: () => number = Math.random): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Dollars per million tokens (Anthropic's list prices for these families; the same table as electron/core/governor/usageTally.cjs). */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  opus: { input: 4, output: 20, cacheRead: 0.2 },
  sonnet: { input: 2, output: 10, cacheRead: 0.2 },
  haiku: { input: 0.1, output: 0.5, cacheRead: 0.01 },
  fable: { input: 6, output: 30, cacheRead: 0.3 }
};
/** What tokens cost at API prices (dollars). Unknown models count as Opus. */
export function usageCost(model: string | undefined, u: { input?: number; output?: number; cached?: number }): number {
  // (Kea 0.147: one of the person's own models, or one on this PC: its provider's list price, when Kea knows it.)
  if (/^(own|local):/.test(String(model || ''))) return ownCost(model, u, brainConn(String(model)));
  const p = PRICES[Object.keys(PRICES).find((k) => String(model || '').includes(k)) || 'opus'];
  return ((u.input || 0) * p.input + (u.output || 0) * p.output + (u.cached || 0) * p.cacheRead) / 1e6;
}

/** "$0.04" (or "<$0.01"). */
export const money = (d: number | undefined) => (d === undefined || !Number.isFinite(d) ? '' : d > 0 && d < 0.01 ? '<$0.01' : `$${d.toFixed(2)}`);
