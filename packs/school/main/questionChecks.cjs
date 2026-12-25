// What Kea verifies in code before it saves a practice question (Kea 0.173): the question rules of
// research/learning-prompts-2026-12-14/check-spec.md, on the slim shape questions.cjs keeps, with the lesson's
// choice-hygiene rules reused (lessonChecks.cjs hygiene: longest answer, shared opening, odd one out, stem echo, stem
// names choices). No AI call. Every failure belongs to one question, so the one revision call replaces only those; a
// question still failing after it is dropped (questions.cjs), never shown.
//
// A question: { line, type, q, choices?, answer, accept?, tolerance?, unit?, calc?, working?, pairs? }.
//   mc: answer an index. multi: answer a list of indexes. tf: answer true or false. blank: answer a string.
//   num: answer a number, tolerance relative. match: pairs [[term, what it matches]].
const L = require('./lessonChecks.cjs');
const T = L._text;

const TYPES = ['mc', 'multi', 'match', 'tf', 'blank', 'num'];
const str = (v) => (typeof v === 'string' ? v : '');
const strings = (q) => [q.q, ...(Array.isArray(q.choices) ? q.choices : []), ...(Array.isArray(q.pairs) ? q.pairs.flat() : []), typeof q.answer === 'string' ? q.answer : '', ...(Array.isArray(q.accept) ? q.accept : []), q.unit, ...(Array.isArray(q.working) ? q.working : [])].map(str);

// Q15: nothing the student can't see.
const UNSEEN = [
  /\bfun\s?sheets?\b/i,
  /\bworksheets?\b/i,
  /\b(your|the|my|class|lecture) notes\b/i,
  /\bstudy guide\b/i,
  /\b(the|your) (textbook|slides?|handout|lab manual|lecture|homework|formula sheet|review sheet)\b/i,
  /\b(problem|question|exercise|example) (number |#)?\d+\b/i,
  /\bas in (problem|question|example|exercise|class|lecture|the (notes|slides|lecture|example|homework|lab))\b/i,
  /\b(in|on|from) the (figure|diagram|table|picture|image|graph|chart)\b/i,
  /\b(figure|diagram|table|picture|image|graph|chart) (above|below|shown)\b/i,
  /\bshown (above|below|here)\b/i,
];
// Q14: a choice that names another choice or a position (Kea shuffles them).
const POSITION = /\b(choices?|options?|answers?) [a-d1-4]\b|\b(both|neither) [a-d] (and|nor) [a-d]\b|\bthe (first|second|third|fourth|last) (choice|option|answer)\b/i;

// ---------- Q3: the arithmetic ----------
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const plainDigits = (s) => str(s).replace(/[⁰¹²³⁴-⁹]/g, (c) => String(SUP.indexOf(c))).replace(/[⁻−–]/g, '-');
/** Every number a text states: plain ones, and 1.8×10⁻⁴ as one number (and as its parts). */
function numbersIn(text) {
  const t = plainDigits(text).replace(/(\d),(?=\d{3}\b)/g, '$1');
  const out = [];
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*[×x*·]\s*10\s*\^?\s*\(?\s*(-?\d+)\)?/g)) out.push(Number(`${m[1]}e${m[2]}`));
  for (const m of t.matchAll(/\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)) out.push(Number(m[0]));
  return out.filter(Number.isFinite);
}
const near = (a, b) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
// (Counts, squares, halves, percent and the metric steps are arithmetic, not data.)
const PLAIN = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 60, 100, 1000]);
/** The numbers of `calc` that neither the stem nor the class sources state. */
function strangers(calc, stem, sources = '') {
  const known = [...numbersIn(stem), ...numbersIn(sources)];
  // (A percentage in the stem may be used as a fraction: 25% as 0.25.)
  const ok = (v) => PLAIN.has(v) || known.some((k) => near(k, v) || near(k / 100, v) || near(k, -v));
  return numbersIn(str(calc).replace(/\b(sqrt|log|ln|exp)\b/g, ' ')).filter((v) => !ok(v));
}

// ---------- How this class tests: which types fit ----------
/** quote (lesson.cjs testsFor): 'lettered' a multiple-choice test, 'typed' typed answers, 'either' a mix or not known. */
const fits = (type, quote) => (quote === 'lettered' ? type !== 'blank' : quote === 'typed' ? type === 'blank' || type === 'num' : true);
const FORMAT = { lettered: 'multiple choice (a number question for a calculation)', typed: 'typed answers ("blank" or "num")' };

// The rules a question may not be shown with (check-spec BLOCK): a broken shape or key, no line, the wrong number of
// choices, a case already used, something the student can't see. Every other rule is SOFT: asked for in the one
// revision, and a question that still fails it is kept, with the failure logged.
const HARD = new Set(['Q2', 'Q3', 'Q4', 'Q5', 'Q11', 'Q15', 'V1', 'V2', 'V3']);
/** Q11's own test: is this stem a case already used, or its mirror? (A typed answer may sit closer.) */
const mirrors = (stem, type, used) => (Array.isArray(used) ? used : []).find((v) => v && T.overlap(str(stem), v) >= (type === 'blank' || type === 'num' ? 0.8 : 0.5)) || null;

// ---------- A line's own questions: what is a repeat, and what is a new version ----------
// The strict test above stays for the lesson's cases and the class's real test questions. Between the questions of one
// must-know line it refused what the student asked for: "differentiate HHS from DKA" after "differentiate DKA from HHS"
// has every word in common, and so has a calculation with new numbers. There a repeat is the same right answer asked
// for in nearly the same words. A different right answer (the other side, new numbers) or a stem in other words (another
// case) is a new version of the question.
/** A question's right answer as the texts that make it: the right choice's words, the pairs, the value. */
function answerTexts(q) {
  const ch = Array.isArray(q?.choices) ? q.choices.map(str) : [];
  if (q?.type === 'mc') return [str(ch[q.answer])];
  if (q?.type === 'multi') return (Array.isArray(q.answer) ? q.answer : []).map((i) => str(ch[i])).sort();
  if (q?.type === 'tf') return [q.answer === true ? 'true' : q.answer === false ? 'false' : ''];
  if (q?.type === 'match') return (Array.isArray(q.pairs) ? q.pairs : []).map((p) => `${T.compact(str(p?.[0]))}>${T.compact(str(p?.[1]))}`).sort();
  if (q?.type === 'num') return [`${Number(q.answer)}`];
  return [str(q?.answer)];
}
/** Whether two questions have the same right answer (a choice reworded a little is still the same answer). */
function sameAnswer(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  const x = answerTexts(a);
  const y = answerTexts(b);
  if (x.length !== y.length) return false;
  if (a.type === 'num') return near(Number(a.answer), Number(b.answer)) && T.compact(str(a.unit)) === T.compact(str(b.unit));
  if (a.type === 'tf' || a.type === 'match') return x.every((s, i) => s === y[i]);
  if (a.type === 'blank') {
    // (One's answer among the other forms that count for the other: "rates" and "reaction rates".)
    const forms = (q) => [str(q.answer), ...(Array.isArray(q.accept) ? q.accept.map(str) : [])].map((s) => T.compact(s));
    if (forms(a).includes(T.compact(str(b.answer))) || forms(b).includes(T.compact(str(a.answer)))) return true;
  }
  const alike = (s, t) => T.compact(s) === T.compact(t) || T.overlap(s, t) >= 0.8;
  return x.every((s) => y.some((t) => alike(s, t))) && y.every((t) => x.some((s) => alike(s, t)));
}
/** How close two stems must be before the same answer makes them one question. */
const REPEAT_AT = 0.5;
/** The question of `others` (the line's other questions) that `q` repeats: nearly the same stem and the same right answer. Else null. */
const repeats = (q, others) => (Array.isArray(others) ? others : []).find((o) => o && o !== q && str(o.q) && T.overlap(str(q?.q), str(o.q)) >= REPEAT_AT && sameAnswer(q, o)) || null;

// ---------- A new version of a question: the same line, the same kind, the same amount of work ----------
/** How many operations a calculation takes (its steps): + - * / ^ and each function. */
const stepsOf = (calc) => (plainDigits(calc).replace(/(\d)e[+-]?\d+/gi, '$1').replace(/(^|[(*/^+-])\s*-/g, '$1').match(/[-+*/^]|sqrt|log|ln|exp/g) || []).length;
const NEGATIVE = /\b(not|never|no|none|neither|except|false|incorrect|isn['’]t|aren['’]t|doesn['’]t|don['’]t|cannot|can['’]t)\b/gi;
/**
 * What a new version (`q`) of a question (`base`) must keep: [{ rule, line }] of what it doesn't. V1: its type (and a
 * number question's unit). V2: the same number of steps. V3: it says how it differs. V4: no double negative the
 * original didn't have. V5: about as much to read.
 */
function variantProblems(q, base, id = 'the question') {
  const out = [];
  if (!q || !base) return out;
  if (q.type !== base.type) return [{ rule: 'V1', line: `${id} is "${q.type}"; its original is "${base.type}". Keep the type.` }];
  if (q.type === 'num') {
    if (T.compact(str(q.unit)) !== T.compact(str(base.unit))) out.push({ rule: 'V1', line: `${id} answers in "${str(q.unit)}"; its original answers in "${str(base.unit)}". Keep the unit.` });
    const a = stepsOf(q.calc);
    const b = stepsOf(base.calc);
    if (a !== b) out.push({ rule: 'V2', line: `${id} takes ${a} step${a === 1 ? '' : 's'} to work out; its original takes ${b}. Keep the same steps: no added conversion, nothing left out.` });
  }
  if (!str(q.how).trim()) out.push({ rule: 'V3', line: `${id} doesn't say how it differs from its original. Fill in "how" in a few words.` });
  const neg = (s) => (str(s).match(NEGATIVE) || []).length;
  if (neg(q.q) >= 2 && neg(base.q) < 2) out.push({ rule: 'V4', line: `${id} has a double negative its original doesn't. Ask it plainly.` });
  const len = (s) => T.words(s).length;
  if (len(base.q) >= 8 && (len(q.q) > len(base.q) * 1.8 + 6 || len(q.q) < len(base.q) * 0.45)) out.push({ rule: 'V5', line: `${id} is ${len(q.q)} words; its original is ${len(base.q)}. Keep about the same amount to read.` });
  return out;
}

/**
 * Every failure of a list of questions: [{ n (1-based place in the list), rule, kind: 'BLOCK' | 'SOFT', line }].
 *   lines: the must-know line ids this call was asked for; used: stems already used (the lesson's cases, saved test
 *   questions, the line's other questions); sources: the class material sent (for the numbers a calc may use).
 *   New versions of questions (questions.cjs, variants): peers(q, i) gives the questions its line already has, which
 *   it may not repeat (`repeats`: the other side and new numbers are wanted), and bases[i] the question it is a
 *   version of (`variantProblems`). `used` is then only the lesson's cases and the class's real test questions.
 */
function check(questions, { lines = [], quote = 'either', used = [], sources = '', peers = null, bases = null } = {}) {
  const out = [];
  const list = Array.isArray(questions) ? questions : [];
  const want = new Set(lines);
  list.forEach((q, i) => {
    const n = i + 1;
    const id = `question ${n}`;
    const fail = (rule, line) => out.push({ n, rule, kind: HARD.has(rule) ? 'BLOCK' : 'SOFT', line: `${rule}: ${line}` });
    const stem = str(q?.q).trim();
    // Q2: the shape.
    const shape = (() => {
      if (!q || typeof q !== 'object') return 'it is not a question';
      if (!TYPES.includes(q.type)) return `"${q.type}" is not a type Kea asks`;
      if (stem.length < 12) return 'it has no stem';
      const ch = Array.isArray(q.choices) ? q.choices.map((s) => str(s).trim()) : [];
      if (q.type === 'mc' || q.type === 'multi') {
        if (ch.some((s) => !s)) return 'a choice is empty';
        if (new Set(ch.map((s) => T.compact(s))).size !== ch.length) return 'two choices are the same';
      }
      if (q.type === 'mc' && !(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < ch.length)) return '"answer" is not the index of a choice';
      if (q.type === 'multi') {
        if (ch.length < 4 || ch.length > 6) return `a select-all needs 4 to 6 choices (found ${ch.length})`;
        const a = Array.isArray(q.answer) ? q.answer : [];
        if (!a.length || a.length >= ch.length || new Set(a).size !== a.length || a.some((x) => !Number.isInteger(x) || x < 0 || x >= ch.length)) return '"answers" must be 1 to all-but-one different indexes of choices';
        if (!/select all that apply/i.test(stem)) return 'a select-all stem says "Select all that apply"';
      }
      if (q.type === 'match') {
        const p = Array.isArray(q.pairs) ? q.pairs : [];
        if (p.length < 3 || p.length > 6 || p.some((x) => !Array.isArray(x) || x.length !== 2 || !str(x[0]).trim() || !str(x[1]).trim())) return 'matching needs 3 to 6 pairs, each a term and what it matches';
      }
      if (q.type === 'tf' && typeof q.answer !== 'boolean') return '"answer" must be 1 (true) or 0 (false)';
      if (q.type === 'blank') {
        if ((stem.match(/_{3,}/g) || []).length !== 1) return 'a blank stem has ____ exactly once';
        if (!str(q.answer).trim()) return '"text" (the answer) is empty';
        if (T.words(q.answer).length > 6) return 'the answer to a blank is one or two words or a short expression';
      }
      if (q.type === 'num') {
        if (typeof q.answer !== 'number' || !Number.isFinite(q.answer)) return '"value" is not a number';
        if (!(typeof q.tolerance === 'number' && q.tolerance >= 0 && q.tolerance <= 0.1)) return '"tolerance" is relative, 0 to 0.1';
        if (!str(q.calc).trim()) return '"calc" is missing';
        if (!Array.isArray(q.working) || q.working.length < 2 || q.working.length > 5) return '"working" needs 2 to 5 lines';
      } else if (Array.isArray(q.working) && q.working.length) return 'only a number question has "working"';
      return '';
    })();
    if (shape) return fail('Q2', `${id}: ${shape}.`);
    // Q4: its line.
    if (want.size && !want.has(q.line)) fail('Q4', `${id} names no must-know line that was asked for. Set "line" to the [M…] line it tests.`);
    // Q3: calc gives the answer, from the stem's own numbers.
    if (q.type === 'num') {
      const v = L.calc(q.calc);
      const tol = Math.max(0.005, q.tolerance || 0) * Math.max(Math.abs(q.answer), 1e-12);
      if (!Number.isFinite(v)) fail('Q3', `${id}: "calc" is not plain arithmetic Kea can compute ("${str(q.calc).slice(0, 80)}").`);
      else if (Math.abs(v - q.answer) > tol + 1e-12) fail('Q3', `${id}: calc gives ${Number(v.toPrecision(6))}, the answer says ${q.answer}.`);
      else {
        const odd = strangers(q.calc, stem, sources);
        if (odd.length) fail('Q3', `${id}: calc uses ${odd[0]}, which is not in the stem. Give every value in the stem.`);
      }
    }
    // Q5: four choices.
    if (q.type === 'mc' && q.choices.length !== 4) fail('Q5', `${id} has ${q.choices.length} choices; every multiple-choice question needs exactly 4.`);
    // Q6: the class's own format.
    if (!fits(q.type, quote)) fail('Q6', `${id} is "${q.type}": this class's test is ${FORMAT[quote]}.`);
    // Q8 to Q10 and the stem naming its choices: nothing but the material may find the answer.
    if (q.type === 'mc') for (const h of L.hygiene({ q: stem, choices: q.choices, answer: q.answer }, id)) fail({ L14: 'Q8', L15: 'Q9', L16: 'Q9', L17: 'Q10', L30: 'Q17' }[h.rule] || h.rule, h.line);
    if (q.type === 'multi') {
      const ch = q.choices.map((s) => str(s).trim());
      const wrong = ch.filter((_s, j) => !q.answer.includes(j));
      const long = q.answer.map((j) => ch[j]).find((a) => ch.some((s) => s.length >= 15) && wrong.every((w) => a.length > w.length * 1.1 && a.length - w.length >= 4));
      if (long) fail('Q8', `${id}: a right choice is longer than every wrong one ("${long.slice(0, 80)}"). Make the choices the same length.`);
    }
    // Q11: not a case already used, not its mirror, not another question of this list.
    // (Between the questions of one line, when its other questions are given, the test is `repeats`.)
    const before = list.slice(0, i).filter((x) => x && typeof x === 'object');
    const clash = mirrors(stem, q.type, [...used, ...before.filter((x) => !peers || x.line !== q.line).map((x) => str(x.q))]);
    if (clash) fail('Q11', `${id} is too close to a case already used ("${T.words(clash).slice(0, 10).join(' ')}…"). Ask about a different system or a different kind of change.`);
    else if (peers) {
      const again = repeats(q, [...(peers(q, i) || []), ...before.filter((x) => x.line === q.line)]);
      if (again) fail('Q11', `${id} repeats a question this line already has ("${T.words(again.q).slice(0, 10).join(' ')}…"): nearly the same words and the same right answer. Ask the other side, another case, or new numbers.`);
    }
    // V1 to V5: a new version keeps its original's type, unit, steps and length, and says how it differs.
    if (bases && bases[i]) for (const p of variantProblems(q, bases[i], id)) fail(p.rule, p.line);
    // Q12: matching can't be done by wording.
    if (q.type === 'match') {
      const rights = q.pairs.map((p) => str(p[1]).trim());
      const by = q.pairs.find(([l, r]) => T.content(r).some((w) => w.length >= 4 && T.content(l).some((x) => T.sameWord(x, w))));
      if (new Set(rights.map((r) => T.compact(r))).size !== rights.length) fail('Q12', `${id}: two right sides are the same.`);
      else if (by) fail('Q12', `${id}: "${str(by[0]).slice(0, 60)}" can be paired by its wording.`);
      else if (Math.max(...rights.map((r) => r.length)) > 2 * Math.min(...rights.map((r) => r.length))) fail('Q12', `${id}: the right sides differ too much in length.`);
    }
    // Q14: nothing Kea's shuffle breaks.
    for (const s of Array.isArray(q.choices) ? q.choices.map(str) : []) {
      const hit = L.NO_CHOICE.find((p) => s.toLowerCase().includes(p)) || (POSITION.exec(s) || [])[0];
      if (hit) fail('Q14', `${id}: "${hit}" is not allowed (Kea shuffles the choices).`);
    }
    // Q15: nothing unseen.
    const unseen = UNSEEN.map((re) => re.exec(stem)).find(Boolean);
    if (unseen) fail('Q15', `${id} refers to something the student cannot see ("${unseen[0]}"). Give every value and fact in the stem.`);
    // Q16: plain text.
    // (A lone $ is money in an accounting class; LaTeX always brings a backslash command.)
    const marked = strings(q).find((s) => /\\[A-Za-z()[\]]|\$[^$]*[\\^_{][^$]*\$|\*\*|`/.test(s));
    if (marked) fail('Q16', `${id}: plain text only, no LaTeX or Markdown ("${marked.slice(0, 60)}").`);
  });
  return out;
}

module.exports = { check, fits, strangers, numbersIn, mirrors, repeats, sameAnswer, answerTexts, variantProblems, stepsOf, REPEAT_AT, HARD, TYPES };
