// Work: organizations (join codes, availability, schedules, certs, roles, the time clock, pay codes, the to-do box).
// Since Stage 13 an organization lives in its owner's Kea (docs/contracts/stage13.md): on this PC when the person
// here set it up (main/host/orgHost.cjs: the org engine on its own database in Work's data folder), and otherwise on
// its owner's PC, reached through the Kea account server's relay (POST /v1/work/orgs/:id/call). The page calls org
// routes as if there were one server; which organization is where, and sending each call there, is here.
//
// While an organization's PC is off, the account server answers with the saved copy and the plain words; a clock
// punch, an availability answer and a time-off request are saved there and delivered when the PC is back.
// Only org routes pass. Payroll (the pay feed, stubs, the vault) never goes through here (main/host/gate.cjs).
const { app, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const api = require('../../../electron/core/packs/api.cjs');
const gate = require('./host/gate.cjs');
const hub = api.hub;

// What index.cjs started: { host, relay, vaults, dir } (null until then, and when Work is off).
let W = null;
const setWork = (w) => void (W = w || null);
const err = (message, status, data) => Object.assign(new Error(message), { status: status ?? null, data: data ?? null });
const accountId = () => {
  try {
    return hub.cached?.()?.id ?? null;
  } catch {
    return null;
  }
};
const signedIn = () => {
  try {
    return !!hub.signedIn?.();
  } catch {
    return false;
  }
};

// ---------- the organizations this account joined on other people's PCs ----------
// { account, orgs: [{ id, name, handle }] }: only where to ask. Nothing of the organization is kept here.
const joinedFile = () => path.join(W.dir, 'joined.json');
function joined() {
  try {
    const j = JSON.parse(fs.readFileSync(joinedFile(), 'utf8'));
    return j.account === accountId() && Array.isArray(j.orgs) ? j.orgs : [];
  } catch {
    return [];
  }
}
const saveJoined = (orgs) => fs.writeFileSync(joinedFile(), JSON.stringify({ account: accountId(), orgs }));
const here = (orgId) => !!W?.host.has(orgId);
const handleOf = (orgId) => (here(orgId) ? W.host.org(orgId).meta.get('handle') : joined().find((o) => o.id === orgId)?.handle) || null;

/** One call to an organization on someone else's PC, through the Kea account server. */
async function relayCall(orgId, m, p, body) {
  if (!signedIn()) throw err('Sign in to your Kea account to reach your organization.', 401, { needsSignIn: true });
  let r;
  try {
    r = await hub.req('POST', `/v1/work/orgs/${encodeURIComponent(orgId)}/call`, { method: m, path: p, ...(m === 'POST' ? { body: body ?? {} } : {}) }, { timeout: 40_000 });
  } catch (e) {
    // (An account server from before organizations moved into Kea.)
    if (e.status === 404 && !e.data?.error?.includes?.('organization')) throw err('The Kea account server is being updated. Try again in a few minutes.', 503);
    throw e;
  }
  if (r.online) {
    const a = r.answer || {};
    // (The organization's own refusal: never mistaken for the account's session ending.)
    if (a.status >= 400) throw err(a.body?.error || 'The organization refused that.', a.status === 401 ? 403 : a.status, a.body);
    return a.body ?? {};
  }
  if (r.queued) return { offline: true, queued: true, message: r.message, at: r.at };
  throw err(r.message || 'Your manager’s computer is offline.', 503, { offline: true, standby: r.standby ?? null });
}
async function localCall(orgId, m, p, body) {
  const r = await W.host.callLocal(orgId, m, p, body);
  if (r.status >= 400) throw err(r.body?.error || 'That didn’t work.', r.status, r.body);
  return r.body ?? {};
}
const callOrg = (orgId, m, p, body) => (here(orgId) ? localCall(orgId, m, p, body) : relayCall(orgId, m, p, body));
/** The same call to every organization (to-dos, the calendar): [{ ok, value | error, orgId }]. */
const each = (m, p) => Promise.all([...W.host.list().map((o) => o.id), ...joined().map((o) => o.id)].map((orgId) => callOrg(orgId, m, p).then((value) => ({ ok: true, value, orgId }), (error) => ({ ok: false, error, orgId }))));

/** My organizations: the ones on this PC, then the ones I joined (as their PC says; the saved copy when it's off). */
async function listOrgs() {
  const orgs = [];
  for (const o of W.host.list()) {
    const r = await localCall(o.id, 'GET', '/v1/orgs').catch(() => ({ orgs: [] }));
    orgs.push(...r.orgs.map((x) => ({ ...x, here: true, handle: o.handle })));
  }
  await Promise.all(joined().map(async (j) => {
    try {
      const d = await relayCall(j.id, 'GET', `/v1/orgs/${j.id}`);
      orgs.push({ ...d.org, handle: j.handle, ...(d.me?.abilities ? { abilities: d.me.abilities, scopes: d.me.scopes ?? {}, roles: d.me.roles ?? [] } : {}), loaded: true });
    } catch (e) {
      const base = { id: j.id, name: j.name, handle: j.handle, kind: 'private', tz: null, state: null, workweekStart: 0, status: 'active', role: 'member', memberStatus: 'active', members: 0 };
      if (e.data?.offline) orgs.push({ ...base, name: e.data.standby?.org?.name || j.name, tz: e.data.standby?.org?.tz ?? null, offline: true, standby: e.data.standby ?? null });
      else if (e.status === 404 || e.status === 403) orgs.push({ ...base, removed: true });
      else orgs.push({ ...base, offline: true, standby: null, unreachable: e.message });
    }
  }));
  return { orgs, servers: [], account: { signedIn: signedIn() } };
}

const todoOrg = new Map(); // to-do key -> the organization it came from
const sortTodo = (items) =>
  items.sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue) || (b.urgency ?? 0) - (a.urgency ?? 0) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
async function todo() {
  const out = { now: Date.now(), items: [], snoozed: [] };
  for (const r of (await each('GET', '/v1/todo')).filter((x) => x.ok)) {
    for (const it of [...(r.value.items || []), ...(r.value.snoozed || [])]) todoOrg.set(it.key, r.orgId);
    out.items.push(...(r.value.items || []));
    out.snoozed.push(...(r.value.snoozed || []));
  }
  sortTodo(out.items);
  return out;
}

/** Setting up an organization on this PC. Its owner is the Kea account signed in here: that is how staff reach it. */
async function createOrg(body) {
  const me = hub.cached?.();
  if (!signedIn() || !me?.id) throw err('Sign in to your Kea account first. It’s free, and it is how your staff reach the organization on this computer.', 401, { needsSignIn: true });
  let org;
  try {
    org = await W.host.createOrg({ id: me.id, name: me.name || me.displayName || me.email || 'Owner', email: me.email || null }, body || {});
  } catch (e) {
    throw err(e.message, e.status ?? 400);
  }
  W.relay.wake();
  return { org: (await localCall(org.id, 'GET', `/v1/orgs/${org.id}`)).org };
}
/** A join code as people are given it: the organization's 8 letters, then its own code. */
const splitCode = (code) => {
  const c = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length > 12 ? { handle: c.slice(0, 8), code: c.slice(8) } : { handle: null, code: c };
};
async function join(body) {
  const { handle, code } = splitCode(body?.code);
  if (!handle) throw err('That code is too short. Type the whole code your organization gave you.', 400);
  if (!signedIn()) throw err('Sign in to your Kea account to join your organization.', 401, { needsSignIn: true });
  const local = W.host.list().find((o) => o.handle === handle);
  if (local) throw err(`${local.name} is on this computer, and you run it.`, 400);
  const found = await hub.req('GET', `/v1/work/find?code=${encodeURIComponent(handle)}`, undefined, { timeout: 20_000 });
  const r = await relayCall(found.org.id, 'POST', '/v1/orgs/join', { code });
  if (r.offline) throw err('Your manager’s computer is offline, so Kea can’t add you yet. Try again when it’s on.', 503, { offline: true });
  saveJoined([...joined().filter((o) => o.id !== found.org.id), { id: found.org.id, name: found.org.name, handle: found.org.handle }]);
  return r;
}
/** Join codes carry the organization's letters in front (so Kea knows which PC to ask); the engine's own code after. */
function withHandle(orgId, value) {
  const hnd = handleOf(orgId);
  if (!hnd || !value) return value;
  const fix = (c) => (c && typeof c.code === 'string' && c.code.length <= 12 ? { ...c, code: hnd + c.code } : c);
  if (Array.isArray(value.codes)) return { ...value, codes: value.codes.map(fix) };
  if (value.code && typeof value.code === 'object') return { ...value, code: fix(value.code) };
  return value;
}

/** One org route, sent to the organization that holds it. */
async function route(m, p, body) {
  if (!W) throw err('Work is starting. Try again in a moment.', 503);
  if (m === 'GET' && /^\/v1\/orgs(\?|$)/.test(p)) return listOrgs();
  if (m === 'GET' && /^\/v1\/todo(\?|$)/.test(p)) return todo();
  if (m === 'POST' && p === '/v1/todo/snooze') {
    const orgId = todoOrg.get(body?.key);
    return orgId ? callOrg(orgId, m, p, body) : { ok: true };
  }
  if (m === 'POST' && p === '/v1/orgs') return createOrg(body);
  if (m === 'POST' && p === '/v1/orgs/join') return join(body);
  const orgId = decodeURIComponent(/^\/v1\/orgs\/([^/?]+)/.exec(p)?.[1] ?? '');
  if (!orgId) throw refuse();
  // (A code's letters in front come off before the organization sees it.)
  const codes = /^(\/v1\/orgs\/[^/?]+\/codes)(\/([^/?]+)\/revoke)?$/.exec(p);
  if (codes?.[3]) p = `${codes[1]}/${splitCode(codes[3]).code}/revoke`;
  const leaving = m === 'POST' && /^\/v1\/orgs\/[^/?]+\/leave$/.test(p) && !here(orgId);
  // (Leaving one that already dropped me, or is gone: it just comes off my list.)
  const out = await callOrg(orgId, m, p, body).catch((e) => (leaving && [403, 404].includes(e.status) ? { ok: true } : Promise.reject(e)));
  if (leaving && !out.offline) saveJoined(joined().filter((o) => o.id !== orgId));
  return codes ? withHandle(orgId, out) : out;
}

// The routes the page may call: gate.cjs (org routes only, never payroll).
const ok = (m, p) => !gate.checkWindow(m, p);

const wrap = (fn) => async (_e, arg) => {
  try {
    return { ok: true, value: await fn(arg || {}) };
  } catch (e) {
    return { ok: false, error: String(e.message || e), status: e.status ?? null, data: e.data ?? null };
  }
};
const refuse = () => Object.assign(new Error('Kea can’t send that to an organization.'), { status: 400 });

// Published shifts and org class sessions, kept on this PC so the calendar has them when an organization's PC is off.
// The copy belongs to the account that fetched it: anyone else signed in here never sees it (hub.cjs also deletes it on
// signing out and when another account signs in).
const cacheFile = () => path.join(app.getPath('userData'), 'work-calendar.json');
function readCache() {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    if (!Array.isArray(c.events) || (c.account ?? null) !== accountId()) throw new Error('not this account’s');
    return c;
  } catch {
    return { events: [], at: 0 };
  }
}
/** Shifts and org class sessions between two times (ISO), from each organization, or the copy on this PC. */
async function events(from, to) {
  const cached = () => {
    const c = readCache();
    return { events: c.events.filter((x) => (!from || x.end >= from) && (!to || x.start <= to)), offline: true, at: c.at };
  };
  if (!W) return cached();
  const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), certs: '1' }).toString();
  const res = await each('GET', `/v1/orgs-calendar${q ? `?${q}` : ''}`);
  if (res.length && !res.some((x) => x.ok)) {
    // (No connection, or its PC is off: the copy. Anything else, such as being signed out, is said.)
    const hard = res.find((x) => ![0, 503].includes(x.error?.status ?? 0));
    if (hard) throw hard.error;
    return cached();
  }
  const fresh = res.filter((x) => x.ok).flatMap((x) => (x.value.events || []).map((e) => ({ ...e, source: x.orgId })));
  // Keep what's known; replace the window just fetched (an organization that didn't answer keeps its copy).
  const missed = new Set(res.filter((x) => !x.ok).map((x) => x.orgId));
  const all = readCache().events;
  const old = all.filter((e) => (from && e.end < from) || (to && e.start > to) || missed.has(e.source));
  const kept = old.filter((e) => missed.has(e.source) && (!from || e.end >= from) && (!to || e.start <= to));
  fs.writeFileSync(cacheFile(), JSON.stringify({ account: accountId(), events: [...old, ...fresh].sort((a, b) => (a.start < b.start ? -1 : 1)), at: Date.now() }));
  return { events: [...fresh, ...kept].sort((a, b) => (a.start < b.start ? -1 : 1)), offline: false, ...(kept.length || missed.size ? { partial: true } : {}) };
}

// iCalendar text for "Add to my calendar" (Outlook, Google Calendar, Apple Calendar all open .ics files).
const icsTime = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// RFC 5545 TEXT: backslash, comma and semicolon escaped, any line break (CRLF, CR or LF) as \n, other control
// characters dropped, so nothing an org writes can start a new property or event.
const icsText = (s) =>
  String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/([,;])/g, '\\$1');
/** A meeting link for the URL property: https only, as the parsed address (no spaces or line breaks), else none. */
function icsUrl(s) {
  try {
    const u = new URL(String(s || '').trim());
    if (u.protocol !== 'https:' || /[\x00-\x20\x7f"\\]/.test(u.href)) return '';
    return u.href;
  } catch {
    return '';
  }
}
/** Lines longer than 75 octets folded (CRLF and a space), never inside a character. */
function icsFold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
function toIcs(list) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kea//Work//EN', 'CALSCALE:GREGORIAN'];
  for (const e of list) {
    const url = icsUrl(e.meetingUrl);
    lines.push('BEGIN:VEVENT', `UID:${icsText(e.id)}@kea-work`, `DTSTAMP:${icsTime(new Date().toISOString())}`, `DTSTART:${icsTime(e.start)}`, `DTEND:${icsTime(e.end)}`,
      `SUMMARY:${icsText(`${e.title} (${e.orgName})`)}`, ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []), ...(url ? [`URL:${url}`] : []), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

async function saveAs(defaultName, filters, data) {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const r = await dialog.showSaveDialog(win, { title: 'Save', defaultPath: path.join(app.getPath('documents'), defaultName.replace(/[\\/:*?"<>|]+/g, ' ')), filters });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, data);
  return r.filePath;
}

/** The page's calls (window.api.hubOrg). `ipc`: the pack's ctx.ipc, so they go when Work is turned off. */
function register(ipc) {
  const handleApp = (name, fn) => api.ipcGuard.handleApp(ipc, name, fn);
  handleApp('hubOrg:call', wrap(async ({ method, path: p, body }) => {
    const m = String(method || 'GET').toUpperCase();
    if (!ok(m, p)) throw gate.isPayroll(p) ? Object.assign(new Error(gate.PAYROLL_REFUSED), { status: 403, data: { payroll: true } }) : refuse();
    return route(m, p, m === 'POST' ? body ?? {} : undefined);
  }));
  // An availability form's answers as CSV (the Google-Sheets shape, or one row per date).
  handleApp('hubOrg:saveCsv', wrap(async ({ orgId, formId, format }) => {
    if (!/^[\w-]{1,80}$/.test(String(orgId)) || !/^[\w-]{1,80}$/.test(String(formId))) throw refuse();
    const r = await callOrg(orgId, 'GET', `/v1/orgs/${orgId}/forms/${formId}/export?as=json&format=${format === 'long' ? 'long' : 'sheets'}`);
    return saveAs(r.filename, [{ name: 'CSV', extensions: ['csv'] }], '\ufeff' + r.csv);
  }));
  handleApp('hubOrg:events', wrap(({ from, to }) => events(from, to)));
  handleApp('hubOrg:saveIcs', wrap(async ({ from, to }) => {
    const { events: list } = await events(from, to);
    if (!list.length) return null;
    return saveAs('Work schedule.ics', [{ name: 'Calendar', extensions: ['ics'] }], toIcs(list));
  }));
}

let lastRefresh = 0;
/**
 * Work's dated items for the core's feed (electron/core/dates): shifts, the organization's class sessions and
 * certifications about to expire. Read from the copy on this PC so nothing waits on anyone’s PC; the copy is refreshed
 * in the background (at most every 10 minutes), and the feed is told when it changed.
 */
function datedItems() {
  if (!W || (!W.host.list().length && !joined().length)) return [];
  if (Date.now() - lastRefresh > 10 * 60_000) {
    lastRefresh = Date.now();
    const a = new Date(Date.now() - 7 * 864e5).toISOString();
    const b = new Date(Date.now() + 60 * 864e5).toISOString();
    events(a, b)
      .then((r) => !r.offline && api.dates.changed('work'))
      .catch(() => {});
  }
  return readCache().events.map((e) => {
    const org = { group: e.orgName || 'Work', groupId: `work:${e.orgId}`, open: { place: 'work' } };
    // A certification expiring: an all-day deadline on its date (renew it before then).
    if (e.kind === 'cert') return { id: e.id, kind: 'cert', title: e.title, start: e.date, description: `Renew it with ${e.orgName || 'your organization'} before this date.`, ...org };
    return {
      id: e.id,
      kind: e.kind === 'class' ? 'class' : 'shift',
      title: e.title,
      start: e.start,
      end: e.end,
      location: e.location || (e.meetingUrl ? 'Online' : null),
      links: e.meetingUrl ? [{ label: 'Join the meeting', url: e.meetingUrl, kind: 'meeting' }] : [],
      ...org
    };
  });
}

module.exports = { register, setWork, events, toIcs, datedItems, route, saveAs, joined };
