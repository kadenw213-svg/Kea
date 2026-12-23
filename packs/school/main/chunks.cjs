// "Teach me this", taught live (Kea 0.179). The owner, 2026-12-15: teaching is not written ahead. "Not like a pregen
// textbook": each of Kea's messages is written when the student gets to it, shown as it is written, and done in about
// ten seconds; then one multiple-choice question that opens the next message.
//
// A message = one or two of the idea's must-know lines, in order (the concept map's `covers` lines; groups()): 450 to
// 900 words of prose since Kea 0.182, then one multiple-choice question. Each message is its own call (prompt teach-live-2026-12-c,
// chunkPrompt.cjs: structured output, reading first). Its request starts with the idea and its class material, the
// same for every message of the idea, so messages 2..n read it from the cache; then the message's own lines and the
// titles of the messages before it.
//   - Live: a message is written when the student is on it and never before. Nothing here writes ahead: no next
//     message behind the one being read, no chapter warm-up, nothing for the daily check.
//   - Shown while it is written: the reading goes to the chat as it arrives. The question is shown only once Kea has
//     checked it (it carries its key).
//   - A message that fails a serious check (no reading, a broken or given-away question, one too close to the practice
//     question the student still has to answer) is written once more, quietly, in its place. If that fails too, the
//     lesson goes on to the next point: the reading stays without a question when only the question is at fault,
//     otherwise the message is passed by. Nobody is ever stuck behind one.
//   - Kept for the student: the messages they got, in data/library/<CODE>/lessons/<concept>.chunks.json, each under
//     its own fingerprint; and where they are in the lesson (their tries, Continue, a point passed by), with the rest
//     of their study progress (teachPlace.cjs). Opening the lesson again picks up there; "Start over" clears it.
//   - Never shared: a live message is this student's own call. No share key, nothing kept on the Kea account.
//   - Finishing the lesson is saved with the study answers (conceptStates.cjs lessonKey, tag 't'): the idea is
//     Learning. Nothing else here counts: the questions are a quick check, never a quiz.
//   - The chat box (study:lesson-ask): the student's own question on a message, answered in plain text as it is
//     written, kept with their own part of the file. It never gives the open question's answer.
//   - Lessons saved before 0.179 (the in-depth sections of 0.178 when all of them are there, the small parts of 0.177,
//     the whole lessons before them) open as they are, without a call: legacySections().
// (The file and its functions keep the 0.177 names: a "chunk" here is one message.)
const crypto = require('crypto');
const path = require('path');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');
const { strip, inline } = require('./fence.cjs');
const AI = require('../../../electron/core/packs/api.cjs').aiCall;
const { OPUS, SONNET } = require('../../../electron/core/packs/api.cjs').usage;
const L = require('./lesson.cjs');
const C = require('./lessonChecks.cjs');
const QC = require('./questionChecks.cjs');
const P = require('./chunkPrompt.cjs');
const Place = require('./teachPlace.cjs');

const VERSION = 1;
const PROMPT_ID = P.PROMPT_ID;
const LEGACY_ID = P.LEGACY_PROMPT_ID;
const SECTION_ID = P.SECTION_PROMPT_ID;
const FEATURE = 'study:lesson-chunk';
const ASK_FEATURE = 'study:lesson-ask';
// The models (Settings → Advanced). Messages, "Teaching model": Opus 5.5; Sonnet 5.5 only once it wins a blind test
// (research/live-teach-test-2026-12-15). The chat box has its own setting: Sonnet 5.5, whose first words come sooner.
// (Both at effort low with adaptive thinking: a live message has to start in a second or two and end in about ten.)
const CHUNK_MODEL = OPUS;
const ASK_MODEL = SONNET;
const MODEL_SETTING = 'study.lesson.model';
const ASK_MODEL_SETTING = 'study.lesson.askModel';
const MODELS = [SONNET, OPUS];
// (Which of them a job may really run on is aiCall.cjs's list, TESTED: only models that passed a blind test for it.)
const JOB = 'lesson';
const ASK_JOB = 'lesson-ask';
const EFFORT = { [SONNET]: 'low', [OPUS]: 'low' };
const ROOM = { chunk: 8000, ask: 3000 };
const PER_MESSAGE = 2; // must-know lines a message holds at most (a wide line counts as two)
const PER_SECTION = 4; // (the in-depth sections of 0.178, for reading the ones saved)
const WIDE_WORDS = 20; // a single line this long, with two halves, gets two messages
const ASKS_KEPT = 12;
const ASK_MAX = 600; // characters of a student's question
const WITHHELD = 'Answer the question first.';
const NOT_WRITTEN = 'Kea couldn’t write this just now. Try again.';
// (A message is asked for in 450 to 900 words; Kea's check allows a little either way.)
const LIMITS = [330, 1100];

const deps = L._test.deps;
const T = C._text;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const str = (v) => (typeof v === 'string' ? v : '');
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const TAGS = ['class_sources', 'part', 'practice_question', 'student_question', 'earlier'];
const clean = (s) => TAGS.reduce((t, tag) => strip(tag, t), String(s ?? ''));
// (One line written by someone else, or by the model in an earlier call, outside a fenced block: fence.cjs inline.)
const attr = (s) => inline(s, 160);
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** A model and its effort, from its setting: the sections' (the default) or the chat box's. */
function modelFor(fallback = CHUNK_MODEL, key = MODEL_SETTING, job = JOB) {
  const set = deps.settings().get(key, fallback);
  // (The setting's model only when it passed the job's blind test; else the job's own.)
  const tested = AI.testedFor(job);
  const model = MODELS.includes(set) && tested.includes(set) ? set : tested.includes(fallback) ? fallback : tested[0] || fallback;
  return { model, effort: EFFORT[model] };
}

// ---------- The plan: which sections a concept has ----------
/** The two halves of a single line that states two things, or null. */
function facets(text) {
  const parts = String(text).split(/;\s+|\.\s+(?=[A-Z])/).map((s) => s.trim().replace(/\.$/, '')).filter(Boolean);
  return parts.length === 2 && parts.every((p) => T.content(p).length >= 4) ? parts : null;
}
/** A line that needs more room than most: it states two things, or it is long. */
const wide = (text) => !!facets(text) || T.count(text) >= 26;
/**
 * The concept's must-know lines grouped into sections, in order: [{ lines, facet }].
 *   - one or two lines: one message (a single wide line that states two things: one message for each half);
 *   - more: `per` lines a message at most (a wide line counts as two), split evenly.
 */
function groups(items, per = PER_MESSAGE) {
  if (items.length === 1) {
    const two = T.count(items[0].text) >= WIDE_WORDS ? facets(items[0].text) : null;
    return two ? two.map((f) => ({ lines: items, facet: f })) : [{ lines: items, facet: '' }];
  }
  if (items.length <= 2) return [{ lines: items, facet: '' }];
  const w = items.map((m) => (wide(m.text) ? 2 : 1));
  const total = w.reduce((a, b) => a + b, 0);
  const k = Math.ceil(total / per);
  const out = [];
  let cur = [];
  let sum = 0;
  items.forEach((m, i) => {
    cur.push(m);
    sum += w[i];
    if (out.length < k - 1 && i < items.length - 1 && sum >= Math.round((total / k) * (out.length + 1))) out.push(cur), (cur = []);
  });
  if (cur.length) out.push(cur);
  return out.map((lines) => ({ lines, facet: '' }));
}
const commonOf = (input, promptId) => [VERSION, promptId, input.chapter, input.concept.id, input.concept.name, input.concept.gist, input.sources.map((s) => [s.title, sha256(s.text)]), promptId === PROMPT_ID ? '' : input.depth, input.tests, input.note, input.examples];
const rowsOf = (input, promptId, per) => {
  const common = commonOf(input, promptId);
  return groups(input.items, per).map((g, n) => ({ n, id: g.lines[0].id, ids: g.lines.map((m) => m.id), lines: g.lines.map((m) => ({ id: m.id, text: m.text, from: m.from || '' })), text: g.lines.map((m) => m.text).join(' '), from: g.lines[0].from || '', facet: g.facet, fingerprint: sha256(JSON.stringify([common, g.lines.map((m) => m.text), g.facet])) }));
};
/**
 * A concept's messages, in order: [{ n, id: 'M1', ids, lines: [{ id, text, from }], text, from, facet: '' | the half of
 * the line, fingerprint }]. `input` is lesson.cjs inputsFor(): nothing of the student, nothing of this PC. A section's
 * fingerprint holds its own lines and the class material, not the other lines: a changed line rewrites only its own
 * section.
 */
function plan(input) {
  return rowsOf(input, PROMPT_ID, PER_MESSAGE);
}
/** The fingerprints the in-depth sections of Kea 0.178 were saved under, in order. */
const sectionPlan = (input) => rowsOf(input, SECTION_ID, PER_SECTION);
/** The fingerprints the small parts of Kea 0.177 were saved under (one must-know line each), in order. */
function legacyPlan(input) {
  const two = input.items.length === 1 ? facets(input.items[0].text) : null;
  const rows = two ? two.map((f) => ({ ...input.items[0], facet: f })) : input.items.map((m) => ({ ...m, facet: '' }));
  const common = commonOf(input, LEGACY_ID);
  return rows.map((r, n) => ({ n, id: r.id, text: r.text, facet: r.facet, fingerprint: sha256(JSON.stringify([common, r.text, r.facet])) }));
}

// ---------- What a section is written from ----------
/** The concept and its class material: the first part of every section's message, the same for all of them. */
function prefixText(input) {
  const out = [
    `Class: ${attr(input.code)} (${input.made ? 'a class the student made' : 'real class'})`,
    `Chapter: ${attr(input.label)}${input.concept.subchapter ? ` · Section: ${attr(input.concept.subchapter)}` : ''}`,
    `Concept: ${attr(input.concept.id)}: ${attr(input.concept.name)}`,
    `How this class tests: ${input.tests.line}`,
    '',
    '<class_sources>',
    'The idea\'s must-know lines (each is one thing a test can ask; the lesson teaches them a message at a time):',
    ...input.items.map((m) => `[${m.id}] ${clean(m.text)}${m.from ? ` (${attr(m.from)})` : ''}`),
    '',
    'What the concept map says this concept is:',
    clean(input.concept.gist) || 'none saved',
    '',
    'Context (taught in other lessons of this chapter; connect, don\'t teach):',
    ...(input.context.length ? input.context.map((c, i) => `[X${i + 1}] ${clean(c.name)}${c.gist ? `: ${clean(c.gist)}` : ''}${c.before ? ' (learned before this one)' : ''}`) : ['none saved']),
    '',
  ];
  if (input.objectives.length) out.push('The chapter\'s objectives:', ...input.objectives.map((o) => `- ${clean(o)}`), '');
  if (input.examples.length) out.push('Examples the class material uses for this concept (name them if useful; never work them):', ...input.examples.map((e) => `- ${clean(e)}`), '');
  out.push('Class material (quoted; teach from it):');
  if (input.note) out.push(`The class's own teaching note: ${clean(input.note)}`);
  for (const s of input.sources) out.push(`--- ${attr(s.title)}${s.kind ? ` (${attr(s.kind)})` : ''} ---`, clean(s.text));
  if (!input.note && !input.sources.length) out.push('none saved');
  out.push('</class_sources>');
  return out.join('\n');
}
/** Which section this call writes: its lines, and the titles of the sections before it. */
function tailText(sections, n, titles = [], used = []) {
  const c = sections[n];
  const out = [`Write message ${n + 1} of ${sections.length}.`, c.lines.length === 1 ? 'Its line:' : `Its ${c.lines.length} lines:`, ...c.lines.map((m) => `[${m.id}] ${clean(m.text)}`)];
  if (c.facet) out.push(`This message teaches one facet of that line only: "${clean(c.facet)}". The line's other facet has a message of its own.`);
  out.push('', 'Messages already sent (by title):', ...(n ? sections.slice(0, n).map((_x, i) => `${i + 1}. ${attr(titles[i]) || `[${sections[i].ids.join(', ')}]`}`) : ['none: this is the first message']));
  // (M10, audit 2026-12-15: the practice questions on this idea count; a lesson's question must not be one of them.)
  if (used.length) out.push('', 'Practice questions the student is asked on this idea (your question must be a different case from every one of them):', ...used.slice(0, 12).map((q) => `- ${inline(q, 240)}`));
  return out.join('\n');
}
const block = (text, cache = false) => ({ type: 'text', text, ...(cache ? { cache_control: { type: 'ephemeral' } } : {}) });
const chunkMessage = (input, chunks, n, titles, used = []) => ({ role: 'user', content: [block(prefixText(input), true), block(tailText(chunks, n, titles, used))] });
/** A message's request, exactly as it is sent. It is this student's own call: never a share key. */
function chunkRequest(input, chunks, n, titles = [], { model = CHUNK_MODEL } = {}) {
  return L._test.paramsFor([chunkMessage(input, chunks, n, titles)], { system: P.SYSTEM, format: P.SCHEMA, maxTokens: ROOM.chunk, model, effort: EFFORT[model] || 'low' });
}

// ---------- Reading the answer while it is written ----------
/**
 * The "reading" of a section's JSON answer so far: { text, done }. Nothing is guessed: an escape cut in half waits for
 * its other half, and text is given only up to the last whole word while more is coming.
 */
function partialReading(whole) {
  const s = String(whole || '');
  const m = /"reading"\s*:\s*"/.exec(s);
  if (!m) return { text: '', done: false };
  let i = m.index + m[0].length;
  const from = i;
  let done = false;
  let end = -1; // (where an escape cut in half starts)
  for (; i < s.length; i++) {
    if (s[i] === '\\') {
      const need = s[i + 1] === 'u' ? 6 : 2;
      if (i + need > s.length) {
        end = i;
        break;
      }
      i += need - 1;
    } else if (s[i] === '"') {
      done = true;
      break;
    }
  }
  const raw = s.slice(from, end >= 0 ? end : Math.min(i, s.length));
  let text = '';
  try {
    text = JSON.parse(`"${raw}"`);
  } catch {
    return { text: '', done: false };
  }
  if (!done) text = text.slice(0, text.search(/\s\S*$/) < 0 ? 0 : text.search(/\s\S*$/));
  return { text, done };
}

// ---------- The checks ----------
const CHECK_RULES = new Set(['L18', 'L20', 'L22', 'L23', 'L24', 'L28']);
const answersOf = (c) => (c?.type === 'blank' ? (Array.isArray(c.accept) ? c.accept : []).map(str).filter((s) => s.trim()) : [str(c?.choices?.[c?.answer])].filter((s) => s.trim()));
const asQuestion = (c) => ({ type: 'mc', q: str(c?.q), choices: Array.isArray(c?.choices) ? c.choices : [], answer: c?.answer, line: 'M1' });
const asLessonCheck = (c) => ({ type: 'mc', q: str(c?.q), choices: c?.type === 'blank' ? [] : Array.isArray(c?.choices) ? c.choices : [], answer: c?.type === 'blank' ? -1 : c?.answer, feedback: [str(c?.hint), str(c?.why)] });
/** A reading's text outside its code fences changed by `f` (a "# comment" in code is not a heading). */
const outsideCode = (text, f) => String(text).split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part : f(part))).join('');
/** The title of a section: its "## " line, as plain words. */
const titleOf = (reading) => one(str(/^##[ \t]+(.+)$/m.exec(str(reading))?.[1]).replace(/[*_`]/g, ''), 120);
/**
 * A reading in the one format the chat shows: it starts with its "## " title, every other heading is a "### "
 * sub-heading. Kea's own repair, never a call.
 */
function formatted(reading, title) {
  let seen = false;
  let t = outsideCode(str(reading).replace(/\r\n/g, '\n').trim(), (part) => part.replace(/^#[ \t]+/gm, '## ').replace(/^#{4,}[ \t]+/gm, '### '));
  if (!/^##[ \t]+\S/.test(t)) t = `## ${one(title, 120) || 'This idea'}\n\n${t}`;
  t = outsideCode(t, (part) => part.replace(/^##[ \t]+/gm, (m) => (seen ? '### ' : ((seen = true), m))));
  return t;
}
/** The message with Kea's own repairs (a copy): broken LaTeX mended, the reading in its format, the title read from it. */
function repair(raw, row) {
  const deep = (v) => (typeof v === 'string' ? T.mend(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
  const c = deep(raw && typeof raw === 'object' ? raw : {});
  const q = c.question && typeof c.question === 'object' ? c.question : null;
  const reading = str(c.reading).trim() ? formatted(c.reading, row?.facet || row?.lines?.[0]?.text || row?.text) : '';
  return {
    reading,
    title: titleOf(reading),
    // (One multiple-choice question, in the shape the chat and the older parts share.)
    checks: q && (str(q.q).trim() || (Array.isArray(q.choices) && q.choices.length)) ? [{ type: 'mc', q: str(q.q).trim(), choices: (Array.isArray(q.choices) ? q.choices : []).map(str), answer: q.answer, accept: [], hint: str(q.hint).trim(), why: str(q.why).trim() }] : [],
  };
}
/**
 * Every failure of a message (after repair()): [{ rule, kind: 'BLOCK' | 'SOFT', where: 'reading' | 'check:0', line }],
 * BLOCK first. BLOCK is what the student must never be shown: it costs the one quiet rewrite. SOFT is logged and the
 * message is shown as it is (someone is always reading a live message; nothing waits on a soft rule).
 * The rules: the lesson's own per-idea ones (lessonChecks.checkPart: wording, banned words, maths in words, a question
 * answerable by matching the reading) and the question's (questionChecks.check: shape, key, four choices, choice
 * hygiene, plain text), plus the message's own (K…): its length and format, a hint that gives the answer away (K5),
 * an answer written in its own question (K6).
 */
function check(chunk, { row } = {}) {
  const out = [];
  const fail = (rule, kind, where, line) => out.push({ rule, kind, where, line: `${rule}: ${line}` });
  if (!chunk.reading) fail('K1', 'BLOCK', 'reading', 'the reading is missing.');
  if (chunk.checks.length !== 1) fail('K1', 'SOFT', 'reading', 'the message has no question; write exactly 1.');
  const [lo, hi] = LIMITS;
  const n = T.count(chunk.reading);
  if (chunk.reading && (n < lo || n > hi)) fail('K2', 'SOFT', 'reading', `the reading is ${n} words; write 450 to 900.`);
  // K7, K8: the chat's format (the title is put right by repair()).
  if (chunk.reading) {
    const prose = chunk.reading.replace(/```[\s\S]*?(?:```|$)/g, '\n\ncode\n\n');
    const paras = prose.split(/\n[ \t]*\n/).map((b) => b.replace(/^#{1,6}[ \t].*$/gm, '').trim()).filter(Boolean).length;
    const subs = (prose.match(/^###[ \t]+\S/gm) || []).length;
    if (paras > 14) fail('K7', 'SOFT', 'reading', `the reading has ${paras} paragraphs; fewer, fuller ones.`);
    if (subs > 2) fail('K7', 'SOFT', 'reading', `the reading has ${subs} "### " sub-headings; at most two.`);
    if (/^[ \t]*>[ \t]?\S/m.test(prose)) fail('K7', 'SOFT', 'reading', 'the reading has a block quote; none are allowed.');
    if (/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/m.test(prose)) fail('K7', 'SOFT', 'reading', 'the reading has a horizontal rule; none are allowed.');
    const long = (prose.match(/\$\$[\s\S]+?\$\$/g) || []).map((m) => m.slice(2, -2).trim()).find((m) => m.length > 60 && !/\\\\|\n/.test(m));
    if (long) fail('K8', 'SOFT', 'reading', `a display equation is ${long.length} characters on one line ("${long.slice(0, 40)}…"); write it over several lines, one step per line.`);
  }
  // The question, as a question.
  for (const f of QC.check(chunk.checks.map(asQuestion), { lines: ['M1'], quote: 'either' })) fail(f.rule, f.kind, `check:${f.n - 1}`, f.line.replace(/^Q\d+: /, '').replace(/\bquestion (\d)\b/, 'the question'));
  chunk.checks.forEach((c, i) => {
    const id = 'the question';
    if (!c.hint) fail('K4', 'SOFT', `check:${i}`, `${id} has no hint.`);
    if (!c.why) fail('K4', 'SOFT', `check:${i}`, `${id} has no "why".`);
    // K5: the hint doesn't give the answer away: not the answer itself, not the words only the answer has, not its place.
    const stem = T.words(c.q);
    const hint = T.words(c.hint);
    const gives = answersOf(c).find((a) => (T.words(a).length >= 2 ? T.contains(c.hint, a) : T.words(a).length === 1 && hint.includes(T.words(a)[0]) && !stem.includes(T.words(a)[0])));
    const others = new Set(c.choices.filter((_s, j) => j !== c.answer).flatMap((s) => T.words(s)));
    const own = [...new Set(answersOf(c).flatMap((a) => T.content(a)))].filter((w) => w.length >= 4 && !others.has(w) && !stem.includes(w));
    const told = own.filter((w) => hint.some((h) => T.sameWord(h, w)));
    const place = /\b(first|second|third|fourth|fifth|last)\b(?:\s+\w+){0,2}\s+(of the|choice|option|answer|point|step|one)\b|\b(choice|option|answer)\s+[a-d1-4]\b/i.exec(c.hint);
    if (gives) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint states the answer ("${gives.slice(0, 60)}"). Point to what to use, never to the answer.`);
    else if (own.length && told.length * 2 >= own.length) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint uses the answer's own words ("${told.slice(0, 4).join('", "')}"). Point to the idea to use without the words of the answer.`);
    else if (place) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint points at the answer by its place ("${place[0]}"). Point to the idea to use instead.`);
    // K6: the answer is not written in its own question (a hard rule: such a question practises nothing).
    const inStem = answersOf(c).find((a) => T.words(a).length >= 2 && T.contains(c.q, a));
    if (inStem) fail('K6', 'BLOCK', `check:${i}`, `${id}: its answer ("${inStem.slice(0, 60)}") is written in the question itself. Ask it so the answer is not in the stem.`);
  });
  // The lesson's rules for one idea, on the message as that idea (its question against the reading).
  const lines = row?.lines?.length ? row.lines : [{ id: 'M1', text: row?.text || '' }];
  const items = lines.map((m) => ({ id: m.id, text: row?.facet || m.text }));
  const ids = items.map((m) => m.id);
  const lesson = { title: chunk.title, intro: '', ideas: [{ heading: chunk.title, reading: chunk.reading, check: asLessonCheck(chunk.checks[0]), again: '', retry: asLessonCheck(null), meta: { covers: ids, tested: ids, says: [], general: [] } }] };
  const seen = new Set();
  if (chunk.reading)
    for (const f of C.checkPart(lesson, 'idea:1', { items, depth: 'short' })) {
      if (!CHECK_RULES.has(f.rule) || /^L\d+: c1r\b/.test(f.line)) continue;
      const about = /^L\d+: c1\b/.test(f.line) ? 'check:0' : 'reading';
      if (about === 'check:0' && !chunk.checks.length) continue;
      const line = f.line.replace(/^L\d+: /, '').replace(/\bc1\b/, 'the question').replace(/\bidea 1's reading\b|\bidea 1\b/g, 'the reading').replace(/\bidea:1\b/g, 'this message');
      const key = `${f.rule}|${about}|${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // (Only what the student must never see is serious.)
      fail(f.rule, f.rule === 'L22' ? 'BLOCK' : 'SOFT', about, line);
    }
  return [...out.filter((f) => f.kind === 'BLOCK'), ...out.filter((f) => f.kind === 'SOFT')];
}
const reviseText = (chunk, failures) => [P.REVISE_RULES, '', 'Problems:', ...failures.slice(0, 14).map((f) => `- ${f.line}`), '', 'The message as written:', JSON.stringify({ reading: chunk.reading, question: chunk.checks[0] ? { q: chunk.checks[0].q, choices: chunk.checks[0].choices, answer: chunk.checks[0].answer, hint: chunk.checks[0].hint, why: chunk.checks[0].why } : null })].join('\n');

// ---------- Where messages are kept ----------
const fileOf = (code, conceptId, ws) => L.lessonFile(code, conceptId, ws).replace(/\.json$/, '.chunks.json');
const readFile = (ctx) => {
  const f = lib.readJson(ctx.file, null);
  return f && f.version === VERSION && f.chunks && typeof f.chunks === 'object' ? f : { version: VERSION, concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code }, chunks: {}, yours: { asks: {} } };
};
/** Read, change, write in one go (nothing awaits in between, so two messages finishing together both stay). */
const update = (ctx, change) => {
  const f = readFile(ctx);
  change(f);
  lib.writeJson(ctx.file, f);
  return f;
};
const savedChunk = (ctx, row, file = readFile(ctx)) => {
  const c = file.chunks[row.fingerprint];
  return c && c.promptId === PROMPT_ID && str(c.reading) ? c : null;
};
/** A message as the chat gets it: { n, total, line, title, reading (starting with its "## " title), checks: [its question] or [] }. */
const view = (ctx, n, c) => ({ n, total: ctx.plan.length, line: ctx.plan[n].facet || ctx.plan[n].text, title: c.title, reading: c.reading, checks: c.checks.slice(0, 1) });

// ---------- Lessons saved before Kea 0.179, read as they are (never a call, never rewritten) ----------
const oldCheck = (c) => (c && typeof c === 'object' && str(c.q).trim() && (c.type === 'blank' ? Array.isArray(c.accept) && c.accept.some((s) => str(s).trim()) : Array.isArray(c.choices) && c.choices.length >= 2 && Number.isInteger(c.answer) && c.answer >= 0 && c.answer < c.choices.length) ? { type: c.type === 'blank' ? 'blank' : 'mc', q: str(c.q), choices: c.type === 'blank' ? [] : c.choices.map(str), answer: c.type === 'blank' ? 0 : c.answer, accept: c.type === 'blank' ? c.accept.map(str) : [], hint: str(c.hint), why: str(c.why) } : null);
/**
 * The concept's older lesson as the chat's messages, or null when it has none: [{ n, total, line, title, reading, checks }].
 *   - the in-depth sections of Kea 0.178 (this same file, prompt section-2026-12-f), when every one is saved and
 *     current (a single section written ahead, with the rest never written, is not a lesson);
 *   - else the small parts of Kea 0.177 (prompt chunk-2026-12-e), when every part is saved and current: each part is a
 *     short message, its first practice question the message's question;
 *   - else the whole lesson saved before 0.177 and still current (lesson.cjs asSections: each idea a message, its
 *     first check the question);
 *   - `stale` (nothing can be written: offline, or only what is saved was asked for; and always for a class the
 *     student made, whose lessons from 0.172 to 0.177 were saved under an older test line): whatever older parts or
 *     whole lesson is saved, even when the chapter's files have changed since.
 */
function legacySections(ctx, file = readFile(ctx), { stale = false } = {}) {
  const of = (id) => (c) => (c && c.promptId === id && str(c.reading).trim() ? c : null);
  const all = (rows, id) => {
    const list = rows.map((r) => of(id)(file.chunks[r.fingerprint]));
    return list.length && list.every(Boolean) ? list : null;
  };
  stale = stale || !!ctx.input.made;
  let parts = all(sectionPlan(ctx.input), SECTION_ID) || all(legacyPlan(ctx.input), LEGACY_ID);
  let whole = parts ? null : L.wholeLesson(ctx.code, ctx.concept.id, ctx.ws, { fresh: ctx.input.fingerprint });
  if (!parts && !whole && stale) {
    const any = Object.values(file.chunks).filter(of(LEGACY_ID));
    if (any.length) parts = any;
    else whole = L.wholeLesson(ctx.code, ctx.concept.id, ctx.ws);
  }
  const list = parts ? parts.map((c) => ({ title: one(c.title, 120), line: str(c.facet || c.line), reading: str(c.reading), checks: (Array.isArray(c.checks) ? c.checks : []).slice(0, 1) })) : whole ? L.asSections(whole) : null;
  if (!list || !list.length) return null;
  return list.map((s, n) => ({ n, total: list.length, line: s.line || '', title: s.title || ctx.concept.name, reading: formatted(s.reading, s.title || ctx.concept.name), checks: [oldCheck(s.checks[0])].filter(Boolean) }));
}

/** Everything about one concept's messages: its inputs, its plan, its file. */
function context(code, map, concept, ws = deps.workspace()) {
  const input = L.inputsFor(code, map, concept, { ws });
  return { code, ws, map, concept, input, plan: plan(input), file: fileOf(code, concept.id, ws), hidden: null };
}
function contextOf(target = {}) {
  const ws = target.ws || deps.workspace();
  if (!validCode(target.code) || !target.chapter || !target.conceptId) return null;
  const map = deps.maps().get(target.code, target.chapter, { ws });
  const concept = map?.concepts.find((c) => c.id === target.conceptId);
  if (!concept) return null;
  const ctx = context(target.code, map, concept, ws);
  // (Opened from a practice question not answered yet: no message may give it away.)
  if (target.hide && target.question && typeof target.question === 'object') ctx.hidden = target.question;
  return ctx;
}
/** How many of the concept's first messages are saved (never a call). `legacy`: none, but an older lesson opens. */
function have(code, map, concept, { ws = deps.workspace() } = {}) {
  const ctx = context(code, map, concept, ws);
  const file = readFile(ctx);
  let n = 0;
  while (n < ctx.plan.length && savedChunk(ctx, ctx.plan[n], file)) n++;
  return { saved: n, total: ctx.plan.length, legacy: !ctx.plan.some((row) => savedChunk(ctx, row, file)) && !!legacySections(ctx, file) };
}

// ---------- Where the student is in the lesson (teachPlace.cjs) ----------
const legacyKey = (n) => `legacy:${n}`;
const placeKey = (ctx) => Place.keyOf(ctx.code, ctx.map.chapter, ctx.concept.id);
/** A short hash of a message's question: saved tries are shown again only on that same question. */
const questionHash = (c) => (c?.checks?.[0] ? sha256(JSON.stringify([c.checks[0].q, c.checks[0].choices, c.checks[0].answer, c.checks[0].accept || []])).slice(0, 12) : '');
/**
 * The saved place as the chat gets it: { tries: { [n]: [try] }, continued: [n], skipped: [n], done }.
 *   keys: each message's key in the place file, in order; chunks: the messages on this computer (null: not here).
 * A message answered on another computer that isn't on this one is passed by here (`skipped`), never written again.
 */
function placeFor(ctx, keys, chunks) {
  const out = { tries: {}, continued: [], skipped: [], done: false };
  let saved = null;
  try {
    saved = Place.get(placeKey(ctx));
  } catch {}
  if (!saved) return out;
  out.done = !!saved.done;
  keys.forEach((key, n) => {
    const s = saved.sections[key];
    if (!s || typeof s !== 'object') return;
    const c = chunks[n];
    if (s.skip || (!c && s.p)) return void out.skipped.push(n);
    if (!c || s.q !== questionHash(c)) return;
    if (Array.isArray(s.tries) && s.tries.length) out.tries[n] = s.tries.map(Place.tryOut);
    if (s.go) out.continued.push(n);
  });
  return out;
}
/** The finished lesson, saved with the study answers: the idea is Learning (conceptStates.cjs). */
function studied(ctx) {
  try {
    const S = require('./conceptStates.cjs');
    deps.study().saveAttempt(S.lessonBucket(ctx.code), { score: 0, total: 0, n: 0, items: [[S.lessonKey(ctx.map.chapter, ctx.concept.id), null, 't']], sid: `p-${Date.now().toString(36)}` });
  } catch {}
}
/**
 * The chat says where message n stands: { tries, passed, continued, skipped }, or { finished: true } once the whole
 * lesson is done. Saved with the student's progress; nothing is counted but the finished lesson (Learning).
 */
function setPlace(target, n, st = {}) {
  const ctx = contextOf(target);
  if (!ctx) return { ok: false };
  const key = placeKey(ctx);
  if (st && st.finished) {
    if (Place.finish(key)) studied(ctx);
    return { ok: true };
  }
  const i = Number(n);
  const old = target.legacy ? legacySections(ctx, readFile(ctx), { stale: true }) : null;
  const row = ctx.plan[i];
  const message = old ? (old[i] ? legacyKey(i) : '') : row?.fingerprint || '';
  if (!message) return { ok: false };
  const chunk = old ? old[i] : savedChunk(ctx, row);
  Place.put(key, message, { q: questionHash(chunk), tries: st?.tries, passed: !!st?.passed, continued: !!st?.continued, skipped: !!st?.skipped });
  return { ok: true };
}
/** "Start over": the place is cleared and so is what the student asked. The messages stay (reading them again is free). */
function startOver(target) {
  const ctx = contextOf(target);
  if (!ctx) return { ok: false };
  Place.clear(placeKey(ctx));
  if (lib.readJson(ctx.file, null)) update(ctx, (f) => void (f.yours = { asks: {} }));
  return { ok: true };
}

// ---------- Writing a message, live ----------
const inflight = new Map();
const isBlock = (f) => f.kind === 'BLOCK';
/**
 * Message n of the concept, written now when it isn't saved: { chunk } or { skip: true } (it couldn't be written to
 * Kea's checks, twice: the lesson goes on) or { error, code? } (the AI couldn't be reached).
 *   listener: told as it is written, { n, reading, streaming: true } with the reading so far, { n, rewrite: true }
 *   when what was shown is being written again (the chat clears it), then { n, chunk } (the checked message, with its
 *   question) or { n, skip: true } or { n, error }. A message already being written takes the listener on from where
 *   it stands.
 * Only this message is written: never the one after it, and never one the student passed by.
 */
function ensure(ctx, n, { listener = null } = {}) {
  const row = ctx.plan[n];
  if (!row) return Promise.resolve({ error: '', none: true });
  const had = savedChunk(ctx, row);
  if (had) return Promise.resolve({ chunk: view(ctx, n, had) });
  const key = `${ctx.ws}|${ctx.code}|${ctx.concept.id}|${row.fingerprint}`;
  const live = inflight.get(key);
  if (live) {
    if (listener) live.listeners.add(listener), live.last && listener(live.last);
    return live.p;
  }
  const entry = { listeners: new Set(listener ? [listener] : []), last: null, p: null };
  const tell = (ev) => {
    entry.last = ev;
    for (const f of entry.listeners)
      try {
        f(ev);
      } catch {}
  };
  entry.p = write(ctx, n, { tell })
    .catch((e) => ({ error: String(e?.message || e).slice(0, 200) }))
    .then((r) => {
      if (r.error) tell({ n, error: r.error });
      else if (r.skip) tell({ n, skip: true });
      return r;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, entry);
  return entry.p;
}
/** The concept's practice questions, for M10 (questions.cjs). Never throws: with none readable, nothing is compared. */
const practice = {
  stems: (ctx) => {
    try {
      return require('./questions.cjs').practiceStems(ctx.code, ctx.concept.id, { ws: ctx.ws }).map((x) => x.q);
    } catch {
      return [];
    }
  },
  repeats: (ctx, stem) => {
    try {
      return require('./questions.cjs').repeatsPractice(stem, 'mc', ctx.code, ctx.concept.id, { ws: ctx.ws });
    } catch {
      return null;
    }
  },
};
/** Whether a message's question is too close to the practice question the student still has to answer. */
const tooClose = (chunk, hidden) => !!hidden && !!chunk.checks[0] && C.heldBack({ ideas: [{ check: asLessonCheck(chunk.checks[0]), retry: null }] }, hidden).includes('idea:1:check');
async function write(ctx, n, { tell = () => {}, log = deps.log } = {}) {
  const row = ctx.plan[n];
  const file = readFile(ctx);
  const titles = ctx.plan.slice(0, n).map((r) => savedChunk(ctx, r, file)?.title || '');
  const { model, effort } = modelFor(CHUNK_MODEL);
  const message = chunkMessage(ctx.input, ctx.plan, n, titles, practice.stems(ctx));
  // (A code, not the class or the idea: aiCall.cjs conv.)
  const conv = AI.conv('teach', [ctx.code, ctx.concept.id], String(n + 1));
  const started = Date.now();
  let firstMs = null;
  let readMs = null;
  // (Each answer is streamed from its own start: a rewrite replaces what was shown.)
  const streamed = () => {
    let sent = '';
    return (whole) => {
      const r = partialReading(whole);
      const text = T.mend(r.text);
      if (!text.trim() || text === sent) return;
      if (firstMs == null) firstMs = Date.now() - started;
      if (r.done) readMs = Date.now() - started;
      sent = text;
      tell({ n, reading: text, streaming: true, done: r.done });
    };
  };
  const judge = (json) => {
    const chunk = repair(json, row);
    const failures = check(chunk, { row });
    if (tooClose(chunk, ctx.hidden)) failures.unshift({ rule: 'K9', kind: 'BLOCK', where: 'check:0', line: `K9: the question is too close to a practice question the student still has to answer ("${one(clean(ctx.hidden.q), 300)}"). Ask about a different case, and do not work that case in the reading.` });
    // K10 (M10): the same case as one of the idea's counted practice questions.
    const same = chunk.checks[0] ? practice.repeats(ctx, chunk.checks[0].q) : null;
    if (same) failures.unshift({ rule: 'K10', kind: 'BLOCK', where: 'check:0', line: `K10: the question is the same case as a practice question the student is asked on this idea ("${one(clean(same.q), 300)}"). Ask about a different case.` });
    return { chunk, failures };
  };
  // (Never a share key: a live message is this student's own.)
  const opts = { feature: FEATURE, job: JOB, conv, system: P.SYSTEM, format: P.SCHEMA, maxTokens: ROOM.chunk, model, effort, reason: 'live' };
  const a = await L.ask([message], { ...opts, onText: streamed() });
  if (a.error) return { error: a.error, code: a.code || null, ...(a.retryAt ? { retryAt: a.retryAt } : {}) };
  let { chunk, failures } = judge(a.json);
  let rewritten = false;
  // A serious failure: one quiet rewrite. Soft failures never cost a call or a wait.
  if (failures.some(isBlock)) {
    const rules = [...new Set(failures.filter(isBlock).map((f) => f.rule))].join(',');
    for (const f of failures.filter(isBlock)) log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): written again, ${f.line}`);
    // Only the question at fault (K6, K9, K10...): the reading the student is reading stays on screen and is kept; only
    // the rewrite's question is taken (the owner, 2026-12-17: the finished passage vanished and typed out again).
    // A reading at fault: what was shown goes, and the new one streams in its place.
    const reread = failures.some((f) => isBlock(f) && f.where === 'reading');
    if (reread) tell({ n, rewrite: true });
    // (The message's own request again, read from the cache, then the problems.)
    const b = await L.ask([{ role: 'user', content: [...message.content, block(reviseText(chunk, failures))] }], { ...opts, reason: `rewrite:${rules}`.slice(0, 80), ...(reread ? { onText: streamed() } : {}) });
    if (b.error) log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1}: the rewrite failed (${b.error}).`);
    else ({ chunk, failures } = judge(reread ? b.json : { ...(b.json && typeof b.json === 'object' ? b.json : {}), reading: a.json?.reading })), (rewritten = true);
  }
  const blocked = failures.filter(isBlock);
  // Still failing: the lesson goes on. A reading the student must not see: the message is passed by.
  if (blocked.some((f) => f.where === 'reading')) {
    for (const f of blocked) log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): passed by, ${f.line}`);
    return { skip: true, code: 'checks', failures: blocked.map((f) => f.line) };
  }
  // (Only the question is at fault: it is left out, the reading stays, and the next message opens.)
  for (const f of blocked) log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): its question left out, ${f.line}`);
  const out = new Set(blocked.map((f) => Number(f.where.slice(6))));
  const soft = failures.filter((f) => !isBlock(f));
  // (A hint that gives its answer away is not shown: the chat's plain line stands in.)
  const before = chunk.checks;
  for (const f of soft) if (f.rule === 'K5' && before[Number(f.where.slice(6))]) before[Number(f.where.slice(6))].hint = '';
  chunk.checks = before.filter((_c, i) => !out.has(i));
  for (const f of soft) log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): kept with ${f.line}`);
  const saved = { promptId: PROMPT_ID, fingerprint: row.fingerprint, ids: row.ids, line: row.text, ...(row.facet ? { facet: row.facet } : {}), ...chunk, model: a.model, at: new Date().toISOString(), shared: false, soft: soft.map((f) => f.line), revised: rewritten };
  update(ctx, (f) => {
    f.concept = { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code };
    f.chunks[row.fingerprint] = saved;
    // (Messages of lines the concept no longer has are dropped, older parts with them, and what was asked about them.)
    const keep = new Set(ctx.plan.map((r) => r.fingerprint));
    for (const k of Object.keys(f.chunks)) if (!keep.has(k)) delete f.chunks[k];
    for (const k of Object.keys(f.yours?.asks || {})) if (!keep.has(k)) delete f.yours.asks[k];
  });
  const doneMs = Date.now() - started;
  // (What the owner checks: first words within a second or two, the whole message in about ten.)
  log(`Teach ${ctx.code} ${ctx.concept.id} ${n + 1}/${ctx.plan.length} (${a.model}, live): first text after ${firstMs == null ? 'n/a' : secs(firstMs)}, reading after ${readMs == null ? 'n/a' : secs(readMs)}, question ready after ${secs(doneMs)}${rewritten ? ' (written twice)' : ''}.`);
  const v = view(ctx, n, saved);
  tell({ n, chunk: v });
  return { chunk: v, timing: { firstMs, readMs, doneMs }, rewritten };
}

// ---------- Opening ----------
/** The questions kept back: too close to a question the student hasn't answered yet ('<n>:0'). */
function heldFor(target, chunks) {
  if (!target.hide || !target.question) return [];
  const out = [];
  for (const c of chunks) {
    if (!c || !c.checks[0]) continue;
    if (C.heldBack({ ideas: [{ check: asLessonCheck(c.checks[0]), retry: null }] }, target.question).includes('idea:1:check')) out.push(`${c.n}:0`);
  }
  return out;
}
/** What the student asked in the chat box before, by message: { [n]: [{ q, a, withheld? }] }. */
const asksOf = (file, keys) => {
  const asks = {};
  keys.forEach((key, n) => {
    const list = file.yours?.asks?.[key];
    if (Array.isArray(list) && list.length) asks[n] = list.map((x) => ({ q: x.q, a: x.a, ...(x.withheld ? { withheld: true } : {}) }));
  });
  return asks;
};
/**
 * The concept's lesson as the chat gets it: the messages the student already got, and where they are in it (`place`).
 * The rest is written when they get to it, through at(). `old`: an older lesson (legacySections), shown as it is and
 * never written to.
 */
function snapshot(ctx, target = {}, old = null) {
  const file = readFile(ctx);
  const chunks =
    old ||
    ctx.plan.map((row, n) => {
      const c = savedChunk(ctx, row, file);
      return c ? view(ctx, n, c) : null;
    });
  const keys = old ? old.map((_c, n) => legacyKey(n)) : ctx.plan.map((row) => row.fingerprint);
  return {
    concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code, mustKnow: !!ctx.concept.mustKnow },
    chunked: { total: chunks.length, chunks, asks: asksOf(file, keys), held: heldFor(target, chunks), place: placeFor(ctx, keys, chunks), ...(old ? { legacy: true } : {}) },
  };
}
/**
 * "Teach me this" (from lesson.cjs open): what is saved of the lesson and where the student is, at once and without a
 * call. The message they are on is written when the chat asks for it (at()). An older lesson that is saved opens as it
 * is. Null when nothing is saved and nothing can be written (offline, or `saved` only; `ahead`: nothing is ever
 * written ahead).
 */
async function open(target, map, concept, { online = deps.online() } = {}) {
  const ctx = context(target.code, map, concept, target.ws);
  const file = readFile(ctx);
  const can = online && !target.saved && !target.ahead;
  const any = ctx.plan.some((row) => savedChunk(ctx, row, file));
  if (!any) {
    const old = legacySections(ctx, file, { stale: !can });
    if (old) return snapshot(ctx, target, old);
    if (!can) return null;
  }
  return snapshot(ctx, target);
}
/**
 * The student is on message n: it is written now when it isn't there (told to `listener` as it arrives). Resolves
 * { chunk, held } or { skipped: true } (it couldn't be written to Kea's checks: the chat goes on to the next point) or
 * { error }. (`target.legacy`: an older lesson is open; it is only read.)
 */
async function at(target, n, listener = null) {
  const ctx = contextOf(target);
  if (!ctx) return { error: NOT_WRITTEN };
  if (target.legacy) {
    const c = (legacySections(ctx, readFile(ctx), { stale: true }) || [])[Number(n) || 0];
    return c ? { chunk: c, held: heldFor(target, [c]) } : { error: NOT_WRITTEN };
  }
  n = Math.max(0, Math.min(Number(n) || 0, ctx.plan.length - 1));
  if (!savedChunk(ctx, ctx.plan[n]) && !deps.online()) return { error: L.OFFLINE, offline: true };
  const r = await ensure(ctx, n, { listener });
  if (r.skip) return { skipped: true };
  if (r.error || !r.chunk) return { error: r.error || NOT_WRITTEN, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}) };
  return { chunk: r.chunk, held: heldFor(target, [r.chunk]) };
}

// ---------- The chat box ("Ask about this") ----------
// (L1, audit 2026-12-15: a one-word answer that is an everyday word, "Increases", "Higher", "True", "3", can't be told
// from ordinary explaining by its word alone: a good reply that says "when one increases the other falls" was withheld.
// Such an answer is never looked for by its word; the prompt's own rule still keeps the reply off the question.)
const COMMON = /^(?:\d+(?:\.\d+)*|increas\w*|decreas\w*|ris(?:e|es|ing)|rose|fall(?:s|ing)?|fell|drop(?:s|ped)?|grow(?:s|ing)?|shrink(?:s|ing)?|higher|lower|high|low|more|less|most|least|fewer|greater|smaller|larger|bigger|longer|shorter|faster|slower|stronger|weaker|warmer|cooler|hotter|colder|up|down|left|right|forward|backward|reverse|positive|negative|neutral|true|false|yes|no|both|neither|either|all|none|some|many|few|same|different|equal|unequal|unchanged|constant|stable|zero|one|two|three|four|five|six|seven|eight|nine|ten|half|double[sd]?|halve[sd]?|first|second|third|fourth|last|before|after|during|always|never|sometimes|inside|outside|above|below|open|closed|on|off|present|absent|fast|slow|large|small|long|short|hot|cold|gain(?:s|ed)?|los(?:e|es|s|t)|stays?|remains?|changes?|shifts?|moves?)$/i;
/** Whether a one-word answer is too everyday to be recognised in a reply by that word. */
const commonWord = (w) => COMMON.test(String(w)) || String(w).length < 4 || T.content(w).length === 0;
/** The open question's answer a reply gives away, or '': an answer's own words that the reading doesn't already show. */
function reveals(text, check, reading = '') {
  if (!check) return '';
  const said = T.words(text);
  const shown = T.words(reading);
  for (const a of answersOf(check)) {
    const w = T.words(a);
    if (!w.length) continue;
    if (w.length === 1 && commonWord(w[0])) continue;
    const inText = (list) => (w.length >= 2 ? T.contains(list, a) : list.includes(w[0]));
    // (A term the reading itself teaches is on the screen already; saying it gives nothing away.)
    if (inText(said) && !inText(shown)) return a;
  }
  return '';
}
/** Whether the text ends on the first words of the open question's answer (it may be about to be given away). */
function startsAnswer(text, check) {
  if (!check) return false;
  const said = T.words(text);
  return answersOf(check).some((a) => {
    const w = T.words(a);
    for (let k = Math.min(w.length - 1, said.length); k >= 1; k--) if (w.slice(0, k).join(' ') === said.slice(-k).join(' ')) return true;
    return false;
  });
}
function askMessage(input, chunk, check, earlier, question) {
  const out = ['<part>', ...(/^##[ \t]/.test(str(chunk.reading)) ? [] : [clean(chunk.title), '']), clean(chunk.reading), '</part>'];
  if (check) out.push('', '<practice_question>', clean(check.q), ...(check.type === 'blank' ? [] : check.choices.map((c) => `- ${clean(c)}`)), '</practice_question>');
  if (earlier.length) out.push('', '<earlier>', ...earlier.flatMap((x) => [`Student: ${clean(x.q)}`, `You: ${clean(x.a)}`]), '</earlier>');
  out.push('', '<student_question>', clean(question), '</student_question>');
  return { role: 'user', content: [block(prefixText(input), true), block(out.join('\n'))] };
}
/** The ask request, exactly as sent: the student's own, never a share key. */
const askRequest = (input, chunk, check, earlier, question, { model = ASK_MODEL } = {}) => L._test.paramsFor([askMessage(input, chunk, check, earlier, question)], { system: P.ASK_SYSTEM, format: null, maxTokens: ROOM.ask, model, effort: EFFORT[model] || 'low' });
/**
 * The student's question on message n. `current`: 0 while the message's question is still open in front of them, null
 * once it is settled. onText: the answer so far, as it is written (never a word of the open question's answer).
 * Resolves { answer } or { answer: WITHHELD, withheld: true } or { error }.
 */
async function askAbout(target, n, question, current = null, onText = () => {}, { log = deps.log } = {}) {
  const ctx = contextOf(target);
  const q = one(question, ASK_MAX);
  if (!ctx || !q) return { error: 'Type a question first.' };
  const old = target.legacy ? legacySections(ctx, readFile(ctx), { stale: true }) : null;
  const row = ctx.plan[Number(n)];
  const chunk = old ? old[Number(n)] || null : row ? savedChunk(ctx, row) : null;
  if (!chunk) return { error: NOT_WRITTEN };
  if (!deps.online()) return { error: L.OFFLINE, offline: true };
  const key = old ? legacyKey(Number(n)) : row.fingerprint;
  const check = current === 0 ? chunk.checks[0] || null : null;
  const earlier = (readFile(ctx).yours?.asks?.[key] || []).filter((x) => !x.withheld).slice(-3);
  const { model, effort } = modelFor(ASK_MODEL, ASK_MODEL_SETTING, ASK_JOB);
  const started = Date.now();
  let firstMs = null;
  let stopped = false;
  let sent = '';
  const r = await L.ask([askMessage(ctx.input, chunk, check, earlier, q)], {
    feature: ASK_FEATURE,
    job: ASK_JOB,
    conv: AI.conv('teach', [ctx.code, ctx.concept.id], String(Number(n) + 1)),
    system: P.ASK_SYSTEM,
    format: null,
    maxTokens: ROOM.ask,
    model,
    effort,
    onText: (whole) => {
      if (stopped) return;
      // (Whole words only, so an answer is seen coming before any of it is shown.)
      const text = String(whole).slice(0, Math.max(0, String(whole).search(/\s\S*$/)));
      if (reveals(whole, check, chunk.reading)) return void (stopped = true);
      // (Nor its first words: text that ends on the start of the answer waits for what comes next.)
      if (startsAnswer(text, check)) return;
      if (!text.trim() || text === sent) return;
      if (firstMs == null) firstMs = Date.now() - started;
      sent = text;
      try {
        onText(text);
      } catch {}
    },
  });
  if (r.error) return { error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}) };
  const answer = T.mend(String(r.text || '')).trim();
  const gave = reveals(answer, check, chunk.reading);
  log(`Ask ${ctx.code} ${ctx.concept.id} message ${Number(n) + 1} (${r.model}): first words after ${firstMs == null ? 'n/a' : secs(firstMs)}, whole after ${secs(Date.now() - started)}${gave ? '; withheld, it named the open question’s answer' : ''}.`);
  const kept = gave ? { q, a: WITHHELD, withheld: true } : { q, a: answer };
  update(ctx, (f) => {
    f.yours = f.yours || { asks: {} };
    f.yours.asks = f.yours.asks || {};
    f.yours.asks[key] = [...(f.yours.asks[key] || []), { ...kept, at: new Date().toISOString() }].slice(-ASKS_KEPT);
  });
  return gave ? { answer: WITHHELD, withheld: true } : { answer };
}

module.exports = { VERSION, PROMPT_ID, LEGACY_ID, SECTION_ID, FEATURE, ASK_FEATURE, CHUNK_MODEL, ASK_MODEL, MODEL_SETTING, ASK_MODEL_SETTING, MODELS, EFFORT, WITHHELD, NOT_WRITTEN, LIMITS, groups, plan, legacyPlan, sectionPlan, legacySections, prefixText, tailText, chunkRequest, askRequest, partialReading, repair, check, reveals, open, at, ensure, askAbout, setPlace, startOver, have, context, contextOf, fileOf, _test: { deps, modelFor, facets, snapshot, inflight, savedChunk, readFile, formatted, placeFor, questionHash, commonWord, reviseText } };
