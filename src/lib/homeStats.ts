// Home's "At a glance" and "Activity" widgets (Kea 0.137): numbers worked out from the pipelines with triggers on this
// PC (triggers.list) and the trigger log (triggers.log, newest first, at most 300 lines). Pure, so the tests run it.

export interface LogLine {
  at: string;
  path?: string;
  name?: string;
  type?: string;
  what: string;
  text: string;
}
export interface PipeLine {
  path: string;
  name: string;
  active: boolean;
  missing: boolean;
  error: string | null;
  triggers: { lastError?: string | null; nextRun?: string | null }[];
}
export interface Glance {
  /** Pipelines with triggers on, and all with triggers set up on this PC. */
  on: number;
  total: number;
  /** Runs a trigger started since midnight. */
  runsToday: number;
  /** Problems logged since midnight (errors, pauses), plus pipelines failing now. */
  problems: number;
  /** The soonest scheduled run (ms), and which pipeline. */
  next?: { at: number; name: string };
  /** Runs started in each of the last 24 hours, oldest first (the last one is this hour). */
  hourly: number[];
}

const PROBLEM = new Set(['error', 'paused', 'failed']);
const startOfDay = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function glance(list: PipeLine[] | null | undefined, log: LogLine[] | null | undefined, now = Date.now()): Glance {
  const pipes = Array.isArray(list) ? list : [];
  const lines = Array.isArray(log) ? log : [];
  const midnight = startOfDay(now);
  const hourMs = 3_600_000;
  // (Hour buckets line up with the clock: the last bucket is the hour we're in.)
  const thisHour = Math.floor(now / hourMs) * hourMs;
  const hourly = new Array(24).fill(0);
  let runsToday = 0;
  let problemsToday = 0;
  for (const l of lines) {
    const t = Date.parse(l?.at);
    if (!Number.isFinite(t) || t > now + 60_000) continue;
    if (l.what === 'fired') {
      if (t >= midnight) runsToday++;
      const i = 23 - Math.floor((thisHour - Math.floor(t / hourMs) * hourMs) / hourMs);
      if (i >= 0 && i < 24) hourly[i]++;
    } else if (PROBLEM.has(l.what) && t >= midnight) problemsToday++;
  }
  const failingNow = pipes.filter((p) => p.error || p.missing || p.triggers?.some((t) => t?.lastError)).length;
  let next: Glance['next'];
  for (const p of pipes) {
    if (!p.active) continue;
    for (const t of p.triggers || []) {
      const at = t?.nextRun ? Date.parse(t.nextRun) : NaN;
      if (Number.isFinite(at) && at >= now - 60_000 && (!next || at < next.at)) next = { at, name: p.name || nameOf(p.path) };
    }
  }
  return { on: pipes.filter((p) => p.active).length, total: pipes.length, runsToday, problems: Math.max(problemsToday, failingNow), next, hourly };
}

export const nameOf = (p: string) => String(p || '').split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '') || 'Pipeline';

/** How long until a time, short: "in 4 min", "in 2 h", "tomorrow 09:00". */
export function until(at: number, now = Date.now()): string {
  const ms = at - now;
  if (ms < 60_000) return 'now';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  if (h < 12) return `in ${h} h`;
  const d = new Date(at);
  const hm = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return startOfDay(at) === startOfDay(now) ? `today ${hm}` : startOfDay(at) - startOfDay(now) === 86_400_000 ? `tomorrow ${hm}` : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${hm}`;
}

export type ActivityTone = 'ok' | 'bad' | 'warn' | 'info';
export interface ActivityRow {
  at: number;
  /** 14:02, or "Tue 14:02" before today. */
  time: string;
  tone: ActivityTone;
  name: string;
  text: string;
  path?: string;
}
const TONE: Record<string, ActivityTone> = { fired: 'ok', done: 'ok', on: 'info', off: 'info', skipped: 'warn', paused: 'warn', error: 'bad', failed: 'bad' };
/** The log as rows for the Activity widget, newest first. `only`: just runs and problems (no on/off lines). */
export function activityRows(log: LogLine[] | null | undefined, max = 30, only = false, now = Date.now()): ActivityRow[] {
  const midnight = startOfDay(now);
  const out: ActivityRow[] = [];
  for (const l of Array.isArray(log) ? log : []) {
    if (out.length >= max) break;
    const at = Date.parse(l?.at);
    if (!Number.isFinite(at)) continue;
    if (only && (l.what === 'on' || l.what === 'off')) continue;
    const d = new Date(at);
    const hm = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
    out.push({ at, time: at >= midnight ? hm : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${hm}`, tone: TONE[l.what] || 'info', name: l.name || (l.path ? nameOf(l.path) : 'Pipelines'), text: String(l.text || '').slice(0, 240), path: l.path });
  }
  return out;
}
