// Work: organizations (join codes, availability, schedules, certs, roles, the time clock, pay codes, the to-do box),
// on the Kea account server and on any organization servers this account joined. The Kea account server is an org
// server like any other whose session is the account session itself, with no pass (protocol section 5, "Hosted
// organizations"); one that lists 'hostedOrgs' in /v1/health hosts orgs only from an approved application
// (POST /v1/apply), and an older one (Hub 0.5) makes them with POST /v1/orgs. The page calls org routes as if there
// were one server: which server holds an organization, and sending a call to it, is the core's
// (electron/core/account/orgs.cjs); the to-do box, the calendar of shifts and the routes the page may call are here.
// Only org routes and applications pass; payroll (the pay feed, SSNs, pay runs) never goes through here.
const { app, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const api = require('../../../electron/core/packs/api.cjs');
const { HUB, sources, send, all, noneAnswered, listOrgs, sourceOf } = api.orgs;
const hub = api.hub;

const todoSource = new Map(); // to-do key -> the server it came from
const sortTodo = (items) =>
  items.sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue) || (b.urgency ?? 0) - (a.urgency ?? 0) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));

async function todo() {
  const res = await all('GET', '/v1/todo');
  if (!res.some((r) => r.ok)) throw noneAnswered(res);
  const out = { now: Date.now(), items: [], snoozed: [] };
  for (const r of res.filter((x) => x.ok)) {
    for (const it of [...(r.value.items || []), ...(r.value.snoozed || [])]) todoSource.set(it.key, r.src);
    out.items.push(...(r.value.items || []));
    out.snoozed.push(...(r.value.snoozed || []));
    out.now = r.value.now ?? out.now;
  }
  sortTodo(out.items);
  return out;
}
/** One org route, sent to the server that holds it. */
async function route(m, p, body) {
  const orgId = /^\/v1\/orgs\/([^/?]+)/.exec(p)?.[1];
  if (m === 'GET' && /^\/v1\/orgs(\?|$)/.test(p)) return listOrgs();
  if (m === 'GET' && /^\/v1\/todo(\?|$)/.test(p)) return todo();
  if (m === 'POST' && p === '/v1/todo/snooze') return send(todoSource.get(body?.key) ?? HUB, m, p, body);
  // Joining with a plain code, making an organization (an older account server) and applications (to host an
  // organization or list classes): on the Kea account server. A join link goes through servers:join instead.
  if (orgId && !['join'].includes(orgId)) return send(await sourceOf(decodeURIComponent(orgId)), m, p, body);
  return send(HUB, m, p, body);
}

// The routes the page may call, by method.
const ALLOWED = [
  /^\/v1\/orgs(\/|$|\?)/,
  /^\/v1\/orgs-calendar(\?|$)/,
  /^\/v1\/orgs-export$/,
  /^\/v1\/todo(\/snooze)?(\?|$)/,
  /^\/v1\/calendar(\?|$)/,
  /^\/v1\/apply$/,
];
// (The pay feed is for the payroll vault, never for Kea.)
const PAYROLL = /^\/v1\/orgs\/[^/?]+\/pay-feed(\?|$)/;
const ok = (p) => typeof p === 'string' && p.length < 2000 && !p.includes('..') && ALLOWED.some((re) => re.test(p)) && !PAYROLL.test(p);

const wrap = (fn) => async (_e, arg) => {
  try {
    return { ok: true, value: await fn(arg || {}) };
  } catch (e) {
    return { ok: false, error: String(e.message || e), status: e.status ?? null, data: e.data ?? null };
  }
};
const refuse = () => Object.assign(new Error('Kea can’t send that to an organization’s server.'), { status: 400 });

// Published shifts and org class sessions, kept on this PC so the calendar has them when the Hub is unreachable. The
// copy belongs to the account that fetched it: anyone else signed in here never sees it (hub.cjs also deletes it on
// signing out and when another account signs in).
const cacheFile = () => path.join(app.getPath('userData'), 'work-calendar.json');
const accountId = () => {
  try {
    return hub.cached?.()?.id ?? null;
  } catch {
    return null;
  }
};
function readCache() {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    if (!Array.isArray(c.events) || (c.account ?? null) !== accountId()) throw new Error('not this account’s');
    return c;
  } catch {
    return { events: [], at: 0 };
  }
}
/** Shifts and org class sessions between two times (ISO), from the Hub, or the copy on this PC when offline. */
async function events(from, to) {
  try {
    // (certs=1: my certifications' expiry dates too; servers too old for it just leave them out.)
    const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), certs: '1' }).toString();
    const res = await all('GET', `/v1/orgs-calendar${q ? `?${q}` : ''}`);
    if (!res.some((x) => x.ok)) throw noneAnswered(res);
    const r = { events: res.filter((x) => x.ok).flatMap((x) => (x.value.events || []).map((e) => ({ ...e, source: x.src }))) };
    // Keep what's known; replace the window just fetched (a server that didn't answer keeps its copy).
    const missed = new Set(res.filter((x) => !x.ok).map((x) => x.src));
    const old = readCache().events.filter((e) => (from && e.end < from) || (to && e.start > to) || missed.has(e.source ?? HUB));
    const kept = old.filter((e) => missed.has(e.source ?? HUB) && (!from || e.end >= from) && (!to || e.start <= to));
    fs.writeFileSync(cacheFile(), JSON.stringify({ account: accountId(), events: [...old, ...r.events].sort((a, b) => (a.start < b.start ? -1 : 1)), at: Date.now() }));
    return { events: [...r.events, ...kept].sort((a, b) => (a.start < b.start ? -1 : 1)), offline: false, ...(kept.length || missed.size ? { partial: true } : {}) };
  } catch (e) {
    if (e.status !== 0) throw e;
    const c = readCache();
    return { events: c.events.filter((x) => (!from || x.end >= from) && (!to || x.start <= to)), offline: true, at: c.at };
  }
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
    if (!['GET', 'POST'].includes(m) || !ok(p)) throw refuse();
    return route(m, p, m === 'POST' ? body ?? {} : undefined);
  }));
  // An availability form's answers as CSV (the Google-Sheets shape, or one row per date).
  handleApp('hubOrg:saveCsv', wrap(async ({ orgId, formId, format }) => {
    if (!/^[\w-]{1,80}$/.test(String(orgId)) || !/^[\w-]{1,80}$/.test(String(formId))) throw refuse();
    const r = await send(await sourceOf(orgId), 'GET', `/v1/orgs/${orgId}/forms/${formId}/export?as=json&format=${format === 'long' ? 'long' : 'sheets'}`);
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
 * certifications about to expire. Read from the copy on this PC so nothing waits on a server; the copy is refreshed
 * in the background (at most every 10 minutes), and the feed is told when it changed.
 */
function datedItems() {
  if (!sources().length) return [];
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

module.exports = { register, events, toIcs, datedItems, route };
