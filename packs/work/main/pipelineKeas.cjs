// Pipelines, the "Work event" trigger (Kea biz2): polls an organization in Work (through hubOrg.cjs, as the person,
// with their permissions) and starts runs for what's new. One poll per trigger every few minutes (5 by default), and
// each poll asks only for what that event needs, so cloud traffic stays low.
//
// Each trigger keeps a cursor in its state (pipelineTriggers.cjs keeps it in pipeline-triggers.json):
//   - request:   the ids of the open requests already seen (a new id fires once);
//   - missing:   the forms already reported (by id and deadline), so one deadline fires once;
//   - clock:     the alerts already seen (by shift and kind);
//   - cert:      the certifications already reported (by id and expiry date);
//   - published: the newest publish time seen.
// On the first look nothing fires (unless "Also the ones already there"): what's there already is remembered.
// Only GET calls on the routes below are made; nothing to do with pay is ever asked for. The pure part (pollWork)
// takes the call as an argument, so packs/work/test/pipelineKeas.test.mjs runs it against a scratch org server.
'use strict';

const READS = [
  /^\/v1\/orgs$/,
  /^\/v1\/orgs\/[\w-]+\/(swaps|forms|certs|schedules)$/,
  /^\/v1\/orgs\/[\w-]+\/forms\/[\w-]+\/people$/,
  /^\/v1\/orgs\/[\w-]+\/clock\/alerts$/,
  /^\/v1\/orgs\/[\w-]+\/(time-off|punch-requests)\?status=pending$/
];
const PAYROLL = /pay-feed|pay-?runs?|payroll|pay-codes?|\/rates|\/punches\/|timecards|\/budgets/i;
const allowed = (p) => typeof p === 'string' && !p.includes('..') && !PAYROLL.test(p) && READS.some((r) => r.test(p));
/** The call, read-only and limited to the routes this trigger needs. */
const guard = (call) => (p) => (allowed(p) ? call('GET', p) : Promise.reject(Object.assign(new Error('A Work event can’t make that call.'), { status: 400 })));

const keep = (list, cap = 3000) => (list.length > cap ? list.slice(-cap) : list);
const iso = (t) => (t == null ? null : new Date(t).toISOString());
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysUntil = (day, now) => {
  const [y, m, d] = String(day).split('-').map(Number);
  return Math.round((new Date(y, m - 1, d).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
};

/** The organization: the one chosen, or the only one. Throws in plain words. */
async function orgOf(get, orgId) {
  const r = await get('/v1/orgs');
  const orgs = (r?.orgs || []).filter((o) => !o.status || o.status === 'active');
  if (orgId) {
    const o = orgs.find((x) => x.id === orgId);
    if (!o) throw Object.assign(new Error('You’re not in the organization this trigger uses any more. Choose another in its settings.'), { pause: true });
    return o;
  }
  if (orgs.length === 1) return orgs[0];
  if (!orgs.length) throw Object.assign(new Error('You’re not in an organization in Work yet.'), { pause: true });
  throw Object.assign(new Error(`Choose the organization in this trigger’s settings (you’re in ${orgs.map((o) => o.name).join(', ')}).`), { pause: true });
}

/** What an org server's error means for the trigger, in plain words; `pause`: checking often won't help. */
function workProblem(err, orgName = 'the organization') {
  const s = err?.status;
  if (err?.pause) return { text: err.message, pause: true };
  if (s === 403) return { text: `You don’t have permission to see this in ${orgName}, so this trigger can’t check it. Ask an admin of ${orgName} if you need it.`, pause: true };
  if (s === 401) return { text: 'Sign in to your Kea account again (Settings → Kea account), then turn the pipeline on again.', pause: true };
  if (s === 404) return { text: `${orgName} doesn’t have this any more, or you’re no longer a member.`, pause: true };
  if (s === 0 || /ECONNREFUSED|fetch failed|network/i.test(String(err?.message))) return { text: `Kea can’t reach ${orgName}’s server right now; it will check again.`, backoff: true };
  return { text: String(err?.message || err || 'The organization’s server didn’t answer.') };
}

/** Requests as items (the same values "Read from Work" → open requests gives). */
async function requestItems(get, o, kind) {
  const base = { org: o.name, orgId: o.id };
  const out = [];
  const want = (k) => kind === 'all' || kind === k;
  const soft = async (p) => {
    try {
      return await get(p);
    } catch (e) {
      if (kind === 'all' && e?.status === 403) return null;
      throw e;
    }
  };
  if (want('swap')) for (const w of (await soft(`/v1/orgs/${o.id}/swaps`))?.swaps || []) if (w.status === 'offered' || w.status === 'claimed') out.push({ key: `swap:${w.id}:${w.status}`, item: { json: { ...base, kind: 'swap', id: w.id, name: w.fromName ?? '', takenBy: w.claimantName ?? '', status: w.status, date: w.shift?.date ?? '', position: w.shift?.positionName ?? '', note: w.note ?? '', createdAt: iso(w.createdAt) } } });
  if (want('timeoff')) for (const t of (await soft(`/v1/orgs/${o.id}/time-off?status=pending`))?.timeOff || []) out.push({ key: `timeoff:${t.id}`, item: { json: { ...base, kind: 'timeoff', id: t.id, name: t.name ?? '', status: t.status, timeOffKind: t.kind, startDate: t.startDate, endDate: t.endDate, hours: t.hours ?? null, createdAt: t.createdAt } } });
  if (want('punch')) for (const p of (await soft(`/v1/orgs/${o.id}/punch-requests?status=pending`))?.requests || []) out.push({ key: `punch:${p.id}`, item: { json: { ...base, kind: 'punch', id: p.id, name: p.name ?? '', status: p.status, punch: p.type, at: p.at, reason: p.reasonCode, note: p.note ?? '', createdAt: p.createdAt } } });
  return out;
}

/**
 * One poll. `call(method, path)` is the org call (hubOrg.cjs route); `cfg` the trigger's settings; `st` its saved state.
 * Returns { items: [{ key, item }] (oldest first), state, title }.
 */
async function pollWork(call, cfg = {}, st = {}, now = new Date()) {
  const get = guard(call);
  const state = { ...st };
  const o = await orgOf(get, String(cfg.orgId || ''));
  const event = cfg.event || 'request';
  // A different organization or event starts again (nothing is "new" from a setting change).
  const sig = `${o.id}:${event}:${cfg.kind || ''}:${cfg.withinDays || ''}`;
  if (state.sig !== sig) {
    state.sig = sig;
    state.seen = null;
  }
  const first = !Array.isArray(state.seen);
  const seen = new Set(state.seen || []);
  let found = [];
  if (event === 'request') found = await requestItems(get, o, cfg.kind || 'all');
  else if (event === 'missing') {
    const forms = (await get(`/v1/orgs/${o.id}/forms`))?.forms || [];
    for (const f of forms) {
      if (f.status !== 'open' || !f.deadlineAt || f.deadlineAt > now.getTime()) continue;
      const key = `missing:${f.id}:${f.deadlineAt}`;
      if (seen.has(key)) continue;
      const r = await get(`/v1/orgs/${o.id}/forms/${f.id}/people`);
      const people = (r?.people || []).filter((p) => !p.submitted).map((p) => ({ id: p.id, name: p.name ?? '', email: p.email ?? '' }));
      if (!people.length) {
        // (Everyone answered: remember it, so it isn't asked again.)
        seen.add(key);
        continue;
      }
      found.push({ key, item: { json: { org: o.name, orgId: o.id, form: f.title, formId: f.id, deadline: iso(f.deadlineAt), missing: people.length, people, names: people.map((p) => p.name).join(', ') } } });
    }
  } else if (event === 'clock') {
    for (const a of (await get(`/v1/orgs/${o.id}/clock/alerts`))?.alerts || []) found.push({ key: `clock:${a.shiftId}:${a.type}:${a.resolved ? 'r' : 'o'}`, item: { json: { org: o.name, orgId: o.id, name: a.name ?? '', accountId: a.accountId, alert: a.type, minutesLate: a.minutesLate ?? null, position: a.positionName ?? '', shiftStart: a.start, message: a.message, resolved: !!a.resolved } } });
    // (A late arrival that later clocks in is one alert, not two: the open one stands for it.)
    found = found.filter((x) => !(x.item.json.resolved && found.some((y) => y !== x && y.item.json.alert === x.item.json.alert && y.key.split(':')[1] === x.key.split(':')[1])));
  } else if (event === 'cert') {
    const within = Math.max(1, Number(cfg.withinDays) || 30);
    for (const c of (await get(`/v1/orgs/${o.id}/certs`))?.certs || []) {
      if (!c.expiresOn) continue;
      const left = daysUntil(c.expiresOn, now);
      if (left > within) continue;
      found.push({ key: `cert:${c.id}:${c.expiresOn}`, item: { json: { org: o.name, orgId: o.id, id: c.id, name: c.name ?? '', accountId: c.accountId, certification: c.typeName ?? '', expiresOn: c.expiresOn, daysLeft: left, expired: left < 0 } } });
    }
  } else if (event === 'published') {
    for (const s of (await get(`/v1/orgs/${o.id}/schedules`))?.schedules || []) if (s.status === 'published' && s.publishedAt) found.push({ key: `pub:${s.id}:${s.publishedAt}`, item: { json: { org: o.name, orgId: o.id, id: s.id, schedule: s.title, periodStart: s.periodStart, periodEnd: s.periodEnd, publishedAt: iso(s.publishedAt), shifts: s.published ?? null } } });
  } else throw Object.assign(new Error(`“${event}” isn’t a Work event Kea knows.`), { pause: true });

  const fresh = found.filter((x) => !seen.has(x.key));
  for (const x of found) seen.add(x.key);
  state.seen = keep([...seen]);
  state.title = o.name;
  state.lastPollAt = now.toISOString();
  // The first look only learns what's already there (unless asked to start with it).
  return { items: first && cfg.start !== 'all' ? [] : fresh, state, title: o.name };
}

module.exports = { pollWork, workProblem, allowed, ymd };
