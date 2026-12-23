// core/dates: one feed of dated items (build plan 1.3, "The calendar"). The core has no calendar screen: it only
// holds the feed. A pack publishes what it knows has a date (School: classes and due work; Work: shifts and expiring
// certifications; Personal: the person's own events) and anyone may read it: School's calendar screen, the Personal
// agenda, the calendar tools and triggers. Packs never read each other; they meet here.
//
// A publisher is a function, asked each time someone reads: it answers from what the pack already keeps on this PC,
// so a read never waits on the network and nothing is stored twice. When what it would answer has changed, the pack
// calls changed(source) and the readers ask again.
//
//   const dates = require('<core>/dates/index.cjs');
//   const stop = dates.publish('work', ({ from, to }) => items);   // may return a promise
//   dates.changed('work');                                         // its items changed
//   const items = await dates.items({ from: '2027-01-01', to: '2027-01-31' });
//   stop();                                                        // the pack was turned off: its items are gone at once
//
// A dated item (the fields every reader can count on; a publisher's own extra fields pass through untouched):
//   { id        unique within its source
//     source    the publisher's id ('school' | 'work' | 'personal' | a pack's id), set here
//     kind      what it is, in the publisher's own words ('shift', 'cert', 'event', 'due', 'class'…)
//     title
//     date      'YYYY-MM-DD', its (first) day on this PC's clock
//     dateEnd?  'YYYY-MM-DD', the last day, when it lasts several
//     start?    'HH:MM', end? 'HH:MM' (none: all day)
//     group?    { id, label }: the class, organization or calendar it belongs to
//     location?, description?, links?: [{ label, url, kind? }] }
'use strict';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const SOURCE = /^[a-z][a-z0-9-]{0,39}$/;

const publishers = new Map(); // source -> provider
const listeners = new Set();
let send = null; // tells the window (set by register)

/** One publisher's answer as dated items: anything without an id, a title and a date is left out. */
function clean(source, list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id ?? '');
    const title = String(raw.title ?? '').trim();
    if (!id || !title || !DATE.test(String(raw.date || '')) || seen.has(id)) continue;
    seen.add(id);
    const item = { ...raw, id, source, title, kind: String(raw.kind || 'event') };
    if (!(DATE.test(String(raw.dateEnd || '')) && raw.dateEnd > raw.date)) delete item.dateEnd;
    if (!TIME.test(String(raw.start || ''))) (delete item.start, delete item.end);
    else if (!TIME.test(String(raw.end || ''))) delete item.end;
    out.push(item);
  }
  return out;
}

const within = (i, from, to) => (!to || i.date <= to) && (!from || (i.dateEnd || i.date) >= from);
const order = (a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.start || '') !== (b.start || '') ? ((a.start || '') < (b.start || '') ? -1 : 1) : a.title.localeCompare(b.title));

/**
 * Start publishing: `provider({ from, to })` answers this source's items for those days (both included; either may
 * be missing). One provider a source: publishing again replaces it. Returns the function that stops it.
 */
function publish(source, provider) {
  if (!SOURCE.test(String(source || ''))) throw new Error(`A dates source is a short lowercase id, not "${source}".`);
  if (typeof provider !== 'function') throw new Error('A dates publisher is a function.');
  publishers.set(source, provider);
  changed(source);
  return () => {
    if (publishers.get(source) === provider) unpublish(source);
  };
}

/** Stop a source: its items leave the feed at once (a pack turned off). */
function unpublish(source) {
  if (publishers.delete(source)) changed(source);
}

/** Who is publishing now. */
const sources = () => [...publishers.keys()];

/**
 * The feed for these days, earliest first. `q.source` (one id or a list) keeps only those publishers; `q.except`
 * leaves some out (a pack that draws its own items itself). A publisher that fails or is slow never holds up the
 * others: its items are missing from this answer and the failure is logged once per read.
 */
async function items(q = {}) {
  const from = DATE.test(String(q.from || '')) ? q.from : '';
  const to = DATE.test(String(q.to || '')) ? q.to : '';
  const only = q.source ? new Set([].concat(q.source)) : null;
  const except = new Set(q.except ? [].concat(q.except) : []);
  const asked = [...publishers].filter(([s]) => (!only || only.has(s)) && !except.has(s));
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

/** A source's items changed: everyone reading the feed asks again. */
function changed(source) {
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

/** The window's half: window.api.dates (core/ipc/dates.preload.cjs). */
function register() {
  const { ipcMain, BrowserWindow } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'dates:items', (_e, q) => items(q || {}));
  handleApp(ipcMain, 'dates:sources', () => sources());
  send = (source) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('dates:changed', source);
  };
}

module.exports = { register, publish, unpublish, sources, items, changed, onChanged, _test: { clean, reset: () => (publishers.clear(), listeners.clear(), (send = null)) } };
