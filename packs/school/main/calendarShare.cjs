// Share the Kea calendar to Google Calendar (or Apple, Outlook): a private link they subscribe to.
// The person turns it on in Calendar; Kea sends its calendar (the same items the Calendar screen shows) to the Kea
// account server (KeaC, docs/protocol.md "Calendar link"), which serves it at the link as an .ics file. Off by default;
// turning it off deletes the copy on the server. The link is kept on this computer so it can be copied again.
const { app, BrowserWindow } = require('electron');
// (ipcMain through the pack's handle: its handlers go when the pack is turned off.)
const pack = require('../../../electron/core/packs/api.cjs').pack('school');
const { ipc: ipcMain } = pack;
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { handleApp } = require('../../../electron/core/packs/api.cjs').ipcGuard;

const DAY = 864e5;
const file = () => path.join(app.getPath('userData'), 'calendar-share.json');
const load = () => {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
  } catch {
    return {};
  }
};
const save = (s) => {
  try {
    fs.writeFileSync(file(), JSON.stringify(s));
  } catch {}
};

// The Calendar screen's items for a range ({ from, to } as YYYY-MM-DD): set by scholar/index.cjs.
let provider = async () => [];
const setProvider = (fn) => void (provider = fn);

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "2026-11-20" and "23:59" on this computer's clock, as a UTC instant ("2026-11-21T06:59:00Z"). */
const instant = (date, hm) => {
  const [y, m, d] = String(date).split('-').map(Number);
  const [h, mi] = String(hm).split(':').map(Number);
  const t = new Date(y, m - 1, d, h, mi, 0, 0);
  return Number.isFinite(t.getTime()) ? t.toISOString().replace(/\.\d{3}Z$/, 'Z') : null;
};
const TYPE_NAME = {
  assignment: 'Assignment', exam: 'Exam', final_exam: 'Final exam', midterm: 'Exam', quiz: 'Quiz', pre_lab_quiz: 'Pre-lab quiz', discussion: 'Discussion', peer_review: 'Peer review',
  lab: 'Lab', lab_practical: 'Lab practical', lab_handout: 'Lab', project: 'Project', paper: 'Paper', draft: 'Draft', presentation: 'Presentation', reading: 'Reading',
  other_deadline: 'Deadline', class_session: 'Class', work_shift: 'Work', personal: 'Personal', lecture: 'Class', recitation: 'Class', seminar: 'Class', office_hours: 'Office hours',
  break: 'Break', no_class: 'No class',
};
const BREAK = new Set(['break', 'no_class']);
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
/** A break's own name, without its dates and "-- No Class" (the same rule as itemRules.ts breakName). */
function breakName(title) {
  const t = String(title || '')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*(?:-|–|—|to|through|thru)\s*(?:\d{1,2}\/)?\d{1,2}(?:\/\d{2,4})?\b/gi, '')
    .replace(new RegExp(`\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|—|to|through|thru)\\s*(?:(?:${MONTHS})[a-z]*\\.?\\s+)?\\d{1,2}\\b`, 'gi'), '')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, '')
    .replace(/[-–—:]*\s*no class(es)?\b.*$/i, '')
    .replace(/^[\s:;,.–—-]+|[\s:;,.–—-]+$/g, '')
    .replace(/\s{2,}/g, ' ');
  if (!t) return 'No class';
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t.charAt(0).toUpperCase() + t.slice(1);
}
/** "23:59" → "11:59 PM". */
const clock = (hm) => {
  const [h, m] = String(hm || '').split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const shortDay = (d) => {
  const [y, m, dd] = String(d).split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
const clean = (s, n) => String(s || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);

/**
 * One Calendar item as an event for the feed (docs/protocol.md), or null when it can't be one. (Kea 0.119, owner: the
 * events in Google Calendar as useful as Kea's own: a clean title, what it is and for which class, when it's due and
 * for how many points, what it covers, the details, and every link with its name. `links` and `lines` also go to
 * Google Calendar's own sync, gcal.cjs, which shows them formatted.)
 */
function toEvent(it) {
  if (!it || !it.id || !it.title || !/^\d{4}-\d{2}-\d{2}$/.test(String(it.date || ''))) return null;
  if (it.done || it.withdrawn) return null;
  const code = String(it.courseCode || '');
  const isBreak = BREAK.has(it.type);
  const named = isBreak ? breakName(it.title) : String(it.title).replace(/\s+/g, ' ').trim();
  // (A break's name, or what kind it is when it has none: never "No class · No class".)
  const title = isBreak ? (named && !/^no class$/i.test(named) ? `${named} · No class` : TYPE_NAME[it.type] || 'No class') : code && !named.toLowerCase().includes(code.toLowerCase()) ? `${code} · ${named}` : named;
  const links = [];
  for (const l of [...(it.links || []), ...(it.platformLinks || [])]) {
    const url = String(l?.url || '');
    if (!/^https:\/\//i.test(url) || links.some((x) => x.url === url)) continue;
    links.push({ label: clean(l.label || 'Open', 80) || 'Open', url: url.slice(0, 500) });
    if (links.length >= 6) break;
  }
  const kind = TYPE_NAME[it.type] || '';
  // The lines under the title: what it is, when, what it covers.
  const lines = [];
  lines.push([kind, code].filter(Boolean).join(' · '));
  const at = it.start || it.due;
  const whenLine = [];
  if (isBreak) whenLine.push(it.dateEnd && it.dateEnd > it.date ? `No class ${shortDay(it.date)} – ${shortDay(it.dateEnd)}` : `No class ${shortDay(it.date)}`);
  else if (it.start) whenLine.push(`${clock(it.start)}${it.end ? ` – ${clock(it.end)}` : ''}`);
  else if (it.due) whenLine.push(`Due ${clock(it.due)}`);
  if (Number(it.points) > 0) whenLine.push(`${Number(it.points)} points`);
  if (it.optional) whenLine.push('optional');
  if (whenLine.length) lines.push(whenLine.join(' · '));
  if (it.location && it.location !== 'Online') lines.push(`Where: ${clean(it.location, 120)}`);
  if (Array.isArray(it.covered) && it.covered.length) lines.push(`Covers: ${it.covered.slice(0, 12).join(', ')}`);
  if (Array.isArray(it.studyFocus) && it.studyFocus.length) lines.push(`Focus: ${it.studyFocus.slice(0, 6).map((x) => clean(x, 80)).join('; ')}`);
  if (it.opensAt) lines.push(`Opens ${clean(it.opensAt, 40)}`);
  const about = clean(it.description, 600);
  // Plain text for the calendar link (.ics): the lines, the details, then each link on its own line.
  const notes = [lines.filter(Boolean).join('\n'), about, links.map((l) => `${l.label}: ${l.url}`).join('\n'), 'From Kea'].filter(Boolean).join('\n\n').slice(0, 1000);
  const base = {
    id: String(it.id).replace(/[^\w.:@+-]/g, '_').slice(0, 120),
    title: title.slice(0, 200),
    ...(it.location ? { location: String(it.location).slice(0, 200) } : {}),
    ...(links[0] ? { url: links[0].url } : {}),
    notes,
    ...(kind ? { kind } : {}),
    // (Only for gcal.cjs; the calendar link sends the fields above.)
    // (`due` and `day`: work due at a time, which Google Calendar shows on its day with the time in the title (gcal.cjs).)
    detail: { lines: lines.filter(Boolean), about, links, type: it.type, codes: code ? [code] : [], ...(!it.start && it.due && !isBreak ? { due: clock(it.due), day: it.date } : {}) },
  };
  if (at && !isBreak) {
    // Work due at a time: the half hour before it's due (so "due 11:59 PM" sits at 11:29–11:59, not past midnight).
    if (!it.start) {
      const due = instant(it.date, it.due);
      if (!due) return null;
      return { ...base, start: new Date(Date.parse(due) - 30 * 60e3).toISOString().replace(/\.\d{3}Z$/, 'Z'), end: due };
    }
    const start = instant(it.date, it.start);
    const end = it.end ? instant(it.dateEnd && it.dateEnd > it.date ? it.dateEnd : it.date, it.end) : null;
    if (!start) return null;
    return { ...base, start, ...(end && Date.parse(end) >= Date.parse(start) ? { end } : {}) };
  }
  return { ...base, allDay: true, start: it.date, ...(it.dateEnd && it.dateEnd > it.date ? { end: it.dateEnd } : {}) };
}

/** The same break from several classes is one event, naming them all. */
function mergeBreaks(list) {
  const out = [];
  const seen = new Map();
  for (const e of list) {
    if (!e.allDay || !BREAK.has(e.detail?.type)) {
      out.push(e);
      continue;
    }
    const key = `${e.start}|${e.end || e.start}|${e.title.toLowerCase()}`;
    const had = seen.get(key);
    if (!had) {
      seen.set(key, e);
      out.push(e);
      continue;
    }
    for (const c of e.detail.codes) if (!had.detail.codes.includes(c)) had.detail.codes.push(c);
    had.detail.lines[0] = `${TYPE_NAME[had.detail.type] || 'Break'} · ${had.detail.codes.join(', ')}`;
    had.notes = had.notes.replace(/^[^\n]*/, had.detail.lines[0]);
  }
  return out;
}

/** What the Calendar shows from a week ago to six months ahead, as feed events (de-duplicated, at most 3,000). */
async function events() {
  const from = ymd(new Date(Date.now() - 7 * DAY));
  const to = ymd(new Date(Date.now() + 180 * DAY));
  const items = await provider({ from, to });
  const seen = new Set();
  const out = [];
  for (const it of items || []) {
    const e = toEvent(it);
    if (e && !seen.has(e.id)) {
      seen.add(e.id);
      out.push(e);
    }
  }
  return mergeBreaks(out).slice(0, 3000);
}

const hub = () => require('../../../electron/core/packs/api.cjs').hub;
const NEEDS_UPDATE = 'Your Kea account server needs to update before it can share your calendar. It updates itself; try again in a few minutes.';
/** Turns a failed request into a sentence for the person. */
const explain = (err) => {
  if (err?.status === 404) return NEEDS_UPDATE;
  if (err?.status === 401) return 'Sign in to your Kea account online first (Settings, Kea account).';
  return err?.message || 'Kea couldn’t reach your account server.';
};

let timer = null;
let pushing = null;
let lastHash = '';
let lastAt = 0;

/** Sends the calendar now (only when it changed, or it has been six hours). Returns the new status. */
async function push({ force = false } = {}) {
  if (pushing) return pushing;
  pushing = (async () => {
    const s = load();
    if (!s.enabled) return status();
    try {
      const list = await events();
      const hash = crypto.createHash('sha256').update(JSON.stringify(list)).digest('hex');
      if (force || hash !== lastHash || Date.now() - lastAt > 6 * 3600_000) {
        // (The feed takes only its own fields: `detail` is for Google Calendar's sync, gcal.cjs.)
        // (Kept under the Kea account's 2 MB request limit: a very full calendar sends shorter notes, then fewer of
        // the furthest-out events, instead of the feed stopping.)
        let events = list.map(({ detail, ...e }) => e);
        const size = () => Buffer.byteLength(JSON.stringify({ events }));
        if (size() > 1_800_000) events = events.map((e) => ({ ...e, notes: String(e.notes || '').slice(0, 300) }));
        while (size() > 1_800_000 && events.length > 100) events = events.slice(0, Math.floor(events.length * 0.9));
        const r = await hub().req('POST', '/v1/calendar/feed/events', { events });
        lastHash = hash;
        lastAt = Date.now();
        save({ ...load(), count: r.count ?? list.length, updatedAt: r.updatedAt ?? Date.now(), error: null });
      }
    } catch (err) {
      save({ ...load(), error: explain(err) });
    }
    return status();
  })().finally(() => (pushing = null));
  return pushing;
}

function schedule() {
  clearInterval(timer);
  timer = null;
  if (!load().enabled) return;
  timer = setInterval(() => push().catch(() => {}), 15 * 60_000);
  timer.unref?.();
}

function status() {
  const s = load();
  return { enabled: !!s.enabled, url: s.url || null, count: s.count || 0, updatedAt: s.updatedAt || null, error: s.error || null, signedIn: !!hub().signedIn() };
}

/** Turn sharing on (or make a new link, which stops the old one). */
async function turnOn() {
  try {
    const r = await hub().req('POST', '/v1/calendar/feed');
    lastHash = '';
    save({ enabled: true, url: r.url, count: r.count || 0, updatedAt: r.updatedAt || null, error: null });
    schedule();
    await push({ force: true });
  } catch (err) {
    save({ ...load(), error: explain(err) });
    throw new Error(explain(err));
  }
  return status();
}

/** Turn sharing off: the server deletes its copy and the link stops working. */
async function turnOff() {
  try {
    await hub().req('DELETE', '/v1/calendar/feed');
  } catch (err) {
    // (Already off on the server, or an older server that never had it: nothing to delete.)
    if (err?.status && err.status !== 404) throw new Error(explain(err));
    if (!err?.status) throw new Error(explain(err));
  }
  save({});
  schedule();
  return status();
}

function register() {
  pack.onUnload(() => (clearInterval(timer), (timer = null)));
  handleApp(ipcMain, 'calendarShare:status', async () => {
    const s = load();
    if (s.enabled && hub().signedIn()) {
      try {
        const r = await hub().req('GET', '/v1/calendar/feed');
        // (Turned off elsewhere, or the account changed: this computer forgets the link.)
        if (!r.enabled) save({});
        else save({ ...load(), count: r.count, updatedAt: r.updatedAt });
      } catch {}
    }
    schedule();
    return status();
  });
  handleApp(ipcMain, 'calendarShare:on', () => turnOn());
  handleApp(ipcMain, 'calendarShare:off', () => turnOff());
  handleApp(ipcMain, 'calendarShare:now', () => push({ force: true }));
  // Kea started with sharing on: keep the copy fresh from the first minutes.
  if (load().enabled) {
    schedule();
    setTimeout(() => push().catch(() => {}), 60_000).unref?.();
  }
}

// (calendarItems: the Calendar screen's items, for pipeline Calendar and School "due soon" triggers.)
module.exports = { register, setProvider, calendarItems: (q) => provider(q), status, push, turnOn, turnOff, toEvent, events, _test: { instant } };
