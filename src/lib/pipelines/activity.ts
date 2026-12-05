// Pipelines: the activity log (Kea 0.137). A per-pipeline record of everything it did outside Kea: emails sent (to
// whom, the subject), chat posts and webhook calls (which connection, the answer), HTTP writes (method, host, status).
// Kept beside the pipeline in <name>.keaactivity (one JSON line each, newest last), longer than the runs history, and
// shown in the Runs panel with a CSV export. Never holds a secret: connections are named, never their addresses, and
// HTTP writes keep only the host. Pure, so it's tested directly.

export interface ActivityEntry {
  /** ISO time. */
  at: string;
  /** The run, and whether it was a real run (test runs send nothing and log nothing). */
  run: string;
  step: string;
  /** email, post, webhook, http. */
  kind: 'email' | 'post' | 'webhook' | 'http';
  /** Who or where: email addresses, a connection's name, a host. */
  to: string;
  /** What: the subject, the first words of a post, "POST /orders". */
  what: string;
  /** sent, failed, rejected (the person said no). */
  result: 'sent' | 'failed' | 'rejected';
  /** Why it failed, or the answer's status. */
  detail?: string;
  /** Approved by the person, or sent without asking (approval off for the step). */
  approved?: 'you' | 'not asked';
}

export const ACTIVITY_EXT = 'keaactivity';
export const activityPathOf = (flowPath: string) => `${flowPath.replace(/\.keaflow$/i, '')}.${ACTIVITY_EXT}`;
/** How many entries are kept (the oldest go first). */
export const ACTIVITY_KEEP = 5000;

const clip = (s: any, n = 200) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
/** Anything that looks like a web address loses its path and query (a webhook's secret part never gets written). */
export const hideAddresses = (s: string) => String(s ?? '').replace(/\bhttps?:\/\/([^\s/?#]+)[^\s]*/gi, (_m, host) => `${host}/…`);

function clean(e: any): ActivityEntry | null {
  if (!e || typeof e !== 'object' || typeof e.at !== 'string') return null;
  const kind = ['email', 'post', 'webhook', 'http'].includes(e.kind) ? e.kind : null;
  const result = ['sent', 'failed', 'rejected'].includes(e.result) ? e.result : null;
  if (!kind || !result) return null;
  return {
    at: e.at,
    run: clip(e.run, 40),
    step: clip(e.step, 120),
    kind,
    to: hideAddresses(clip(e.to, 600)),
    what: hideAddresses(clip(e.what)),
    result,
    ...(e.detail ? { detail: hideAddresses(clip(e.detail, 300)) } : {}),
    ...(e.approved === 'you' || e.approved === 'not asked' ? { approved: e.approved } : {})
  };
}

/** Read the log file's text (bad lines are skipped). Oldest first. */
export function parseActivity(text: string): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = clean(JSON.parse(line));
      if (e) out.push(e);
    } catch {}
  }
  return out;
}
/** The log with new entries added, as the file's text (cleaned, capped at `keep`). */
export function appendActivity(text: string, add: ActivityEntry[], keep = ACTIVITY_KEEP): string {
  const all = [...parseActivity(text), ...(add.map(clean).filter(Boolean) as ActivityEntry[])].slice(-keep);
  return all.map((e) => JSON.stringify(e)).join('\n') + (all.length ? '\n' : '');
}

const KIND_WORDS: Record<ActivityEntry['kind'], string> = { email: 'Email', post: 'Post', webhook: 'Webhook call', http: 'Web request' };
const RESULT_WORDS: Record<ActivityEntry['result'], string> = { sent: 'Sent', failed: 'Failed', rejected: 'Not sent (you rejected it)' };
export const activityWords = (e: ActivityEntry) => ({ kind: KIND_WORDS[e.kind], result: RESULT_WORDS[e.result] });

const cell = (v: any) => {
  const s = String(v ?? '');
  // (A cell starting with = + - @ is kept as text in spreadsheets.)
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** The log as CSV (a header row, then one row per entry, oldest first). */
export function activityCsv(list: ActivityEntry[]): string {
  const rows = [['When', 'Step', 'What it did', 'To', 'Subject or details', 'Result', 'Approved', 'Notes', 'Run']];
  for (const e of list) rows.push([e.at, e.step, KIND_WORDS[e.kind], e.to, e.what, RESULT_WORDS[e.result], e.approved === 'you' ? 'By you' : e.approved === 'not asked' ? 'Not asked (approval off)' : '', e.detail || '', e.run]);
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
