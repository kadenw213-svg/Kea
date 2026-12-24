// The standby copy of an organization, and the staff page's own small views (docs/contracts/stage13.md, section 3).
//
// The copy is what the Kea account server shows and checks while this PC is off: the organization's name, the clock's
// rules, the kinds of time off, the published schedule (who, when, which position), each person's own shifts and
// whether they're clocked in, the PIN checks of the staff links, and the staff page's files. Nothing else. It is built
// field by field from named columns, so pay codes, rates, timecards, stubs and anything of payroll can't ride along,
// and the account server refuses a copy with a pay word in it anyway.
// No Electron in here: the tests use it as it is.
'use strict';
const fs = require('fs');
const path = require('path');

const DAY = 86400_000;
const STAFF_DIR = path.join(__dirname.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), '..', 'staff');
const STAFF_FILES = ['index.html', 'app.js', 'app.css'];
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const J = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

/** One of the staff page's files: { type, data } or null. Only the three it is made of. */
function staffFile(name) {
  if (!STAFF_FILES.includes(name)) return null;
  try { return { type: TYPES[name.split('.').pop()], data: fs.readFileSync(path.join(STAFF_DIR, name)) }; } catch { return null; }
}

function parts(host, orgId, now) {
  const o = host.org(orgId);
  const { h } = o;
  const org = o.row();
  const s = o.engine.core.orgSettings(org);
  const t = now();
  const names = new Map(h.all('SELECT id, name FROM host_people').map((p) => [p.id, p.name]));
  const positions = new Map(h.all('SELECT id, name FROM org_positions WHERE org_id = ?', orgId).map((p) => [p.id, p.name]));
  const shift = (x) => ({ id: x.id, start: new Date(x.start_at).toISOString(), end: new Date(x.end_at).toISOString(), date: x.date, position: positions.get(x.position_id) ?? 'Shift' });
  const shifts = h.all("SELECT id, account_id, position_id, date, start_at, end_at FROM org_shifts WHERE org_id = ? AND status = 'published' AND end_at > ? AND start_at < ? ORDER BY start_at", orgId, t - DAY, t + 35 * DAY);
  const clockedIn = (pid) => { const l = h.get('SELECT type, at FROM org_punches WHERE org_id = ? AND account_id = ? ORDER BY at DESC, created_at DESC LIMIT 1', orgId, pid); return !!l && l.type === 'in' && t - l.at < 16 * 3600_000; };
  const canClock = (pid) => { try { return o.engine.core.asOrg(orgId, { id: pid }).can('clock.self'); } catch { return false; } };
  return { o, h, org, s, t, names, shift, shifts, clockedIn, canClock };
}

/** The copy the Kea account server keeps. `ownerAccount` people are keyed as that server knows them. */
function buildStandby(host, orgId, { now = () => Date.now() } = {}) {
  const P = parts(host, orgId, now);
  const { o, h, org, s } = P;
  const ownerId = o.meta.get('ownerId'), ownerAccount = o.meta.get('ownerAccount');
  const key = (pid) => (pid === ownerId && ownerAccount ? ownerAccount : pid);
  const people = {};
  for (const m of h.all("SELECT account_id FROM org_members WHERE org_id = ? AND status = 'active'", orgId)) {
    const pid = m.account_id;
    people[key(pid)] = { name: P.names.get(pid) ?? '', canClock: P.canClock(pid), clockedIn: P.clockedIn(pid), shifts: P.shifts.filter((x) => x.account_id === pid).map(P.shift) };
  }
  const links = {};
  for (const l of h.all('SELECT key_hash, person_id, salt, pin_hash FROM host_links WHERE revoked_at IS NULL', )) {
    if (!people[key(l.person_id)]) continue;
    links[l.key_hash] = { personId: l.person_id, name: P.names.get(l.person_id) ?? '', salt: l.salt, hash: l.pin_hash };
  }
  const files = {};
  for (const f of STAFF_FILES) { const x = staffFile(f); if (x) files[f] = x.data.toString('base64'); }
  return {
    v: 1,
    org: { id: orgId, name: org.name, tz: org.tz },
    clock: { needShift: !!s.clock?.needShift, lateThresholdMin: s.clock?.lateThresholdMin ?? 5 },
    timeOffKinds: s.timeOffKinds ?? [],
    // (The whole schedule only when the organization shows it to everyone.)
    schedule: s.membersSeeSchedule ? P.shifts.filter((x) => x.account_id).map((x) => ({ ...P.shift(x), name: P.names.get(x.account_id) ?? '' })) : [],
    people, links, page: { files },
  };
}

/** What the staff page shows one person while this PC is on: the same shape the copy gives them while it is off. */
function meView(host, orgId, personId, { now = () => Date.now() } = {}) {
  const P = parts(host, orgId, now);
  const { h, org, s } = P;
  if (!h.get("SELECT 1 FROM org_members WHERE org_id = ? AND account_id = ? AND status = 'active'", orgId, personId)) return null;
  return {
    online: true,
    org: { id: orgId, name: org.name, tz: org.tz },
    clock: { needShift: !!s.clock?.needShift, lateThresholdMin: s.clock?.lateThresholdMin ?? 5 },
    timeOffKinds: s.timeOffKinds ?? [],
    schedule: s.membersSeeSchedule ? P.shifts.filter((x) => x.account_id).map((x) => ({ ...P.shift(x), name: P.names.get(x.account_id) ?? '' })) : [],
    me: { id: personId, name: P.names.get(personId) ?? '', canClock: P.canClock(personId), clockedIn: P.clockedIn(personId), shifts: P.shifts.filter((x) => x.account_id === personId).map(P.shift) },
    timeOff: h.all("SELECT kind, start_date, end_date, status FROM org_time_off WHERE org_id = ? AND account_id = ? AND end_date >= ? AND status IN ('pending','approved','denied') ORDER BY start_date LIMIT 20", orgId, personId, new Date(P.t - DAY).toISOString().slice(0, 10)).map((r) => ({ kind: r.kind, startDate: r.start_date, endDate: r.end_date, status: r.status })),
    queued: [],
  };
}

/**
 * One call from the staff page (`api/...`), as the person its sign-in names. The page can do three things: see their
 * own part, clock in or out, and ask for time off. Nothing else is answered, so nothing else can be reached from it.
 */
async function pageCall(host, orgId, who, method, p, body, { now = () => Date.now() } = {}) {
  if (!who?.id) return { status: 401, body: { error: 'Sign in with your personal link and PIN.' } };
  const person = { id: who.id, name: who.name, kind: 'link' };
  if (method === 'GET' && p === 'api/me') {
    const v = meView(host, orgId, who.id, { now });
    return v ? { status: 200, body: v } : { status: 403, body: { error: 'You’re not in this organization any more. Ask your manager.' } };
  }
  if (method === 'POST' && p === 'api/clock') {
    if (!['in', 'out'].includes(body?.type)) return { status: 400, body: { error: 'Clock in or out.' } };
    const r = await host.call(orgId, person, 'POST', `/v1/orgs/${orgId}/clock`, { type: body.type, source: 'phone' });
    return r.status < 400 ? { status: 200, body: { online: true, ok: true, at: r.body.punch?.at ?? null, late: !!r.body.late, minutesLate: r.body.minutesLate ?? 0 } } : { status: r.status, body: { error: r.body.error } };
  }
  if (method === 'POST' && p === 'api/time-off') {
    const r = await host.call(orgId, person, 'POST', `/v1/orgs/${orgId}/time-off`, { kind: body?.kind, startDate: body?.startDate, endDate: body?.endDate ?? body?.startDate });
    return r.status < 400 ? { status: 200, body: { online: true, ok: true } } : { status: r.status, body: { error: r.body.error } };
  }
  // (Anything else, payroll included: the page has no such thing.)
  return { status: 404, body: { error: 'The staff page doesn’t do that.' } };
}

module.exports = { buildStandby, meView, pageCall, staffFile, STAFF_FILES };
