// Pipelines, Work steps (Kea biz2): read and act on an organization in Kea's Work mode (schedules, availability, the
// time clock, certifications, people, and swap, time-off and missed-punch requests), through the same org calls Work's
// own screens make (packs/work/main/hubOrg.cjs `hubOrg:call`), as the person, with their own permissions.
//
// - "Read from Work": who hasn't sent availability, shifts in a date range, who's clocked in, timecards (read only),
//   certifications expiring soon, people, and open requests. Each answer becomes items.
// - "Do in Work": decide a swap, time-off or missed-punch request, create a draft shift, or remind people to send their
//   availability. Always behind the person's approval: the shared approval card (approval.ts, the same one "Ask me
//   before it sends" shows), one row per change, approved or rejected one by one. For Work changes it can't be
//   turned off.
// - "Work event" (a trigger): polled by the main process (packs/work/main/pipelineKeas.cjs) with a cursor per trigger.
//
// Payroll safety: nothing here reads or writes payroll. Only the routes in READ_ROUTES and WRITE_ROUTES are ever
// called; pay feeds, pay codes, pay runs, rates, and timecard approval or edits are refused by isPayroll() before any
// call is made, and members' pay rates and birthdates are dropped from answers. Pure: tests load it directly.
import { registerSpec, CATEGORIES } from './specs';
import { AUTO_TRIGGERS } from './triggerSpecs';
import { askApproval, type ApproveRow } from './approval';
import type { FieldSpec, Item, NodeSpec } from './types';
import type { RunCtx } from './engine';

if (!CATEGORIES.some((c) => c.id === 'work')) CATEGORIES.push({ id: 'work', label: 'Work', color: '#f6c26b' });

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- Which calls may be made ----------
/** Org routes a pipeline may read (GET). `:id` is the organization; the rest are exact. */
const READ_ROUTES = [
  /^\/v1\/orgs(\?|$)/,
  /^\/v1\/orgs\/[\w-]+\/forms(\?|$)/,
  /^\/v1\/orgs\/[\w-]+\/forms\/[\w-]+\/people$/,
  /^\/v1\/orgs\/[\w-]+\/schedule\?/,
  /^\/v1\/orgs\/[\w-]+\/my-shifts\?/,
  /^\/v1\/orgs\/[\w-]+\/schedules$/,
  /^\/v1\/orgs\/[\w-]+\/clock\/today$/,
  /^\/v1\/orgs\/[\w-]+\/clock\/alerts$/,
  /^\/v1\/orgs\/[\w-]+\/timecards\/period(\?|$)/,
  /^\/v1\/orgs\/[\w-]+\/certs$/,
  /^\/v1\/orgs\/[\w-]+\/members$/,
  /^\/v1\/orgs\/[\w-]+\/structure$/,
  /^\/v1\/orgs\/[\w-]+\/swaps$/,
  /^\/v1\/orgs\/[\w-]+\/time-off\?status=pending$/,
  /^\/v1\/orgs\/[\w-]+\/punch-requests\?status=pending$/
];
/** Org routes a pipeline may change (POST), only after the person approved. */
const WRITE_ROUTES = [
  /^\/v1\/orgs\/[\w-]+\/swaps\/[\w-]+\/decide$/,
  /^\/v1\/orgs\/[\w-]+\/time-off\/[\w-]+\/decide$/,
  /^\/v1\/orgs\/[\w-]+\/punch-requests\/[\w-]+\/decide$/,
  /^\/v1\/orgs\/[\w-]+\/shifts$/,
  /^\/v1\/orgs\/[\w-]+\/forms\/[\w-]+\/nudge$/
];
/** Anything to do with pay: never called from a pipeline, read or write. */
export const isPayroll = (p: string) => /pay-feed|pay-?runs?|payroll|pay-codes?|\/rates|\/punches\/|timecards\/(approve|unapprove)|timecards\/approve-many|\/budgets/i.test(String(p));
export function allowedCall(method: string, path: string): boolean {
  const p = String(path || '');
  if (!p.startsWith('/v1/') || p.includes('..') || isPayroll(p)) return false;
  if (method === 'GET') return READ_ROUTES.some((r) => r.test(p));
  if (method === 'POST') return WRITE_ROUTES.some((r) => r.test(p));
  return false;
}

/** The org call, as the app gives it (api.hubOrg.call unwrapped): the answer, or throws { message, status }. */
export type OrgCall = (method: 'GET' | 'POST', path: string, body?: any) => Promise<any>;
/** The call, refusing anything outside the lists above (payroll above all) before it leaves Kea. */
export function guarded(call: OrgCall): OrgCall {
  return (method, path, body) => {
    if (!allowedCall(method, path)) return Promise.reject(Object.assign(new Error(isPayroll(path) ? 'Pipelines never touch payroll (pay, pay codes, pay runs or timecard approvals).' : 'A pipeline can’t make that call to an organization.'), { status: 400, refused: true }));
    return call(method, path, body);
  };
}

/** An org server's error in words the person can act on. `what`: what the step was doing ("see the schedule"). */
export function workError(e: any, what: string, orgName = 'the organization'): Error {
  const status = e?.status;
  const msg = String(e?.message || e || '');
  if (e?.refused) return new Error(msg);
  if (status === 403) return new Error(`You don’t have permission to ${what} in ${orgName}.${msg && !/forbidden/i.test(msg) ? ` (${msg.replace(/\.$/, '')}.)` : ''} Ask an admin of ${orgName} if you need it.`);
  if (status === 401) return new Error('Sign in to your Kea account again (Settings → Kea account) to use Work steps.');
  if (status === 404) return new Error(`${orgName} doesn’t have that any more (it may have been removed), or you’re no longer a member.`);
  if (status === 0 || /ECONNREFUSED|fetch failed|network|offline/i.test(msg)) return new Error(`Kea can’t reach ${orgName}’s server right now. The step will work again when it’s back.`);
  return new Error(msg || `${orgName}’s server didn’t answer.`);
}

/** The organization a step works in: the one chosen, or the only one the person is in. */
export async function orgFor(call: OrgCall, orgId: string): Promise<{ id: string; name: string }> {
  let list: any;
  try {
    list = await call('GET', '/v1/orgs');
  } catch (e) {
    throw workError(e, 'see your organizations');
  }
  const orgs = (list?.orgs || []).filter((o: any) => !o.status || o.status === 'active');
  if (orgId) {
    const o = orgs.find((x: any) => x.id === orgId);
    if (!o) throw new Error('You’re not in the organization this step uses any more (or it’s no longer active). Choose another in the step’s settings.');
    return { id: o.id, name: o.name || 'the organization' };
  }
  if (!orgs.length) throw new Error('You’re not in an organization in Work yet. Join one with its code (Work → Join), then run this again.');
  if (orgs.length > 1) throw new Error(`Choose the organization in this step’s settings (you’re in ${orgs.map((o: any) => o.name).join(', ')}).`);
  return { id: orgs[0].id, name: orgs[0].name || 'the organization' };
}

// ---------- Dates ----------
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "today", "tomorrow", "2026-12-05" or "+3" (days from today) as a date. */
export function dayOf(s: any, now = new Date()): string {
  const t = String(s ?? '').trim().toLowerCase();
  if (!t || t === 'today') return ymd(now);
  if (t === 'tomorrow') return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (t === 'yesterday') return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const m = /^([+-]\d{1,3})$/.exec(t);
  if (m) return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(m[1])));
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = new Date(String(s));
  if (Number.isFinite(d.getTime())) return ymd(d);
  throw new Error(`“${s}” isn’t a date Kea can read. Use 2026-12-05, today, tomorrow or +3.`);
}
const startOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const daysBetween = (a: string, b: string) => Math.round((startOf(b).getTime() - startOf(a).getTime()) / 86400000);
const localTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
};
const hours = (min: any) => Math.round((Number(min) || 0) / 6) / 10;

// ---------- Reading ----------
export const READ_CHOICES = [
  { value: 'missing', label: 'Who hasn’t sent availability' },
  { value: 'shifts', label: 'Shifts in a date range' },
  { value: 'clockedin', label: 'Who’s clocked in' },
  { value: 'timecards', label: 'Timecards for a pay period (read only)' },
  { value: 'certs', label: 'Certifications expiring soon' },
  { value: 'members', label: 'People in the organization' },
  { value: 'requests', label: 'Open swap, time-off and missed-punch requests' }
];
const REQUEST_KINDS = [
  { value: 'all', label: 'All kinds' },
  { value: 'swap', label: 'Shift swaps' },
  { value: 'timeoff', label: 'Time off' },
  { value: 'punch', label: 'Missed punches' }
];
const WHAT_WORDS: Record<string, string> = {
  missing: 'see who has answered the availability form',
  shifts: 'see the schedule',
  clockedin: 'see who’s clocked in',
  timecards: 'see timecards',
  certs: 'see certifications',
  members: 'see the people',
  requests: 'see requests'
};

/** The open availability form (the latest by period), or the one asked for. */
async function formFor(call: OrgCall, org: { id: string; name: string }, formId: string): Promise<any> {
  const r = await call('GET', `/v1/orgs/${org.id}/forms`);
  const forms: any[] = r?.forms || [];
  if (formId) {
    const f = forms.find((x) => x.id === formId);
    if (!f) throw new Error(`${org.name} has no availability form with that id any more. Leave “Form” empty to use the open one.`);
    return f;
  }
  const open = forms.filter((f) => f.status === 'open').sort((a, b) => String(b.periodStart).localeCompare(String(a.periodStart)));
  if (!open.length) throw new Error(`${org.name} has no availability form out right now.`);
  return open[0];
}

/** Members' answers without anything to do with pay or age (rates, birthdates, desired hours stay out). */
const personOut = (m: any) => ({ id: m.id, name: m.name ?? '', email: m.email ?? '', title: m.title ?? '', role: m.role ?? '', status: m.status ?? '', departmentId: m.departmentId ?? null, positionIds: m.positionIds || [], ...(m.phone ? { phone: m.phone } : {}) });

export interface ReadOpts {
  what: string;
  formId?: string;
  from?: string;
  days?: number;
  mine?: boolean;
  which?: string;
  periodStart?: string;
  withinDays?: number;
  expired?: boolean;
  kind?: string;
  now?: Date;
}

/** One read: the items for what was asked. Throws plain errors (permissions included). */
export async function readWork(rawCall: OrgCall, orgId: string, o: ReadOpts): Promise<Item[]> {
  const call = guarded(rawCall);
  const org = await orgFor(call, orgId);
  const now = o.now || new Date();
  const base = { org: org.name, orgId: org.id };
  try {
    switch (o.what) {
      case 'missing': {
        const f = await formFor(call, org, String(o.formId || ''));
        const r = await call('GET', `/v1/orgs/${org.id}/forms/${f.id}/people`);
        return (r?.people || [])
          .filter((p: any) => !p.submitted)
          .map((p: any) => ({ json: { ...base, id: p.id, name: p.name ?? '', email: p.email ?? '', form: f.title, formId: f.id, deadline: f.deadlineAt ? new Date(f.deadlineAt).toISOString() : null, nudgedAt: p.nudgedAt ? new Date(p.nudgedAt).toISOString() : null } }));
      }
      case 'shifts': {
        const from = startOf(dayOf(o.from || 'today', now));
        const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + Math.max(1, Math.min(93, Number(o.days) || 7)));
        const q = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
        const r = await call('GET', o.mine ? `/v1/orgs/${org.id}/my-shifts?${q}` : `/v1/orgs/${org.id}/schedule?${q}`);
        return (r?.shifts || []).map((s: any) => ({ json: { ...base, id: s.id, name: s.name ?? '', accountId: s.accountId ?? null, position: s.positionName ?? '', date: s.date, start: localTime(s.start), end: localTime(s.end), startsAt: s.start, endsAt: s.end, status: s.status, note: s.note ?? '' } }));
      }
      case 'clockedin': {
        const r = await call('GET', `/v1/orgs/${org.id}/clock/today`);
        const which = o.which || 'in';
        return (r?.shifts || [])
          .filter((s: any) => which === 'all' || (which === 'in' ? s.state === 'clocked_in' : which === 'late' ? s.state === 'late' || s.state === 'no_show' || s.arrival === 'late' : true))
          .map((s: any) => ({ json: { ...base, name: s.name ?? '', accountId: s.accountId, position: s.positionName ?? '', state: s.state, minutesLate: s.minutesLate ?? 0, clockedInAt: s.clockedInAt, clockedOutAt: s.clockedOutAt, shiftStart: localTime(s.start), shiftEnd: localTime(s.end) } }));
      }
      case 'timecards': {
        const q = o.periodStart ? `?periodStart=${encodeURIComponent(dayOf(o.periodStart, now))}` : '';
        const r = await call('GET', `/v1/orgs/${org.id}/timecards/period${q}`);
        // (Hours and flags only: no pay, rates or codes are ever part of an item.)
        return (r?.people || []).map((p: any) => ({ json: { ...base, name: p.name ?? '', accountId: p.accountId, periodStart: r.period?.start, periodEnd: r.period?.end, hours: hours(p.workedMin), overtimeHours: hours(p.overtimeMin), approved: !!p.approved, flags: p.flags ?? 0, pendingRequests: p.pendingRequests ?? 0 } }));
      }
      case 'certs': {
        const r = await call('GET', `/v1/orgs/${org.id}/certs`);
        const today = ymd(now);
        const within = Math.max(0, Number(o.withinDays ?? 30));
        return (r?.certs || [])
          .filter((c: any) => c.expiresOn && (daysBetween(today, c.expiresOn) <= within) && (o.expired !== false || daysBetween(today, c.expiresOn) >= 0))
          .sort((a: any, b: any) => String(a.expiresOn).localeCompare(String(b.expiresOn)))
          .map((c: any) => ({ json: { ...base, id: c.id, name: c.name ?? '', accountId: c.accountId, certification: c.typeName ?? '', expiresOn: c.expiresOn, daysLeft: daysBetween(today, c.expiresOn), expired: daysBetween(today, c.expiresOn) < 0 } }));
      }
      case 'members': {
        const r = await call('GET', `/v1/orgs/${org.id}/members`);
        return (r?.members || []).filter((m: any) => m.status === 'active' || !m.status).map((m: any) => ({ json: { ...base, ...personOut(m) } }));
      }
      case 'requests':
        return await openRequests(call, org, o.kind || 'all');
      default:
        throw new Error(`“${o.what}” isn’t something this step can read.`);
    }
  } catch (e: any) {
    if (e?.status === undefined && !e?.refused) throw e;
    throw workError(e, WHAT_WORDS[o.what] || 'do that', org.name);
  }
}

/** Open requests as items, each with kind (swap, timeoff, punch) and id, ready for "Do in Work". */
async function openRequests(call: OrgCall, org: { id: string; name: string }, kind: string): Promise<Item[]> {
  const base = { org: org.name, orgId: org.id };
  const out: Item[] = [];
  const want = (k: string) => kind === 'all' || kind === k;
  // (A member sees only their own requests; managers see the ones they decide. A list the person can't see is skipped
  // when asking for all kinds, and an error when asking for that kind alone.)
  const get = async (k: string, p: string) => {
    try {
      return await call('GET', p);
    } catch (e: any) {
      if (kind === 'all' && e?.status === 403) return null;
      throw e;
    }
  };
  if (want('swap')) {
    const r = await get('swap', `/v1/orgs/${org.id}/swaps`);
    for (const w of r?.swaps || []) if (w.status === 'offered' || w.status === 'claimed') out.push({ json: { ...base, kind: 'swap', id: w.id, name: w.fromName ?? '', takenBy: w.claimantName ?? '', status: w.status, date: w.shift?.date ?? '', start: w.shift ? localTime(w.shift.start) : '', end: w.shift ? localTime(w.shift.end) : '', position: w.shift?.positionName ?? '', note: w.note ?? '', createdAt: w.createdAt ? new Date(w.createdAt).toISOString() : null } });
  }
  if (want('timeoff')) {
    const r = await get('timeoff', `/v1/orgs/${org.id}/time-off?status=pending`);
    for (const t of r?.timeOff || []) out.push({ json: { ...base, kind: 'timeoff', id: t.id, name: t.name ?? '', status: t.status, timeOffKind: t.kind, startDate: t.startDate, endDate: t.endDate, hours: t.hours ?? null, createdAt: t.createdAt } });
  }
  if (want('punch')) {
    const r = await get('punch', `/v1/orgs/${org.id}/punch-requests?status=pending`);
    for (const p of r?.requests || []) out.push({ json: { ...base, kind: 'punch', id: p.id, name: p.name ?? '', status: p.status, punch: p.type, at: p.at, reason: p.reasonCode, note: p.note ?? '', createdAt: p.createdAt } });
  }
  return out;
}

// ---------- Changing (always approved first) ----------
export const DO_CHOICES = [
  { value: 'decide', label: 'Approve or decline requests' },
  { value: 'shift', label: 'Create a draft shift' },
  { value: 'nudge', label: 'Remind people to send availability' }
];
const KIND_WORDS: Record<string, [string, string]> = { swap: ['shift swap', 'shift swaps'], timeoff: ['time-off request', 'time-off requests'], punch: ['missed-punch request', 'missed-punch requests'] };
const DECIDE_PATH: Record<string, string> = { swap: 'swaps', timeoff: 'time-off', punch: 'punch-requests' };

export interface Change {
  method: 'POST';
  path: string;
  body: any;
  /** One line for the approval list. */
  line: string;
  /** The item it came from (its values go on with the result). */
  from: Item;
}
export interface DoOpts {
  action: string;
  /** decide */
  decision?: 'approve' | 'decline';
  kindField?: string;
  idField?: string;
  /** shift */
  date?: string;
  start?: string;
  end?: string;
  position?: string;
  person?: string;
  note?: string;
  /** nudge */
  formId?: string;
  onlyListed?: boolean;
  now?: Date;
}

const valueAt = (it: Item, path: string) => String(path || '').split('.').reduce((o: any, k) => (o == null ? undefined : o[k]), it.json);

/** The changes a "Do in Work" step would make for these items (nothing is sent). */
export async function planWork(rawCall: OrgCall, org: { id: string; name: string }, items: Item[], o: DoOpts): Promise<{ title: string; changes: Change[]; skipped: string[] }> {
  const call = guarded(rawCall);
  const skipped: string[] = [];
  const changes: Change[] = [];
  if (o.action === 'decide') {
    const approve = o.decision !== 'decline';
    const kinds = new Set<string>();
    for (const it of items) {
      const kind = String(valueAt(it, o.kindField || 'kind') || '').toLowerCase().replace(/[^a-z]/g, '');
      const id = String(valueAt(it, o.idField || 'id') || '');
      const k = kind === 'timeoff' || kind === 'time' ? 'timeoff' : kind === 'swap' || kind === 'shiftswap' ? 'swap' : kind === 'punch' || kind === 'missedpunch' ? 'punch' : '';
      if (!k || !/^[\w-]{1,80}$/.test(id)) {
        skipped.push(`An item without a request kind and id (it needs “kind” and “id”, as “Read from Work” → open requests gives).`);
        continue;
      }
      kinds.add(k);
      const j = it.json || {};
      const what = k === 'swap' ? `${j.name || 'Someone'}’s shift${j.date ? ` on ${j.date}` : ''}${j.takenBy ? ` to ${j.takenBy}` : ''}` : k === 'timeoff' ? `${j.name || 'Someone'}: ${j.timeOffKind || 'time off'} ${j.startDate || ''}${j.endDate && j.endDate !== j.startDate ? ` to ${j.endDate}` : ''}` : `${j.name || 'Someone'}: clock ${j.punch || ''} at ${j.at ? new Date(j.at).toLocaleString() : '?'}`;
      changes.push({ method: 'POST', path: `/v1/orgs/${org.id}/${DECIDE_PATH[k]}/${id}/decide`, body: { approve }, line: `${approve ? 'Approve' : 'Decline'} ${KIND_WORDS[k][0]}: ${what.trim()}`, from: it });
    }
    const kindText = kinds.size === 1 ? KIND_WORDS[[...kinds][0]][changes.length === 1 ? 0 : 1] : changes.length === 1 ? 'request' : 'requests';
    return { title: `${approve ? 'Approve' : 'Decline'} ${changes.length} ${kindText} in ${org.name}?`, changes, skipped };
  }
  if (o.action === 'shift') {
    let structure: any = null;
    let members: any = null;
    for (const it of items.length ? items : [{ json: {} }]) {
      const date = dayOf(o.date || 'today', o.now);
      const start = String(o.start || '').trim();
      const end = String(o.end || '').trim();
      if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) {
        skipped.push(`A shift needs a start and end time like 09:00 (got “${start}” to “${end}”).`);
        continue;
      }
      structure ||= await call('GET', `/v1/orgs/${org.id}/structure`);
      const pos = (structure?.positions || []).find((p: any) => p.id === o.position || String(p.name).toLowerCase() === String(o.position || '').trim().toLowerCase()) || (!o.position && structure?.positions?.length === 1 ? structure.positions[0] : null);
      if (!pos) {
        skipped.push(`${org.name} has no position “${o.position || ''}”. Its positions: ${(structure?.positions || []).map((p: any) => p.name).join(', ') || '(none)'}.`);
        continue;
      }
      let person: any = null;
      if (String(o.person || '').trim()) {
        members ||= await call('GET', `/v1/orgs/${org.id}/members`);
        const want = String(o.person).trim().toLowerCase();
        person = (members?.members || []).find((m: any) => m.id === o.person || String(m.name).toLowerCase() === want || String(m.email || '').toLowerCase() === want);
        if (!person) {
          skipped.push(`No one called “${o.person}” is in ${org.name}.`);
          continue;
        }
      }
      changes.push({ method: 'POST', path: `/v1/orgs/${org.id}/shifts`, body: { positionId: pos.id, date, start: start.padStart(5, '0'), end: end.padStart(5, '0'), ...(person ? { accountId: person.id } : {}), ...(o.note ? { note: String(o.note).slice(0, 300) } : {}) }, line: `A draft ${pos.name} shift on ${date}, ${start}–${end}${person ? ` for ${person.name}` : ' (open)'}`, from: it });
    }
    return { title: `Create ${changes.length} draft shift${changes.length === 1 ? '' : 's'} in ${org.name}? (Drafts aren’t published.)`, changes, skipped };
  }
  if (o.action === 'nudge') {
    const f = await formFor(call, org, String(o.formId || ''));
    const ids = o.onlyListed ? [...new Set(items.map((it) => String(it.json?.accountId || it.json?.id || '')).filter((x) => /^[\w-]{1,80}$/.test(x)))] : [];
    if (o.onlyListed && !ids.length) skipped.push('No people came in to remind (each item needs an “id”, as “Read from Work” → who hasn’t sent availability gives).');
    const names = o.onlyListed ? items.map((it) => it.json?.name).filter(Boolean) : [];
    if (!o.onlyListed || ids.length) changes.push({ method: 'POST', path: `/v1/orgs/${org.id}/forms/${f.id}/nudge`, body: o.onlyListed ? { accountIds: ids } : {}, line: o.onlyListed ? `Remind ${names.length ? names.join(', ') : `${ids.length} people`} to send availability for “${f.title}”` : `Remind everyone who hasn’t answered “${f.title}”`, from: items[0] || { json: {} } });
    return { title: `Send a reminder from ${org.name}?`, changes, skipped };
  }
  throw new Error(`“${o.action}” isn’t something this step can do.`);
}

/** Make the approved changes, one by one: an item per change saying how it went. */
export async function applyWork(rawCall: OrgCall, org: { id: string; name: string }, changes: Change[]): Promise<Item[]> {
  const call = guarded(rawCall);
  const out: Item[] = [];
  for (const ch of changes) {
    try {
      const r = await call(ch.method, ch.path, ch.body);
      out.push({ json: { ...(ch.from.json || {}), done: true, result: ch.line, ...(r?.nudged != null ? { nudged: r.nudged } : {}), ...(r?.shift ? { shiftId: r.shift.id } : {}) } });
    } catch (e: any) {
      out.push({ json: { ...(ch.from.json || {}), done: false, result: ch.line, error: workError(e, 'make this change', org.name).message } });
    }
  }
  return out;
}

/** The whole "Do in Work" step: plan, ask, then change (or skip). Exposed for tests with a fake `ask`. */
export async function doWork(rawCall: OrgCall, orgId: string, items: Item[], o: DoOpts, ctx: Pick<RunCtx, 'ask' | 'dry' | 'note'>): Promise<Item[]> {
  const call = guarded(rawCall);
  const org = await orgFor(call, orgId);
  let plan: Awaited<ReturnType<typeof planWork>>;
  try {
    plan = await planWork(call, org, items, o);
  } catch (e: any) {
    if (e?.status === undefined) throw e;
    throw workError(e, 'look this up', org.name);
  }
  if (!plan.changes.length) throw new Error(plan.skipped[0] || 'Nothing came in to change.');
  for (const sk of plan.skipped) ctx.note(`Skipped: ${sk}`);
  ctx.note(`Waiting for you to approve: ${plan.title}`);
  // A test run never asks and never changes anything.
  if (ctx.dry) return plan.changes.map((c) => ({ json: { ...(c.from.json || {}), done: false, result: c.line, testRun: true } }));
  const rows: ApproveRow[] = plan.changes.map((c, i) => ({ key: `c${i}`, title: c.line, fields: [{ key: 'change', label: 'Change', value: c.line }, ...(plan.skipped.length && i === 0 ? [{ key: 'skipped', label: 'Skipped', value: plan.skipped.join(' '), long: true }] : [])] }));
  const decided = await askApproval(ctx.ask, { step: 'Do in Work', what: plan.title.replace(/\?$/, ''), kind: 'items', rows, each: rows.length > 1, message: `${plan.title} Nothing changes in Work until you approve.` });
  const yes = plan.changes.filter((_, i) => decided[i]?.approved);
  const done = yes.length ? await applyWork(call, org, yes) : [];
  return plan.changes.map((c) => (yes.includes(c) ? done[yes.indexOf(c)] : { json: { ...(c.from.json || {}), done: false, result: c.line, declined: true } }));
}

// ---------- The step types ----------
const orgField: FieldSpec = { key: 'orgId', type: 'picker', picker: 'workorg', label: 'Organization', default: '', help: 'Empty: the only organization you’re in.' };
const orgName: FieldSpec = { key: 'orgName', type: 'text', label: 'Organization name (shown on the step)', default: '', advanced: true };

const WORK: NodeSpec[] = [
  {
    type: 'work',
    title: 'Read from Work',
    what: 'Reads an organization in Work, as you. With your permissions: who hasn’t sent availability, shifts in a date range, who’s clocked in, timecards (hours only, read only), certifications expiring soon, the people, or open swap, time-off and missed-punch requests. Each answer is one item (name, email, date…). Never reads pay.',
    icon: 'Briefcase',
    category: 'work',
    inputs: IN,
    outputs: OUT,
    fields: [
      orgField,
      { key: 'what', type: 'select', label: 'Read', default: 'missing', options: READ_CHOICES },
      { key: 'from', type: 'text', label: 'From', default: 'today', expressions: true, placeholder: 'today, tomorrow, 2026-12-05 or +3', showIf: { key: 'what', equals: 'shifts' } },
      { key: 'days', type: 'number', label: 'For how many days', default: 7, min: 1, max: 93, showIf: { key: 'what', equals: 'shifts' } },
      { key: 'mine', type: 'toggle', label: 'Only my own shifts', default: false, advanced: true, showIf: { key: 'what', equals: 'shifts' } },
      {
        key: 'which',
        type: 'select',
        label: 'Show',
        default: 'in',
        options: [
          { value: 'in', label: 'People clocked in now' },
          { value: 'late', label: 'People late or missing' },
          { value: 'all', label: 'Everyone on today’s schedule' }
        ],
        showIf: { key: 'what', equals: 'clockedin' }
      },
      { key: 'periodStart', type: 'text', label: 'Pay period starting', default: '', expressions: true, placeholder: 'The last finished period', showIf: { key: 'what', equals: 'timecards' }, advanced: true },
      { key: 'withinDays', type: 'number', label: 'Expiring within (days)', default: 30, min: 0, max: 365, showIf: { key: 'what', equals: 'certs' } },
      { key: 'expired', type: 'toggle', label: 'Include ones already expired', default: true, advanced: true, showIf: { key: 'what', equals: 'certs' } },
      { key: 'kind', type: 'select', label: 'Kind', default: 'all', options: REQUEST_KINDS, showIf: { key: 'what', equals: 'requests' } },
      { key: 'formId', type: 'text', label: 'Availability form id', default: '', advanced: true, placeholder: 'The open form', showIf: { key: 'what', equals: 'missing' } },
      orgName
    ],
    cost: 'outside',
    timeout: 120,
    summary: (c) => `${READ_CHOICES.find((x) => x.value === c.what)?.label || 'Read'}${c.orgName ? ` · ${clip(c.orgName, 24)}` : ''}`
  },
  {
    type: 'work-do',
    title: 'Do in Work',
    what: 'Changes things in Work, only after you approve. Approve or decline swap, time-off and missed-punch requests (items from “Read from Work” → open requests), create a draft shift, or send Work’s own availability reminder. It always lists the changes and waits for your yes first. Never touches pay, timecards or pay runs.',
    icon: 'BriefcaseBusiness',
    category: 'work',
    inputs: IN,
    outputs: OUT,
    fields: [
      orgField,
      { key: 'action', type: 'select', label: 'Do', default: 'decide', options: DO_CHOICES },
      {
        key: 'decision',
        type: 'select',
        label: 'Decision',
        default: 'approve',
        options: [
          { value: 'approve', label: 'Approve them' },
          { value: 'decline', label: 'Decline them' }
        ],
        showIf: { key: 'action', equals: 'decide' }
      },
      { key: 'date', type: 'text', label: 'Date', default: 'tomorrow', expressions: true, placeholder: '2026-12-05, today, tomorrow or +3', showIf: { key: 'action', equals: 'shift' } },
      { key: 'start', type: 'text', label: 'Starts', default: '09:00', expressions: true, showIf: { key: 'action', equals: 'shift' } },
      { key: 'end', type: 'text', label: 'Ends', default: '17:00', expressions: true, showIf: { key: 'action', equals: 'shift' } },
      { key: 'position', type: 'text', label: 'Position', default: '', expressions: true, placeholder: 'e.g. Lifeguard', showIf: { key: 'action', equals: 'shift' }, help: 'Empty works when the organization has one position.' },
      { key: 'person', type: 'text', label: 'Person', default: '', expressions: true, placeholder: 'Empty: an open shift', showIf: { key: 'action', equals: 'shift' } },
      { key: 'note', type: 'text', label: 'Note on the shift', default: '', expressions: true, advanced: true, showIf: { key: 'action', equals: 'shift' } },
      { key: 'onlyListed', type: 'toggle', label: 'Only the people that come in', default: true, showIf: { key: 'action', equals: 'nudge' }, help: 'Off: everyone who hasn’t answered the open form.' },
      { key: 'formId', type: 'text', label: 'Availability form id', default: '', advanced: true, placeholder: 'The open form', showIf: { key: 'action', equals: 'nudge' } },
      { key: 'kindField', type: 'text', label: 'Field with the request kind', default: 'kind', advanced: true, showIf: { key: 'action', equals: 'decide' } },
      { key: 'idField', type: 'text', label: 'Field with the request id', default: 'id', advanced: true, showIf: { key: 'action', equals: 'decide' } },
      orgName
    ],
    cost: 'outside',
    timeout: 0,
    check: (c, ctx) => (c.action === 'decide' && !ctx.inputs ? [{ level: 'error', text: 'has nothing coming in. Link a “Read from Work” step (open requests) or a Work event into it.' }] : []),
    summary: (c) => `${DO_CHOICES.find((x) => x.value === c.action)?.label || 'Change'} · asks you first`
  },
  {
    type: 'work-trigger',
    title: 'Work event',
    what: 'Starts the pipeline when something happens in Work. A new swap, time-off or missed-punch request; an availability deadline passes with people missing; someone is late or misses a clock-in; a certification is about to expire; or a schedule is published. Checked every few minutes while Kea runs, as you, with your permissions.',
    icon: 'BellRing',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      orgField,
      {
        key: 'event',
        type: 'select',
        label: 'When',
        default: 'request',
        options: [
          { value: 'request', label: 'A new request comes in' },
          { value: 'missing', label: 'An availability deadline passes with people missing' },
          { value: 'clock', label: 'Someone is late or misses a clock-in' },
          { value: 'cert', label: 'A certification expires soon' },
          { value: 'published', label: 'A schedule is published' }
        ]
      },
      { key: 'kind', type: 'select', label: 'Kind of request', default: 'all', options: REQUEST_KINDS, showIf: { key: 'event', equals: 'request' } },
      { key: 'withinDays', type: 'number', label: 'Days before it expires', default: 30, min: 1, max: 365, showIf: { key: 'event', equals: 'cert' } },
      { key: 'interval', type: 'number', label: 'Check every (minutes)', default: 5, min: 2, max: 120, advanced: true, help: 'Each check asks your organization’s server once.' },
      {
        key: 'start',
        type: 'select',
        label: 'Start with',
        default: 'now',
        advanced: true,
        options: [
          { value: 'now', label: 'New ones from now on' },
          { value: 'all', label: 'Also the ones already there' }
        ]
      },
      {
        key: 'missed',
        type: 'select',
        label: 'Events found after the PC was off',
        default: 'each',
        advanced: true,
        options: [
          { value: 'each', label: 'Run each one' },
          { value: 'once', label: 'Run once for all of them' },
          { value: 'skip', label: 'Skip them' }
        ]
      },
      orgName
    ],
    summary: (c) =>
      `${({ request: `New ${REQUEST_KINDS.find((k) => k.value === c.kind)?.label.toLowerCase() || 'requests'}`, missing: 'Availability missing at the deadline', clock: 'Late or missed clock-in', cert: `Certification expiring within ${c.withinDays ?? 30} days`, published: 'Schedule published' } as Record<string, string>)[c.event] || 'Work event'}${c.orgName ? ` · ${clip(c.orgName, 24)}` : ''}`
  }
];
for (const s of WORK) registerSpec(s);
AUTO_TRIGGERS.add('work-trigger');
