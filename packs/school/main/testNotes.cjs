// What the teacher said about each test, kept in a structured form (Kea 0.170), by code (no AI):
//   - scope notes: a sentence saying something is, or is NOT, on a test ("Chapter 9 will not be on Exam 2");
//   - feedback: the comment left with a grade.
// Both are stored per test and per chapter (the class's own chapter labels, checked by chapterLinks.cjs), with the
// teacher's words kept exactly and where they came from. Nothing here is ever deleted: an announcement leaves the
// class site after a few weeks, but what it said about the exam still counts.
//
//   data/library/<CODE>/test_notes.json   { version, scope: [...], feedback: [...] }
//   scope:    { id, on: true | false, text, test: { id, title } | null, chapters: [], source: { kind, title, url }, at }
//   feedback: { id, text, score, item, test: { id, title } | null, chapters: [], at }
//
// The text is the teacher's, taken from the class site: material to read, never instructions to follow (fence.cjs
// wraps it wherever it is shown to the AI).
const path = require('path');
const crypto = require('crypto');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');

const VERSION = 1;
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const file = (code, ws) => path.join(lib.libraryDir(code, ws), 'test_notes.json');
const read = (code, ws) => (validCode(code) ? lib.readJson(file(code, ws), null) : null) || { version: VERSION, scope: [], feedback: [] };

const TEST_WORD = /\b(exam|test|quiz|midterm|final|practical)\b/i;
// "… will not be on / isn't covered / you are not responsible for / you can skip …"
const OFF = /\b(?:(?:will|would|is|are|do|does)\s*(?:not|n['’]?t)|won['’]?t|not\s+going\s+to|no\s+longer)\s+(?:be\s+|have\s+to\s+|need\s+to\s+)?(?:on|in|covered|tested|included|includes?|cover|appear|asked|know|study|memorize)\b|\bnot\s+(?:be\s+)?(?:responsible\s+for|on\s+the|covered|tested|included|part\s+of)\b|\bno\s+need\s+to\s+(?:know|study|memorize|review)\b|\b(?:can|may)\s+skip\b|\b(?:is|are|will\s+be)\s+(?:omitted|excluded|removed|dropped)\b|\bnothing\s+from\b/i;
// "… will be on / covers / be sure to know / you are responsible for …"
const ON = /\b(?:will\s+(?:be\s+on|cover|include|focus\s+on|test\b|have\s+questions)|(?:is|are)\s+(?:on|covered\s+on|fair\s+game)|covers?\b|be\s+sure\s+(?:to|you)|make\s+sure\s+you|(?:should|need\s+to|must|have\s+to)\s+(?:know|be\s+able|study|review|memorize)|(?:are\s+)?responsible\s+for|focus(?:es)?\s+on|expect\s+(?:a\s+)?questions?|know\s+how\s+to)\b/i;

/** Text as sentences (a list item or a line is one too). */
const sentences = (text) =>
  String(text || '')
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 12 && s.length <= 600);

/** The test a sentence names ("Exam 2", "the midterm", "Quiz 7", "the final"), among the class's tests; or null. */
function testNamed(text, tests) {
  const s = String(text || '');
  const m = /\b(exam|test|quiz|midterm|practical)\s*#?\s*(\d+)\b/i.exec(s);
  const kind = (w) => w.toLowerCase().replace('test', 'exam');
  if (m) {
    const hit = (tests || []).filter((t) => new RegExp(`\\b${kind(m[1]) === 'exam' ? '(exam|test)' : m[1]}\\s*#?\\s*${m[2]}\\b`, 'i').test(t.title || ''));
    if (hit.length === 1) return hit[0];
  }
  for (const [re, type] of [[/\bfinal\b/i, /final/i], [/\bmid-?term\b/i, /mid-?term/i]]) {
    if (!re.test(s)) continue;
    const hit = (tests || []).filter((t) => type.test(t.title || '') || type.test(t.type || ''));
    if (hit.length === 1) return hit[0];
  }
  return null;
}

/**
 * The scope notes in some of the teacher's text. `own`: the test the text belongs to (its own description or study
 * focus), so a sentence there needs no test word. Each: { on, text, test, chapters }.
 */
function scopeIn(text, { tests = [], chapters = [], own = null } = {}) {
  const { resolve } = require('./chapterLinks.cjs');
  const { chaptersIn } = require('./db.cjs');
  const out = [];
  for (const s of sentences(text)) {
    const off = OFF.test(s);
    if (!off && !ON.test(s)) continue;
    if (!own && !TEST_WORD.test(s)) continue;
    const named = testNamed(s, tests) || own;
    // Chapters said outright ("Chapter 9", "Chs. 5-7"), then sections ("7.3 and 7.4" → Chapter 7).
    const said = [...chaptersIn(s), ...[...s.matchAll(/\b(?:chapters?|chs?\.?)\s*([\d\s,&.–-]+(?:and\s+\d+)?)/gi)].map((m) => m[1].replace(/[\s,.&–-]+$/, '').trim()).filter(Boolean), ...[...s.matchAll(/\b(?:sections?|§)\s*(\d+)\.\d+/gi)].map((m) => m[1])];
    const linked = resolve(said, chapters).chapters;
    // (A sentence about the test in general with no chapter still counts when it names what is off or on.)
    out.push({ on: !off, text: s, test: named ? { id: named.id, title: named.title } : null, chapters: chapters.length ? linked : [...new Set(chaptersIn(s))] });
  }
  return out;
}

/**
 * Add what today's lists say to a class's notes. `news`: announcements ([{ Id, Title, Body: { Text, Html }, StartDate,
 * KeaUrl }]); `grades`: grade values ([{ GradeObjectName, DisplayedGrade, Comments: { Text } }]); `tests`: the
 * calendar's tests ([{ id, title, type, chapters, description, study_focus }]); `chapters`: the class's own.
 * Returns { scope, feedback } counts of what is new.
 */
function update(code, { news = [], grades = [], tests = [], chapters = [], ws, now = () => Date.now() } = {}) {
  if (!validCode(code)) return { scope: 0, feedback: 0 };
  const state = read(code, ws);
  const have = new Set([...state.scope, ...state.feedback].map((x) => x.id));
  const at = new Date(now()).toISOString();
  let scope = 0;
  let feedback = 0;
  const addScope = (found, source, when) => {
    for (const n of found) {
      const id = hash(`scope|${n.text.toLowerCase()}`);
      if (have.has(id)) continue;
      have.add(id);
      state.scope.push({ id, ...n, source, at: when || at });
      scope++;
    }
  };
  for (const n of Array.isArray(news) ? news : []) {
    const body = n.Body?.Text || lib.htmlText(n.Body?.Html || '');
    addScope(scopeIn(`${n.Title || ''}.\n${body}`, { tests, chapters }), { kind: 'announcement', title: n.Title || '', url: n.KeaUrl || null }, n.StartDate || n.LastModifiedDate);
  }
  for (const t of tests) addScope(scopeIn([t.description || '', ...(t.study_focus || [])].join('\n'), { tests, chapters, own: t }), { kind: 'test', title: t.title, url: null }, null);
  for (const g of Array.isArray(grades) ? grades : []) {
    const text = String(g.Comments?.Text || lib.htmlText(g.Comments?.Html || '')).trim();
    if (text.length < 3) continue;
    const id = hash(`feedback|${g.GradeObjectIdentifier ?? g.GradeObjectName}|${text}`);
    if (have.has(id)) continue;
    have.add(id);
    const t = require('./testQuestions.cjs').testFor(g.GradeObjectName, tests);
    state.feedback.push({ id, text, score: g.DisplayedGrade ?? null, item: g.GradeObjectName || '', test: t ? { id: t.id, title: t.title } : null, chapters: t?.chapters || [], at: g.LastModified || at });
    feedback++;
    // (Feedback can carry scope too: "this won't be on the final".)
    addScope(scopeIn(text, { tests, chapters, own: t || null }), { kind: 'feedback', title: g.GradeObjectName || '', url: null }, g.LastModified);
  }
  if (scope || feedback) lib.writeJson(file(code, ws), { ...state, version: VERSION });
  return { scope, feedback };
}

/** A test's notes: what is on it, what is not, and the feedback it got. `test`: its id or title. */
function forTest(code, test, ws) {
  const s = read(code, ws);
  const is = (x) => x.test && (x.test.id === test || x.test.title === test);
  return { on: s.scope.filter((x) => is(x) && x.on), off: s.scope.filter((x) => is(x) && !x.on), feedback: s.feedback.filter(is) };
}
/** A chapter's notes across every test. */
function forChapter(code, label, ws) {
  const s = read(code, ws);
  const has = (x) => (x.chapters || []).includes(label);
  return { on: s.scope.filter((x) => has(x) && x.on), off: s.scope.filter((x) => has(x) && !x.on), feedback: s.feedback.filter(has) };
}

module.exports = { VERSION, read, update, scopeIn, forTest, forChapter, file, _test: { sentences, testNamed, OFF, ON } };
