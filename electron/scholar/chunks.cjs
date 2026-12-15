// A lesson in small chunks (Kea 0.177). The owner: "I don't need a whole lesson, we can do chunks. I prefer smaller
// targeted chunks I can ask questions on, and then answer smaller mock questions that don't count as correct answers,
// in order to move to the next section." And: no waiting.
//
// A chunk = one must-know line of the concept (the concept map's `covers` lines; a concept with a single line gets two
// chunks only when the line has two parts). Each chunk is its own small call (prompt chunk-2026-12-e, chunkPrompt.cjs:
// structured output, reading first). Its message starts with the concept and its class material, the same for every
// chunk of the concept, so chunks 2..n read it from the cache; then the chunk's own line and the titles before it.
//   - Shown while it is written: the reading goes to the tutor as it arrives. The two practice questions are shown
//     only once Kea has checked them (they carry keys).
//   - Always one ahead: chunk n+1 is written while the student is on chunk n, never further.
//   - Saved per concept in data/library/<CODE>/lessons/<concept>.chunks.json, each chunk under its own fingerprint, so
//     a changed line rewrites only its own chunk.
//   - Shared through the Kea account's lesson store per chunk (docs/protocol.md "KeaC 0.37"): the chunk request
//     carries nothing of the student, and `share` names the concept and the chunk.
//   - "Ask about this" (study:lesson-ask): the student's own question on a chunk, answered in plain text as it is
//     written, kept with their own part of the file, never shared. It never gives the current practice answer.
//   - Extras only on a click (study:lesson-extra): exam-style practice, Go deeper.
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
const FEATURE = 'study:lesson-chunk';
const ASK_FEATURE = 'study:lesson-ask';
const EXTRA_FEATURE = 'study:lesson-extra';
// The models (Settings → Advanced). Chunks, "Teaching model": Opus 5.5, which won the blind test of 2026-12-15
// (research/lesson-chunks-test-2026-12-15/judge); chunks are written ahead and one ahead, so its speed stays out of
// sight. "Ask about this" has its own setting: Sonnet 5.5, whose first words come sooner.
// (Sonnet runs at effort low, the fastest; Opus keeps the lesson's own effort. Thinking stays adaptive on both.)
const CHUNK_MODEL = OPUS;
const ASK_MODEL = SONNET;
const MODEL_SETTING = 'study.lesson.model';
const ASK_MODEL_SETTING = 'study.lesson.askModel';
const MODELS = [SONNET, OPUS];
const EFFORT = { [SONNET]: 'low', [OPUS]: 'medium' };
const ROOM = { chunk: 6000, ask: 3000, exam: 8000, deeper: 6000 };
const AHEAD = 1; // chunks written past the one the student is on
const ASKS_KEPT = 12;
const ASK_MAX = 600; // characters of a student's question
const WITHHELD = 'Answer the practice question first.';
const NOT_WRITTEN = 'Kea couldn’t write this part. Try again.';
// (The reading's length by depth, with 10% slack either way, as the lesson's limits have.)
const LIMITS = { long: [99, 198], medium: [72, 165], short: [54, 121] };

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

/** A model and its effort, from its setting: the chunks' (the default) or Ask about this's. */
function modelFor(fallback = CHUNK_MODEL, key = MODEL_SETTING) {
  const set = deps.settings().get(key, fallback);
  const model = MODELS.includes(set) ? set : fallback;
  return { model, effort: EFFORT[model] };
}

// ---------- The plan: which chunks a concept has ----------
/** The two halves of a single line that states two things, or null. */
function facets(text) {
  const parts = String(text).split(/;\s+|\.\s+(?=[A-Z])/).map((s) => s.trim().replace(/\.$/, '')).filter(Boolean);
  return parts.length === 2 && parts.every((p) => T.content(p).length >= 4) ? parts : null;
}
/**
 * A concept's chunks, in order: [{ n, id: 'M1', text, from, facet: '' | the half of the line, fingerprint }].
 * `input` is lesson.cjs inputsFor(): nothing of the student, nothing of this PC. A chunk's fingerprint holds its own
 * line and the class material, not the other lines: a changed line rewrites only its own chunk.
 */
function plan(input) {
  const two = input.items.length === 1 ? facets(input.items[0].text) : null;
  const rows = two ? two.map((f) => ({ ...input.items[0], facet: f })) : input.items.map((m) => ({ ...m, facet: '' }));
  const common = [VERSION, PROMPT_ID, input.chapter, input.concept.id, input.concept.name, input.concept.gist, input.sources.map((s) => [s.title, sha256(s.text)]), input.depth, input.tests, input.note, input.examples];
  return rows.map((r, n) => ({ n, id: r.id, text: r.text, from: r.from || '', facet: r.facet, fingerprint: sha256(JSON.stringify([common, r.text, r.facet])) }));
}

// ---------- What a chunk is written from ----------
/** The concept and its class material: the first part of every chunk's message, the same for all of them. */
function prefixText(input) {
  const out = [
    `Class: ${attr(input.code)} (${input.made ? 'a class the student made' : 'real class'})`,
    `Chapter: ${attr(input.label)}${input.concept.subchapter ? ` · Section: ${attr(input.concept.subchapter)}` : ''}`,
    `Concept: ${input.concept.id}: ${attr(input.concept.name)}`,
    `Reading depth: ${input.depth}`,
    `How this class tests: ${input.tests.line}`,
    '',
    '<class_sources>',
    'The concept\'s must-know lines (each is one thing a test can ask, and each is taught in a part of its own):',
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
/** Which chunk this call writes: its line, and the titles of the chunks before it. */
function tailText(chunks, n, titles = []) {
  const c = chunks[n];
  const out = [`Write part ${n + 1} of ${chunks.length}.`, `Its line: [${c.id}] ${clean(c.text)}`];
  if (c.facet) out.push(`This part teaches one facet of that line only: "${clean(c.facet)}". The line's other facet has a part of its own.`);
  out.push('', 'Parts already written (by title):', ...(n ? chunks.slice(0, n).map((_x, i) => `${i + 1}. ${attr(titles[i]) || `[${chunks[i].id}]`}`) : ['none: this is the first part']));
  return out.join('\n');
}
const block = (text, cache = false) => ({ type: 'text', text, ...(cache ? { cache_control: { type: 'ephemeral' } } : {}) });
const chunkMessage = (input, chunks, n, titles) => ({ role: 'user', content: [block(prefixText(input), true), block(tailText(chunks, n, titles))] });
/**
 * A chunk's request, exactly as it is sent: the same bytes for every student of the class whose map and files are the
 * same (and who have the same teaching model set). `share`: the class's key for this chunk, or null.
 */
function chunkRequest(input, chunks, n, titles = [], { share = null, model = CHUNK_MODEL } = {}) {
  return { ...L._test.paramsFor([chunkMessage(input, chunks, n, titles)], { system: P.SYSTEM, format: P.SCHEMA, maxTokens: ROOM.chunk, model, effort: EFFORT[model] || 'medium' }), ...(share ? { share } : {}) };
}
/** The class's share key for chunk n of a concept (a real class on a Kea account that keeps lessons), or null. */
async function shareFor(ctx, n, params) {
  const id = `${ctx.concept.id}:chunk-${n + 1}`;
  if (ctx.input.made || deps.route() !== 'kea' || !/^[a-z0-9._:-]{1,160}$/.test(id)) return null;
  const feats = await Promise.resolve(deps.features()).catch(() => []);
  const classKey = feats.includes('lessonStore') ? L.classKeyOf(L.classIdentity(ctx.code, ctx.ws)) : null;
  // (The fingerprint is of the request itself: the titles before this chunk are part of it.)
  return classKey ? { classKey, conceptId: id, promptId: PROMPT_ID, fingerprint: sha256(JSON.stringify([params.model, params.system, params.messages, params.output_config])) } : null;
}

// ---------- Reading the answer while it is written ----------
/**
 * The "reading" of a chunk's JSON answer so far: { text, done }. Nothing is guessed: an escape cut in half waits for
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
const asQuestion = (c) => (c?.type === 'blank' ? { type: 'blank', q: str(c.q), answer: answersOf(c)[0] || '', line: 'M1' } : { type: 'mc', q: str(c?.q), choices: Array.isArray(c?.choices) ? c.choices : [], answer: c?.answer, line: 'M1' });
const asLessonCheck = (c) => ({ type: 'mc', q: str(c?.q), choices: c?.type === 'blank' ? [] : Array.isArray(c?.choices) ? c.choices : [], answer: c?.type === 'blank' ? -1 : c?.answer, feedback: [str(c?.hint), str(c?.why)] });
/** The chunk with Kea's own repairs (a copy): broken LaTeX mended, a missing title filled from its line. */
function repair(raw, row) {
  const deep = (v) => (typeof v === 'string' ? T.mend(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
  const c = deep(raw && typeof raw === 'object' ? raw : {});
  return {
    reading: str(c.reading).trim(),
    title: one(c.title, 120) || one(row?.facet || row?.text, 80),
    checks: (Array.isArray(c.checks) ? c.checks : []).filter((x) => x && typeof x === 'object').slice(0, 2).map((x) => ({ type: x.type === 'blank' ? 'blank' : 'mc', q: str(x.q).trim(), choices: x.type === 'blank' ? [] : (Array.isArray(x.choices) ? x.choices : []).map(str), answer: x.type === 'blank' ? 0 : x.answer, accept: x.type === 'blank' ? (Array.isArray(x.accept) ? x.accept : []).map((s) => str(s).trim()).filter(Boolean).slice(0, 5) : [], hint: str(x.hint).trim(), why: str(x.why).trim() })),
    meta: { quote: str(c.meta?.quote), general: (Array.isArray(c.meta?.general) ? c.meta.general : []).map(str), both: c.meta?.both === true },
  };
}
/**
 * Every failure of a chunk (after repair()): [{ rule, kind: 'BLOCK' | 'SOFT', where: 'reading' | 'check:0' | 'check:1',
 * line }], BLOCK first. The lesson's own per-idea rules (lessonChecks.checkPart: the quote, wording, banned words,
 * maths in words, a question answerable by matching the reading) and the practice questions' rules
 * (questionChecks.check: shape, four choices, choice hygiene, a second question too close to the first, nothing
 * unseen, plain text), plus the chunk's own (K…).
 */
function check(chunk, { row, depth = 'medium' } = {}) {
  const out = [];
  const fail = (rule, kind, where, line) => out.push({ rule, kind, where, line: `${rule}: ${line}` });
  if (!chunk.reading) fail('K1', 'BLOCK', 'reading', 'the reading is missing.');
  if (chunk.checks.length !== 2) fail('K1', 'SOFT', 'reading', `the part has ${chunk.checks.length} practice question${chunk.checks.length === 1 ? '' : 's'}; write exactly 2.`);
  const [lo, hi] = LIMITS[depth] || LIMITS.medium;
  const n = T.count(chunk.reading);
  if (chunk.reading && (n < lo || n > hi)) fail('K2', 'SOFT', 'reading', `the reading is ${n} words; the limit for a ${depth} part is ${lo} to ${hi}.`);
  // The practice questions, as questions.
  for (const f of QC.check(chunk.checks.map(asQuestion), { lines: ['M1'], quote: 'either' })) fail(f.rule, f.kind, `check:${f.n - 1}`, f.line.replace(/^Q\d+: /, '').replace(/\bquestion (\d)\b/, 'practice question $1'));
  chunk.checks.forEach((c, i) => {
    const id = `practice question ${i + 1}`;
    if (c.type === 'blank' && !c.accept.length) fail('K3', 'BLOCK', `check:${i}`, `${id}: "accept" is empty; list every wording to take as right.`);
    if (!c.hint) fail('K4', 'SOFT', `check:${i}`, `${id} has no hint.`);
    if (!c.why) fail('K4', 'SOFT', `check:${i}`, `${id} has no "why".`);
    // K5: the hint doesn't give the answer away: not the answer itself, not the words only the answer has, not its place.
    const stem = T.words(c.q);
    const hint = T.words(c.hint);
    const gives = answersOf(c).find((a) => (T.words(a).length >= 2 ? T.contains(c.hint, a) : T.words(a).length === 1 && hint.includes(T.words(a)[0]) && !stem.includes(T.words(a)[0])));
    const others = new Set(c.type === 'blank' ? [] : c.choices.filter((_s, j) => j !== c.answer).flatMap((s) => T.words(s)));
    const own = [...new Set(answersOf(c).flatMap((a) => T.content(a)))].filter((w) => w.length >= 4 && !others.has(w) && !stem.includes(w));
    const told = own.filter((w) => hint.some((h) => T.sameWord(h, w)));
    const place = /\b(first|second|third|fourth|fifth|last)\b(?:\s+\w+){0,2}\s+(of the|choice|option|answer|point|step|one)\b|\b(choice|option|answer)\s+[a-d1-4]\b/i.exec(c.hint);
    if (gives) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint states the answer ("${gives.slice(0, 60)}"). Point to what to use, never to the answer.`);
    else if (own.length && told.length * 2 >= own.length) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint uses the answer's own words ("${told.slice(0, 4).join('", "')}"). Point to the idea to use without the words of the answer.`);
    else if (place) fail('K5', 'SOFT', `check:${i}`, `${id}: the hint points at the answer by its place ("${place[0]}"). Point to the idea to use instead.`);
    // K6: the answer is not written in its own question (a hard rule: such a question practises nothing).
    const inStem = c.type === 'blank' ? answersOf(c).find((a) => T.words(a).length >= 1 && T.contains(c.q.replace(/_{3,}/g, ' '), a)) : answersOf(c).find((a) => T.words(a).length >= 2 && T.contains(c.q, a));
    if (inStem) fail('K6', 'BLOCK', `check:${i}`, `${id}: its answer ("${inStem.slice(0, 60)}") is written in the question itself. ${c.type === 'blank' ? 'Reword the sentence so the blank is not given away, or make it multiple choice.' : 'Ask it so the answer is not in the stem.'}`);
  });
  // The lesson's rules for one idea, on the chunk as that idea (each practice question in turn against the reading).
  const item = { id: 'M1', text: row?.facet || row?.text || '' };
  const idea = (first, second) => ({ title: chunk.title, intro: '', ideas: [{ heading: chunk.title, reading: chunk.reading, check: asLessonCheck(first), again: '', retry: asLessonCheck(second), meta: { covers: ['M1'], tested: ['M1'], says: [{ id: 'M1', quote: chunk.meta.quote }], general: chunk.meta.general } }] });
  const seen = new Set();
  const lessonRules = (first, second, which) => {
    for (const f of C.checkPart(idea(first, second), 'idea:1', { items: [item], depth })) {
      if (!CHECK_RULES.has(f.rule)) continue;
      const about = /^L\d+: c1r\b/.test(f.line) ? null : /^L\d+: c1\b/.test(f.line) ? which : 'reading';
      if (about == null) continue;
      const line = f.line.replace(/^L\d+: /, '').replace(/\bc1\b/, `practice question ${Number(String(which).slice(6)) + 1}`).replace(/\bidea 1's reading\b|\bidea 1\b/g, 'the reading').replace(/\bM1\b/g, 'this part\'s line').replace(/"says" quote/, 'meta "quote"').replace(/\bidea:1\b/g, 'this part');
      const key = `${f.rule}|${about}|${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // (Only what the student must never see blocks a chunk; the rest is asked for in the one revision.)
      fail(f.rule, f.rule === 'L22' ? 'BLOCK' : 'SOFT', about === 'reading' ? 'reading' : about, line);
    }
  };
  if (chunk.reading) {
    lessonRules(chunk.checks[0], null, 'check:0');
    if (chunk.checks[1]) lessonRules(chunk.checks[1], null, 'check:1');
  }
  return [...out.filter((f) => f.kind === 'BLOCK'), ...out.filter((f) => f.kind === 'SOFT')];
}
const reviseText = (chunk, failures) => [P.REVISE_RULES, '', 'Problems:', ...failures.slice(0, 14).map((f) => `- ${f.line}`), '', 'The part as written:', JSON.stringify(chunk)].join('\n');

// ---------- Where chunks are kept ----------
const fileOf = (code, conceptId, ws) => L.lessonFile(code, conceptId, ws).replace(/\.json$/, '.chunks.json');
const readFile = (ctx) => {
  const f = lib.readJson(ctx.file, null);
  return f && f.version === VERSION && f.chunks && typeof f.chunks === 'object' ? f : { version: VERSION, concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code }, chunks: {}, extras: {}, yours: { asks: {} } };
};
/** Read, change, write in one go (nothing awaits in between, so two chunks finishing together both stay). */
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
/** A chunk as the tutor gets it. */
const view = (ctx, n, c) => ({ n, total: ctx.plan.length, line: ctx.plan[n].facet || ctx.plan[n].text, title: c.title, reading: c.reading, checks: c.checks, both: c.meta?.both === true && c.checks.length === 2 });

/** Everything about one concept's chunks: its inputs, its plan, its file. */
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
/** How many of the concept's first chunks are saved and current (never a call). */
function have(code, map, concept, { ws = deps.workspace() } = {}) {
  const ctx = context(code, map, concept, ws);
  const file = readFile(ctx);
  let n = 0;
  while (n < ctx.plan.length && savedChunk(ctx, ctx.plan[n], file)) n++;
  return { saved: n, total: ctx.plan.length };
}

// ---------- Writing a chunk ----------
const inflight = new Map();
/**
 * Chunk n of the concept, written now when it isn't saved: { chunk } or { error, code? }.
 *   listener: told as it is written, { n, reading, streaming: true } with the reading so far, then { n, chunk } (the
 *   checked chunk, with its practice questions) or { n, error }. A chunk already being written takes the listener on
 *   from where it stands.
 * The chunks before it are written first: their titles go into its request.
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
  const conv = `chunk-${slug(ctx.code)}-${slug(ctx.concept.id)}-${n + 1}`;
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
  // The one revision. Always for a hard failure. For soft ones only when nobody is waiting on this chunk (written
  // ahead, or behind the chunk being read): a student watching it arrive gets their practice questions now, and the
  // soft failures are logged. The quote check (L9) is log-only: it never asks for a revision by itself.
  const hard = failures.some((f) => f.kind === 'BLOCK');
  const softOnes = failures.some((f) => f.kind !== 'BLOCK' && f.rule !== 'L9');
  if (hard || (softOnes && !watched())) {
    const rules = [...new Set(failures.map((f) => f.rule))].join(',');
    // (The chunk's own message again, read from the cache, then the problems. Never with a share key.)
    const b = await L.ask([{ role: 'user', content: [...message.content, block(reviseText(chunk, failures))] }], { ...opts, reason: `${reason ? `${reason}:` : ''}revision:${rules}`.slice(0, 80) });
    if (b.error) log(`Chunk ${ctx.code} ${ctx.concept.id} part ${n + 1}: the revision failed (${b.error}); the first answer is checked as it is.`);
    else {
      const fixed = repair(b.json, row);
      const after = check(fixed, { row, depth: ctx.input.depth });
      const blocks = (list) => list.filter((f) => f.kind === 'BLOCK').length;
      if (blocks(after) < blocks(failures) || (blocks(after) === blocks(failures) && after.length <= failures.length)) (chunk = fixed), (failures = after), (revised = true);
    }
  }
  const blocked = failures.filter((f) => f.kind === 'BLOCK');
  for (const f of blocked) log(`Chunk ${ctx.code} ${ctx.concept.id} part ${n + 1} (${PROMPT_ID}, ${a.model}): ${f.where === 'reading' ? 'not kept' : 'a practice question left out'}, ${f.line}`);
  if (blocked.some((f) => f.where === 'reading')) return { error: NOT_WRITTEN, code: 'checks', failures: blocked.map((f) => f.line) };
  // (A practice question that still breaks a hard rule is left out; the reading stays, and the chunk goes on.)
  const out = new Set(blocked.map((f) => Number(f.where.slice(6))));
  const soft = failures.filter((f) => f.kind !== 'BLOCK');
  // (A hint that still gives its answer away after the revision is not shown: the tutor's plain line stands in.)
  const before = chunk.checks;
  for (const f of soft) if (f.rule === 'K5' && before[Number(f.where.slice(6))]) before[Number(f.where.slice(6))].hint = '';
  chunk.checks = before.filter((_c, i) => !out.has(i));
  for (const f of soft) log(`Chunk ${ctx.code} ${ctx.concept.id} part ${n + 1} (${PROMPT_ID}, ${a.model}): kept with ${f.line}`);
  const saved = { promptId: PROMPT_ID, fingerprint: row.fingerprint, line: row.text, ...(row.facet ? { facet: row.facet } : {}), ...chunk, model: a.model, at: new Date().toISOString(), cached: !!a.cached, shared: !!share, soft: soft.map((f) => f.line), revised };
  update(ctx, (f) => {
    f.concept = { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code };
    f.chunks[row.fingerprint] = saved;
    // (Chunks of lines the concept no longer has are dropped, and what was asked about them.)
    const keep = new Set(ctx.plan.map((r) => r.fingerprint));
    for (const k of Object.keys(f.chunks)) if (!keep.has(k)) delete f.chunks[k];
    for (const k of Object.keys(f.yours?.asks || {})) if (!keep.has(k)) delete f.yours.asks[k];
  });
  const doneMs = Date.now() - started;
  // (What the owner checks: how long until the first words were on the screen.)
  log(`Chunk ${ctx.code} ${ctx.concept.id} part ${n + 1}/${ctx.plan.length} (${a.model}${a.cached ? ', from the class’s store' : ''}${reason ? `, ${reason}` : ''}): first text after ${firstMs == null ? 'n/a' : secs(firstMs)}, reading after ${readMs == null ? 'n/a' : secs(readMs)}, practice ready after ${secs(doneMs)}${revised ? ' (revised once)' : ''}.`);
  const v = view(ctx, n, saved);
  tell({ n, chunk: v });
  return { chunk: v, timing: { firstMs, readMs, doneMs }, cached: !!a.cached, revised };
}

// ---------- Opening ----------
/** The practice questions kept back: too close to a question the student hasn't answered yet ('<n>:<i>'). */
function heldFor(target, chunks) {
  if (!target.hide || !target.question) return [];
  const out = [];
  for (const c of chunks) {
    if (!c) continue;
    const keys = C.heldBack({ ideas: [{ check: c.checks[0] && asLessonCheck(c.checks[0]), retry: c.checks[1] && asLessonCheck(c.checks[1]) }] }, target.question);
    if (keys.includes('idea:1:check')) out.push(`${c.n}:0`);
    if (keys.includes('idea:1:retry')) out.push(`${c.n}:1`);
  }
  return out;
}
/** The concept's chunked lesson as the tutor gets it: what is saved now; the rest arrives through at(). */
function snapshot(ctx, target = {}) {
  const file = readFile(ctx);
  const chunks = ctx.plan.map((row, n) => {
    const c = savedChunk(ctx, row, file);
    return c ? view(ctx, n, c) : null;
  });
  const asks = {};
  ctx.plan.forEach((row, n) => {
    const list = file.yours?.asks?.[row.fingerprint];
    if (Array.isArray(list) && list.length) asks[n] = list.map((x) => ({ q: x.q, a: x.a, ...(x.withheld ? { withheld: true } : {}) }));
  });
  const ex = file.extras || {};
  const fresh = (x) => (x && x.fingerprint === ctx.input.fingerprint ? x : null);
  return {
    concept: { id: ctx.concept.id, name: ctx.concept.name, chapter: ctx.map.chapter, code: ctx.code, mustKnow: !!ctx.concept.mustKnow },
    depth: ctx.input.depth,
    chunked: { total: ctx.plan.length, chunks, asks, held: heldFor(target, chunks), exam: fresh(ex.exam) ? { worked: ex.exam.worked, turn: ex.exam.turn } : null, deeper: fresh(ex.deeper) ? ex.deeper.parts : null },
  };
}
/**
 * "Teach me this" in chunks (from lesson.cjs open). Resolves the snapshot at once, with the first chunk on its way
 * (and the second behind it), or null when the whole-lesson path should open this concept instead: a whole lesson
 * saved before and still current, or nothing saved and nothing can be written (offline, or `saved` only).
 */
async function open(target, map, concept, { online = deps.online(), onPart = null } = {}) {
  const ctx = context(target.code, map, concept, target.ws);
  const file = readFile(ctx);
  const any = ctx.plan.some((row) => savedChunk(ctx, row, file));
  if (!any && L.wholeFresh(target.code, map, concept, { ws: ctx.ws })) return null;
  const first = !!savedChunk(ctx, ctx.plan[0], file);
  if (!first && (!online || target.saved)) return null;
  if (target.ahead) {
    // (Written behind the daily check, ahead.cjs: the first `ahead` chunks, counted with that reason.)
    const want = Math.min(ctx.plan.length, Math.max(1, Number(target.ahead) || 1));
    const r = await ensure(ctx, want - 1, { reason: target.reason || 'ahead' });
    if (r.error) return { error: r.error, ...(r.code ? { code: r.code } : {}) };
    return snapshot(ctx, target);
  }
  if (online && !target.saved) {
    const listener = onPart ? (ev) => onPart({ chunk: ev }) : null;
    // The first chunk now, the next one right behind it: always one ahead, never further.
    void ensure(ctx, 0, { listener }).then((r) => (r.chunk ? ensure(ctx, AHEAD, {}) : null)).catch(() => {});
  }
  return snapshot(ctx, target);
}
/**
 * The student is on chunk n: it is written now when it isn't there (told to `listener` as it arrives), and the one
 * after it right behind. Resolves { chunk, held } or { error }.
 */
async function at(target, n, listener = null) {
  const ctx = contextOf(target);
  if (!ctx) return { error: NOT_WRITTEN };
  n = Math.max(0, Math.min(Number(n) || 0, ctx.plan.length - 1));
  if (!savedChunk(ctx, ctx.plan[n]) && !deps.online()) return { error: L.OFFLINE, offline: true };
  const r = await ensure(ctx, n, { listener });
  if (r.error || !r.chunk) return { error: r.error || NOT_WRITTEN, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}) };
  if (n + AHEAD < ctx.plan.length && deps.online()) void ensure(ctx, n + AHEAD, {}).catch(() => {});
  return { chunk: r.chunk, held: heldFor(target, [r.chunk]) };
}

// ---------- A chapter was opened: the first chunk of each of its concepts, behind the screen ----------
const warming = new Map();
/**
 * Write chunk 1 of every concept of the chapter that has none yet, two at a time, so the first "Teach me this" on any
 * of them opens at once. Stops quietly at the first one that can't be written (offline, signed out, allowance used).
 * Resolves { wrote, skipped? }. One run per chapter at a time.
 */
function warm(code, chapter, { ws = deps.workspace(), log = deps.log } = {}) {
  const key = `${ws}|${code}|${chapter}`;
  if (warming.has(key)) return warming.get(key);
  const p = (async () => {
    const settings = deps.settings();
    if (settings.get('study.lesson.style', 'chunks') === 'whole' || settings.get('scholar.lessonsAhead', true) === false) return { wrote: 0, skipped: 'off' };
    if (!validCode(code) || !deps.online()) return { wrote: 0, skipped: 'offline' };
    const map = deps.maps().get(code, chapter, { ws });
    if (!map) return { wrote: 0, skipped: 'nothing' };
    const todo = [];
    for (const concept of map.concepts || []) {
      const ctx = context(code, map, concept, ws);
      if (savedChunk(ctx, ctx.plan[0]) || L.wholeFresh(code, map, concept, { ws })) continue;
      todo.push(ctx);
    }
    let wrote = 0;
    for (let i = 0; i < todo.length; i += 2) {
      const rs = await Promise.all(todo.slice(i, i + 2).map((ctx) => ensure(ctx, 0, { reason: 'chapter' }).catch(() => ({ error: 'failed' }))));
      wrote += rs.filter((r) => r.chunk).length;
      if (rs.some((r) => r.error)) break;
    }
    if (wrote) log(`Chapter opened, ${code} ${chapter}: the first part of ${wrote} lesson${wrote === 1 ? '' : 's'} written ahead.`);
    return { wrote };
  })()
    .catch(() => ({ wrote: 0, skipped: 'error' }))
    .finally(() => warming.delete(key));
  warming.set(key, p);
  return p;
}

// ---------- "Ask about this" ----------
/** The practice answer a reply gives away, or '': an answer's own words that the reading doesn't already show. */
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
function askMessage(input, chunk, check, earlier, question) {
  const out = ['<part>', clean(chunk.title), '', clean(chunk.reading), '</part>'];
  if (check) out.push('', '<practice_question>', clean(check.q), ...(check.type === 'blank' ? [] : check.choices.map((c) => `- ${clean(c)}`)), '</practice_question>');
  if (earlier.length) out.push('', '<earlier>', ...earlier.flatMap((x) => [`Student: ${clean(x.q)}`, `You: ${clean(x.a)}`]), '</earlier>');
  out.push('', '<student_question>', clean(question), '</student_question>');
  return { role: 'user', content: [block(prefixText(input), true), block(out.join('\n'))] };
}
/** The ask request, exactly as sent: the student's own, never a share key. */
const askRequest = (input, chunk, check, earlier, question, { model = ASK_MODEL } = {}) => L._test.paramsFor([askMessage(input, chunk, check, earlier, question)], { system: P.ASK_SYSTEM, format: null, maxTokens: ROOM.ask, model, effort: EFFORT[model] || 'medium' });
/**
 * The student's question on chunk n. `current`: which practice question is in front of them (0 or 1), or null when
 * the chunk's practice is done. onText: the answer so far, as it is written (never a word of the current answer).
 * Resolves { answer } or { answer: WITHHELD, withheld: true } or { error }.
 */
async function askAbout(target, n, question, current = null, onText = () => {}, { log = deps.log } = {}) {
  const ctx = contextOf(target);
  const q = one(question, ASK_MAX);
  if (!ctx || !q) return { error: 'Type a question first.' };
  const row = ctx.plan[Number(n)];
  const chunk = row ? savedChunk(ctx, row) : null;
  if (!chunk) return { error: NOT_WRITTEN };
  if (!deps.online()) return { error: L.OFFLINE, offline: true };
  const check = current === 0 || current === 1 ? chunk.checks[current] || null : null;
  const earlier = (readFile(ctx).yours?.asks?.[row.fingerprint] || []).filter((x) => !x.withheld).slice(-3);
  const { model, effort } = modelFor(ASK_MODEL, ASK_MODEL_SETTING);
  const started = Date.now();
  let firstMs = null;
  let stopped = false;
  let sent = '';
  const r = await L.ask([askMessage(ctx.input, chunk, check, earlier, q)], {
    feature: ASK_FEATURE,
    conv: `chunk-${slug(ctx.code)}-${slug(ctx.concept.id)}-${Number(n) + 1}`,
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
  log(`Ask ${ctx.code} ${ctx.concept.id} part ${Number(n) + 1} (${r.model}): first words after ${firstMs == null ? 'n/a' : secs(firstMs)}, whole after ${secs(Date.now() - started)}${gave ? '; withheld, it named the practice answer' : ''}.`);
  const kept = gave ? { q, a: WITHHELD, withheld: true } : { q, a: answer };
  update(ctx, (f) => {
    f.yours = f.yours || { asks: {} };
    f.yours.asks = f.yours.asks || {};
    f.yours.asks[row.fingerprint] = [...(f.yours.asks[row.fingerprint] || []), { ...kept, at: new Date().toISOString() }].slice(-ASKS_KEPT);
  });
  return gave ? { answer: WITHHELD, withheld: true } : { answer };
}

// ---------- Extras, only on a click ----------
function extraMessage(ctx, chunks) {
  const out = ['The lesson\'s parts:'];
  chunks.forEach((c, i) => out.push('', `${i + 1}. ${clean(c.title)}`, clean(c.reading)));
  return { role: 'user', content: [block(prefixText(ctx.input), true), block(out.join('\n'))] };
}
const extraRequest = (ctx, chunks, kind, { model = CHUNK_MODEL } = {}) =>
  L._test.paramsFor([extraMessage(ctx, chunks)], kind === 'exam' ? { system: P.EXAM_SYSTEM, format: P.EXAM_SCHEMA, maxTokens: ROOM.exam, model, effort: EFFORT[model] } : { system: P.DEEPER_SYSTEM, format: P.DEEPER_SCHEMA, maxTokens: ROOM.deeper, model, effort: EFFORT[model] });
const extraFlight = new Map();
/**
 * "Exam-style practice" (kind 'exam': a worked example and Your turn, as a whole lesson has them) or "Go deeper"
 * (kind 'deeper'), written when the student presses its button and kept. Resolves { exam } or { deeper } or { error }.
 */
function extra(target, kind) {
  const ctx = contextOf(target);
  if (!ctx || !['exam', 'deeper'].includes(kind)) return Promise.resolve({ error: NOT_WRITTEN });
  const had = readFile(ctx).extras?.[kind];
  if (had && had.fingerprint === ctx.input.fingerprint) return Promise.resolve(kind === 'exam' ? { exam: { worked: had.worked, turn: had.turn } } : { deeper: had.parts });
  if (!deps.online()) return Promise.resolve({ error: L.OFFLINE, offline: true });
  const key = `${ctx.file}|${kind}`;
  if (extraFlight.has(key)) return extraFlight.get(key);
  const p = (async () => {
    const file = readFile(ctx);
    const chunks = ctx.plan.map((row) => savedChunk(ctx, row, file)).filter(Boolean);
    const { model, effort } = modelFor(CHUNK_MODEL);
    const req = extraRequest(ctx, chunks, kind, { model });
    const r = await L.ask(req.messages, { feature: EXTRA_FEATURE, conv: `chunk-${slug(ctx.code)}-${slug(ctx.concept.id)}-${kind}`, reason: kind, system: kind === 'exam' ? P.EXAM_SYSTEM : P.DEEPER_SYSTEM, format: kind === 'exam' ? P.EXAM_SCHEMA : P.DEEPER_SCHEMA, maxTokens: req.max_tokens, model, effort });
    if (r.error) return { error: r.error, ...(r.code ? { code: r.code } : {}) };
    // The lesson's own checks for these sections (lessonChecks.cjs); a section that breaks a hard rule isn't kept.
    const lesson = C.repair({ title: ctx.concept.name, intro: '', ideas: [], whatsFor: '', exam: kind === 'exam' ? { worked: r.json?.worked, turn: r.json?.turn } : {}, deeper: kind === 'deeper' ? (Array.isArray(r.json?.deeper) ? r.json.deeper : []).filter((d) => str(d?.text).trim()) : [] }).lesson;
    const mine = (f) => (kind === 'exam' ? f.section === 'worked' || f.section === 'turn' : f.section.startsWith('deeper'));
    const failures = C.check(lesson, { items: ctx.input.items, depth: ctx.input.depth, quote: ctx.input.tests.quote, part: true }).filter(mine);
    for (const f of failures) deps.log(`Extra ${ctx.code} ${ctx.concept.id} ${kind} (${r.model}): ${f.kind === 'BLOCK' ? 'not kept' : 'kept with'} ${f.line}`);
    if (failures.some((f) => f.kind === 'BLOCK') || (kind === 'deeper' && !lesson.deeper.length)) return { error: 'Kea couldn’t write this just now. Try again.', code: 'checks' };
    const saved = kind === 'exam' ? { fingerprint: ctx.input.fingerprint, worked: lesson.exam.worked, turn: lesson.exam.turn, model: r.model, at: new Date().toISOString() } : { fingerprint: ctx.input.fingerprint, parts: lesson.deeper, model: r.model, at: new Date().toISOString() };
    update(ctx, (f) => {
      f.extras = { ...(f.extras || {}), [kind]: saved };
    });
    return kind === 'exam' ? { exam: { worked: saved.worked, turn: saved.turn } } : { deeper: saved.parts };
  })().finally(() => extraFlight.delete(key));
  extraFlight.set(key, p);
  return p;
}

module.exports = { VERSION, PROMPT_ID, FEATURE, ASK_FEATURE, EXTRA_FEATURE, CHUNK_MODEL, ASK_MODEL, MODEL_SETTING, ASK_MODEL_SETTING, MODELS, EFFORT, WITHHELD, NOT_WRITTEN, plan, prefixText, tailText, chunkRequest, askRequest, extraRequest, partialReading, repair, check, reveals, open, at, ensure, askAbout, extra, warm, have, context, contextOf, fileOf, _test: { deps, modelFor, shareFor, facets, snapshot, inflight, savedChunk, readFile } };
