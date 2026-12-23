// Pipelines: what runs spend (Kea 0.143). Pure, so the tests load it.
// - Each step's record keeps what it spent (engine.ts): dollars at API prices (AI steps, Search, the Web agent,
//   Generate steps on the person's own accounts), AI tokens, AI requests and calls to outside services, by service.
//   A "Run a pipeline" step adds in everything the pipeline it called spent (and so on down), so a run's total is
//   the sum of its own steps.
// - At the end of each run the total goes into a ledger kept on this PC (core/connect/usageLedger.ts): one row per pipeline per
//   day, so the Usage view can show a pipeline, a day, a month or a service without keeping every run.
//
// Which record is which (audit 2026-12-11 M8). Each holds something different; none adds into another:
// - DOLLARS: this ledger. The source is each step's ctx.spend (AI at list price on the person's own key, connection or
//   plan; Kea's AI is 0 here; Generate jobs at the provider's price). The Usage view and spending caps read it.
// - TOKENS: the usage tally in the main process (electron/core/governor/usageTally.cjs, through api.usage.add), one entry per AI call,
//   written by the code that makes the call (judgeTransport.ts, planOnce.ts, ownRoute.ts, assistant.ts…), never twice.
//   The Claude panel's Usage menu and the KeaC usage analysis read it. A step's tokens (ctx.track) are also kept in
//   this ledger's rows, for the pipelines' own Usage view; the two views never add together.
// - A production's own calls (Direct a video, p.usage in nodes/director.ts): written beside it (AI usage.json,
//   Review.md). Each call charges the step from its own row (recordAi), so the production's figures and the step's
//   cost agree, and the row is never added to the ledger or the tally a second time.
import type { Execution, NodeExec } from './types';
import { specOf } from './specs';
import { aiServiceOf } from '../../../src/core/packs/api/brains';

/** One service's part: dollars, AI tokens, AI requests, calls to outside services. */
export interface UsagePart {
  cost: number;
  tokens: number;
  ai: number;
  api: number;
}
export interface Usage extends UsagePart {
  /** The same, by service ("AI", "Search the web", "Generate a picture (OpenAI)"…). */
  by: Record<string, UsagePart>;
}
export const emptyPart = (): UsagePart => ({ cost: 0, tokens: 0, ai: 0, api: 0 });
export const emptyUsage = (): Usage => ({ ...emptyPart(), by: {} });

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const addPart = (a: UsagePart, b: Partial<UsagePart>): UsagePart => ({ cost: round(Math.max(0, a.cost + num(b.cost))), tokens: Math.max(0, a.tokens + Math.round(num(b.tokens))), ai: a.ai + Math.max(0, Math.round(num(b.ai))), api: a.api + Math.max(0, Math.round(num(b.api))) });
export const isEmptyUsage = (u?: Partial<UsagePart> | null) => !u || (!num(u.cost) && !num(u.tokens) && !num(u.ai) && !num(u.api));

/** Add one service's spending to a usage (a new object; `u` may be missing). */
export function addUsage(u: Usage | undefined, part: Partial<UsagePart>, service = 'Other'): Usage {
  const base = u ? { ...u, by: { ...u.by } } : emptyUsage();
  const total = addPart(base, part);
  base.by[service] = addPart(base.by[service] || emptyPart(), part);
  return { ...total, by: base.by };
}
/** Two usages together. */
export function mergeUsage(a: Usage | undefined, b: Usage | undefined): Usage {
  if (!b) return a ? { ...a, by: { ...a.by } } : emptyUsage();
  let out = a ? { ...a, by: { ...a.by } } : emptyUsage();
  const services = Object.entries(b.by || {});
  if (!services.length) return isEmptyUsage(b) ? out : addUsage(out, b, 'Other');
  for (const [s, p] of services) out = addUsage(out, p, s);
  return out;
}
/** What a whole run spent: its steps together (a "Run a pipeline" step already holds what the pipeline it called spent). */
export function runUsage(run: Pick<Execution, 'nodes'> | Record<string, NodeExec>): Usage {
  const r: any = run;
  const nodes: Record<string, NodeExec> = r && r.nodes && typeof r.nodes === 'object' && typeof r.nodes.status !== 'string' ? r.nodes : r;
  let u = emptyUsage();
  for (const n of Object.values(nodes || {})) if (n && n.usage) u = mergeUsage(u, n.usage);
  return u;
}

/** Which service a step's spending is counted under. */
export function serviceOf(type: string, config: Record<string, any> = {}, flowKinds?: Record<string, string>): string {
  const spec = specOf(type);
  if (!spec) return type;
  // (Kea 0.147: by the AI it runs on: "AI" for Kea's AI and Claude, "AI · OpenAI", "AI · your Claude plan"…)
  if (spec.cost === 'ai' || spec.category === 'ai') return aiServiceOf(config?.model ?? (config?.mode === 'judge' || config?.mode === 'judgeConfirm' ? config?.judgeModel : undefined), type, flowKinds);
  const provider = String(config?.provider || '').trim();
  if (spec.spend && provider && provider !== 'local') {
    const label = (spec.fields || []).find((f) => f.key === 'provider')?.options?.find((o) => o.value === provider)?.label;
    return `${spec.title} (${label || provider})`;
  }
  return spec.title;
}

// ---------- The ledger: one row per pipeline per day ----------
export interface LedgerRow extends Usage {
  /** YYYY-MM-DD (this PC's time zone). */
  day: string;
  /** The pipeline's file, lower case ("unsaved" for one never saved). */
  key: string;
  path: string;
  name: string;
  runs: number;
  failed: number;
}
/** Rows older than this many days are dropped. */
export const LEDGER_DAYS = 400;
export const ledgerDay = (t: number | Date) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Add one finished run to the ledger (a new list). Test runs that spent nothing aren't counted. */
export function addToLedger(rows: LedgerRow[], run: { path: string | null; name: string; status: string; at: number; usage: Usage; dry?: boolean }, now = Date.now()): LedgerRow[] {
  if (run.dry && isEmptyUsage(run.usage)) return rows;
  const day = ledgerDay(run.at);
  const key = (run.path || 'unsaved').toLowerCase();
  const cutoff = ledgerDay(now - LEDGER_DAYS * 864e5);
  const out = rows.filter((r) => r.day >= cutoff).map((r) => r);
  const i = out.findIndex((r) => r.day === day && r.key === key);
  const old: LedgerRow = i >= 0 ? out[i] : { ...emptyUsage(), day, key, path: run.path || '', name: run.name, runs: 0, failed: 0 };
  const merged = mergeUsage(old, run.usage);
  const row: LedgerRow = { ...merged, day, key, path: run.path || old.path, name: run.name || old.name, runs: old.runs + 1, failed: old.failed + (run.status === 'failed' ? 1 : 0) };
  if (i >= 0) out[i] = row;
  else out.push(row);
  return out;
}

export interface UsageSummary {
  total: Usage & { runs: number; failed: number };
  byPipeline: (Usage & { key: string; path: string; name: string; runs: number; failed: number })[];
  byDay: (Usage & { day: string; runs: number })[];
  byMonth: (Usage & { month: string; runs: number })[];
  byService: (UsagePart & { service: string })[];
}
/** The ledger between two days (inclusive), optionally for one pipeline: totals, by pipeline, day, month and service. */
export function summarizeLedger(rows: LedgerRow[], o: { from?: string; to?: string; key?: string } = {}): UsageSummary {
  const pick = rows.filter((r) => (!o.from || r.day >= o.from) && (!o.to || r.day <= o.to) && (!o.key || r.key === o.key.toLowerCase()));
  let total = emptyUsage();
  let runs = 0;
  let failed = 0;
  const byP = new Map<string, Usage & { key: string; path: string; name: string; runs: number; failed: number }>();
  const byD = new Map<string, Usage & { day: string; runs: number }>();
  const byM = new Map<string, Usage & { month: string; runs: number }>();
  for (const r of pick) {
    total = mergeUsage(total, r);
    runs += r.runs;
    failed += r.failed;
    const p = byP.get(r.key) || { ...emptyUsage(), key: r.key, path: r.path, name: r.name, runs: 0, failed: 0 };
    byP.set(r.key, { ...mergeUsage(p, r), key: r.key, path: r.path || p.path, name: r.name || p.name, runs: p.runs + r.runs, failed: p.failed + r.failed });
    const d = byD.get(r.day) || { ...emptyUsage(), day: r.day, runs: 0 };
    byD.set(r.day, { ...mergeUsage(d, r), day: r.day, runs: d.runs + r.runs });
    const month = r.day.slice(0, 7);
    const m = byM.get(month) || { ...emptyUsage(), month, runs: 0 };
    byM.set(month, { ...mergeUsage(m, r), month, runs: m.runs + r.runs });
  }
  return {
    total: { ...total, runs, failed },
    byPipeline: [...byP.values()].sort((a, b) => b.cost - a.cost || b.runs - a.runs || a.name.localeCompare(b.name)),
    byDay: [...byD.values()].sort((a, b) => a.day.localeCompare(b.day)),
    byMonth: [...byM.values()].sort((a, b) => a.month.localeCompare(b.month)),
    byService: Object.entries(total.by)
      .map(([service, p]) => ({ service, ...p }))
      .sort((a, b) => b.cost - a.cost || b.ai + b.api - (a.ai + a.api))
  };
}

/** "$0.04", "<$0.01" or "$0.00". */
export const dollars = (d: number) => (d > 0 && d < 0.01 ? '<$0.01' : `$${(d || 0).toFixed(2)}`);
/** A usage in a few words: "$0.04 · 3 AI requests · 12,400 tokens · 2 outside calls" ("Nothing spent" when empty). */
export function usageWords(u: Partial<UsagePart> | undefined | null): string {
  if (!u || isEmptyUsage(u)) return 'Nothing spent';
  const parts: string[] = [];
  if (num(u.cost)) parts.push(dollars(num(u.cost)));
  if (num(u.ai)) parts.push(`${num(u.ai)} AI request${num(u.ai) === 1 ? '' : 's'}`);
  if (num(u.tokens)) parts.push(`${num(u.tokens).toLocaleString('en-US')} tokens`);
  if (num(u.api)) parts.push(`${num(u.api)} outside call${num(u.api) === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

// ---------- Reading them back from a runs file (format.ts cleanExecution) ----------
const cleanPart = (p: any): UsagePart => ({ cost: Math.max(0, num(p?.cost)), tokens: Math.max(0, Math.round(num(p?.tokens))), ai: Math.max(0, Math.round(num(p?.ai))), api: Math.max(0, Math.round(num(p?.api))) });
/** A step's usage as saved, checked (undefined when there's none). */
export function cleanUsage(raw: any): Usage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const by: Record<string, UsagePart> = {};
  if (raw.by && typeof raw.by === 'object') for (const [k, v] of Object.entries<any>(raw.by).slice(0, 40)) by[String(k).slice(0, 80)] = cleanPart(v);
  const u = { ...cleanPart(raw), by };
  return isEmptyUsage(u) ? undefined : u;
}
const STEP_STATUSES = ['waiting', 'running', 'done', 'needs', 'failed', 'skipped'];
const RUN_STATUSES = ['running', 'needs', 'done', 'failed', 'stopped'];
/** A "Run a pipeline" step's calls as saved, checked (at most 20, nested at most 5 deep). */
export function cleanCalls(raw: any, depth = 0): import('./types').SubRun[] | undefined {
  if (!Array.isArray(raw) || depth > 5) return undefined;
  const s = (v: any, n = 300) => String(v ?? '').slice(0, n);
  const out = raw
    .filter((c) => c && typeof c === 'object')
    .slice(-20)
    .map((c: any) => ({
      file: s(c.file, 1000),
      name: s(c.name, 200),
      status: (RUN_STATUSES.includes(c.status) ? c.status : 'stopped') as any,
      ...(typeof c.ms === 'number' ? { ms: c.ms } : {}),
      ...(c.error ? { error: s(c.error) } : {}),
      steps: (Array.isArray(c.steps) ? c.steps : [])
        .filter((x: any) => x && typeof x === 'object')
        .slice(0, 100)
        .map((x: any) => ({
          id: s(x.id, 80),
          title: s(x.title, 200),
          type: s(x.type, 80),
          status: (STEP_STATUSES.includes(x.status) ? x.status : 'skipped') as any,
          ...(x.error ? { error: s(x.error) } : {}),
          ...(x.note ? { note: s(x.note, 160) } : {}),
          ...(typeof x.inCount === 'number' ? { inCount: x.inCount } : {}),
          ...(typeof x.outCount === 'number' ? { outCount: x.outCount } : {}),
          ...(typeof x.cost === 'number' ? { cost: x.cost } : {}),
          ...(Array.isArray(x.calls) ? { calls: cleanCalls(x.calls, depth + 1) } : {})
        })),
      ...(cleanUsage(c.usage) ? { usage: cleanUsage(c.usage) } : {})
    }));
  return out.length ? out : undefined;
}
