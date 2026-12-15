// Where the student is in each "Teach me this" lesson (Kea 0.179): which of its questions they answered and how, where
// they pressed Continue, and which point was passed by. Opening a lesson again picks up there (chunks.cjs snapshot);
// "Start over" clears it.
//
// It is the student's own progress, so it is kept with the rest of it, in the study folder:
//   study/teach-place.json   { [key]: { at, sections: { [message]: { q, tries, p?, go?, skip? } }, done?, cleared? } }
//     key       "<class code>|<chapter>|<concept id>"
//     message   the message's fingerprint (chunks.cjs plan), or "legacy:<n>" for a lesson saved before 0.179
//     q         a short hash of the message's question: tries are shown again only on that same question
//     tries     the tries in order: a number is the choice picked, a string the answer typed (at most 4)
//     p         the message is passed (answered right, or Continue after two misses, or it has no question)
//     go        Continue was pressed after two misses
//     skip      the message couldn't be written and was passed by
//     done      when the lesson was finished
//     cleared   "Start over" was chosen (an empty entry that is newer than any other copy)
// Between the person's computers: per lesson, the copy saved last (merge(), for studyMerge.cjs). Small on purpose: the
// messages themselves are not in here (they are in the class's library, chunks.cjs).
const path = require('path');
const lib = require('./library.cjs');

const FILE = 'teach-place.json';
const MAX_TRIES = 4;

const deps = {
  dir: () => path.join(require('./profiles.cjs').paths().dir, 'study'),
  now: () => new Date().toISOString(),
};
const file = () => path.join(deps.dir(), FILE);
const read = () => {
  const f = lib.readJson(file(), null);
  return f && typeof f === 'object' && !Array.isArray(f) ? f : {};
};
const keyOf = (code, chapter, conceptId) => `${code}|${chapter}|${conceptId}`;

/** A try as it is kept: the choice's number, or the words typed. Null for anything else. */
const tryIn = (t) => (Number.isInteger(t?.picked) && t.picked >= 0 && t.picked < 26 ? t.picked : typeof t?.typed === 'string' && t.typed.trim() ? t.typed.slice(0, 200) : null);
/** A kept try as the chat has it. */
const tryOut = (t) => (typeof t === 'number' ? { picked: t } : { typed: String(t) });

/** One lesson's place, or null. */
function get(key) {
  const e = read()[key];
  return e && typeof e === 'object' && e.sections && typeof e.sections === 'object' ? e : null;
}
/** Save where one message of a lesson stands: { q, tries: [{ picked } | { typed }], passed, continued, skipped }. */
function put(key, message, { q = '', tries = [], passed = false, continued = false, skipped = false } = {}) {
  const all = read();
  const was = all[key] && typeof all[key] === 'object' && all[key].sections ? all[key] : { sections: {} };
  const kept = (Array.isArray(tries) ? tries : []).map(tryIn).filter((t) => t != null).slice(0, MAX_TRIES);
  const { cleared: _c, ...rest } = was;
  all[key] = { ...rest, at: deps.now(), sections: { ...was.sections, [message]: { q: String(q || ''), tries: kept, ...(passed ? { p: 1 } : {}), ...(continued ? { go: 1 } : {}), ...(skipped ? { skip: 1 } : {}) } } };
  lib.writeJson(file(), all);
  return true;
}
/** The lesson was finished. True the first time (since it was last started over). */
function finish(key) {
  const all = read();
  const was = all[key] && typeof all[key] === 'object' && all[key].sections ? all[key] : { sections: {} };
  if (was.done) return false;
  const { cleared: _c, ...rest } = was;
  const at = deps.now();
  all[key] = { ...rest, at, done: at };
  lib.writeJson(file(), all);
  return true;
}
/** "Start over": nothing answered, nothing passed. Kept as an empty entry so the other computers start over too. */
function clear(key) {
  const all = read();
  all[key] = { at: deps.now(), sections: {}, cleared: true };
  lib.writeJson(file(), all);
  return true;
}
/**
 * Two computers' copies of the file as one: per lesson, the copy saved last. Pure. { merged, changed } (`changed`:
 * `base` gained something).
 */
function merge(base, other) {
  const merged = { ...(base && typeof base === 'object' ? base : {}) };
  let changed = false;
  for (const [k, e] of Object.entries(other && typeof other === 'object' ? other : {})) {
    if (!e || typeof e !== 'object' || !e.sections) continue;
    if (!merged[k] || String(e.at || '') > String(merged[k].at || '')) {
      if (JSON.stringify(e) !== JSON.stringify(merged[k])) changed = true;
      merged[k] = e;
    }
  }
  return { merged, changed };
}

module.exports = { FILE, MAX_TRIES, keyOf, get, put, finish, clear, merge, tryOut, _test: { deps, file } };
