// The side-by-side check: what the scan engine's class database holds for a class, against what the class sync read
// for it (its snapshot). The engine is removed only when, on the person's real classes, the sync has everything the
// database has, on the same days. This says, item by item, whether it does.
//
// The gate (`ready`) is strict, since 2026-12-25: the new reading replaces the scan only when it is the same
// calendar, not when it is close.
//   - every dated item counts: readings and class meetings as well as graded work;
//   - an item only the new side has counts (an extra is a wrong calendar too);
//   - a different kind counts, and so does a different due time;
//   - the scan engine's other duties must each be shown to be kept (PARITY): a duty nobody checked is not kept.
//
//   same          the same work on the same day
//   dateDiffers   the same work, on different days (each one is a problem to look at)
//   onlyOld       in the database, not in the sync (graded work here means the sync isn't ready)
//   onlyNew       in the sync, not in the database (often right: work the scan hadn't picked up)
//   undatedOld    database items with no date (never counted against the sync)
//   timeDiffers   the same work on the same day, due at a different time
//   parity        the engine's other duties: [{ duty, ok: true | false | null (not checked), note }]
// No Electron in here.
'use strict';

const WORK = new Set(['assignment', 'paper', 'draft', 'project', 'presentation', 'peer_review', 'lab_handout', 'discussion', 'quiz', 'pre_lab_quiz', 'exam', 'final_exam', 'lab_practical']);
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Whether two titles name the same piece of work (db.cjs sameWork: the shorter's words in the longer, in order, numbers kept with their word). */
function sameWork(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const wa = a.split(' ');
  const wb = b.split(' ');
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (short.length === 1 && (long.length > 2 || short[0].length < 5)) return false;
  const nums = (w) => w.filter((x) => /^\d+$/.test(x)).join(' ');
  if (short.length >= 5 && nums(short) && short.filter((w) => long.includes(w)).length >= 0.8 * short.length) return true;
  let at = -1;
  for (let k = 0; k < short.length; k++) {
    const w = short[k];
    let i = long.indexOf(w, at + 1);
    if (/^\d/.test(w) && k > 0) while (i >= 0 && long[i - 1] !== short[k - 1]) i = long.indexOf(w, i + 1);
    if (i < 0) return false;
    at = i;
  }
  return true;
}

/** The sync's entries that are things with a place on the calendar (not an announcement, a grade or a plain page). */
const datedEntries = (entries) => (entries || []).filter((e) => !['announcement', 'grade', 'page'].includes(e.kind) || (e.kind === 'page' && e.date));

/** The scan engine's duties beyond dated items. The new reading must keep each one before it replaces the scan. */
const PARITY = [
  { duty: 'hiddenWork', about: 'graded work the class site hides is still found and kept' },
  { duty: 'handInLinks', about: 'every piece of work that is handed in keeps its hand-in link' },
  { duty: 'extensions', about: 'the student’s own extended due dates stand' },
  { duty: 'curriculum', about: 'chapters, outcomes and the weekly readings are kept' },
  { duty: 'history', about: 'every change to an item is in its history' }
];
/** Kinds that mean the same thing for the calendar (a class meeting is a class meeting). */
const KIND_GROUP = { lecture: 'meeting', lab: 'meeting', recitation: 'meeting', seminar: 'meeting', event: 'meeting', reading: 'reading', weekly_reading: 'reading', break: 'day-off', no_class: 'day-off' };
const kindOf = (k) => KIND_GROUP[k] || k;
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

/**
 * Compare one class.
 *   old: [{ id, kind, title, date, time }]   the database's items (superseded and cancelled ones left out)
 *   now: entries (sync/normalize.cjs)
 *   o.parity: [{ duty, ok, note }] for the duties that were checked (the rest count as not checked)
 * → { old, now, same, dateDiffers, kindDiffers, timeDiffers, onlyOld, onlyNew, undatedOld, parity, score, ready, why }
 */
function compareClass(old, now, o = {}) {
  const fresh = datedEntries(now).map((e) => ({ e, key: norm(e.title), used: false }));
  const dated = old.filter((i) => i.date);
  const undatedOld = old.filter((i) => !i.date).map(brief);
  const same = [];
  const dateDiffers = [];
  const kindDiffers = [];
  const timeDiffers = [];
  const onlyOld = [];
  const left = [];
  // The same title on the same day first, so two quizzes with alike names each find their own.
  for (const i of dated) {
    const k = norm(i.title);
    const hit = fresh.find((f) => !f.used && f.e.date === i.date && (f.key === k || sameWork(f.key, k)));
    if (hit) {
      hit.used = true;
      same.push({ ...brief(i), key: hit.e.key });
      if (kindOf(hit.e.kind) !== kindOf(i.kind)) kindDiffers.push({ ...brief(i), now: hit.e.kind });
      // (A due time counts when the scan has one: work due at 5 PM that the new side has at midnight is wrong.)
      if (hhmm(i.time) && hhmm(i.time) !== hhmm(hit.e.time)) timeDiffers.push({ ...brief(i), time: hhmm(i.time), now: hhmm(hit.e.time) || null });
    } else left.push(i);
  }
  for (const i of left) {
    const k = norm(i.title);
    const hit = fresh.find((f) => !f.used && (f.key === k || sameWork(f.key, k)));
    if (hit) {
      hit.used = true;
      dateDiffers.push({ ...brief(i), now: hit.e.date || null, key: hit.e.key });
    } else onlyOld.push(brief(i));
  }
  const onlyNew = fresh.filter((f) => !f.used).map((f) => ({ kind: f.e.kind, title: f.e.title, date: f.e.date || null, key: f.e.key }));
  const missedWork = onlyOld.filter((i) => WORK.has(i.kind));
  const extras = onlyNew.filter((x) => x.date);
  const parity = PARITY.map((d) => {
    const got = (o.parity || []).find((x) => x.duty === d.duty);
    return { duty: d.duty, about: d.about, ok: got ? got.ok : null, note: got ? got.note || '' : 'not checked' };
  });
  const why = [
    onlyOld.length ? `${onlyOld.length} in the scan only (${missedWork.length} graded)` : '',
    dateDiffers.length ? `${dateDiffers.length} on a different day` : '',
    extras.length ? `${extras.length} only in the new reading` : '',
    kindDiffers.length ? `${kindDiffers.length} of a different kind` : '',
    timeDiffers.length ? `${timeDiffers.length} due at a different time` : '',
    ...parity.filter((p) => p.ok !== true).map((p) => `${p.duty}: ${p.ok === false ? p.note || 'not kept' : 'not checked'}`)
  ].filter(Boolean);
  return {
    old: old.length,
    now: fresh.length,
    same: same.length,
    dateDiffers,
    kindDiffers,
    timeDiffers,
    onlyOld,
    onlyNew,
    undatedOld,
    score: dated.length ? Math.round((same.length / dated.length) * 1000) / 10 : 100,
    parity,
    // Ready: the same calendar (nothing missing, nothing extra, the same days, kinds and due times) and every one of
    // the engine's other duties shown to be kept.
    ready: !why.length,
    why
  };
}
const brief = (i) => ({ kind: i.kind, title: i.title, date: i.date || null });

/** The whole report as plain text. `classes`: [{ code, result }]. */
function words(classes) {
  const out = [];
  for (const { code, result: r } of classes) {
    out.push(`${code}: ${r.ready ? 'matches' : 'does not match yet'}: ${r.same} of ${r.old - r.undatedOld.length} dated items the same (${r.score}%); the sync read ${r.now}.`);
    const list = (head, rows, f) => {
      if (rows.length) out.push(`  ${head}:`, ...rows.slice(0, 40).map((x) => `    - ${f(x)}`), ...(rows.length > 40 ? [`    … and ${rows.length - 40} more`] : []));
    };
    list('Different days', r.dateDiffers, (x) => `${x.title} (${x.kind}): the scan has ${x.date}, the sync ${x.now || 'no date'}`);
    list('Only in the old scan', r.onlyOld, (x) => `${x.title} (${x.kind}, ${x.date})`);
    list('Only in the new sync', r.onlyNew, (x) => `${x.title} (${x.kind}, ${x.date || 'no date'})`);
    list('A different kind', r.kindDiffers, (x) => `${x.title}: the scan says ${x.kind}, the sync ${x.now}`);
    list('Due at a different time', r.timeDiffers || [], (x) => `${x.title} (${x.date}): the scan says ${x.time}, the sync ${x.now || 'no time'}`);
    list('The scan’s other duties', (r.parity || []).filter((p) => p.ok !== true), (p) => `${p.about}: ${p.ok === false ? p.note || 'not kept' : 'not checked'}`);
    list('In the old scan with no date (not counted)', r.undatedOld, (x) => `${x.title} (${x.kind})`);
  }
  const ready = classes.filter((c) => c.result.ready).length;
  out.push('', `${ready} of ${classes.length} class${classes.length === 1 ? '' : 'es'} match.`);
  return out.join('\n');
}

module.exports = { compareClass, words, sameWork, norm, WORK, PARITY, datedEntries };
