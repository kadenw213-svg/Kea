// Personal events on the Kea calendar ("Add to Kea calendar"): birthdays, appointments, personal deadlines, bills,
// recertifications, anything outside class or work. They can last several days, repeat (every day, every week or on
// chosen weekdays, every month, year, or few years, or on dates the person picks) and remind ahead of time. They show
// beside classes and work on the Calendar, in the calendar link and in Google Calendar sync like everything else.
//
// Since 0.153 (M1, audit 2026-12-11) they're kept in the profile's study folder (study/personal-events.json), which
// travels like the rest of study progress: to the person's other computers (devices.cjs, merged by studyMerge.cjs:
// per event the copy saved last, deletions kept) and into the phone copy's calendar (scholar/index.cjs). Only the
// person's own devices see them: the same sync folder or Kea cloud as their classes. Which reminders were already
// shown stays on each computer (userData/personal-events.json, where the events used to be).
const fs = require('node:fs');
const path = require('node:path');

const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
// daily; weekly (optionally on chosen weekdays, `days`: 0 Sun … 6 Sat); monthly; yearly; every few years; or on chosen
// dates (`dates`, the first being `date`). Any of them can last several days (`dateEnd`: the last day of the first time).
const REPEATS = new Set(['none', 'daily', 'weekly', 'monthly', 'yearly', 'years', 'dates']);
const MAX_SPAN = 60;
const spanOf = (e) => (e.dateEnd && e.dateEnd > e.date ? Math.round((parse(e.dateEnd).getTime() - parse(e.date).getTime()) / DAY) : 0);
const addDays = (s, n) => {
  const d = parse(s);
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};

/** A saved event, cleaned: what the form sent, with nothing the calendar can't show. Throws a plain sentence. */
function clean(e, now = new Date()) {
  const title = String(e?.title || '').trim().slice(0, 200);
  if (!title) throw new Error('Give the event a name.');
  let repeat = REPEATS.has(e.repeat) ? e.repeat : 'none';
  // On chosen dates: the earliest is the event's date.
  const dates = repeat === 'dates' ? [...new Set([e.date, ...(Array.isArray(e.dates) ? e.dates : [])].map(String).filter((d) => DATE.test(d)))].sort().slice(0, 366) : [];
  if (repeat === 'dates') {
    if (!dates.length) throw new Error('Choose the dates it happens on.');
    if (dates.length === 1) repeat = 'none';
  }
  const date = dates[0] || e.date;
  if (!DATE.test(String(date || ''))) throw new Error('Choose a date.');
  if (DATE.test(String(e.dateEnd || '')) && e.dateEnd > date && spanOf({ date, dateEnd: e.dateEnd }) > MAX_SPAN) throw new Error(`An event can last up to ${MAX_SPAN + 1} days. For longer, make it repeat.`);
  const dateEnd = DATE.test(String(e.dateEnd || '')) && e.dateEnd > date ? e.dateEnd : null;
  const days = repeat === 'weekly' ? [...new Set((Array.isArray(e.days) ? e.days : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];
  const allDay = e.allDay !== false || !TIME.test(String(e.start || ''));
  const every = repeat === 'years' ? Math.max(2, Math.min(20, Math.round(Number(e.every) || 2))) : 1;
  const remind = (Array.isArray(e.remind) ? e.remind : [])
    .map(Number)
    .filter((m) => Number.isFinite(m) && m >= 0 && m <= 365 * 24 * 60)
    .slice(0, 3);
  return {
    id: String(e.id || `p${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`).replace(/[^\w-]/g, '').slice(0, 40),
    title,
    date,
    ...(dateEnd ? { dateEnd } : {}),
    allDay,
    ...(allDay ? {} : { start: e.start, ...(TIME.test(String(e.end || '')) && e.end > e.start ? { end: e.end } : {}) }),
    repeat,
    ...(repeat === 'years' ? { every } : {}),
    ...(repeat === 'weekly' && days.length ? { days } : {}),
    ...(repeat === 'dates' ? { dates } : {}),
    ...(repeat !== 'none' && repeat !== 'dates' && DATE.test(String(e.until || '')) && e.until >= date ? { until: e.until } : {}),
    remind,
    ...(String(e.notes || '').trim() ? { notes: String(e.notes).trim().slice(0, 2000) } : {}),
    ...(String(e.location || '').trim() ? { location: String(e.location).trim().slice(0, 200) } : {})
  };
}

/** The dates an event starts on between `from` and `to` (YYYY-MM-DD, both included), at most 400. */
function occurrences(e, from, to) {
  const out = [];
  const first = parse(e.date);
  if (e.repeat === 'dates') return (e.dates || [e.date]).filter((d) => d >= from && d <= to).slice(0, 400);
  const end = e.until && e.until < to ? e.until : to;
  if (e.date > end) return out;
  // Weekly on chosen weekdays: each week from the event's week, every chosen day on or after its first date.
  if (e.repeat === 'weekly' && e.days?.length) {
    const sunday = new Date(first.getFullYear(), first.getMonth(), first.getDate() - first.getDay());
    let w = e.date < from ? Math.max(0, Math.floor((parse(from).getTime() - sunday.getTime()) / DAY / 7) - 1) : 0;
    for (let i = 0; i < 2000 && out.length < 400; i++, w++) {
      const wk = ymd(new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 7 * w));
      if (wk > end) break;
      for (const n of e.days) {
        const d = addDays(wk, n);
        if (d >= e.date && d >= from && d <= end) out.push(d);
      }
    }
    return out;
  }
  const step = (d, n) => {
    if (e.repeat === 'daily') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    if (e.repeat === 'weekly') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n);
    // (Monthly on the 31st falls on the last day of shorter months; yearly on Feb 29 falls on Feb 28.)
    const months = e.repeat === 'monthly' ? n : e.repeat === 'yearly' ? 12 * n : e.repeat === 'years' ? 12 * (e.every || 2) * n : 0;
    const y = first.getFullYear() + Math.floor((first.getMonth() + months) / 12);
    const m = (first.getMonth() + months) % 12;
    const last = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(first.getDate(), last));
  };
  if (e.repeat === 'none') return e.date >= from && e.date <= end ? [e.date] : [];
  // Jump close to `from` instead of walking from the first date (a birthday from 1990).
  let n = 0;
  if (e.date < from) {
    const gap = (parse(from).getTime() - first.getTime()) / DAY;
    const per = e.repeat === 'daily' ? 1 : e.repeat === 'weekly' ? 7 : e.repeat === 'monthly' ? 28 : e.repeat === 'yearly' ? 365 : 365 * (e.every || 2);
    n = Math.max(0, Math.floor(gap / per) - 1);
  }
  for (let i = 0; i < 2000 && out.length < 400; i++, n++) {
    const d = ymd(step(first, n));
    if (d > end) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/**
 * The days an event is on between `from` and `to`: each time it starts, and every day of a time that lasts several days
 * (`dateEnd`). [{ date, start, day, of }]: `start` the day that time began, `day` which day of it (1-based) of `of`.
 */
function daysOn(e, from, to) {
  const span = spanOf(e);
  const out = [];
  for (const s of occurrences(e, span ? addDays(from, -span) : from, to))
    for (let k = 0; k <= span; k++) {
      const d = addDays(s, k);
      if (d > to) break;
      if (d >= from) out.push({ date: d, start: s, day: k + 1, of: span + 1 });
    }
  return out;
}

/** The events between two dates as Calendar items (the shape db.items gives), one per day they're on. */
function toItems(list, from, to) {
  const items = [];
  for (const e of list || [])
    for (const { date: d, day, of } of daysOn(e, from, to))
      items.push({
        id: `personal:${e.id}:${d}`,
        personalId: e.id,
        courseId: 'personal',
        courseCode: 'Personal',
        type: 'personal',
        title: of > 1 ? `${e.title} (day ${day} of ${of})` : e.title,
        date: d,
        dateEnd: null,
        start: e.allDay ? null : e.start,
        end: e.allDay ? null : e.end || null,
        due: null,
        module: null,
        location: e.location || null,
        locationUsual: false,
        instructor: null,
        contact: null,
        description: e.notes || null,
        sourceWording: null,
        links: [],
        weeklyLinks: [],
        covered: [],
        studyFocus: [],
        points: null,
        optional: true,
        repeat: e.repeat
      });
  return items;
}

/** Reminders that are due now: [{ key, event, date, minutes }] for occurrences whose reminder time has passed in the last `window` ms and isn't in `sent`. */
function dueReminders(list, sent, now = new Date(), window = 36 * 3600e3) {
  const out = [];
  const t = now.getTime();
  const from = ymd(new Date(t - 2 * DAY));
  const to = ymd(new Date(t + 366 * DAY));
  for (const e of list || [])
    for (const m of e.remind || [])
      for (const d of occurrences(e, from, to)) {
        const [h, mi] = e.allDay ? [9, 0] : String(e.start).split(':').map(Number);
        const at = parse(d);
        at.setHours(h, mi, 0, 0);
        const fire = at.getTime() - m * 60e3;
        const key = `${e.id}:${d}:${m}`;
        if (fire <= t && t - fire < window && !sent.has(key)) out.push({ key, event: e, date: d, minutes: m });
      }
  return out;
}

// ---------- Storage and the app (Electron) ----------
const deps = {
  // The home profile's study folder (synced between the person's devices) and this computer's own folder.
  // (School's study folder while School is on, so the phone gets them with the classes; else this pack's own folder.)
  studyDir: () => require('../../../electron/core/packs/api.cjs').ask('study.dir') || '',
  ownDir: () => require('../../../electron/core/packs/api.cjs').pack('personal').dataDir(),
  localDir: () => require('electron').app.getPath('userData'),
  now: () => new Date(),
  // (The Calendar reads the feed again; a calendar a pack draws there hears the older message too.)
  changed: () => {
    require('../../../electron/core/packs/api.cjs').dates.changed('personal');
    require('electron').BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('scholar:changed'));
  }
};
/**
 * The folder the events are kept in. The synced study folder whenever School says where it is; this pack remembers
 * it (where.json in its own folder), so with School turned off the events stay on the Calendar: they are read from
 * the same file, which is still on disk. Never told of one (School was never on): this pack's own folder.
 */
function eventsDir() {
  const own = deps.ownDir();
  const mark = path.join(own, 'where.json');
  const asked = deps.studyDir();
  if (asked) {
    if (readJson(mark)?.dir !== asked) writeJson(mark, { dir: asked });
    return asked;
  }
  const last = readJson(mark)?.dir;
  return last && fs.existsSync(last) ? last : own;
}
const storeFile = () => path.join(eventsDir(), 'personal-events.json');
const localFile = () => path.join(deps.localDir(), 'personal-events.json');
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const writeJson = (f, v) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1));
  fs.renameSync(`${f}.tmp`, f);
};
/** The synced store { events: { id: event }, deleted: { id: at } }; the first time, the events kept on this PC move in. */
function store() {
  const v = readJson(storeFile());
  if (v && typeof v === 'object') return adopt({ events: v.events && typeof v.events === 'object' && !Array.isArray(v.events) ? v.events : {}, deleted: v.deleted && typeof v.deleted === 'object' ? v.deleted : {} });
  const old = readJson(localFile());
  const at = deps.now().toISOString();
  const events = Object.fromEntries((Array.isArray(old?.events) ? old.events : []).filter((e) => e?.id).map((e) => [e.id, { ...e, at: e.at || at }]));
  const fresh = { events, deleted: {} };
  if (Object.keys(events).length) writeJson(storeFile(), fresh);
  return adopt(fresh);
}
/**
 * Events added while they were kept in this pack's own folder (before School was ever on) join the synced store the
 * first time it is the one in use: per event the copy saved last, a later deletion kept. The own file is then set
 * aside (personal-events.json.joined), so this happens once.
 */
function adopt(v) {
  const own = path.join(deps.ownDir(), 'personal-events.json');
  if (path.resolve(own).toLowerCase() === path.resolve(storeFile()).toLowerCase()) return v;
  const mine = readJson(own);
  if (!mine || typeof mine.events !== 'object' || !mine.events) return v;
  for (const [id, e] of Object.entries(mine.events)) {
    const have = v.events[id];
    if (String(v.deleted[id] || '') > String(e.at || '')) continue;
    if (!have || String(have.at || '') < String(e.at || '')) v.events[id] = e;
  }
  for (const [id, at] of Object.entries(mine.deleted || {})) {
    if (v.events[id] && String(v.events[id].at || '') < String(at)) delete v.events[id];
    if (!v.events[id] && String(v.deleted[id] || '') < String(at)) v.deleted[id] = at;
  }
  writeJson(storeFile(), v);
  try {
    fs.renameSync(own, `${own}.joined`);
  } catch {}
  return v;
}
function read() {
  const local = readJson(localFile());
  return { events: Object.values(store().events).map(({ at, ...e }) => (void at, e)), sent: Array.isArray(local?.sent) ? local.sent : [] };
}
/** Save one event (or remove it: `gone`), stamped, in the synced store. */
function put(e, gone = false) {
  const v = store();
  const at = deps.now().toISOString();
  if (gone) {
    delete v.events[e];
    v.deleted[e] = at;
  } else {
    v.events[e.id] = { ...e, at };
    delete v.deleted[e.id];
  }
  writeJson(storeFile(), v);
}
const writeSent = (sent) => writeJson(localFile(), { sent: sent.slice(-2000) });
const changed = () => deps.changed();

function calendarItems({ from, to } = {}) {
  if (!DATE.test(String(from || '')) || !DATE.test(String(to || ''))) return [];
  return toItems(read().events, from, to);
}

let timer = null;
function checkReminders() {
  const v = read();
  const due = dueReminders(v.events, new Set(v.sent));
  if (!due.length) return;
  const { Notification } = require('electron');
  for (const r of due) {
    const when = new Date(`${r.date}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const time = r.event.allDay ? '' : ` at ${r.event.start}`;
    if (Notification.isSupported()) new Notification({ title: r.event.title, body: r.minutes === 0 ? `Now${time ? ` (${r.event.start})` : ''}` : `${when}${time}` }).show();
    v.sent.push(r.key);
  }
  writeSent(v.sent);
}

function register() {
  // (ipcMain through the pack's handle: its handlers go when the pack is turned off.)
  const pack = require('../../../electron/core/packs/api.cjs').pack('personal');
  const { ipc: ipcMain } = pack;
  pack.onUnload(() => (clearInterval(timer), (timer = null)));
  const { handleApp } = require('../../../electron/core/packs/api.cjs').ipcGuard;
  handleApp(ipcMain, 'personal:list', () => read().events);
  handleApp(ipcMain, 'personal:save', (_e, ev) => save(ev));
  handleApp(ipcMain, 'personal:delete', (_e, id) => (remove(id), true));
  clearInterval(timer);
  timer = setInterval(() => {
    try {
      checkReminders();
    } catch {}
  }, 60_000);
  timer.unref?.();
  setTimeout(() => {
    try {
      checkReminders();
    } catch {}
  }, 15_000).unref?.();
}

/** Save an event (the form's fields; with an id, that event is replaced) and tell the calendars. */
function save(ev) {
  const e = clean(ev);
  put(e);
  changed();
  return e;
}
/** Delete an event by id. False: there is none. */
function remove(id) {
  if (!read().events.some((e) => e.id === String(id))) return false;
  put(String(id), true);
  changed();
  return true;
}

module.exports = { register, calendarItems, read, put, save, remove, _test: { deps, store, clean, occurrences, daysOn, toItems, dueReminders } };
