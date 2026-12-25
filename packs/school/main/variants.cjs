// No repeat questions: which of a must-know line's questions is asked next, and the new versions Kea makes by itself.
//
// The owner, 2026-12-24: "i stop getting so many repeat questions even if i need review on the concept we should
// generate a different question of the same type or at least different numbers or a different side of the same
// question … the tests should be the same way". A must-know line used to have one question, asked again every round
// and drawn again by every Practice test. Now a line keeps up to MAX_LINE questions: its first one and its variants
// (questions.cjs: `spare: true`, numbered `v` 1…, each `use: 'practice' | 'test'`), and this file decides which one
// is asked. No AI here, and nothing is read or written here: questions.cjs gives the questions and when each was last
// answered.
//
//   The picker   one question per line. An unseen one first (the line's first question, then its variants in order),
//                else the one answered longest ago; never the one answered last while there is another. A variant kept
//                for tests is never asked in practice. A test takes an unseen test variant first and never the
//                question the line's last test asked while there is another.
//   Made by code for a line with no AI to write for it (and number questions always): the same calculation with new
//                numbers and the answer computed (`numbers`), a matching question's sides swapped (`flip`), and some
//                of its pairs (`subset`). Each is checked like any written question (questionChecks.cjs). The order of
//                choices is shuffled every time a question is shown, by the page.
'use strict';

const crypto = require('crypto');
const L = require('./lessonChecks.cjs');
const QC = require('./questionChecks.cjs');
const T = L._text;

/** The most questions a line keeps: its first one and seven variants. Then the one answered longest ago comes back. */
const MAX_LINE = 8;
/** Variant numbers run from 1 to this. */
const MAX_V = MAX_LINE - 1;
/** The variant numbers a Kea from before variants counts answers for in a class the student made (its MAX_SPARES). */
const OLD_MAX_V = 3;

const str = (v) => (typeof v === 'string' ? v : '');
const live = (q) => !!q && !!q.id && !q.retired;
const forTest = (q) => q.use === 'test';

// ---------- The picker ----------
/**
 * The question of one line to ask next, or null when it has none.
 *   list   the line's questions: [{ id, v?, use?, retired? }]
 *   seen   { [id]: when it was last answered (a number that grows with time) }
 *   use    'practice' (never a test variant) or 'test'
 *   not    the question on screen or just answered: taken as answered a moment ago
 *   avoid  (a test) the question the line's last test asked
 */
function pick(list, seen = {}, { use = 'practice', not = null, avoid = null } = {}) {
  const pool = (Array.isArray(list) ? list : []).filter((q) => live(q) && (use === 'test' || !forTest(q)));
  if (!pool.length) return null;
  const at = (q) => (q.id === not ? Infinity : Number(seen[q.id]) || 0);
  const number = (q) => Number(q.v) || 0;
  const unseen = pool.filter((q) => !at(q));
  if (unseen.length) {
    // (A test: one written for tests first, which practice has never shown.)
    return unseen.sort((a, b) => (use === 'test' ? Number(forTest(b)) - Number(forTest(a)) : 0) || number(a) - number(b))[0];
  }
  const last = not || [...pool].sort((a, b) => at(b) - at(a))[0].id;
  const others = pool.filter((q) => q.id !== last);
  const better = others.filter((q) => q.id !== avoid);
  const from = better.length ? better : others.length ? others : pool;
  return [...from].sort((a, b) => at(a) - at(b) || number(a) - number(b))[0];
}
/** One question for each line, in the order the lines first appear: [question]. `avoid`: { [line]: id } (a test). */
function pickLines(questions, seen = {}, { use = 'practice', avoid = {} } = {}) {
  const by = new Map();
  for (const q of Array.isArray(questions) ? questions : []) {
    if (!q || !q.id) continue;
    if (!by.has(q.line)) by.set(q.line, []);
    by.get(q.line).push(q);
  }
  // (A line's place is its first question's place; a line with only variants keeps the place of the first of them.)
  return [...by.entries()].map(([line, list]) => pick(list, seen, { use, avoid: avoid[line] || null })).filter(Boolean);
}
/** How a line has gone, from each of its questions' own history: { seen, right, last, lastRight } or null. */
function lineHistory(ids, h = {}) {
  const had = ids.filter((id) => h[id]?.seen);
  // (One question answered on the line: its history as it is.)
  if (had.length === 1) return h[had[0]];
  let out = null;
  for (const id of ids) {
    const x = h[id];
    if (!x || !x.seen) continue;
    if (!out) out = { seen: 0, right: 0, last: '', lastRight: null };
    out.seen += x.seen;
    out.right += x.right || 0;
    if (String(x.last || '') >= out.last) (out.last = String(x.last || '')), (out.lastRight = x.lastRight ?? null);
  }
  return out;
}

// ---------- Made by code ----------
/** A number from 0 to 1 that is always the same for the same words (so a variant made twice is made the same). */
function seeded(words) {
  let a = parseInt(crypto.createHash('sha256').update(String(words)).digest('hex').slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A plain number in a stem: not part of a word, a formula or another number ("H2O", "10^(−4)", "3.5.1").
const NUMBER = /(?<![\p{L}\p{N}_.,^])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\p{L}\p{N}_^]|[.,]\d)/gu;
// What a template can't follow: powers of ten, exponents, and digits written small.
const UNPLAIN = /[\^⁰¹²³⁴-⁹₀-₉×]|\d\s*[eE][+-]?\d/;
const decimals = (lit) => (lit.includes('.') ? lit.split('.')[1].length : 0);
const withCommas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/**
 * The numbers of a calculation question that can change: [{ lit, value, at }] (their place in the stem), or null when
 * Kea can't be sure a change keeps the question true. It is sure only when:
 *   - the stem and the calculation are plain numbers (no powers of ten, no exponents);
 *   - every number in the stem is used by the calculation (a number the calculation doesn't use may depend on one it
 *     does: "25 °C (298 K)");
 *   - each number is in the stem once, and in the calculation once.
 * A small whole number (10 or less) is in the calculation but never changes: it is often a count the other numbers
 * depend on ("the mean of these 3 values").
 */
function numberSlots(q) {
  if (!q || q.type !== 'num' || typeof q.answer !== 'number') return null;
  const stem = str(q.q);
  const calc = str(q.calc);
  if (!stem || !calc || UNPLAIN.test(stem) || UNPLAIN.test(calc)) return null;
  const inCalc = (calc.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const found = [...stem.matchAll(NUMBER)].map((m) => ({ lit: m[0], value: Number(m[0].replace(/,/g, '')), at: m.index }));
  // (Any other digit in the stem is part of something this can't read.)
  const plain = found.reduce((n, f) => n + f.lit.replace(/\D/g, '').length, 0);
  if (plain !== (stem.match(/\d/g) || []).length) return null;
  if (!found.length || found.some((f) => !inCalc.includes(f.value))) return null;
  if (new Set(found.map((f) => f.value)).size !== found.length) return null;
  // (A number the calculation uses twice may be once the stem's value and once a constant: 100 mL and "per 100".)
  if (found.some((f) => inCalc.filter((v) => v === f.value).length !== 1)) return null;
  const slots = found.filter((f) => !(Number.isInteger(f.value) && !f.lit.includes('.') && f.value <= 10));
  return slots.length ? slots : null;
}
/** A new value for a slot: 60% to 140% of the old one, written the way the old one was. Null when none fits. */
function newValue(slot, rand, stem) {
  const d = decimals(slot.lit);
  const percent = /^\s*(%|percent)/.test(stem.slice(slot.at + slot.lit.length));
  for (let i = 0; i < 12; i++) {
    const f = 0.6 + rand() * 0.8;
    if (f > 0.93 && f < 1.07) continue;
    let v = slot.value * f;
    if (d) v = Number(v.toFixed(d));
    else {
      // (A round number stays round: 250 becomes 300 or 175, not 263.)
      const step = slot.value % 100 === 0 && slot.value >= 400 ? 50 : slot.value % 10 === 0 && slot.value >= 40 ? 5 : slot.value % 5 === 0 && slot.value >= 40 ? 5 : 1;
      v = Math.round(v / step) * step;
    }
    if (!(v > 0) || v === slot.value) continue;
    if (slot.value < 1 && v >= 1) continue;
    if (percent && slot.value <= 100 && v > 100) continue;
    return { value: v, lit: slot.lit.includes(',') ? withCommas(d ? v.toFixed(d) : v) : d ? v.toFixed(d) : String(v) };
  }
  return null;
}
const sigOf = (n) => {
  const s = String(Math.abs(n)).replace(/e.*$/i, '').replace('.', '').replace(/^0+/, '');
  return Math.max(1, s.length);
};
/**
 * The same calculation with new numbers: the stem with each changing number replaced, the calculation with the same
 * replacements, and the answer computed from it. Null when the question can't be changed safely, or the new answer is
 * not one the question could have (another sign, not whole where the original must be, the same as `taken`).
 *   n      which variant this is (with the question's id, it decides the numbers)
 *   taken  answers the line's other questions already have
 */
function numbers(q, n, taken = []) {
  const slots = numberSlots(q);
  if (!slots) return null;
  const stem = str(q.q);
  const sig = Math.max(4, sigOf(q.answer));
  const tol = typeof q.tolerance === 'number' ? q.tolerance : 0.02;
  for (let attempt = 0; attempt < 8; attempt++) {
    const rand = seeded(`${q.id || stem}|${n}|${attempt}`);
    const next = slots.map((s) => ({ s, to: newValue(s, rand, stem) }));
    if (next.some((x) => !x.to)) continue;
    // (Largest first is not needed: the stem is rebuilt from the end, and the calculation number by number.)
    let text = stem;
    for (const x of [...next].sort((a, b) => b.s.at - a.s.at)) text = text.slice(0, x.s.at) + x.to.lit + text.slice(x.s.at + x.s.lit.length);
    // (Written in the calculation as in the stem: 25.0 stays "25.0".)
    const by = new Map(next.map((x) => [x.s.value, x.to.lit.replace(/,/g, '')]));
    const calc = str(q.calc).replace(/\d+(?:\.\d+)?/g, (m) => (by.has(Number(m)) ? by.get(Number(m)) : m));
    const raw = L.calc(calc);
    if (!Number.isFinite(raw) || raw === 0 || Math.sign(raw) !== Math.sign(q.answer)) continue;
    // An exact answer (no tolerance) must come out exact again, to the decimals the original has: 125 mL/h, not
    // 157.27 rounded. With a tolerance, the answer is kept to enough figures that the rounding is far inside it.
    let answer;
    if (!tol) {
      const fixed = Number(raw.toFixed(decimals(String(q.answer))));
      if (Math.abs(fixed - raw) > 1e-9 * Math.max(1, Math.abs(raw))) continue;
      answer = fixed;
    } else answer = Number(raw.toPrecision(tol >= 0.005 ? sig : 10));
    if ([q.answer, ...taken].some((t) => typeof t === 'number' && Math.abs(t - answer) <= 1e-9 * Math.max(Math.abs(t), Math.abs(answer)))) continue;
    // (A fraction or a share stays one.)
    if (Math.abs(q.answer) < 1 && Math.abs(answer) >= 1) continue;
    const unit = str(q.unit).trim();
    return {
      line: q.line,
      type: 'num',
      q: text,
      answer,
      tolerance: tol,
      unit,
      calc,
      working: [`The same steps with these values: ${calc.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/([+-])/g, ' $1 ').replace(/\s+/g, ' ').trim()}`, `= ${answer}${unit ? ` ${unit}` : ''}`],
      how: 'new numbers',
      kind: 'numbers',
    };
  }
  return null;
}

const pairsOf = (q) => (Array.isArray(q?.pairs) ? q.pairs.filter((p) => Array.isArray(p) && p.length === 2 && str(p[0]).trim() && str(p[1]).trim()) : []);
/** "Match each hormone with its effect." read the other way round, or plain words when the stem isn't of that shape. */
function flippedStem(stem) {
  const m = /^\s*Match\s+(each|every|the)\s+(.{2,60}?)\s+(?:with|to)\s+(?:its|their|the)\s+(.{2,60}?)\s*[.:]?\s*$/i.exec(str(stem));
  if (!m) return 'Match each of these with the one it goes with.';
  const one = (s) => s.replace(/\s+/g, ' ').trim();
  return `Match each ${one(m[3])} with its ${one(m[2])}.`;
}
/** A matching question the other way round: what was matched to becomes what is matched. Null when it can't be. */
function flip(q) {
  const pairs = pairsOf(q);
  if (q?.type !== 'match' || pairs.length < 3) return null;
  // (Each side must still be one of a kind after the swap.)
  if (new Set(pairs.map((p) => T.compact(p[0]))).size !== pairs.length || new Set(pairs.map((p) => T.compact(p[1]))).size !== pairs.length) return null;
  return { line: q.line, type: 'match', q: flippedStem(q.q), pairs: pairs.map(([l, r]) => [r, l]), how: 'the other side: the two columns swapped', kind: 'flip' };
}
/** Some of a matching question's pairs (three at least, one fewer than it has): a different set each `n`. Null with fewer than four. */
function subset(q, n, taken = []) {
  const pairs = pairsOf(q);
  if (q?.type !== 'match' || pairs.length < 4) return null;
  const key = (list) => list.map((p) => `${T.compact(p[0])}>${T.compact(p[1])}`).sort().join('|');
  const had = new Set(taken.map((t) => key(pairsOf(t))));
  for (let attempt = 0; attempt < pairs.length; attempt++) {
    const rand = seeded(`${q.id || q.q}|${n}|${attempt}`);
    const drop = Math.floor(rand() * pairs.length);
    const out = pairs.filter((_p, i) => i !== drop);
    if (had.has(key(out))) continue;
    return { line: q.line, type: 'match', q: str(q.q), pairs: out, how: 'a different set of the pairs', kind: 'subset' };
  }
  return null;
}

/**
 * A new version of `base` made by code, or null when none can be made that passes Kea's checks.
 *   n       the variant's number
 *   peers   the line's other questions (it may not repeat one: questionChecks.cjs repeats)
 *   every   also the kinds only used when no AI can write for the line (flip, subset); else numbers only
 *   sources, quote, used: what the checks need (questions.cjs)
 */
function byCode(base, { n = 1, peers = [], every = false, sources = '', quote = 'either', used = [] } = {}) {
  if (!base) return null;
  const others = peers.filter((p) => p && p !== base);
  const tries = [];
  if (base.type === 'num') tries.push(() => numbers(base, n, others.map((p) => p.answer)));
  if (every && base.type === 'match') {
    if (!others.some((p) => p.kind === 'flip')) tries.push(() => flip(base));
    tries.push(() => subset(base, n, [base, ...others]));
  }
  for (const make of tries) {
    const q = make();
    if (!q) continue;
    const failures = QC.check([q], { lines: [base.line], quote, used, sources, peers: () => [base, ...others], bases: [base] });
    if (!failures.some((f) => f.kind === 'BLOCK')) return q;
  }
  return null;
}

module.exports = { MAX_LINE, MAX_V, OLD_MAX_V, pick, pickLines, lineHistory, numberSlots, numbers, flip, subset, byCode, _test: { seeded, newValue, flippedStem } };
