// What Kea verifies in code before it keeps a "Teach me this" lesson (Kea 0.172, prompt lesson-2026-12-d). Plain text
// and JSON work only: no AI call. The rules are the lesson part of research/learning-prompts-2026-12-14/check-spec.md
// (the same ids, L1 to L26), on the lesson as an object (the structured output of lesson.cjs) instead of Markdown, plus
// what the 2026-12-14 re-test asked for:
//   L25  length floors as well as ceilings, per section;
//   L27  "Your turn" leaves a real step: the part already shown neither holds the answer nor rules the wrong choices out;
//   L29  "Your turn" is applied: its answer is not the must-know sentence repeated;
//   L30  a question's stem does not already name two or more of its choices;
//   L28  a maths reading says in words what the maths does, not only the rules.
// Three kinds of rule: FIX (Kea repairs it itself: repair()), BLOCK (a lesson that still fails after the one revision
// isn't kept), SOFT (kept, and the failure is logged). Each failure names the section it sits in, so the revision asks
// for that section alone (lesson.cjs revise): 'intro', 'idea:<n>', 'whatsFor', 'worked', 'turn', 'deeper:<n>', or
// 'core' (the ideas as a whole: their number, or a must-know item none of them teaches).
//
// The lesson: { title, intro, ideas: [{ heading, reading, check, again, retry, figure, draw, meta: { covers, tested,
// says: [{ id, quote }], general } }], whatsFor, exam: { worked: { question, solution }, turn: { question, start,
// check } }, deeper: [{ heading, text }], meta: { kind, parts: [{ part, ideas }], conflicts } }. A check is
// { type: 'mc' | 'num', q, choices, answer, feedback, value, tolerance, unit, calc, right, miss } (the ideas' checks
// are always 'mc').

const STOP = new Set(
  'a an the and or but if then so of to in on at by for from with without into as is are was were be been being it its this that these those there here what which who when where why how do does did has have had not no you your they their them we our can could will would should may might must than too very each every any some all both more most less one two also only same other such per about over under up down out off again once after before while during between through'.split(
    ' '
  )
);
const SUB = '₀₁₂₃₄₅₆₇₈₉';
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const LATEX = { alpha: 'alpha', beta: 'beta', gamma: 'gamma', Delta: 'delta', infty: '∞', cup: '∪', le: '≤', ge: '≥', neq: '≠' };

/** Lower case, sub- and superscript digits as digits, every dash a hyphen, LaTeX commands and markup gone. */
function norm(s) {
  return String(s ?? '')
    .replace(/[₀-₉]/g, (c) => String(SUB.indexOf(c)))
    .replace(/[⁰¹²³⁴-⁹]/g, (c) => String(SUP.indexOf(c)))
    .replace(/[−–—]/g, '-')
    .replace(/\\([A-Za-z]+)/g, (_m, c) => (LATEX[c] != null ? ` ${LATEX[c]} ` : ' '))
    .toLowerCase()
    .replace(/[${}_^*`]/g, '')
    .replace(/['’]s\b/g, '');
}
/** Every run of letters and digits, in order (a decimal such as 0.15 is one word). */
const words = (s) => norm(s).match(/\d+(?:\.\d+)+|[\p{L}\p{N}]+/gu) || [];
const content = (s) => words(s).filter((w) => !STOP.has(w));
const sameWord = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));
/** The longest run of consecutive words both texts share exactly: { n, words }. */
function runOf(a, b) {
  const x = Array.isArray(a) ? a : words(a);
  const y = Array.isArray(b) ? b : words(b);
  let best = 0;
  let at = 0;
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++)
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) (best = cur[j]), (at = i - best);
      }
    prev = cur;
  }
  return { n: best, words: x.slice(at, at + best).join(' ') };
}
const run = (a, b) => runOf(a, b).n;
/** The phrase's words appear in the text one after another (each pair the same word). */
function contains(text, phrase) {
  const t = Array.isArray(text) ? text : words(text);
  const p = words(phrase);
  if (!p.length) return false;
  for (let i = 0; i + p.length <= t.length; i++) {
    let j = 0;
    while (j < p.length && sameWord(t[i + j], p[j])) j++;
    if (j === p.length) return true;
  }
  return false;
}
const compact = (s) => norm(s).replace(/\s+/g, '');
/** Shared content words over all content words of both (0 to 1). */
function overlap(a, b) {
  const A = new Set(content(a));
  const B = new Set(content(b));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}
/** Words as a reader counts them (white space), fenced blocks left out. */
const count = (s) => (String(s ?? '').replace(/```[\s\S]*?(```|$)/g, ' ').trim().match(/\S+/g) || []).length;
const first = (s, n) => words(s).slice(0, n).join(' ');

// ---------- Arithmetic (a num check's "calc"): numbers, + - * / ^ ( ), sqrt log ln exp, e-notation ----------
/** The value of a plain arithmetic expression, or NaN. Nothing but arithmetic is ever read. */
function calc(src) {
  const s = String(src ?? '').replace(/\s+/g, '').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (!s || s.length > 300) return NaN;
  let i = 0;
  const FN = { sqrt: Math.sqrt, log: Math.log10, ln: Math.log, exp: Math.exp };
  const primary = () => {
    if (s[i] === '(') {
      i++;
      const v = sum();
      if (s[i] !== ')') throw new Error('paren');
      i++;
      return v;
    }
    const f = /^(sqrt|log|ln|exp)\(/.exec(s.slice(i));
    if (f) {
      i += f[1].length;
      return FN[f[1]](primary());
    }
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return Number(m[0]);
  };
  const unary = () => {
    if (s[i] === '-') return i++, -unary();
    if (s[i] === '+') return i++, unary();
    return power();
  };
  const power = () => {
    const base = primary();
    if (s[i] === '^') return i++, Math.pow(base, unary());
    return base;
  };
  const product = () => {
    let v = unary();
    while (s[i] === '*' || s[i] === '/') {
      const op = s[i++];
      const r = unary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  function sum() {
    let v = product();
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = sum();
    return i === s.length && Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}
const near = (a, b, rel = 0.005) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-12);

// ---------- The limits ----------
// (The prompt's ranges with 10% slack: check-spec.md section 3. A floor is as much a rule as a ceiling.)
const LIMITS = {
  long: { reading: [180, 385], again: [54, 132], whatsFor: [108, 385], deeper: [72, 330], deeperParts: [2, 4], prose: 3400 },
  medium: { reading: [108, 242], again: [54, 132], whatsFor: [108, 275], deeper: [72, 220], deeperParts: [2, 4], prose: 2400 },
  short: { reading: [63, 143], again: [36, 99], whatsFor: [72, 165], deeper: [54, 132], deeperParts: [2, 2], prose: 1300 },
};
// (The worked solution and the part of Your turn already shown: a floor only, so neither is a one-liner.)
const EXAM_FLOOR = { long: { solution: 60, start: 25 }, medium: { solution: 50, start: 20 }, short: { solution: 35, start: 12 } };
const KINDS = { drug: ['actions', 'when_to_give', 'when_not', 'dose', 'route', 'repeats', 'side_effects', 'errors'], process: ['stages', 'branch'], calculation: ['meaning', 'when', 'method'], other: [] };
const BANNED = ['simply', 'obviously', 'just', 'easy', 'of course', 'as you know'];
const NEVER_SAID = ['you missed', 'you got it wrong', 'you got this wrong', "you didn't know", 'you did not know', "i don't know", 'you tapped', 'your question', 'the question you', 'the question above', 'the question below'];
const NO_CHOICE = ['all of the above', 'none of the above', 'both a and b', 'neither a nor b', 'the above'];
const NO_FEEDBACK = [/\bwrong\b/i, /\bincorrect\b/i, /\byou chose\b/i, /\byou picked\b/i, /\bchoice [a-d]\b/i, /\boption [a-d1-4]\b/i, /\bthe (first|second|third|fourth|last) choice\b/i];
const USUALLY = /\b(this|the|your)\s+(section|chapter|class|course|exam|test|quiz|final|midterm|instructor|professor|teacher|worksheet|funsheet|sheet|homework)\b(?:\s+\S+){0,2}?\s+(mostly|mainly|usually|often|always|typically|rarely|never|tends to|likes to|loves to)\b/i;
const TF = (c) => Array.isArray(c) && c.length === 2 && c[0] === 'True' && c[1] === 'False';
const str = (v) => (typeof v === 'string' ? v : '');
const isChoice = (c) => c && c.type !== 'num';
const apos = (s) => String(s).replace(/’/g, "'").toLowerCase();

/** Every check of the lesson, in order: [{ id, section, check, idea? (0-based), retry? }]. */
function checksOf(lesson) {
  const out = [];
  (lesson?.ideas || []).forEach((idea, i) => {
    if (idea?.check) out.push({ id: `c${i + 1}`, section: `idea:${i + 1}`, check: idea.check, idea: i });
    if (idea?.retry) out.push({ id: `c${i + 1}r`, section: `idea:${i + 1}`, check: idea.retry, idea: i, retry: true });
  });
  if (lesson?.exam?.turn?.check) out.push({ id: 'turn', section: 'turn', check: lesson.exam.turn.check });
  return out;
}
const checkText = (c) => [c?.q, ...(Array.isArray(c?.choices) ? c.choices : []), ...(Array.isArray(c?.feedback) ? c.feedback : []), c?.right, c?.miss].map(str).filter(Boolean).join('\n');
/** What the student reads, section by section: [{ section, text }]. */
function visible(lesson) {
  const out = [{ section: 'intro', text: `${str(lesson?.title)}\n${str(lesson?.intro)}` }];
  (lesson?.ideas || []).forEach((idea, i) => out.push({ section: `idea:${i + 1}`, text: [idea?.heading, idea?.reading, checkText(idea?.check), idea?.again, checkText(idea?.retry)].map(str).join('\n') }));
  out.push({ section: 'whatsFor', text: str(lesson?.whatsFor) });
  out.push({ section: 'worked', text: `${str(lesson?.exam?.worked?.question)}\n${str(lesson?.exam?.worked?.solution)}` });
  out.push({ section: 'turn', text: [lesson?.exam?.turn?.question, lesson?.exam?.turn?.start, checkText(lesson?.exam?.turn?.check)].map(str).join('\n') });
  (lesson?.deeper || []).forEach((d, i) => out.push({ section: `deeper:${i + 1}`, text: `${str(d?.heading)}\n${str(d?.text)}` }));
  return out;
}
/** The lesson's prose: everything outside checks (what the word limit counts). */
const proseOf = (lesson) =>
  [lesson?.intro, ...(lesson?.ideas || []).map((x) => x?.reading), lesson?.whatsFor, lesson?.exam?.worked?.question, lesson?.exam?.worked?.solution, lesson?.exam?.turn?.question, lesson?.exam?.turn?.start, ...(lesson?.deeper || []).map((d) => d?.text)].map(str).join('\n');

/** The four lettered lines of a quoted question (A. to D., in order), or null. */
function lettered(text) {
  const lines = String(text ?? '').split(/\n/).map((l) => l.replace(/^\s*>?\s*/, '').replace(/^\*\*([A-D])([.)])\*\*/, '$1$2'));
  const out = [];
  for (const l of lines) {
    const m = /^([A-D])[.)]\s*(.+)$/.exec(l.trim());
    if (m && m[1] === 'ABCD'[out.length]) out.push(m[2]);
  }
  return out.length === 4 ? out : null;
}

// ---------- Repairs Kea makes itself (FIX) ----------
// A LaTeX command written with one backslash inside JSON arrives as a control character and the rest of its name
// (\frac → form feed + "rac"). Put back, for the commands a lesson uses.
const BROKEN = [
  [/\f(rac|orall|lat)/g, '\\f$1'],
  [/\x08(eta|ar|inom|egin|ig|oxed|ullet|ackslash)/g, '\\b$1'],
  // (A real tab, return or line break can start a word, so only whole command names count for those three.)
  [/\t(ext\{|imes\b|heta\b|au\b|frac\{|ilde\{|riangle\b|herefore\b)/g, '\\t$1'],
  [/\r(ho\b|ightarrow\b|ightleftharpoons\b|angle\b|m\{)/g, '\\r$1'],
  [/\n(eq\b|abla\b|ewline\b|leq\b|geq\b|otin\b)/g, '\\n$1'],
  [/\v(ec|ert|arepsilon|arphi)/g, '\\v$1'],
];
const mend = (s) => BROKEN.reduce((t, [re, to]) => t.replace(re, to), String(s ?? ''));
const deep = (v, f) => (typeof v === 'string' ? f(v) : Array.isArray(v) ? v.map((x) => deep(x, f)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, f)])) : v);

/**
 * The lesson with Kea's own repairs made (a copy): broken LaTeX mended, the answers' positions spread (L13), pictures
 * past the third and drawings that aren't JSON dropped (L5). Returns { lesson, fixed: [what was done] }.
 */
function repair(raw) {
  const fixed = [];
  const lesson = deep(raw, (s) => {
    const t = mend(s);
    if (t !== s && !fixed.includes('latex')) fixed.push('latex');
    return t;
  });
  // L13: over the four-choice checks, no position is the answer more than a third of the time.
  const four = checksOf(lesson).filter((x) => isChoice(x.check) && Array.isArray(x.check.choices) && x.check.choices.length === 4 && Number.isInteger(x.check.answer) && x.check.answer >= 0 && x.check.answer < 4 && Array.isArray(x.check.feedback) && x.check.feedback.length === 4);
  const uses = [0, 0, 0, 0];
  for (const x of four) uses[x.check.answer]++;
  const n = four.length;
  if (n && (uses.some((u) => u > Math.ceil(n / 3)) || (n >= 8 && uses.some((u) => !u)))) {
    four.forEach((x, i) => {
      const c = x.check;
      const to = [2, 0, 3, 1][i % 4];
      if (to === c.answer) return;
      [c.choices[c.answer], c.choices[to]] = [c.choices[to], c.choices[c.answer]];
      [c.feedback[c.answer], c.feedback[to]] = [c.feedback[to], c.feedback[c.answer]];
      c.answer = to;
    });
    fixed.push('L13');
  }
  // L5 and L3 (pictures): at most three; a drawing that isn't one JSON object is left out.
  let pictures = 0;
  for (const idea of lesson?.ideas || []) {
    if (!idea || typeof idea !== 'object') continue;
    if (str(idea.draw).trim()) {
      let ok = false;
      try {
        const j = JSON.parse(idea.draw);
        ok = !!j && typeof j === 'object' && !Array.isArray(j) && Array.isArray(j.items);
      } catch {}
      if (!ok || pictures >= 3) (idea.draw = ''), fixed.push('draw');
      else pictures++;
    }
    if (str(idea.figure?.search).trim()) {
      if (pictures >= 3) (idea.figure = { search: '', caption: '', parts: [] }), fixed.push('L5');
      else pictures++;
    }
  }
  return { lesson, fixed };
}

// ---------- The checks ----------
/**
 * Choice hygiene for one multiple-choice question { q, choices, answer }: nothing but knowing the material may find
 * the answer. L14 the answer is the longest choice, L15 only the answer and one other share an opening, L16 the answer
 * is the odd one out, L17 only the answer echoes the stem, L30 the stem already names choices. Shared with the
 * practice questions (questionChecks.cjs). Returns [{ rule, line }], each line starting with `id`.
 */
function hygiene(c, id) {
  const out = [];
  const fail = (rule, line) => out.push({ rule, line });
  if (!c || !Array.isArray(c.choices) || !Number.isInteger(c.answer) || c.answer < 0 || c.answer >= c.choices.length) return out;
  const ch = c.choices.map((s) => str(s).trim());
  const ans = ch[c.answer];
  const wrong = ch.filter((_s, j) => j !== c.answer);
  if (ch.some((s) => s.length >= 15) && wrong.every((w) => ans.length > w.length * 1.1 && ans.length - w.length >= 4)) fail('L14', `${id}: the answer is the longest choice ("${ans.slice(0, 80)}"). Make the choices the same length.`);
  if (ch.length === 4 && ch.every((s) => words(s).length >= 3)) {
    const f3 = ch.map((s) => first(s, 3));
    const f2 = ch.map((s) => first(s, 2));
    const withAns = f3.filter((f, j) => j !== c.answer && f === f3[c.answer]).length;
    const wrong3 = f3.filter((_f, j) => j !== c.answer);
    if (withAns === 1 && new Set(wrong3).size === 3 && new Set(f2).size !== 1) fail('L15', `${id}: only the answer and one other choice open with "${f3[c.answer]}". Build a full grid or give four different openings.`);
  }
  if (wrong.length === 3) {
    const w1 = wrong.map((s) => first(s, 1));
    if (w1[0] && new Set(w1).size === 1 && !STOP.has(w1[0]) && first(ans, 1) !== w1[0]) fail('L16', `${id}: the answer is the only choice that does not open with "${w1[0]}".`);
  }
  const E = content(c.q).filter((w) => w.length >= 5);
  const echo = (s) => words(s).find((w) => E.some((e) => sameWord(e, w)));
  if (echo(ans) && !wrong.some((w) => echo(w))) fail('L17', `${id}: only the answer repeats the stem's word "${echo(ans)}".`);
  // L30: the stem already names choices (a sequence printed in the stem leaves only the missing one standing).
  const named = ch.filter((s) => words(s).length >= 1 && s.length >= 4 && contains(str(c.q), s)).length;
  if (named >= 2) fail('L30', `${id}: ${named} of the choices are already written in the question, so the rest can be crossed out. Use choices the question doesn't name.`);
  return out;
}

/**
 * Every BLOCK and SOFT failure of a lesson (after repair()): [{ rule, kind, section, line }], BLOCK first.
 *   items   the must-know items sent: [{ id: 'M1', text, terms? }]
 *   depth   'long' | 'medium' | 'short'
 *   quote   how the class's test shows a question: 'lettered' | 'typed' | 'either'
 *   part    the lesson is still being written (checkPart): a rule that needs the lesson's own meta, which comes
 *           last, is left to the check of the whole lesson
 */
function check(lesson, { items = [], depth = 'medium', quote = 'either', part = false } = {}) {
  const out = [];
  const fail = (rule, kind, section, line) => out.push({ rule, kind, section, line: `${rule}: ${line}` });
  const L = LIMITS[depth] || LIMITS.medium;
  const ideas = Array.isArray(lesson?.ideas) ? lesson.ideas : [];
  const sent = items.map((m) => m.id);

  // L1: every part is there.
  if (!str(lesson?.title).trim()) fail('L1', 'BLOCK', 'intro', 'the title is missing.');
  if (!str(lesson?.intro).trim()) fail('L1', 'BLOCK', 'intro', 'the opening sentences are missing.');
  if (!str(lesson?.whatsFor).trim()) fail('L1', 'BLOCK', 'whatsFor', 'section "What it\'s for" is missing.');
  if (!str(lesson?.exam?.worked?.question).trim() || !str(lesson?.exam?.worked?.solution).trim()) fail('L1', 'BLOCK', 'worked', 'the worked example needs its question and its full solution.');
  if (!str(lesson?.exam?.turn?.question).trim() || !lesson?.exam?.turn?.check) fail('L1', 'BLOCK', 'turn', '"Your turn" needs its question and the check for its last step.');
  // L2: three to six ideas, each a reading, a check, a second explanation and a retry check.
  // (A concept with a single must-know item may have two ideas: padding it to three repeats the item.)
  const fewest = items.length === 1 ? 2 : 3;
  if (ideas.length < fewest || ideas.length > 6) fail('L2', 'BLOCK', 'core', `Core has ${ideas.length} idea${ideas.length === 1 ? '' : 's'}; write ${fewest} to 6.`);
  ideas.forEach((idea, i) => {
    const miss = ['heading', 'reading', 'again'].filter((k) => !str(idea?.[k]).trim()).concat(['check', 'retry'].filter((k) => !idea?.[k] || typeof idea[k] !== 'object'));
    if (miss.length) fail('L2', 'BLOCK', `idea:${i + 1}`, `idea ${i + 1} must be reading, check c${i + 1}, again, check c${i + 1}r (missing: ${miss.join(', ')}).`);
  });

  // L3, L4: each check is whole.
  for (const x of checksOf(lesson)) {
    const c = x.check;
    if (!str(c.q).trim()) fail('L3', 'BLOCK', x.section, `${x.id}: the question is empty.`);
    if (x.id === 'turn' && c.type === 'num') {
      const miss = ['unit', 'calc', 'right', 'miss'].filter((k) => typeof c[k] !== 'string' || (k !== 'unit' && !c[k].trim()));
      if (!Number.isFinite(c.value) || !Number.isFinite(c.tolerance)) miss.push('value or tolerance');
      if (miss.length) fail('L3', 'BLOCK', x.section, `turn: a number check needs ${miss.join(', ')}.`);
      else if (!near(calc(c.calc), c.value)) fail('L3', 'BLOCK', x.section, `turn: calc gives ${Number.isFinite(calc(c.calc)) ? Number(calc(c.calc).toPrecision(6)) : 'no number'}, the answer says ${c.value}. Use only numbers, + - * / ^ ( ), sqrt, log, ln, exp.`);
      continue;
    }
    const n = Array.isArray(c.choices) ? c.choices.length : 0;
    if (!Number.isInteger(c.answer) || c.answer < 0 || c.answer >= n) fail('L3', 'BLOCK', x.section, `${x.id}: "answer" must be the index of one of its choices.`);
    if (!Array.isArray(c.feedback) || c.feedback.length !== n || c.feedback.some((f) => !str(f).trim())) fail('L3', 'BLOCK', x.section, `${x.id}: "feedback" needs one entry per choice.`);
    if (n !== 4 && !TF(c.choices)) fail('L4', 'BLOCK', x.section, `${x.id} has ${n} choices; every check needs exactly 4.`);
    else if (new Set((c.choices || []).map((s) => compact(s))).size !== n) fail('L4', 'BLOCK', x.section, `${x.id}: two choices say the same thing.`);
  }

  // L6 to L9: every must-know item is taught in Core, stated in its idea's reading, and tested by that idea's checks.
  const where = new Map();
  ideas.forEach((idea, i) => {
    const m = idea?.meta || {};
    const covers = (Array.isArray(m.covers) ? m.covers : []).map(String).filter((id) => sent.includes(id));
    const tested = new Set((Array.isArray(m.tested) ? m.tested : []).map(String));
    for (const id of covers) if (!where.has(id)) where.set(id, i);
    if (sent.length) {
      const named = (lesson?.meta?.parts || []).some((p) => (Array.isArray(p?.ideas) ? p.ideas : []).includes(i + 1));
      if (covers.length > (sent.length > 10 ? 3 : 2)) fail('L8', 'SOFT', `idea:${i + 1}`, `idea ${i + 1} teaches ${covers.length} must-know items (${covers.join(', ')}); at most 2. Split it.`);
      if (!covers.length && !named && !part) fail('L8', 'SOFT', `idea:${i + 1}`, `idea ${i + 1} teaches no must-know item; Core is for must-know items only. If it teaches a facet of an item (how it works, where it is used), list that item in its covers; otherwise move it to Go deeper.`);
    }
    for (const id of covers) {
      if (where.get(id) !== i) continue;
      const item = items.find((x) => x.id === id);
      if (!tested.has(id)) fail('L7', 'BLOCK', `idea:${i + 1}`, `${id} has no check. One of the two checks of idea ${i + 1} must test it, and "tested" must list it.`);
      const q = str((Array.isArray(m.says) ? m.says : []).find((s) => String(s?.id) === id)?.quote);
      const qw = words(q);
      const reading = str(idea?.reading);
      // (The sentence around the quote: from the stop before it to the stop after it.)
      const sentence = reading.split(/(?<=[.?:!])\s+|\n+/).find((s) => qw.length && run(qw, s) === qw.length) || '';
      const long4 = (t) => content(t).filter((w) => w.length >= 4);
      const about = long4(item?.text || '');
      const shares = (t) => long4(t).filter((w) => about.some((a) => sameWord(a, w))).length;
      const ok = qw.length >= 6 && qw.length <= 12 && run(qw, reading) === qw.length && (about.length < 2 || shares(q) >= 2 || shares(sentence) >= 2);
      if (!ok) fail('L9', 'BLOCK', `idea:${i + 1}`, `the "says" quote for ${id} is not in idea ${i + 1}'s reading word for word, or is not about ${id}. State ${id} in that reading and quote 6 to 12 words of that sentence.`);
      for (const term of item?.terms || []) {
        const text = [idea?.reading, idea?.again, checkText(idea?.check), checkText(idea?.retry)].map(str).join('\n');
        if (!contains(text, term)) fail('L10', 'SOFT', `idea:${i + 1}`, `the class term "${term}" (${id}) is not used in idea ${i + 1}. Use the class's word.`);
      }
    }
  });
  for (const id of sent) if (!where.has(id)) fail('L6', 'BLOCK', 'core', `${id} is not taught in Core. Teach it in a Core idea, test it with one of that idea's checks, and list it in that idea's "covers" and "tested".`);
  // L11: a class term that shows up only in Go deeper.
  const coreText = ideas.map((x) => [x?.reading, x?.again].map(str).join('\n')).join('\n');
  const deeperText = (lesson?.deeper || []).map((d) => `${str(d?.heading)}\n${str(d?.text)}`).join('\n');
  for (const m of items) for (const term of m.terms || []) if (contains(deeperText, term) && !contains(coreText, term)) fail('L11', 'BLOCK', 'core', `"${term}" (${m.id}) appears only in Go deeper. Must-know content belongs in Core.`);
  // L12: what kind of concept it is, and where Core teaches each part of that kind.
  const kind = str(lesson?.meta?.kind);
  if (!(kind in KINDS)) fail('L12', 'SOFT', 'core', 'meta "kind" must be drug, process, calculation or other.');
  else {
    const parts = new Map((Array.isArray(lesson?.meta?.parts) ? lesson.meta.parts : []).map((p) => [String(p?.part), Array.isArray(p?.ideas) ? p.ideas : []]));
    for (const p of KINDS[kind]) {
      const at = parts.get(p) || [];
      if (!at.length || at.some((n) => !Number.isInteger(n) || n < 1 || n > ideas.length)) fail('L12', 'SOFT', 'core', `Core does not say where it teaches "${p}". For a ${kind} concept, Core teaches ${KINDS[kind].join(', ')}.`);
    }
  }

  // L14 to L20: each check, as a question.
  for (const x of checksOf(lesson)) {
    const c = x.check;
    if (!isChoice(c) || !Array.isArray(c.choices) || !Number.isInteger(c.answer) || c.answer < 0 || c.answer >= c.choices.length) continue;
    const ch = c.choices.map((s) => str(s).trim());
    const ans = ch[c.answer];
    for (const h of hygiene(c, x.id)) fail(h.rule, 'SOFT', x.section, h.line);
    if (x.idea != null) {
      const idea = ideas[x.idea];
      const against = x.retry ? str(idea?.again) : str(idea?.reading);
      const shared = runOf(c.q, against);
      const aw = words(ans).length;
      if (!x.retry) {
        if (shared.n >= 8 || (aw >= 4 && contains(against, ans))) fail('L18', 'SOFT', x.section, `${x.id} can be answered by matching words in the reading ("${shared.n >= 8 ? shared.words : ans.slice(0, 80)}"). Use a new situation.`);
      } else if (shared.n >= 8 || (aw >= 3 && contains(against, ans)) || (aw < 3 && compact(ans) && compact(against).includes(compact(ans)) && shared.n >= 4)) fail('L19', 'SOFT', x.section, `${x.id} can be answered from the again block before it ("${shared.n >= 4 ? shared.words : ans.slice(0, 80)}"). The again block must use a different case from the retry check.`);
    }
    for (const s of ch) {
      const hit = NO_CHOICE.find((p) => s.toLowerCase().includes(p));
      if (hit) fail('L20', 'SOFT', x.section, `${x.id}: "${hit}" is not allowed in choices.`);
    }
    for (const f of Array.isArray(c.feedback) ? c.feedback : []) {
      const hit = NO_FEEDBACK.map((re) => re.exec(str(f))).find(Boolean);
      if (hit) fail('L20', 'SOFT', x.section, `${x.id}: "${hit[0]}" is not allowed in feedback.`);
    }
  }

  // L22 to L24: wording, section by section.
  for (const v of visible(lesson)) {
    const low = apos(v.text);
    const said = NEVER_SAID.find((p) => low.includes(p));
    if (said) fail('L22', 'BLOCK', v.section, `"${said}": the lesson never mentions the student's question or that they did not know.`);
    const noMath = v.text.replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ');
    for (const b of BANNED) {
      const m = new RegExp(`(?:\\S+\\s+){0,4}\\b${b}\\b(?:\\s+\\S+){0,3}`, 'i').exec(noMath);
      if (m) fail('L23', 'SOFT', v.section, `banned word "${b}" in ${v.section}: "${m[0].replace(/\s+/g, ' ').trim()}".`);
    }
    if (/!/.test(noMath.replace(/```[\s\S]*?```/g, ''))) fail('L23', 'SOFT', v.section, `an exclamation mark in ${v.section}; none are allowed.`);
    if (/^\s*\|/m.test(v.text)) fail('L23', 'SOFT', v.section, `a table in ${v.section}; no tables.`);
    const usual = v.text.split(/(?<=[.?!])\s+|\n+/).find((s) => USUALLY.test(s));
    if (usual) fail('L24', 'SOFT', v.section, `"${usual.trim().slice(0, 160)}" says what the class or test usually does. The class sources do not say so; remove it.`);
  }

  // L25: lengths, floors and ceilings.
  const between = (what, n, [a, b], section) => {
    if (n < a || n > b) fail('L25', 'SOFT', section, `${what} is ${n} words; the limit for a ${depth} lesson is ${a} to ${b}.`);
  };
  ideas.forEach((idea, i) => {
    between(`idea ${i + 1}'s reading`, count(idea?.reading), L.reading, `idea:${i + 1}`);
    between(`idea ${i + 1}'s again block`, count(idea?.again), L.again, `idea:${i + 1}`);
  });
  between('"What it\'s for"', count(lesson?.whatsFor), L.whatsFor, 'whatsFor');
  const deeper = Array.isArray(lesson?.deeper) ? lesson.deeper : [];
  deeper.forEach((d, i) => between(`Go deeper part ${i + 1}`, count(d?.text), L.deeper, `deeper:${i + 1}`));
  if (deeper.length < L.deeperParts[0] || deeper.length > L.deeperParts[1]) fail('L25', 'SOFT', 'deeper:1', `Go deeper has ${deeper.length} part${deeper.length === 1 ? '' : 's'}; a ${depth} lesson has ${L.deeperParts[0] === L.deeperParts[1] ? `exactly ${L.deeperParts[0]}` : `${L.deeperParts[0]} to ${L.deeperParts[1]}`}.`);
  const F = EXAM_FLOOR[depth] || EXAM_FLOOR.medium;
  if (count(lesson?.exam?.worked?.solution) < F.solution) fail('L25', 'SOFT', 'worked', `the worked example's solution is ${count(lesson?.exam?.worked?.solution)} words; at least ${F.solution}: how to recognise the question, then each step with its reason.`);
  if (count(lesson?.exam?.turn?.start) < F.start) fail('L25', 'SOFT', 'turn', `the part of "Your turn" already worked is ${count(lesson?.exam?.turn?.start)} words; at least ${F.start}: every step up to the last one.`);
  const all = count(proseOf(lesson));
  if (all > L.prose) fail('L25', 'SOFT', 'core', `the lesson's prose is ${all} words; at most ${L.prose} for a ${depth} lesson. Cut words, never an idea or a check.`);

  // L26: Exam practice quoted the way the class's test shows a question.
  const worked = lettered(lesson?.exam?.worked?.question);
  const turnQ = lettered(lesson?.exam?.turn?.question);
  const turn = lesson?.exam?.turn?.check;
  const turnIsNum = turn?.type === 'num';
  const turnLettered = !!turnQ && !turnIsNum && Array.isArray(turn?.choices) && turn.choices.every((c) => turnQ.some((l) => contains(l, c) || compact(l).includes(compact(c))));
  const bad = (expected, section) => fail('L26', 'SOFT', section, `Exam practice is not in this class's test format (${expected}). Quote the question the way the test shows it.`);
  if (quote === 'lettered') {
    if (!worked) bad('multiple choice: the stem and four choices lettered A to D', 'worked');
    if (!turnLettered) bad('multiple choice: four choices lettered A to D, and the "turn" choices are those same four without the letters', 'turn');
  } else if (quote === 'typed') {
    if (worked) bad('a typed answer: the stem only, no lettered choices', 'worked');
    if (turnQ) bad('a typed answer: the stem only, no lettered choices', 'turn');
  } else if (!turnLettered && !(turnIsNum && !turnQ)) bad('four lettered choices repeated in the "turn" check, or a number question with no choices', 'turn');

  // L27: "Your turn" leaves a real step. The part already shown must not hold the answer, and must not rule the wrong
  // choices out one by one (then the last step is picking what's left, not doing it).
  const start = str(lesson?.exam?.turn?.start);
  if (turn && start.trim()) {
    const holds = (s) => (words(s).length >= 2 ? contains(start, s) : /\d/.test(s) && compact(s).length >= 2 && compact(start).includes(compact(s)));
    if (turnIsNum) {
      const shown = (start.replace(/,/g, '').match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || []).map(Number);
      if (Number.isFinite(turn.value) && shown.some((v) => near(v, turn.value, 0.0005) && v !== 0)) fail('L27', 'SOFT', 'turn', '"Your turn" already shows the final number in its worked part. Stop before the last step, so the student computes it.');
      if (typeof turn.calc === 'string' && !/[-+*/^(]/.test(turn.calc.replace(/^\s*-/, '').replace(/e[+-]?\d+/gi, ''))) fail('L27', 'SOFT', 'turn', 'the last step of "Your turn" is not a step: "calc" must be the arithmetic the student still has to do.');
    } else if (Array.isArray(turn.choices) && Number.isInteger(turn.answer)) {
      const ans = str(turn.choices[turn.answer]);
      const out3 = turn.choices.filter((_c, j) => j !== turn.answer).filter((c) => holds(str(c))).length;
      // (Only the answer's own words count: words the wrong choices share describe the case, not the answer.)
      const others = new Set(turn.choices.filter((_c, j) => j !== turn.answer).flatMap((c) => words(str(c))));
      const key = words(ans).filter((w) => w.length > 3 && !others.has(w));
      const said = new Set(words(start));
      const gives = key.length >= 2 && key.filter((w) => said.has(w)).length / key.length >= 0.75;
      if (holds(ans)) fail('L27', 'SOFT', 'turn', '"Your turn" already states the answer in its worked part. Stop before the last step.');
      else if (out3 >= 2) fail('L27', 'SOFT', 'turn', `"Your turn" can be answered by elimination: its worked part already rules out ${out3} of the 3 wrong choices. Show the reasoning up to the last step without naming the choices, and make each wrong choice a slip in that last step.`);
      else if (gives) fail('L27', 'SOFT', 'turn', '"Your turn" already gives the answer away in its worked part. Stop before the deciding fact, so the student has to reason to it.');
    }
  }
  // L29: exam practice is applied, not recognition: the answer to "Your turn" must not be the must-know sentence
  // itself (then the question only asks the student to recognise the definition).
  if (turn && !turnIsNum && Array.isArray(turn.choices) && Number.isInteger(turn.answer)) {
    const ans = str(turn.choices[turn.answer]);
    if (words(ans).length >= 4 && items.some((m) => { const its = new Set(words(str(m.text)).filter((w) => w.length > 3)); const mine = words(ans).filter((w) => w.length > 3); return mine.length >= 3 && mine.filter((w) => its.has(w)).length / mine.length >= 0.75; })) fail('L29', 'SOFT', 'turn', '"Your turn" only asks the student to recognise the must-know sentence: its answer repeats it. Make it an applied question (a new case, a prediction, a missing step) whose answer has to be reasoned to.');
  }
  // L28: a reading with maths says in words what the maths does (a sentence of plain words, not only rules).
  if (depth === 'short' || kind === 'calculation')
    ideas.forEach((idea, i) => {
      const r = str(idea?.reading);
      if (!/\$|=/.test(r)) return;
      const plain = r.replace(/\$\$[\s\S]*?\$\$/g, '\n').split(/(?<=[.?!:])\s+|\n+/).filter((s) => !/\$|=/.test(s) && count(s) >= 8);
      if (!plain.length) fail('L28', 'SOFT', `idea:${i + 1}`, `idea ${i + 1} shows the maths without saying in plain words what it does. Add a sentence, with no symbols, that says what the operation does to the quantity and what the result means.`);
    });

  return [...out.filter((f) => f.kind === 'BLOCK'), ...out.filter((f) => f.kind === 'SOFT')];
}

/**
 * One part's own failures while the lesson is still being written (Kea 0.176, lessonParts.cjs): `lesson` is what has
 * arrived so far (repaired), `section` the part that just completed: 'intro', 'idea:<n>', 'whatsFor', 'worked' or
 * 'turn'. The same rules as check(), kept to that section: its own shape, checks, hygiene, quotes, wording and lengths.
 * Rules about the lesson as a whole (how many ideas, every must-know item taught, the kind's parts, the prose total,
 * Go deeper's size) sit in other sections, or wait for the whole lesson, where check() runs them as before.
 */
const checkPart = (lesson, section, ctx = {}) => check(lesson, { ...ctx, part: true }).filter((f) => f.section === section);

/**
 * With a question the student hasn't answered yet (lesson opened from it): the parts of the lesson that would give it
 * away, to keep back until they answer (L21, and Q11's mirror measure: the same system with the change reversed shares
 * most of its words). Never sent anywhere: the lesson is shared by the class and is not rewritten for one question.
 * Returns the keys held back: 'idea:<n>:check', 'idea:<n>:retry', 'worked', 'turn'.
 */
function heldBack(lesson, hidden) {
  const stem = str(hidden?.q);
  if (!stem.trim()) return [];
  const choices = (Array.isArray(hidden?.choices) ? hidden.choices : []).map(str);
  const close = (text) => {
    if (run(stem, text) >= 8 || overlap(stem, text) >= 0.5) return true;
    const long = choices.filter((c) => words(c).length >= 4);
    return long.length >= 2 && long.filter((c) => contains(text, c)).length >= 2;
  };
  const out = [];
  (lesson?.ideas || []).forEach((idea, i) => {
    if (idea?.check && close(`${str(idea.check.q)}`)) out.push(`idea:${i + 1}:check`);
    if (idea?.retry && close(`${str(idea.retry.q)}`)) out.push(`idea:${i + 1}:retry`);
  });
  if (close(str(lesson?.exam?.worked?.question))) out.push('worked');
  if (close(str(lesson?.exam?.turn?.question))) out.push('turn');
  return out;
}

module.exports = { check, checkPart, hygiene, NO_CHOICE, repair, heldBack, checksOf, visible, proseOf, lettered, calc, LIMITS, EXAM_FLOOR, KINDS, _text: { norm, words, content, sameWord, run, runOf, contains, compact, overlap, count, mend } };
