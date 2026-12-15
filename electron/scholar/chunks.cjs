// A lesson in sections (Kea 0.178). The owner: "I want to be given pretty much a passage to read that goes in depth
// explaining everything, then a short comprehension question that also serves as a mark that we are good to move on
// when you get it right." And: no waiting.
//
// A section = a small group of the concept's must-know lines, in order (the concept map's `covers` lines; groups()):
// several paragraphs under bold sub-headings, then one multiple-choice question. Each section is its own call (prompt
// section-2026-12-f, chunkPrompt.cjs: structured output, reading first). Its message starts with the concept and its
// class material, the same for every section of the concept, so sections 2..n read it from the cache; then the
// section's own lines and the titles before it.
//   - Shown while it is written: the reading goes to the chat as it arrives. The question is shown only once Kea has
//     checked it (it carries its key).
//   - Always one ahead: section n+1 is written while the student is on section n, never further.
//   - Saved per concept in data/library/<CODE>/lessons/<concept>.chunks.json, each section under its own fingerprint,
//     so a changed line rewrites only its own section.
//   - Shared through the Kea account's lesson store per section (docs/protocol.md "KeaC 0.37"): the request carries
//     nothing of the student, and `share` names the concept and the section.
//   - The chat box (study:lesson-ask): the student's own question on a section, answered in plain text as it is
//     written, kept with their own part of the file, never shared. It never gives the open question's answer.
//   - Lessons saved before 0.178 (the small parts of 0.177 in this same file, and the whole lessons before them) open
//     as sections without a call: legacySections().
// (The file and its functions keep the 0.177 names: a "chunk" here is a section.)
// Practice here never counts towards what is learned: nothing in this file records an answer.
const crypto = require('crypto');
const path = require('path');
const { validCode } = require('./safePaths.cjs');
const lib = require('./library.cjs');
const { strip } = require('./fence.cjs');
const { OPUS, SONNET } = require('./usage.cjs');
const L = require('./lesson.cjs');
const C = require('./lessonChecks.cjs');
const QC = require('./questionChecks.cjs');
const P = require('./chunkPrompt.cjs');

const VERSION = 1;
const PROMPT_ID = P.PROMPT_ID;
const LEGACY_ID = P.LEGACY_PROMPT_ID;
const FEATURE = 'study:lesson-chunk';
const ASK_FEATURE = 'study:lesson-ask';
// The models (Settings → Advanced). Sections, "Teaching model": Opus 5.5, which won the blind test of 2026-12-15
// (research/lesson-chunks-test-2026-12-15/judge); sections are written ahead and one ahead, so its speed stays out of
// sight. The chat box has its own setting: Sonnet 5.5, whose first words come sooner.
// (Sonnet runs at effort low, the fastest; Opus keeps the lesson's own effort. Thinking stays adaptive on both.)
const CHUNK_MODEL = OPUS;
const ASK_MODEL = SONNET;
const MODEL_SETTING = 'study.lesson.model';
const ASK_MODEL_SETTING = 'study.lesson.askModel';
const MODELS = [SONNET, OPUS];
const EFFORT = { [SONNET]: 'low', [OPUS]: 'medium' };
const ROOM = { chunk: 10000, ask: 3000 };
const AHEAD = 1; // sections written past the one the student is on
const PER_SECTION = 4; // must-know lines a section holds at most (a wide line counts as two)
const WIDE_WORDS = 20; // a single line this long, with two halves, gets two sections
const ASKS_KEPT = 12;
const ASK_MAX = 600; // characters of a student's question
const WITHHELD = 'Answer the question first.';
const NOT_WRITTEN = 'Kea couldn’t write this section. Try again.';
// (The reading's length by depth, with 10% slack either way, as the lesson's limits have.)
const LIMITS = { long: [450, 990], medium: [315, 770], short: [225, 550] };

const deps = L._test.deps;
const T = C._text;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const str = (v) => (typeof v === 'string' ? v : '');
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const TAGS = ['class_sources', 'part', 'practice_question', 'student_question', 'earlier'];
const clean = (s) => TAGS.reduce((t, tag) => strip(tag, t), String(s ?? ''));
const attr = (s) => one(s, 160).replace(/[<>]/g, '');
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** A model and its effort, from its setting: the sections' (the default) or the chat box's. */
function modelFor(fallback = CHUNK_MODEL, key = MODEL_SETTING) {
  const set = deps.settings().get(key, fallback);
  const model = MODELS.includes(set) ? set : fallback;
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
 *   - one or two lines: one section (a single wide line that states two things: one section for each half);
 *   - more: about 2 to 4 lines a section, fewer when a line is wide (a wide line counts as two), split evenly.
 */
function groups(items) {
  if (items.length === 1) {
    const two = T.count(items[0].text) >= WIDE_WORDS ? facets(items[0].text) : null;
    return two ? two.map((f) => ({ lines: items, facet: f })) : [{ lines: items, facet: '' }];
  }
  if (items.length <= 2) return [{ lines: items, facet: '' }];
  const w = items.map((m) => (wide(m.text) ? 2 : 1));
  const total = w.reduce((a, b) => a + b, 0);
  const k = Math.ceil(total / PER_SECTION);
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
const commonOf = (input, promptId) => [VERSION, promptId, input.chapter, input.concept.id, input.concept.name, input.concept.gist, input.sources.map((s) => [s.title, sha256(s.text)]), input.depth, input.tests, input.note, input.examples];
/**
 * A concept's sections, in order: [{ n, id: 'M1', ids, lines: [{ id, text, from }], text, from, facet: '' | the half of
 * the line, fingerprint }]. `input` is lesson.cjs inputsFor(): nothing of the student, nothing of this PC. A section's
 * fingerprint holds its own lines and the class material, not the other lines: a changed line rewrites only its own
 * section.
 */
function plan(input) {
  const common = commonOf(input, PROMPT_ID);
  return groups(input.items).map((g, n) => ({ n, id: g.lines[0].id, ids: g.lines.map((m) => m.id), lines: g.lines.map((m) => ({ id: m.id, text: m.text, from: m.from || '' })), text: g.lines.map((m) => m.text).join(' '), from: g.lines[0].from || '', facet: g.facet, fingerprint: sha256(JSON.stringify([common, g.lines.map((m) => m.text), g.facet])) }));
}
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
    `Concept: ${input.concept.id}: ${attr(input.concept.name)}`,
    `Reading depth: ${input.depth}`,
    `How this class tests: ${input.tests.line}`,
    '',
    '<class_sources>',
    'The concept\'s must-know lines (each is one thing a test can ask; the lesson teaches them in sections, a few lines each):',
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
function tailText(sections, n, titles = []) {
  const c = sections[n];
  const out = [`Write section ${n + 1} of ${sections.length}.`, c.lines.length === 1 ? 'Its line:' : `Its ${c.lines.length} lines:`, ...c.lines.map((m) => `[${m.id}] ${clean(m.text)}`)];
  if (c.facet) out.push(`This section teaches one facet of that line only: "${clean(c.facet)}". The line's other facet has a section of its own.`);
  out.push('', 'Sections already written (by title):', ...(n ? sections.slice(0, n).map((_x, i) => `${i + 1}. ${attr(titles[i]) || `[${sections[i].ids.join(', ')}]`}`) : ['none: this is the first section']));
  return out.join('\n');
}
const block = (text, cache = false) => ({ type: 'text', text, ...(cache ? { cache_control: { type: 'ephemeral' } } : {}) });
const chunkMessage = (input, chunks, n, titles) => ({ role: 'user', content: [block(prefixText(input), true), block(tailText(chunks, n, titles))] });
/**
 * A section's request, exactly as it is sent: the same bytes for every student of the class whose map and files are the
 * same (and who have the same teaching model set). `share`: the class's key for this section, or null.
 */
function chunkRequest(input, chunks, n, titles = [], { share = null, model = CHUNK_MODEL } = {}) {
  return { ...L._test.paramsFor([chunkMessage(input, chunks, n, titles)], { system: P.SYSTEM, format: P.SCHEMA, maxTokens: ROOM.chunk, model, effort: EFFORT[model] || 'medium' }), ...(share ? { share } : {}) };
}
/** The class's share key for section n of a concept (a real class on a Kea account that keeps lessons), or null. */
async function shareFor(ctx, n, params) {
  const id = `${ctx.concept.id}:section-${n + 1}`;
  if (ctx.input.made || deps.route() !== 'kea' || !/^[a-z0-9._:-]{1,160}$/.test(id)) return null;
  const feats = await Promise.resolve(deps.features()).catch(() => []);
  const classKey = feats.includes('lessonStore') ? L.classKeyOf(L.classIdentity(ctx.code, ctx.ws)) : null;
  // (The fingerprint is of the request itself: the titles before this section are part of it.)
  return classKey ? { classKey, conceptId: id, promptId: PROMPT_ID, fingerprint: sha256(JSON.stringify([params.model, params.system, params.messages, params.output_config])) } : null;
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
const CHECK_RULES = new Set(['L9', 'L18', 'L20', 'L22', 'L23', 'L24', 'L28']);
const answersOf = (c) => (c?.type === 'blank' ? (Array.isArray(c.accept) ? c.accept : []).map(str).filter((s) => s.trim()) : [str(c?.choices?.[c?.answer])].filter((s) => s.trim()));
const asQuestion = (c) => ({ type: 'mc', q: str(c?.q), choices: Array.isArray(c?.choices) ? c.choices : [], answer: c?.answer, line: 'M1' });
const asLessonCheck = (c) => ({ type: 'mc', q: str(c?.q), choices: c?.type === 'blank' ? [] : Array.isArray(c?.choices) ? c.choices : [], answer: c?.type === 'blank' ? -1 : c?.answer, feedback: [str(c?.hint), str(c?.why)] });
/** A reading's text outside its code fences changed by `f` (a "# comment" in code is not a heading). */
const outsideCode = (text, f) => String(text).split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part : f(part))).join('');
/** The title of a section: its "## " line, as plain words. */
const titleOf = (reading) => one(str(/^##[ \t]+(.+)$/m.exec(str(reading))?.[1]).replace(/[*_`]/g, ''), 120);
/**
 * A reading in the one format the chat shows (spec 3.1): it starts with its "## " title, every other heading is a
 * "### " sub-heading. Kea's own repair, never a call.
 */
function formatted(reading, title) {
  let seen = false;
  let t = outsideCode(str(reading).replace(/\r\n/g, '\n').trim(), (part) => part.replace(/^#[ \t]+/gm, '## ').replace(/^#{4,}[ \t]+/gm, '### '));
  if (!/^##[ \t]+\S/.test(t)) t = `## ${one(title, 120) || 'This section'}\n\n${t}`;
  t = outsideCode(t, (part) => part.replace(/^##[ \t]+/gm, (m) => (seen ? '### ' : ((seen = true), m))));
  return t;
}
/** The section with Kea's own repairs (a copy): broken LaTeX mended, the reading in its format, the title read from it. */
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
    meta: { quotes: (Array.isArray(c.meta?.quotes) ? c.meta.quotes : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: str(x.id).replace(/[[\]\s]/g, ''), quote: str(x.quote) })), general: (Array.isArray(c.meta?.general) ? c.meta.general : []).map(str) },
  };
}
/**
 * Every failure of a section (after repair()): [{ rule, kind: 'BLOCK' | 'SOFT', where: 'reading' | 'check:0', line }],
 * BLOCK first. The lesson's own per-idea rules (lessonChecks.checkPart: the quotes, wording, banned words, maths in
 * words, a question answerable by matching the reading) and the question's rules (questionChecks.check: shape, four
 * choices, choice hygiene, nothing unseen, plain text), plus the section's own (K…): its length and format, a hint
 * that gives the answer away (K5), an answer written in its own question (K6).
 */
function check(chunk, { row, depth = 'medium' } = {}) {
  const out = [];
  const fail = (rule, kind, where, line) => out.push({ rule, kind, where, line: `${rule}: ${line}` });
  if (!chunk.reading) fail('K1', 'BLOCK', 'reading', 'the reading is missing.');
  if (chunk.checks.length !== 1) fail('K1', 'SOFT', 'reading', 'the section has no question; write exactly 1.');
  const [lo, hi] = LIMITS[depth] || LIMITS.medium;
  const n = T.count(chunk.reading);
  // (A section on one line, or one half of a line, may be shorter: half the floor.)
  const floor = (row?.lines?.length || 1) === 1 ? Math.round(lo / 2) : lo;
  if (chunk.reading && (n < floor || n > hi)) fail('K2', 'SOFT', 'reading', `the reading is ${n} words; the limit for a ${depth} section is ${floor} to ${hi}.`);
  // K7, K8: the chat's format (the title is put right by repair()).
  if (chunk.reading) {
    const prose = chunk.reading.replace(/```[\s\S]*?(?:```|$)/g, '\n\ncode\n\n');
    const paras = prose.split(/\n[ \t]*\n/).map((b) => b.replace(/^#{1,6}[ \t].*$/gm, '').trim()).filter(Boolean).length;
    const subs = (prose.match(/^###[ \t]+\S/gm) || []).length;
    if (paras > 12) fail('K7', 'SOFT', 'reading', `the reading has ${paras} paragraphs; at most about 10.`);
    if (subs < 2 || subs > 4) fail('K7', 'SOFT', 'reading', `the reading has ${subs} "### " sub-heading${subs === 1 ? '' : 's'}; give each smaller point its own, 2 to 4 in the section.`);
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
  // The lesson's rules for one idea, on the section as that idea (its question against the reading).
  const lines = row?.lines?.length ? row.lines : [{ id: 'M1', text: row?.text || '' }];
  const items = lines.map((m) => ({ id: m.id, text: row?.facet || m.text }));
  const ids = items.map((m) => m.id);
  const lesson = { title: chunk.title, intro: '', ideas: [{ heading: chunk.title, reading: chunk.reading, check: asLessonCheck(chunk.checks[0]), again: '', retry: asLessonCheck(null), meta: { covers: ids, tested: ids, says: chunk.meta.quotes, general: chunk.meta.general } }] };
  const seen = new Set();
  if (chunk.reading)
    for (const f of C.checkPart(lesson, 'idea:1', { items, depth })) {
      if (!CHECK_RULES.has(f.rule) || /^L\d+: c1r\b/.test(f.line)) continue;
      const about = /^L\d+: c1\b/.test(f.line) ? 'check:0' : 'reading';
      if (about === 'check:0' && !chunk.checks.length) continue;
      const line = f.line.replace(/^L\d+: /, '').replace(/\bc1\b/, 'the question').replace(/\bidea 1's reading\b|\bidea 1\b/g, 'the reading').replace(/"says" quote/, 'meta "quotes" entry').replace(/\bidea:1\b/g, 'this section');
      const key = `${f.rule}|${about}|${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // (Only what the student must never see blocks a section; the rest is asked for in the one revision.)
      fail(f.rule, f.rule === 'L22' ? 'BLOCK' : 'SOFT', about, line);
    }
  return [...out.filter((f) => f.kind === 'BLOCK'), ...out.filter((f) => f.kind === 'SOFT')];
}
const reviseText = (chunk, failures) => [P.REVISE_RULES, '', 'Problems:', ...failures.slice(0, 14).map((f) => `- ${f.line}`), '', 'The section as written:', JSON.stringify({ reading: chunk.reading, question: chunk.checks[0] ? { q: chunk.checks[0].q, choices: chunk.checks[0].choices, answer: chunk.checks[0].answer, hint: chunk.checks[0].hint, why: chunk.checks[0].why } : null, meta: chunk.meta })].join('\n');

// ---------- Where sections are kept ----------
const fileOf = (code, conceptId, ws) => L.lessonFile(code, conceptId, ws).replace(/\.json$/, '.chunks.json');
const readFile = (ctx) => {
  const f = lib.readJson(ctx.file, null);
  return f && f.version === VERSION && f.chunks && typeof f.chunks === 'object' ? f : { version: VERSION, concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code }, chunks: {}, yours: { asks: {} } };
};
/** Read, change, write in one go (nothing awaits in between, so two sections finishing together both stay). */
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
/** A section as the chat gets it: { n, total, line, title, reading (starting with its "## " title), checks: [its question] or [] }. */
const view = (ctx, n, c) => ({ n, total: ctx.plan.length, line: ctx.plan[n].facet || ctx.plan[n].text, title: c.title, reading: c.reading, checks: c.checks.slice(0, 1) });

// ---------- Lessons saved before Kea 0.178, read as sections (never a call, never rewritten) ----------
const oldCheck = (c) => (c && typeof c === 'object' && str(c.q).trim() && (c.type === 'blank' ? Array.isArray(c.accept) && c.accept.some((s) => str(s).trim()) : Array.isArray(c.choices) && c.choices.length >= 2 && Number.isInteger(c.answer) && c.answer >= 0 && c.answer < c.choices.length) ? { type: c.type === 'blank' ? 'blank' : 'mc', q: str(c.q), choices: c.type === 'blank' ? [] : c.choices.map(str), answer: c.type === 'blank' ? 0 : c.answer, accept: c.type === 'blank' ? c.accept.map(str) : [], hint: str(c.hint), why: str(c.why) } : null);
/**
 * The concept's older lesson as sections, or null when it has none: [{ n, total, line, title, reading, checks }].
 *   - the small parts of Kea 0.177 (this same file, prompt chunk-2026-12-e), when every part is saved and current:
 *     each part is a short section, its first practice question the section's question;
 *   - else the whole lesson saved before 0.177 and still current (lesson.cjs asSections: each idea a section, its
 *     first check the question);
 *   - `stale` (nothing can be written: offline, or only what is saved was asked for): whatever older parts or whole
 *     lesson is saved, even when the chapter's files have changed since.
 */
function legacySections(ctx, file = readFile(ctx), { stale = false } = {}) {
  const old = (c) => (c && c.promptId === LEGACY_ID && str(c.reading).trim() ? c : null);
  const current = legacyPlan(ctx.input).map((r) => old(file.chunks[r.fingerprint]));
  let parts = current.length && current.every(Boolean) ? current : null;
  let whole = parts ? null : L.wholeLesson(ctx.code, ctx.concept.id, ctx.ws, { fresh: ctx.input.fingerprint });
  if (!parts && !whole && stale) {
    const any = Object.values(file.chunks).filter(old);
    if (any.length) parts = any;
    else whole = L.wholeLesson(ctx.code, ctx.concept.id, ctx.ws);
  }
  const list = parts ? parts.map((c) => ({ title: one(c.title, 120), line: str(c.facet || c.line), reading: str(c.reading), checks: (Array.isArray(c.checks) ? c.checks : []).slice(0, 1) })) : whole ? L.asSections(whole) : null;
  if (!list || !list.length) return null;
  return list.map((s, n) => ({ n, total: list.length, line: s.line || '', title: s.title || ctx.concept.name, reading: formatted(s.reading, s.title || ctx.concept.name), checks: [oldCheck(s.checks[0])].filter(Boolean) }));
}

/** Everything about one concept's sections: its inputs, its plan, its file. */
function context(code, map, concept, ws = deps.workspace()) {
  const input = L.inputsFor(code, map, concept, { ws });
  return { code, ws, map, concept, input, plan: plan(input), file: fileOf(code, concept.id, ws) };
}
function contextOf(target = {}) {
  const ws = target.ws || deps.workspace();
  if (!validCode(target.code) || !target.chapter || !target.conceptId) return null;
  const map = deps.maps().get(target.code, target.chapter, { ws });
  const concept = map?.concepts.find((c) => c.id === target.conceptId);
  return concept ? context(target.code, map, concept, ws) : null;
}
/** How many of the concept's first sections are saved and current (never a call). `legacy`: none, but an older lesson opens. */
function have(code, map, concept, { ws = deps.workspace() } = {}) {
  const ctx = context(code, map, concept, ws);
  const file = readFile(ctx);
  let n = 0;
  while (n < ctx.plan.length && savedChunk(ctx, ctx.plan[n], file)) n++;
  return { saved: n, total: ctx.plan.length, legacy: !ctx.plan.some((row) => savedChunk(ctx, row, file)) && !!legacySections(ctx, file) };
}

// ---------- Writing a section ----------
const inflight = new Map();
/**
 * Section n of the concept, written now when it isn't saved: { chunk } or { error, code? }.
 *   listener: told as it is written, { n, reading, streaming: true } with the reading so far, then { n, chunk } (the
 *   checked section, with its question) or { n, error }. A section already being written takes the listener on from
 *   where it stands.
 * The sections before it are written first: their titles go into its request.
 */
function ensure(ctx, n, { listener = null, reason = null } = {}) {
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
  entry.p = (async () => {
    if (n > 0) {
      const before = await ensure(ctx, n - 1, { reason });
      if (before.error || !before.chunk) return { error: before.error || NOT_WRITTEN, ...(before.code ? { code: before.code } : {}), ...(before.retryAt ? { retryAt: before.retryAt } : {}) };
    }
    return write(ctx, n, { tell, reason, watched: () => entry.listeners.size > 0 });
  })()
    .catch((e) => ({ error: String(e?.message || e).slice(0, 200) }))
    .then((r) => {
      if (r.error) tell({ n, error: r.error });
      return r;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, entry);
  return entry.p;
}
async function write(ctx, n, { tell = () => {}, reason = null, watched = () => false, log = deps.log } = {}) {
  const row = ctx.plan[n];
  const file = readFile(ctx);
  const titles = ctx.plan.slice(0, n).map((r) => savedChunk(ctx, r, file)?.title || '');
  const { model, effort } = modelFor(CHUNK_MODEL);
  const message = chunkMessage(ctx.input, ctx.plan, n, titles);
  const share = await shareFor(ctx, n, chunkRequest(ctx.input, ctx.plan, n, titles, { model }));
  const conv = `section-${slug(ctx.code)}-${slug(ctx.concept.id)}-${n + 1}`;
  const started = Date.now();
  let firstMs = null;
  let readMs = null;
  let sent = '';
  const onText = (whole) => {
    const r = partialReading(whole);
    const text = T.mend(r.text);
    if (!text.trim() || text === sent) return;
    if (firstMs == null) firstMs = Date.now() - started;
    if (r.done && readMs == null) readMs = Date.now() - started;
    sent = text;
    tell({ n, reading: text, streaming: true, done: r.done });
  };
  const opts = { feature: FEATURE, conv, system: P.SYSTEM, format: P.SCHEMA, maxTokens: ROOM.chunk, model, effort, ...(reason ? { reason } : {}) };
  let a = await L.ask([message], { ...opts, share, onText });
  // (This account may not run the teaching model under a share key: once more as this student's own call.)
  if (a.error && share && /model/i.test(String(a.code || ''))) a = await L.ask([message], { ...opts, onText });
  if (a.error) return { error: a.error, code: a.code || null, ...(a.retryAt ? { retryAt: a.retryAt } : {}) };
  let chunk = repair(a.json, row);
  let failures = check(chunk, { row, depth: ctx.input.depth });
  let revised = false;
  // The one revision. Always for a hard failure. For soft ones only when nobody is waiting on this section (written
  // ahead, or behind the section being read): a student watching it arrive gets their question now, and the soft
  // failures are logged. The quote check (L9) is log-only: it never asks for a revision by itself.
  const hard = failures.some((f) => f.kind === 'BLOCK');
  const softOnes = failures.some((f) => f.kind !== 'BLOCK' && f.rule !== 'L9');
  if (hard || (softOnes && !watched())) {
    const rules = [...new Set(failures.map((f) => f.rule))].join(',');
    // (The section's own message again, read from the cache, then the problems. Never with a share key.)
    const b = await L.ask([{ role: 'user', content: [...message.content, block(reviseText(chunk, failures))] }], { ...opts, reason: `${reason ? `${reason}:` : ''}revision:${rules}`.slice(0, 80) });
    if (b.error) log(`Section ${ctx.code} ${ctx.concept.id} ${n + 1}: the revision failed (${b.error}); the first answer is checked as it is.`);
    else {
      const fixed = repair(b.json, row);
      const after = check(fixed, { row, depth: ctx.input.depth });
      const blocks = (list) => list.filter((f) => f.kind === 'BLOCK').length;
      if (blocks(after) < blocks(failures) || (blocks(after) === blocks(failures) && after.length <= failures.length)) (chunk = fixed), (failures = after), (revised = true);
    }
  }
  const blocked = failures.filter((f) => f.kind === 'BLOCK');
  for (const f of blocked) log(`Section ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): ${f.where === 'reading' ? 'not kept' : 'its question left out'}, ${f.line}`);
  if (blocked.some((f) => f.where === 'reading')) return { error: NOT_WRITTEN, code: 'checks', failures: blocked.map((f) => f.line) };
  // (A question that still breaks a hard rule is left out; the reading stays, and the lesson goes on.)
  const out = new Set(blocked.map((f) => Number(f.where.slice(6))));
  const soft = failures.filter((f) => f.kind !== 'BLOCK');
  // (A hint that still gives its answer away after the revision is not shown: the chat's plain line stands in.)
  const before = chunk.checks;
  for (const f of soft) if (f.rule === 'K5' && before[Number(f.where.slice(6))]) before[Number(f.where.slice(6))].hint = '';
  chunk.checks = before.filter((_c, i) => !out.has(i));
  for (const f of soft) log(`Section ${ctx.code} ${ctx.concept.id} ${n + 1} (${PROMPT_ID}, ${a.model}): kept with ${f.line}`);
  const saved = { promptId: PROMPT_ID, fingerprint: row.fingerprint, ids: row.ids, line: row.text, ...(row.facet ? { facet: row.facet } : {}), ...chunk, model: a.model, at: new Date().toISOString(), cached: !!a.cached, shared: !!share, soft: soft.map((f) => f.line), revised };
  update(ctx, (f) => {
    f.concept = { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code };
    f.chunks[row.fingerprint] = saved;
    // (Sections of lines the concept no longer has are dropped, older parts with them, and what was asked about them.)
    const keep = new Set(ctx.plan.map((r) => r.fingerprint));
    for (const k of Object.keys(f.chunks)) if (!keep.has(k)) delete f.chunks[k];
    for (const k of Object.keys(f.yours?.asks || {})) if (!keep.has(k)) delete f.yours.asks[k];
  });
  const doneMs = Date.now() - started;
  // (What the owner checks: how long until the first words were on the screen.)
  log(`Section ${ctx.code} ${ctx.concept.id} ${n + 1}/${ctx.plan.length} (${a.model}${a.cached ? ', from the class’s store' : ''}${reason ? `, ${reason}` : ''}): first text after ${firstMs == null ? 'n/a' : secs(firstMs)}, reading after ${readMs == null ? 'n/a' : secs(readMs)}, question ready after ${secs(doneMs)}${revised ? ' (revised once)' : ''}.`);
  const v = view(ctx, n, saved);
  tell({ n, chunk: v });
  return { chunk: v, timing: { firstMs, readMs, doneMs }, cached: !!a.cached, revised };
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
/** What the student asked in the chat box before, by section: { [n]: [{ q, a, withheld? }] }. */
const asksOf = (file, keys) => {
  const asks = {};
  keys.forEach((key, n) => {
    const list = file.yours?.asks?.[key];
    if (Array.isArray(list) && list.length) asks[n] = list.map((x) => ({ q: x.q, a: x.a, ...(x.withheld ? { withheld: true } : {}) }));
  });
  return asks;
};
const legacyKey = (n) => `legacy:${n}`;
/**
 * The concept's lesson as the chat gets it: the sections saved now; the rest arrives through at(). `old`: an older
 * lesson read as sections (legacySections), shown whole and never written to.
 */
function snapshot(ctx, target = {}, old = null) {
  const file = readFile(ctx);
  const chunks =
    old ||
    ctx.plan.map((row, n) => {
      const c = savedChunk(ctx, row, file);
      return c ? view(ctx, n, c) : null;
    });
  return {
    concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code, mustKnow: !!ctx.concept.mustKnow },
    depth: ctx.input.depth,
    chunked: { total: chunks.length, chunks, asks: asksOf(file, old ? old.map((_c, n) => legacyKey(n)) : ctx.plan.map((row) => row.fingerprint)), held: heldFor(target, chunks), ...(old ? { legacy: true } : {}) },
  };
}
/**
 * "Teach me this" (from lesson.cjs open). Resolves the snapshot at once, with the first section on its way (and the
 * second behind it); an older lesson that is saved opens as it is, without a call. Null when nothing is saved and
 * nothing can be written (offline, or `saved` only).
 */
async function open(target, map, concept, { online = deps.online(), onPart = null } = {}) {
  const ctx = context(target.code, map, concept, target.ws);
  const file = readFile(ctx);
  const can = online && !target.saved;
  if (!ctx.plan.some((row) => savedChunk(ctx, row, file))) {
    const old = legacySections(ctx, file, { stale: !can });
    if (old) return snapshot(ctx, target, old);
  }
  const first = !!savedChunk(ctx, ctx.plan[0], file);
  if (!first && !can) return null;
  if (target.ahead) {
    // (Written behind the daily check, ahead.cjs: the first `ahead` sections, counted with that reason.)
    const want = Math.min(ctx.plan.length, Math.max(1, Number(target.ahead) || 1));
    const r = await ensure(ctx, want - 1, { reason: target.reason || 'ahead' });
    if (r.error) return { error: r.error, ...(r.code ? { code: r.code } : {}) };
    return snapshot(ctx, target);
  }
  if (can) {
    const listener = onPart ? (ev) => onPart({ chunk: ev }) : null;
    // The first section now, the next one right behind it: always one ahead, never further.
    void ensure(ctx, 0, { listener }).then((r) => (r.chunk ? ensure(ctx, AHEAD, {}) : null)).catch(() => {});
  }
  return snapshot(ctx, target);
}
/**
 * The student is on section n: it is written now when it isn't there (told to `listener` as it arrives), and the one
 * after it right behind. Resolves { chunk, held } or { error }. (`target.legacy`: an older lesson is open; it is only
 * read.)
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
  if (r.error || !r.chunk) return { error: r.error || NOT_WRITTEN, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}) };
  if (n + AHEAD < ctx.plan.length && deps.online()) void ensure(ctx, n + AHEAD, {}).catch(() => {});
  return { chunk: r.chunk, held: heldFor(target, [r.chunk]) };
}

// ---------- A chapter was opened: the first section of each of its concepts, behind the screen ----------
const warming = new Map();
/**
 * Write section 1 of every concept of the chapter that has no lesson yet, two at a time, so the first "Teach me this" on any
 * of them opens at once. Stops quietly at the first one that can't be written (offline, signed out, allowance used).
 * Resolves { wrote, skipped? }. One run per chapter at a time.
 */
function warm(code, chapter, { ws = deps.workspace(), log = deps.log } = {}) {
  const key = `${ws}|${code}|${chapter}`;
  if (warming.has(key)) return warming.get(key);
  const p = (async () => {
    const settings = deps.settings();
    if (settings.get('scholar.lessonsAhead', true) === false) return { wrote: 0, skipped: 'off' };
    if (!validCode(code) || !deps.online()) return { wrote: 0, skipped: 'offline' };
    const map = deps.maps().get(code, chapter, { ws });
    if (!map) return { wrote: 0, skipped: 'nothing' };
    const todo = [];
    for (const concept of map.concepts || []) {
      const ctx = context(code, map, concept, ws);
      const file = readFile(ctx);
      if (savedChunk(ctx, ctx.plan[0], file) || (!ctx.plan.some((row) => savedChunk(ctx, row, file)) && legacySections(ctx, file))) continue;
      todo.push(ctx);
    }
    let wrote = 0;
    for (let i = 0; i < todo.length; i += 2) {
      const rs = await Promise.all(todo.slice(i, i + 2).map((ctx) => ensure(ctx, 0, { reason: 'chapter' }).catch(() => ({ error: 'failed' }))));
      wrote += rs.filter((r) => r.chunk).length;
      if (rs.some((r) => r.error)) break;
    }
    if (wrote) log(`Chapter opened, ${code} ${chapter}: the first section of ${wrote} lesson${wrote === 1 ? '' : 's'} written ahead.`);
    return { wrote };
  })()
    .catch(() => ({ wrote: 0, skipped: 'error' }))
    .finally(() => warming.delete(key));
  warming.set(key, p);
  return p;
}

// ---------- The chat box ("Ask about this") ----------
/** The open question's answer a reply gives away, or '': an answer's own words that the reading doesn't already show. */
function reveals(text, check, reading = '') {
  if (!check) return '';
  const said = T.words(text);
  const shown = T.words(reading);
  for (const a of answersOf(check)) {
    const w = T.words(a);
    if (!w.length) continue;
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
const askRequest = (input, chunk, check, earlier, question, { model = ASK_MODEL } = {}) => L._test.paramsFor([askMessage(input, chunk, check, earlier, question)], { system: P.ASK_SYSTEM, format: null, maxTokens: ROOM.ask, model, effort: EFFORT[model] || 'medium' });
/**
 * The student's question on section n. `current`: 0 while the section's question is still open in front of them, null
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
  const { model, effort } = modelFor(ASK_MODEL, ASK_MODEL_SETTING);
  const started = Date.now();
  let firstMs = null;
  let stopped = false;
  let sent = '';
  const r = await L.ask([askMessage(ctx.input, chunk, check, earlier, q)], {
    feature: ASK_FEATURE,
    conv: `section-${slug(ctx.code)}-${slug(ctx.concept.id)}-${Number(n) + 1}`,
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
  log(`Ask ${ctx.code} ${ctx.concept.id} section ${Number(n) + 1} (${r.model}): first words after ${firstMs == null ? 'n/a' : secs(firstMs)}, whole after ${secs(Date.now() - started)}${gave ? '; withheld, it named the open question’s answer' : ''}.`);
  const kept = gave ? { q, a: WITHHELD, withheld: true } : { q, a: answer };
  update(ctx, (f) => {
    f.yours = f.yours || { asks: {} };
    f.yours.asks = f.yours.asks || {};
    f.yours.asks[key] = [...(f.yours.asks[key] || []), { ...kept, at: new Date().toISOString() }].slice(-ASKS_KEPT);
  });
  return gave ? { answer: WITHHELD, withheld: true } : { answer };
}

module.exports = { VERSION, PROMPT_ID, LEGACY_ID, FEATURE, ASK_FEATURE, CHUNK_MODEL, ASK_MODEL, MODEL_SETTING, ASK_MODEL_SETTING, MODELS, EFFORT, WITHHELD, NOT_WRITTEN, LIMITS, groups, plan, legacyPlan, legacySections, prefixText, tailText, chunkRequest, askRequest, partialReading, repair, check, reveals, open, at, ensure, askAbout, warm, have, context, contextOf, fileOf, _test: { deps, modelFor, shareFor, facets, snapshot, inflight, savedChunk, readFile, formatted } };
