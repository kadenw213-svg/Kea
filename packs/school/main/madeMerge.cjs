// A made class's probe, lesson and test results from two computers, merged (Kea 0.179, the 2026-12-15 audit, M9).
//
// They are kept in mastery.json[courseId].made (madeStudy.cjs). The whole class record used to go to whichever
// computer saved last: a chapter test passed on the laptop was lost when the desktop, which had only opened a lesson
// since, saved later. Now each part is merged by what it means, and nothing either computer recorded is dropped:
//   seed      a line proved Mastered ('m') on either computer is Mastered
//   marks     each mark's latest date (a miss on a test stays until a later right answer, which is in attempts.json)
//   probes    a probe taken beats one skipped; two taken: each idea's best count, the later date
//   lessons   the later record of each idea
//   explained a part explained beats one skipped; else the later
//   skipped   the earliest date of each
//   tests     passed on either computer is passed (the earliest date); the best score; every try of both, by its time
// Pure: no files, no clock.
'use strict';

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const later = (a, b) => (String(a || '') >= String(b || '') ? a : b);
const earlier = (a, b) => (!a ? b : !b ? a : String(a) <= String(b) ? a : b);
const atOf = (v) => String((v && typeof v === 'object' ? v.at : v) || '');
const keys = (a, b) => [...new Set([...Object.keys(obj(a)), ...Object.keys(obj(b))])];
/** Each key of both: the one side's value when only it has one, else pick(a, b). */
const each = (a, b, pick) => Object.fromEntries(keys(a, b).map((k) => [k, obj(a)[k] === undefined ? obj(b)[k] : obj(b)[k] === undefined ? obj(a)[k] : pick(obj(a)[k], obj(b)[k])]));

function mergeTest(a, b) {
  const tries = new Map();
  for (const t of [...(Array.isArray(a?.tries) ? a.tries : []), ...(Array.isArray(b?.tries) ? b.tries : [])]) {
    if (!t || typeof t !== 'object') continue;
    const k = `${t.at || ''}|${t.score ?? ''}|${t.total ?? ''}`;
    // (The same try on both: the copy that says which ideas were missed.)
    if (!tries.has(k) || (t.missed || []).length > (tries.get(k).missed || []).length) tries.set(k, t);
  }
  const best = Math.max(Number(a?.best) || 0, Number(b?.best) || 0);
  return {
    ...obj(String(a?.passed || '') >= String(b?.passed || '') ? b : a),
    ...obj(String(a?.passed || '') >= String(b?.passed || '') ? a : b),
    passed: earlier(a?.passed || null, b?.passed || null) || null,
    best: a?.best == null && b?.best == null ? null : best,
    tries: [...tries.values()].sort((x, y) => String(x.at || '').localeCompare(String(y.at || ''))).slice(-10),
  };
}
function mergeProbe(a, b) {
  if (!!a?.skipped !== !!b?.skipped) return a?.skipped ? b : a;
  const right = each(a?.right, b?.right, (x, y) => Math.max(Number(x) || 0, Number(y) || 0));
  return { ...(atOf(a) >= atOf(b) ? a : b), right };
}

/**
 * The `made` part of a class's mastery record on this computer (`mine`) and on another (`theirs`), as one. Either may
 * be missing. Returns the merged record (a new object), or undefined when neither has one.
 */
function mergeMade(mine, theirs) {
  if (!mine || typeof mine !== 'object') return theirs && typeof theirs === 'object' ? theirs : undefined;
  if (!theirs || typeof theirs !== 'object') return mine;
  const out = { ...theirs, ...mine };
  if (mine.migrated || theirs.migrated) out.migrated = earlier(mine.migrated, theirs.migrated);
  const part = (k, pick) => {
    if (mine[k] !== undefined || theirs[k] !== undefined) out[k] = each(mine[k], theirs[k], pick);
  };
  part('seed', (a, b) => each(a, b, (x, y) => (x === 'm' || y === 'm' ? 'm' : x || y)));
  part('marks', (a, b) => each(a, b, later));
  part('probes', mergeProbe);
  part('lessons', (a, b) => (atOf(a) >= atOf(b) ? a : b));
  part('explained', (a, b) => (!!a?.skipped !== !!b?.skipped ? (a?.skipped ? b : a) : atOf(a) >= atOf(b) ? a : b));
  part('skipped', earlier);
  part('tests', mergeTest);
  return out;
}
/** The same value whatever order its keys were written in. */
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);

/**
 * One class's whole mastery record from two computers. Everything outside `made` is as before: the copy saved last
 * (`_at`). `made` is merged. Returns { value, changed } (changed: whether `mine` is not already that).
 */
function mergeClass(mine, theirs) {
  if (!theirs || typeof theirs !== 'object') return { value: mine, changed: false };
  if (!mine || typeof mine !== 'object') return { value: theirs, changed: true };
  const base = String(theirs._at || '') > String(mine._at || '') ? theirs : mine;
  const made = mergeMade(mine.made, theirs.made);
  const value = made === undefined ? base : { ...base, made };
  return { value, changed: JSON.stringify(canon(value)) !== JSON.stringify(canon(mine)) };
}

module.exports = { mergeMade, mergeClass, _test: { mergeTest, mergeProbe } };
