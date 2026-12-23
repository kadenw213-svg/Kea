// core/dates: one feed of dated items (docs/contracts/stage4.md section 6; build plan 1.3, "The calendar"). The core
// has no calendar screen: it only holds the feed. A pack that is on provides what it knows has a date (School:
// classes and due work; Work: shifts and expiring certifications; Personal: the person's own events) with
// ctx.dates.provide(fn), and anyone may read the feed: School's calendar screen, the Personal agenda, the calendar
// tools and triggers. Packs never read each other; they meet here.
//
// A provider is a function, asked each time someone reads: it answers from what the pack already keeps on this PC, so
// a read never waits on the network and nothing is stored twice. A pack that is turned off is no longer asked, so its
// items leave the feed at once. When what a pack would answer has changed, it calls changed('<its id>') and the
// readers ask again.
//
//   const dates = require('<core>/dates/index.cjs');         // a pack: require(api).dates
//   const items = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
//   dates.changed('work');
//   const stop = dates.publish('gcal', ({ from, to }) => items);   // the core's own publishers (packs use ctx.dates.provide)
//
// A dated item, as a provider gives it (its own extra fields pass through untouched):
//   { id        unique within the pack
//     kind      'due' | 'class' | 'exam' | 'shift' | 'event' | …
//     title
//     start     an ISO date ('2026-12-23': all day) or date-time
//     end?      all day: the last day, included. Timed: when it ends (a date-time)
//     allDay?   group? (a class, an organization)   done?   open? { place?, args? } (what opens it in Kea) }
// and as a reader gets it, with these filled in here:
//   { pack      who gave it
//     allDay    true when start is a date
//     date      'YYYY-MM-DD', its first day on this PC's clock
//     dateEnd?  its last day, when it lasts more than one }
'use strict';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE = /^[a-z][a-z0-9-]{0,39}$/;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const published = new Map(); // source -> provider (the core's own)
const listeners = new Set();
let send = null; // tells the window (set by register)
let packProviders = () => {
  // (The pack loader: what loaded packs gave ctx.dates.provide. Not there in a test that loads this file alone.)
  try {
    return require('../packs/loader.cjs').datedProviders();
  } catch {
    return [];
  }
};

/** A start or end as { day, timed }: a date is itself; a date-time is its day on this PC's clock. null: not a date. */
function when(v) {
  const s = String(v ?? '');
  if (DATE.test(s)) return { day: s, timed: false };
  const t = s.length >= 10 ? new Date(s) : null;
  return t && !Number.isNaN(t.getTime()) ? { day: ymd(t), timed: true, at: t } : null;
}

/** One provider's answer as dated items: anything without an id, a title and a real start is left out. */
function clean(pack, list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id ?? '');
    const title = String(raw.title ?? '').trim();
    const a = when(raw.start);
    if (!id || !title || !a || seen.has(id)) continue;
    seen.add(id);
    const item = { ...raw, id, pack, title, kind: String(raw.kind || 'event'), start: String(raw.start), allDay: !a.timed, date: a.day };
    delete item.dateEnd;
    const b = when(raw.end);
    if (!(b && b.timed === a.timed && (b.timed ? b.at > a.at : b.day > a.day))) delete item.end;
    else {
      // (A timed item that ends at midnight ends on the day before.)
      const last = b.timed ? ymd(new Date(b.at.getTime() - 1)) : b.day;
      if (last > a.day) item.dateEnd = last;
    }
    out.push(item);
  }
  return out;
}

const within = (i, from, to) => (!to || i.date <= to) && (!from || (i.dateEnd || i.date) >= from);
const sortKey = (i) => `${i.date} ${i.allDay ? '' : pad(new Date(i.start).getHours()) + ':' + pad(new Date(i.start).getMinutes())}`;
const order = (a, b) => {
  const x = sortKey(a);
  const y = sortKey(b);
  return x !== y ? (x < y ? -1 : 1) : a.title.localeCompare(b.title);
};

/** Everyone who gives items now: [[source, provider]], loaded packs first. A pack's id wins over a core source. */
function providers() {
  const all = new Map();
  for (const p of packProviders() || []) if (p && typeof p.fn === 'function') all.set(String(p.pack), p.fn);
  for (const [s, fn] of published) if (!all.has(s)) all.set(s, fn);
  return [...all];
}

/**
 * The core's own publishers (packs use ctx.dates.provide): `provider({ from, to })` answers this source's items for
 * those days (both included; either may be ''). One provider a source: publishing again replaces it. Returns the
 * function that stops it.
 */
function publish(source, provider) {
  if (!SOURCE.test(String(source || ''))) throw new Error(`A dates source is a short lowercase id, not "${source}".`);
  if (typeof provider !== 'function') throw new Error('A dates publisher is a function.');
  published.set(source, provider);
  changed(source);
  return () => {
    if (published.get(source) === provider) (published.delete(source), changed(source));
  };
}

/** Who gives items now. */
const sources = () => providers().map(([s]) => s);

/**
 * The feed for these days, earliest first. `q.pack` (one id or a list) keeps only those; `q.except` leaves some out
 * (a pack that draws its own items itself). A provider that fails never holds up the others: its items are missing
 * from this answer and the failure is logged.
 */
async function items(q = {}) {
  const from = DATE.test(String(q.from || '')) ? q.from : '';
  const to = DATE.test(String(q.to || '')) ? q.to : '';
  const only = q.pack ? new Set([].concat(q.pack)) : null;
  const except = new Set(q.except ? [].concat(q.except) : []);
  const asked = providers().filter(([s]) => (!only || only.has(s)) && !except.has(s));
  const answers = await Promise.all(
    asked.map(async ([source, provider]) => {
      try {
        return clean(source, await provider({ from, to })).filter((i) => within(i, from, to));
      } catch (e) {
        console.warn(`dates: ${source} could not answer`, e?.message || e);
        return [];
      }
    })
  );
  return answers.flat().sort(order);
}

/** A source's items changed (no source: any of them, as when a pack is turned on or off): readers ask again. */
function changed(source = '') {
  for (const cb of [...listeners]) {
    try {
      cb(source);
    } catch (e) {
      console.warn('dates: a listener failed', e?.message || e);
    }
  }
  try {
    send?.(source);
  } catch {}
}

/** Hear about changes in the main process. Returns the function that stops listening. */
function onChanged(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The window's half: window.api.dates (core/ipc/dates.preload.cjs). A pack turned on or off changes the feed. */
function register() {
  const { ipcMain, BrowserWindow } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'dates:items', (_e, q) => items(q || {}));
  handleApp(ipcMain, 'dates:sources', () => sources());
  send = (source) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('dates:changed', source);
  };
  try {
    require('../packs/loader.cjs').onChange(() => changed(''));
  } catch {}
}

module.exports = {
  register,
  publish,
  sources,
  items,
  changed,
  onChanged,
  _test: {
    clean,
    packs: (fn) => (packProviders = fn),
    reset: () => (published.clear(), listeners.clear(), (send = null), (packProviders = () => []))
  }
};
