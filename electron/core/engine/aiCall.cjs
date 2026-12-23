// What every study call to Kea's own AI shares (Kea 0.179, the 2026-12-15 audit). Three small things, used by the
// concept maps, the practice questions, and the teaching calls:
//
// 1. Which model may answer. Each job runs on the model that won a blind test for it, and asks for exactly that one
//    (x-kea-strict-model: 1). When the Kea account server says it may not run that model, Kea used to ask again
//    without insisting and took whatever the server picked. Now it asks again only for another model on that job's
//    own tested list, still insisting; with none, the answer is a plain "unavailable": strictCall().
// 2. The label a call carries (x-kea-conv), which the Kea account keeps per account for the usage review. It named the
//    class and the idea. Now it is a code: the same class and idea always give the same code on this computer (so
//    a conversation's calls still group), and nobody can read the class or the idea back from it: conv().
// 3. Telling the Kea account whether a shared lesson passed Kea's checks, so an answer that failed them is never
//    handed to a classmate (Kea account server 0.38): LESSON_CHECK and confirmLesson().
const crypto = require('crypto');
const { OPUS, SONNET } = require('../governor/usage.cjs');

// ---------- 1. The models each job may run on ----------
// Only models that passed a blind side-by-side test for that job (memory: test-before-cheaper-model). Add a model here
// only with its test's result in research/; the first one is the job's own.
const TESTED = {
  'concept-map': [OPUS],
  questions: [OPUS],
  'question-spare': [OPUS],
  lesson: [OPUS], // a teaching message, a rewrite of one
  'lesson-ask': [SONNET], // "Ask about this": Sonnet 5.5 won its test; Opus was never tested for asks
  'note-check': [OPUS],
};
const UNAVAILABLE = 'This isn’t available right now. Try again in a minute.';

const deps = {
  explainKea: (err) => require('./keaAccountEngine.cjs').explain(err),
  settings: () => require('../settings.cjs'),
  hub: () => require('../account/hub.cjs'),
};

/** The models `job` may run on, its own first. An unknown job has none: it must be added with its test. */
const testedFor = (job) => TESTED[job] || [];
/** Whether the Kea account server refused the call for its model (never for the allowance, sign-in or the network). */
function modelRefused(err) {
  let code = '';
  try {
    code = String(deps.explainKea(err)?.code || '');
  } catch {}
  return /model/i.test(code);
}
/** The models the server said it allows for this kind of call, when it said (KeaC 0.36: `allowed`). */
function allowedBy(err) {
  const list = err?.error?.allowed ?? err?.error?.error?.allowed;
  return Array.isArray(list) ? list.filter((m) => typeof m === 'string') : null;
}
/**
 * The model to ask for next after `asked` was refused: the next one on the job's tested list that the server allows
 * (or, when the server didn't say which it allows, simply the next one not tried yet). null: none.
 */
function fallbackFor(job, tried, err) {
  const allowed = allowedBy(err);
  return testedFor(job).find((m) => !tried.includes(m) && (!allowed || allowed.includes(m))) || null;
}
/**
 * Run `run(model, strictHeaders)` on the job's model, insisting on it. Refused for the model: once more on each other
 * tested model the server allows. None left: throws an error with `unavailable: true`, `code: 'model_unavailable'` and
 * UNAVAILABLE as its message (the caller shows that message and writes nothing).
 *   job: a key of TESTED; model: the one the caller wants (must be on the job's list, else the list's first is used)
 */
async function strictCall(job, model, run) {
  const list = testedFor(job);
  let ask = list.includes(model) ? model : list[0];
  const tried = [];
  for (;;) {
    if (!ask) throw Object.assign(new Error(UNAVAILABLE), { unavailable: true, code: 'model_unavailable' });
    tried.push(ask);
    try {
      return await run(ask, STRICT);
    } catch (err) {
      if (!modelRefused(err)) throw err;
      ask = fallbackFor(job, tried, err);
    }
  }
}
const STRICT = Object.freeze({ 'x-kea-strict-model': '1' });
/**
 * The answer's model, checked: the one that ran (the server's x-kea-model, else the message's own) must be on the
 * job's tested list. Returns the model, or null when another model answered (the caller treats the answer as not
 * written: UNAVAILABLE).
 */
function ranOn(job, said, fallback) {
  const model = (/^[a-z0-9][a-z0-9.-]{0,59}$/.test(String(said || '')) ? String(said) : '') || fallback || '';
  if (!model) return testedFor(job)[0] || null;
  // (The API names a model with or without its date: "claude-opus-5-5-20261101" is claude-opus-5-5.)
  return testedFor(job).find((m) => model === m || model.startsWith(`${m}-`)) ? model : null;
}

// ---------- 2. The conversation label ----------
let salt = null;
/** A secret kept on this computer (never sent): without it the code can't be matched to a class or an idea. */
function convSalt() {
  if (salt) return salt;
  try {
    const s = deps.settings();
    salt = String(s.get('scholar.convSalt', '') || '');
    if (!/^[a-f0-9]{32,}$/.test(salt)) {
      salt = crypto.randomBytes(24).toString('hex');
      s.set({ 'scholar.convSalt': salt });
    }
  } catch {
    salt = crypto.randomBytes(24).toString('hex');
  }
  return salt;
}
/**
 * The label for a call: "<kind>-<16 hex>" plus an optional plain suffix ("-2", "-ask"). The hex is a keyed hash of
 * the parts (a class code, a chapter, a concept id): stable for the same parts on this computer, different on every
 * other, and not reversible. `suffix` must not name anything (a section number, a time): it is sent as it is.
 */
function conv(kind, parts = [], suffix = '') {
  const code = crypto.createHmac('sha256', convSalt()).update(JSON.stringify((Array.isArray(parts) ? parts : [parts]).map((p) => String(p ?? '')))).digest('hex').slice(0, 16);
  const k = String(kind || 'call').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'call';
  const tail = String(suffix ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
  return `${k}-${code}${tail ? `-${tail}` : ''}`;
}

// ---------- 3. Shared lessons: only checked ones are handed out ----------
/** Sent with a shared lesson request (one that carries `share`): this Kea checks the lesson and will say how it went. */
const LESSON_CHECK = Object.freeze({ 'x-kea-lesson-check': '1' });
/** The id to confirm with, from a relay answer's headers (a Headers object or a plain one); '' when it has none. */
function lessonIdOf(headers) {
  let id = '';
  try {
    id = String((typeof headers?.get === 'function' ? headers.get('x-kea-lesson-id') : headers?.['x-kea-lesson-id']) || '');
  } catch {}
  return /^[a-f0-9]{32}$/.test(id) ? id : '';
}
/**
 * Tell the Kea account whether the lesson it just wrote passed Kea's checks (`id`: lessonIdOf, or a finished shared
 * job's lessonId). Passed: classmates who ask for the same lesson get it. Failed: it is dropped. Never throws, never
 * waits on the caller: a lesson that is not confirmed is simply never handed out.
 */
async function confirmLesson(id, passed) {
  if (!/^[a-f0-9]{32}$/.test(String(id || ''))) return false;
  try {
    const hub = deps.hub();
    if (!hub.signedIn()) return false;
    await hub.req('POST', '/v1/lesson-store/confirm', { id, passed: passed === true });
    return true;
  } catch {
    return false;
  }
}

module.exports = { TESTED, UNAVAILABLE, STRICT, LESSON_CHECK, testedFor, strictCall, ranOn, conv, lessonIdOf, confirmLesson, _test: { deps, modelRefused, fallbackFor, allowedBy, resetSalt: () => (salt = null) } };
