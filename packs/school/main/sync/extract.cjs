// Dated lines, read by code: "Online Quiz 2 due Sunday, 9/20/26" → a quiz on 2026-09-20, due at the end of the day.
// The general reader uses it on any page or syllabus text, so a class on a site Kea has no adapter for still gets its
// dates without AI. The kinds and their order are the scan engine's (academic_sync extraction/classify.py), so a line
// both read is given the same kind; what the engine does beyond a line (tables, a date on the next line, dates derived
// from a rule) isn't done here, and the side-by-side check (sync/compare.cjs) shows what that leaves out.
// No Electron in here.
'use strict';

// Most specific first: "final exam" before "exam", "pre-lab quiz" before "quiz", "lab handout" before "lab".
const KINDS = [
  ['pre_lab_quiz', ['pre-lab quiz', 'prelab quiz', 'pre lab quiz']],
  ['lab_practical', ['lab practical', 'practical exam']],
  ['lab_handout', ['lab handout', 'lab report']],
  ['final_exam', ['final exam']],
  ['administrative_deadline', ['drop deadline', 'withdrawal deadline', 'withdraw deadline', 'registration deadline', 'add/drop', 'last day to withdraw', 'last day to drop']],
  ['peer_review', ['peer review']],
  ['presentation', ['presentation']],
  ['recitation', ['recitation']],
  ['seminar', ['seminar']],
  ['discussion', ['discussion']],
  ['project', ['project']],
  ['draft', ['draft']],
  ['paper', ['paper', 'essay']],
  ['quiz', ['quiz']],
  ['exam', ['midterm', 'exam']],
  ['lab', ['lab', 'laboratory']],
  ['assignment', ['assignment', 'homework', 'hw']],
  ['break', ['break', 'holiday']],
  ['no_class', ['no class']],
  ['reading', ['reading', 'read chapter']],
  ['lecture', ['lecture']],
  // (Last: a bare "chapter" is weak evidence of a reading; any word above wins.)
  ['reading', ['chapter']]
].map(([kind, words]) => [kind, words.map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i'))]);
const FIRST = [
  ['lab_handout', /\blab\s*#?\s*\d+\s*:?\s*(report|write-?up|handout)\b|\blab\s+report\s*#?\s*\d+/i],
  ['assignment', /\b(exam|test|final)\s*#?\s*\d*\s+work\b|\bassignment folder\b|\bupload\b[^.]*\bwork\b/i],
  ['exam', /\b(unit |chapter |practice )?test\s*#?\s*\d+\b|\bpractice test\b/i]
];
/** The kind of thing a line or a title names, or null. */
function classify(text) {
  const t = String(text || '');
  for (const [kind, re] of FIRST) if (re.test(t)) return kind;
  for (const [kind, res] of KINDS) if (res.some((re) => re.test(t))) return kind;
  return null;
}
const DEADLINE = /\bdue\b|\bdeadline\b|\bsubmit(ted)? by\b|\bturn in\b|\bcloses? at\b|\blast day to\b/i;
// "Most labs include a pre-lab quiz": a general statement, never an item.
const GENERIC = /\b(most|some) labs?\b|\bgenerally\b|\btypically\b|\busually\b|\bin most cases\b/i;

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\.?,?\\s*';
const DATE_RES = [
  // 9/20/26, 09/20/2026
  { re: new RegExp(`(?:${WEEKDAY})?\\b(\\d{1,2})/(\\d{1,2})/(\\d{2}|\\d{4})\\b`, 'i'), at: (m) => [m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[1]), Number(m[2])] },
  // 2026-09-20
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, at: (m) => [Number(m[1]), Number(m[2]), Number(m[3])] },
  // September 20, 2026 · Sep 20 · Sunday, Sept. 20th
  {
    re: new RegExp(`(?:${WEEKDAY})?\\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'),
    at: (m, year) => [m[3] ? Number(m[3]) : year, MONTHS[m[1].toLowerCase()], Number(m[2])]
  },
  // 9/20 (no year: the class's term year)
  { re: new RegExp(`(?:${WEEKDAY})?\\b(\\d{1,2})/(\\d{1,2})\\b(?!/\\d)`, 'i'), at: (m, year) => [year, Number(m[1]), Number(m[2])] }
];
const DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** The first date in a line: { date, index, length } or null. `year`: for a date written without one. */
function findDate(line, year) {
  let best = null;
  for (const { re, at } of DATE_RES) {
    const m = re.exec(line);
    if (!m) continue;
    const [y, mo, d] = at(m, year);
    if (!y || !(mo >= 1 && mo <= 12) || !(d >= 1 && d <= DAYS[mo])) continue;
    if (!best || m.index < best.index) best = { date: iso(y, mo, d), index: m.index, length: m[0].length };
  }
  return best;
}
/** "11:59 pm", "8am", "14:30" → "23:59" | null. */
function findTime(line) {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\b/i.exec(line) || /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(line);
  if (!m) return /\bmidnight\b/i.test(line) ? '23:59' : null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3]) {
    const pm = m[3].toLowerCase() === 'p';
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
  }
  return h > 23 || min > 59 ? null : `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const HEADING = /^\s*(week|module|unit)\s+(\d+)\b/i;
function cleanTitle(line, hit) {
  let t = `${line.slice(0, hit.index)} ${line.slice(hit.index + hit.length)}`;
  t = t
    .replace(/\b\d{1,2}(:\d{2})?\s*[ap]\.?m\.?\b/gi, ' ')
    .replace(/\b(is\s+)?due\b(\s+(on|by|at))?/gi, ' ')
    .replace(/\b(by|on|at)\s*$/i, ' ')
    .replace(/^[\s•◦▪‣*\-–—]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 3; i++) t = t.replace(/^[\s:\-–—.,]+|[\s:\-–—.,]+$/g, '').replace(/\b(is|at|on|was|by)\s*$/i, '').trim();
  return t;
}

/**
 * The dated things a text names, one per line that has a date and a kind:
 * [{ kind, title, date, time, module, wording }]. `o.year`: for dates without a year; `o.from`/`o.to` (ISO days):
 * a date far outside the class's term is left out.
 */
function datedLines(text, o = {}) {
  const year = o.year || new Date().getFullYear();
  const out = [];
  let module = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const h = HEADING.exec(line);
    if (h && line.length < 40) {
      module = `${h[1][0].toUpperCase()}${h[1].slice(1).toLowerCase()} ${h[2]}`;
      if (!findDate(line, year)) continue;
    }
    if (line.length > 240 || GENERIC.test(line)) continue;
    const hit = findDate(line, year);
    if (!hit) continue;
    const kind = classify(line);
    if (!kind) continue;
    if (o.from && hit.date < shift(o.from, -45)) continue;
    if (o.to && hit.date > shift(o.to, 45)) continue;
    const title = cleanTitle(line, hit);
    if (!title) continue;
    const time = findTime(line.slice(0, hit.index) + line.slice(hit.index + hit.length)) || (DEADLINE.test(line) ? '23:59' : null);
    out.push({ kind, title, date: hit.date, time, module, wording: line });
  }
  return out;
}
const shift = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
};

module.exports = { classify, findDate, findTime, datedLines, DEADLINE };
