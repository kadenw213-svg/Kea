// Study progress from two devices, merged so nothing done on either is lost. Pure functions over the contents of the
// study folder's progress files, used by Kea on the PC (another computer's or the phone's progress coming in) and by
// Kea on the phone (the PC's copy coming in under what was done on the phone).
//
//   attempts.json   { setId: [{ at, score, total, n, items }] }   every attempt kept (spaced review's under `review`)
//   cards.json      { setId: { known, at } }                       the newer one
//   stars.json      { key: true }                                  rebuilt from stars-log.json, newest change winning
//   stars-log.json  { key: { on, at } }
//   learn.json      { setId: { cardKey: level, _at } }             the newer one (no `_at` yet: the higher level per card)
//   match.json      { setId: ms }                                  the faster time
//   review.json     { key: { box, due, last, lapses, first } }     the one reviewed last
//   deleted.json    { setId: at }                                  sets deleted on any device: their progress goes too
//   teach.json      { key: [lesson] }                              Teach lessons from every device (by lesson id; the
//                                                                  copy with more follow-ups when both have one)
//   mastery.json    { courseId: { _at, items, tests } }            made-by-you classes' mastery (mastery.cjs): the
//                                                                  copy saved last, per class
//   personal-events.json { events: { id: event }, deleted: { id: at } }  personal calendar events (personalEvents.cjs):
//                                                                  per event the copy saved last; a deletion wins over
//                                                                  any copy saved before it (M1, audit 2026-12-11)

const PROGRESS = ['attempts.json', 'cards.json', 'stars.json', 'stars-log.json', 'learn.json', 'match.json', 'review.json', 'deleted.json', 'teach.json', 'mastery.json', 'personal-events.json', 'teach-place.json'];

/** Merge `other` into `base` (both { file: contents }), returning the merged files and whether `base` changed. */
function mergeProgress(base, other) {
  const out = {};
  let changed = false;
  const b = (f) => (base[f] && typeof base[f] === 'object' ? base[f] : {});
  const o = (f) => (other[f] && typeof other[f] === 'object' ? other[f] : {});

  const attempts = { ...b('attempts.json') };
  for (const [id, list] of Object.entries(o('attempts.json'))) {
    const have = new Set((attempts[id] || []).map((a) => a.at));
    const add = (Array.isArray(list) ? list : []).filter((a) => a?.at && !have.has(a.at));
    if (add.length) {
      attempts[id] = [...(attempts[id] || []), ...add].sort((x, y) => String(x.at).localeCompare(String(y.at)));
      changed = true;
    }
  }
  out['attempts.json'] = attempts;

  const cards = { ...b('cards.json') };
  for (const [id, c] of Object.entries(o('cards.json')))
    if (c && (!cards[id] || String(c.at || '') > String(cards[id].at || ''))) {
      if (JSON.stringify(c) !== JSON.stringify(cards[id])) changed = true;
      cards[id] = c;
    }
  out['cards.json'] = cards;

  // Stars: a star set before there was a log counts as starred at the start of time, so any logged change wins.
  const log = { ...b('stars-log.json') };
  for (const k of Object.keys(b('stars.json'))) if (!log[k]) log[k] = { on: true, at: '' };
  for (const [k, e] of Object.entries(o('stars-log.json')))
    if (e && String(e.at || '') > String(log[k]?.at || '')) {
      if (!log[k] || log[k].on !== !!e.on) changed = true;
      log[k] = { on: !!e.on, at: e.at };
    }
  for (const k of Object.keys(o('stars.json')))
    if (!log[k]) {
      log[k] = { on: true, at: '' };
      changed = true;
    }
  out['stars-log.json'] = log;
  out['stars.json'] = Object.fromEntries(Object.entries(log).filter(([, e]) => e.on).map(([k]) => [k, true]));

  // Learn: the copy saved last wins, so a reset or a miss on one device isn't undone by the other's older levels. A copy
  // from before Learn kept its time (no `_at`) is merged the old way, the higher level per card.
  const learn = { ...b('learn.json') };
  for (const [id, levels] of Object.entries(o('learn.json'))) {
    if (!levels || typeof levels !== 'object') continue;
    const had = learn[id] && typeof learn[id] === 'object' ? learn[id] : null;
    if (had && had._at && levels._at) {
      if (String(levels._at) > String(had._at)) {
        if (JSON.stringify(levels) !== JSON.stringify(had)) changed = true;
        learn[id] = levels;
      }
      continue;
    }
    if (!had && levels._at) {
      learn[id] = levels;
      changed = true;
      continue;
    }
    const cur = { ...(had || {}) };
    for (const [i, lv] of Object.entries(levels))
      if (i === '_at') {
        if (String(lv) > String(cur._at || '')) cur._at = lv;
      } else if (!(Number(cur[i]) >= Number(lv))) {
        cur[i] = lv;
        changed = true;
      }
    learn[id] = cur;
  }
  out['learn.json'] = learn;

  const match = { ...b('match.json') };
  for (const [id, ms] of Object.entries(o('match.json')))
    if (Number(ms) > 0 && !(Number(match[id]) <= Number(ms))) {
      match[id] = ms;
      changed = true;
    }
  out['match.json'] = match;

  const review = { ...b('review.json') };
  for (const [k, r] of Object.entries(o('review.json')))
    if (r && String(r.last || '') > String(review[k]?.last || '')) {
      review[k] = r;
      changed = true;
    }
  out['review.json'] = review;

  /** Try one answers from both copies of a lesson, each once (by time and choice), oldest first, at most 20. */
  const unionTries = (a, b) => {
    const all = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].filter((t) => t && typeof t === 'object');
    const seen = new Set();
    return all.filter((t) => { const key = `${t.at}|${t.i}|${JSON.stringify(t.picked)}`; return seen.has(key) ? false : (seen.add(key), true); }).sort((x, y) => String(x.at || '').localeCompare(String(y.at || ''))).slice(-20);
  };
  // Teach lessons: every lesson written on either device, kept per question (newest five).
  const teach = { ...b('teach.json') };
  for (const [k, list] of Object.entries(o('teach.json'))) {
    if (!Array.isArray(list)) continue;
    const mine = Array.isArray(teach[k]) ? [...teach[k]] : [];
    let touched = false;
    for (const l of list) {
      if (!l || typeof l.id !== 'string') continue;
      const i = mine.findIndex((x) => x && x.id === l.id);
      if (i < 0) mine.push(l);
      else if ((l.followups || []).length > (mine[i].followups || []).length) mine[i] = { ...l, tries: unionTries(mine[i].tries, l.tries) };
      // (Kea 0.128: Try one answers made on the other device are kept too, joined by time.)
      else if (unionTries(mine[i].tries, l.tries).length > (mine[i].tries || []).length) mine[i] = { ...mine[i], tries: unionTries(mine[i].tries, l.tries) };
      else continue;
      touched = true;
    }
    if (touched) {
      teach[k] = mine.sort((x, y) => String(x.at || '').localeCompare(String(y.at || ''))).slice(-5);
      changed = true;
    }
  }
  out['teach.json'] = teach;

  // Mastery (made-by-you classes): per class, the copy saved last (a reset after a failed test isn't undone by the
  // other device's older progress).
  // (Kea 0.179, madeMerge.cjs: a made class's probe, lesson and test results, `made`, are merged part by part, so a
  // test passed on one computer is never lost to the other's later save.)
  const mastery = { ...b('mastery.json') };
  for (const [id, m] of Object.entries(o('mastery.json'))) {
    if (!m || typeof m !== 'object') continue;
    const r = require('./madeMerge.cjs').mergeClass(mastery[id], m);
    if (r.changed) {
      mastery[id] = r.value;
      changed = true;
    }
  }
  out['mastery.json'] = mastery;

  // Where the student is in each Teach me this lesson (Kea 0.179): per lesson, the copy saved last (teachPlaceMerge.cjs).
  {
    const tp = require('./teachPlaceMerge.cjs').merge(b('teach-place.json'), o('teach-place.json'));
    out['teach-place.json'] = tp.merged;
    if (tp.changed) changed = true;
  }

  // Personal calendar events: per event the copy saved last (`at`); a deletion (`deleted`) removes any copy saved
  // before it, so another device's older copy can't bring it back.
  const pb = b('personal-events.json');
  const po = o('personal-events.json');
  const events = { ...(pb.events && typeof pb.events === 'object' ? pb.events : {}) };
  const gone = { ...(pb.deleted && typeof pb.deleted === 'object' ? pb.deleted : {}) };
  for (const [id, at] of Object.entries(po.deleted && typeof po.deleted === 'object' ? po.deleted : {}))
    if (typeof at === 'string' && !(String(gone[id] || '') >= at)) {
      gone[id] = at;
      changed = true;
    }
  for (const [id, e] of Object.entries(po.events && typeof po.events === 'object' ? po.events : {}))
    if (e && typeof e === 'object' && String(e.at || '') > String(events[id]?.at || '') && !(String(gone[id] || '') >= String(e.at || ''))) {
      events[id] = e;
      changed = true;
    }
  for (const id of Object.keys(gone))
    if (events[id] && String(events[id].at || '') <= gone[id]) {
      delete events[id];
      changed = true;
    }
  out['personal-events.json'] = { events, deleted: gone };

  // Deleted sets, on either device: kept as a list, and their attempts, cards, Learn levels and best time dropped, so
  // the other device's older copy can't bring them back.
  const deleted = { ...b('deleted.json') };
  for (const [id, at] of Object.entries(o('deleted.json')))
    if (typeof at === 'string' && !(String(deleted[id] || '') >= at)) {
      deleted[id] = at;
      changed = true;
    }
  out['deleted.json'] = deleted;
  for (const id of Object.keys(deleted))
    for (const f of ['attempts.json', 'cards.json', 'learn.json', 'match.json'])
      if (out[f][id] !== undefined) {
        delete out[f][id];
        changed = true;
      }

  return { files: out, changed };
}

module.exports = { PROGRESS, mergeProgress };
