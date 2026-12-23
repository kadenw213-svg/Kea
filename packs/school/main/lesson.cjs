// "Teach me this": which concept a lesson is about, what it is written from, and the one call every teaching request
// goes through. Since Kea 0.179 a lesson is taught live, a short message at a time (chunks.cjs): nothing here writes a
// lesson. What is left in this file:
//   - open(): finds the class, chapter and concept for what the student pressed "Teach me this" on, and hands over to
//     chunks.cjs. No chapter, no concept map or no concept that fits: `fallback` (the older lesson takes over).
//   - inputsFor(): everything a concept is taught from (its must-know lines, the class material around them, how the
//     class tests). Nothing of the student, nothing of this PC.
//   - ask(): one call on whichever AI this Kea runs on (Kea's own through the Kea account, the person's own API key,
//     or their own Claude plan), streamed.
//   - Whole lessons saved by Kea 0.172 to 0.176 (data/library/<CODE>/lessons/<concept id>.json, prompt
//     lesson-2026-12-d) are still read: wholeLesson(), asSections(). They are never written again.
//
// Offline nothing is written: what is saved still opens; otherwise OFFLINE is the whole message.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');
const AI = require('../../../electron/core/packs/api.cjs').aiCall;
const { strip } = require('./fence.cjs');
const { OPUS } = require('../../../electron/core/packs/api.cjs').usage;
const C = require('./lessonChecks.cjs');
const P = require('./lessonPrompt.cjs');

const VERSION = 1;
const PROMPT_ID = P.PROMPT_ID;
const MODEL = OPUS;
const LESSON_MODEL = MODEL;
const KIND = 'teach'; // x-kea-kind
const FEATURE = 'study:lesson';
const EFFORT = 'medium'; // (Fixed: the request is the same for every student, whatever their own settings say.)
const LESSON_EFFORT = EFFORT;
const ROOM = { lesson: 24000 };
const BUDGET = { source: 6000, sources: 18000, context: 14 };
const OFFLINE = 'Lessons need internet: Kea teaches with Claude.';
const NOT_WRITTEN = 'Kea couldn’t write this lesson. Try again.';
const NOT_AHEAD = 'Lessons are taught live: nothing is written ahead.';

const deps = {
  settings: () => require('../../../electron/core/packs/api.cjs').settings,
  workspace: () => require('./profiles.cjs').paths().workspace,
  online: () => {
    try {
      // (A model on this PC needs no internet: ownRoute.cjs.)
      if (require('../../../electron/core/packs/api.cjs').ownRoute.local()) return true;
      const { net } = require('electron');
      return typeof net?.isOnline === 'function' ? net.isOnline() !== false : true;
    } catch {
      return true;
    }
  },
  route: () => require('../../../electron/core/packs/api.cjs').claudeRoute.provider(),
  // Another AI of the person's own (Kea 0.186): ownRoute.cjs.
  own: () => require('../../../electron/core/packs/api.cjs').ownRoute,
  features: () => require('../../../electron/core/packs/api.cjs').features.accountFeatures().catch(() => []),
  keaClient: (kind, tags) => require('../../../electron/core/packs/api.cjs').claudeRoute.keaClient(kind, tags),
  explainKea: (err) => require('../../../electron/core/packs/api.cjs').claudeRoute.explainKea(err),
  ownKey: () => require('../../../electron/core/packs/api.cjs').claudeRoute.claudeKey(),
  keyClient: (key) => new (require('@anthropic-ai/sdk'))({ apiKey: key, maxRetries: 2 }),
  /** One turn on the person's own Claude plan (Claude Code, no tools): { text, usage } or { error }. onText: each piece as it is written. */
  planTurn: (id, system, message, onText = () => {}, { model = MODEL, effort = EFFORT } = {}) => require('./teach.cjs')._turn(id, message, null, onText, { system, model, effort, checks: 0 }),
  maps: () => require('./conceptMaps.cjs'),
  study: () => require('./study.cjs'),
  testQuestions: (code, ws) => require('./testQuestions.cjs').read(code, ws).questions || [],
  tally: (feature, usage, meta) => {
    const T = require('../../../electron/core/packs/api.cjs').usageTally;
    if (usage?.byModel) T.record(feature, usage.byModel);
    for (const row of require('../../../electron/core/packs/api.cjs').usage.callRows(usage, { kind: 'study', feature, ...meta })) T.addCall(row);
  },
  log: (line) => console.log(line),
};

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- Where lessons are kept ----------
const lessonsDir = (code, ws = deps.workspace()) => path.join(lib.libraryDir(code, ws), 'lessons');
const fileName = (id) => `${String(id).replace(/[^a-z0-9._-]/gi, '-').slice(0, 120) || 'concept'}.json`;
const lessonFile = (code, conceptId, ws) => path.join(lessonsDir(code, ws), fileName(conceptId));
const readSaved = (code, conceptId, ws) => (validCode(code) ? lib.readJson(lessonFile(code, conceptId, ws), null) : null);

// ---------- Which concept a question is about ----------
const T = C._text;
/** The concept of `map` a practice question is on (old banks carry no concept id): the best word match, or null. */
function conceptFor(map, q) {
  if (!map || !Array.isArray(map.concepts) || !q) return null;
  const lineText = new Map((map.lines || []).map((l) => [l.id, l.text]));
  const topic = T.content([q.topic, q.section].filter(Boolean).join(' '));
  const body = T.content([q.q, ...(Array.isArray(q.choices) ? q.choices : []), ...(Array.isArray(q.pairs) ? q.pairs.flat() : [])].join(' '));
  const has = (list, w) => list.some((x) => T.sameWord(x, w));
  let best = null;
  for (const c of map.concepts) {
    const name = T.content(c.name);
    const rest = T.content([c.gist, c.note, ...(map.covers?.[c.id] || []).map((id) => lineText.get(id) || ''), ...(c.examples || [])].join(' '));
    if (!name.length) continue;
    const nameHit = name.filter((w) => has(topic, w) || has(body, w)).length / name.length;
    const topicHit = topic.length ? topic.filter((w) => has(name, w)).length / topic.length : 0;
    const restHit = rest.length ? [...new Set(rest)].filter((w) => w.length >= 4 && has(body, w)).length / Math.max(6, new Set(body).size) : 0;
    const score = nameHit * 2 + topicHit * 2 + restHit;
    if (score > 0.5 && (!best || score > best.score)) best = { c, score };
  }
  return best ? best.c : null;
}

// ---------- What goes into a lesson ----------
const DEPTHS = ['long', 'medium', 'short'];
const MATHS = /^(MAT|MTH|MATH|STA|STAT|CALC|ALG|PHY|PHYS|ENGR|EGR)/i;
const MIXED = /^(CHE|CHM|CHEM|ECO|ECON|ACC|ACCT|FIN|CSC|CS|CIS|BUS)/i;
/** How long a class's readings are: the setting, or by the kind of class (maths short, reading classes long). */
function depthFor(code, { made = false } = {}) {
  const set = deps.settings().get('study.lesson.depth', 'auto');
  if (DEPTHS.includes(set)) return set;
  if (MATHS.test(String(code))) return 'short';
  if (MIXED.test(String(code)) || made) return 'medium';
  return 'long';
}
/** How this class's tests show a question, from its own saved test questions: { line, quote }. */
function testsFor(code, chapter, { ws, made = false } = {}) {
  // (A class the student made has no tests to copy: its questions are multiple choice, with typed answers only for a
  // calculation worked by hand. The owner, 2026-12-15: "mostly multiple choice unless it is actually maths".)
  if (made) return { quote: 'lettered', line: 'Multiple choice for every question: four choices lettered A to D, each wrong choice a near miss a student who half-knows the idea would pick. Never a typed or fill-in-the-blank answer. Only a line that is a calculation worked by hand gets a number question with no choices.' };
  const all = deps.testQuestions(code, ws).filter((q) => q && q.prompt);
  const mine = all.filter((q) => (q.chapters || []).includes(chapter));
  const use = mine.length >= 3 ? mine : all;
  if (!use.length) return { quote: 'either', line: 'Not known: Kea has no test of this class yet. Use multiple choice with four choices lettered A to D; for a calculation worked by hand, a number question with no choices.' };
  const withChoices = use.filter((q) => (q.choices || []).length >= 2);
  const share = withChoices.length / use.length;
  const counts = withChoices.map((q) => q.choices.length).sort((a, b) => a - b);
  const n = counts[Math.floor(counts.length / 2)] || 4;
  if (share >= 0.7) return { quote: 'lettered', line: `Multiple choice, ${n} choices a question (from this class's own past test questions). Practice uses four choices lettered A to D.` };
  if (share <= 0.3) return { quote: 'typed', line: 'Typed or written answers, no choices to pick from (from this class\'s own past test questions). Work is shown step by step.' };
  return { quote: 'either', line: 'A mix of multiple choice and typed answers (from this class\'s own past test questions). Use multiple choice with four choices lettered A to D, or a number question with no choices for a calculation.' };
}
/** A real class's identity on its class site, from its collected files' addresses: { host, course } or null. */
function classIdentity(code, ws) {
  for (const f of lib.read(code, ws).files) {
    let u;
    try {
      u = new URL(String(f.url || f.get?.url || ''));
    } catch {
      continue;
    }
    const m = /\/d2l\/(?:le\/content|le\/lessons|lms\/[a-z]+|api\/le\/[\d.]+|home)\/(\d+)/i.exec(u.pathname) || /\/courses\/(\d+)/i.exec(u.pathname) || /[?&]ou=(\d+)/i.exec(u.search);
    if (m) return { host: u.hostname.toLowerCase(), course: m[1] };
  }
  return null;
}
const classKeyOf = (id) => (id ? sha256(`${id.host}|${id.course}`).slice(0, 32) : null);

/** The part of a file's text a concept is taught in: around its quote, else from the top. */
function excerpt(whole, quote, max = BUDGET.source) {
  const flat = String(whole || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const at = quote ? flat.toLowerCase().indexOf(one(quote, 300).toLowerCase()) : -1;
  if (at < 0) return `${flat.slice(0, max)}\n[cut here]`;
  const from = Math.max(0, at - Math.floor(max / 2));
  return `${from ? '[…]\n' : ''}${flat.slice(from, from + max)}${from + max < flat.length ? '\n[cut here]' : ''}`;
}

/**
 * Everything a concept's lesson is written from, and its fingerprint. Nothing of the student is in here, and nothing
 * of this PC (no folder, no date): two students of the class with the same map and files get the same inputs.
 *   { code, chapter, label, concept, made, depth, tests: { line, quote }, items: [{ id: 'M1', text, from }],
 *     context: [{ name, gist, before }], sources: [{ title, kind, text }], note, examples, fingerprint }
 */
function inputsFor(code, map, concept, { ws = deps.workspace() } = {}) {
  const made = map.source === 'outline';
  const lines = new Map((map.lines || []).map((l) => [l.id, l]));
  const covered = (map.covers?.[concept.id] || []).map((id) => lines.get(id)).filter(Boolean);
  const items = covered.length
    ? covered.map((l, i) => ({ id: `M${i + 1}`, text: one(l.text, 300), from: [l.from, l.source].filter(Boolean).map((x) => one(x, 80)).join(': ') }))
    : [{ id: 'M1', text: one(concept.gist ? `${concept.name}: ${concept.gist}` : concept.name, 400), from: made ? 'the class outline' : 'the concept map' }];
  const files = made ? [] : lib.read(code, ws).files;
  const sources = [];
  let room = BUDGET.sources;
  for (const s of concept.sources || []) {
    const f = files.find((x) => (x.path || x.title) === s.file || x.title === s.file);
    if (!f || room < 500) continue;
    const text = excerpt(lib.textOf(f, ws), s.quote, Math.min(BUDGET.source, room));
    if (!text) continue;
    room -= text.length;
    sources.push({ title: one(f.title, 120), kind: one(f.kind, 30), text });
  }
  const pre = new Set(concept.prereqs || []);
  const context = map.concepts
    .filter((c) => c.id !== concept.id)
    .map((c) => ({ name: one(c.name, 120), gist: one(c.gist || c.note, 240), before: pre.has(c.id), sub: c.subchapter === concept.subchapter }))
    .sort((a, b) => b.before - a.before || b.sub - a.sub)
    .slice(0, BUDGET.context)
    .map(({ sub, ...c }) => c);
  const depth = depthFor(code, { made });
  const tests = testsFor(code, map.chapter, { ws, made });
  const note = one(concept.note, 2000);
  const examples = (concept.examples || []).map((x) => one(x, 200));
  const objectives = made ? (map.objectives || []).map((x) => one(x, 300)).slice(0, 12) : [];
  const fingerprint = sha256(JSON.stringify([VERSION, PROMPT_ID, map.chapter, concept.id, concept.name, concept.gist || '', items.map((m) => m.text), sources.map((s) => [s.title, sha256(s.text)]), context, depth, tests, note, examples, objectives]));
  return { code, chapter: map.chapter, label: map.label || map.chapter, concept: { id: concept.id, name: concept.name, gist: concept.gist || '', subchapter: concept.subchapter || '' }, made, depth, tests, items, context, sources, note, examples, objectives, fingerprint };
}

// ---------- The calls ----------
/** One request: Opus 5.5, adaptive thinking, structured output; no temperature, no forced tool, no prefilled answer. */
// (Kea 0.177, chunks.cjs: `model` and `effort` for the small teaching calls; `format: null` for an answer in plain text.)
const paramsFor = (messages, { system = '', format = null, maxTokens = ROOM.lesson, model = MODEL, effort = EFFORT } = {}) => ({
  model,
  max_tokens: maxTokens,
  system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
  messages,
  thinking: { type: 'adaptive' },
  output_config: { effort, ...(format ? { format: { type: 'json_schema', schema: format } } : {}) },
});
const jsonOf = (text) => {
  const s = String(text || '');
  const at = s.indexOf('{');
  try {
    return at < 0 ? null : JSON.parse(s.slice(at, s.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
};

/**
 * One call on whichever AI this Kea runs on: Kea's own (the Kea account's relay, kind teach, strict model: it runs
 * the job's tested model or says it can't: aiCall.cjs), the person's own API key, or their own Claude plan. A lesson
 * call is the student's own: it never carries a share key. `job`: 'lesson' (a teaching message) or 'lesson-ask'.
 * Resolves { json, model, usage, cached } or { error, code }. onText: the whole answer so far, each time more arrives.
 * `format: null` (Kea 0.177): the answer is plain text, resolved as { text, … } instead of { json, … }.
 */
async function ask(messages, { feature = FEATURE, conv, reason = null, job = 'lesson', system = '', format = null, maxTokens = ROOM.lesson, onText = () => {}, model: MODEL = LESSON_MODEL, effort: EFFORT = LESSON_EFFORT } = {}) {
  const route = deps.route();
  const started = Date.now();
  const tally = (usage, meta) => {
    try {
      deps.tally(feature, usage, { conv, effort: EFFORT, ...(reason ? { reason } : {}), ...meta });
    } catch {}
  };
  // Another AI of the person's own (OpenAI, Gemini, a local model…): the same instructions and message, the JSON
  // asked for in words with its schema, read leniently and asked for once more when it can't be read. Kea's own
  // checks of the lesson (chunks.cjs, lessonChecks.cjs) run on it exactly as on Claude's.
  if (route === 'own') {
    const O = deps.own();
    const r = await O.ask({ system, messages, maxTokens, effort: EFFORT, json: !!format, schema: format, note: P.PLAN_NOTE, onText });
    O.tally(feature, feature, r.usage, { conv, effort: EFFORT, ms: Date.now() - started, stop: r.stopped ? 'stopped' : r.error ? `error:${r.code || 'own'}` : r.stop || 'success' });
    if (r.error) return { error: r.code === 'unreadable' ? NOT_WRITTEN : r.code === 'cut' ? 'That lesson was cut short. Try again.' : r.error, code: r.code || 'own', usage: r.usage || null };
    if (!format) return String(r.text || '').trim() ? { text: r.text, model: r.model, usage: r.usage } : { error: NOT_WRITTEN, code: 'unreadable', usage: r.usage, model: r.model };
    return { json: r.json, model: r.model, usage: r.usage };
  }
  if (route === 'plan') {
    const said = messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n'))).join('\n\n');
    let whole = '';
    const r = await deps.planTurn(`lesson-${conv}`, system, `${said}${format ? P.PLAN_NOTE : ''}`, (t) => {
      whole += String(t || '');
      try {
        onText(whole);
      } catch {}
    }, { model: MODEL, effort: EFFORT });
    tally(r?.usage, { route: 'plan', ms: r?.ms ?? Date.now() - started, stop: r?.error ? 'error' : 'success' });
    if (!r || r.error || r.stopped) return { error: r?.error || 'The lesson was stopped.', code: 'plan' };
    if (!format) return String(r.text || '').trim() ? { text: String(r.text), model: MODEL, usage: r.usage || null } : { error: NOT_WRITTEN, code: 'unreadable' };
    const json = jsonOf(r.text);
    return json ? { json, model: MODEL, usage: r.usage || null } : { error: NOT_WRITTEN, code: 'unreadable' };
  }
  let client;
  if (route === 'kea') {
    const k = await deps.keaClient(KIND, { feature, conv, ...(reason ? { reason } : {}) });
    if (k.error) return { error: k.error, code: k.code || 'kea' };
    client = k.client;
  } else {
    const k = await Promise.resolve(deps.ownKey()).catch(() => '');
    if (!k) return { error: 'Add your API key in Settings → AI, or set Run AI features on back to Kea.', code: 'nokey' };
    client = deps.keyClient(k);
  }
  const params = paramsFor(messages, { system, format, maxTokens, model: MODEL, effort: EFFORT });
  const run = async (model, headers) => {
    const stream = client.beta.messages.stream({ ...params, model }, route === 'kea' ? { headers: { ...headers } } : undefined);
    let whole = '';
    if (typeof stream.on === 'function')
      stream.on('text', (t) => {
        whole += String(t || '');
        try {
          onText(whole);
        } catch {}
      });
    const msg = await stream.finalMessage();
    const head = (name) => {
      try {
        return String(stream.response?.headers?.get?.(name) || '').trim();
      } catch {
        return '';
      }
    };
    return { msg, said: head('x-kea-model'), cached: head('x-kea-lesson-cache') === 'hit' || msg?.cached === true };
  };
  try {
    // (Kea 0.179, aiCall.cjs. This account may not run the model: Kea used to ask once more without insisting and took
    // whatever model the account server picked. Now it asks again only on a model that passed a blind test for this
    // job; with none, the plain "unavailable". Nothing was written or counted by the refusal.)
    const { msg, said, cached } = await AI.strictCall(job, MODEL, run);
    const usage = require('../../../electron/core/packs/api.cjs').backend.usageOfMessage(msg, MODEL);
    const model = AI.ranOn(job, said, typeof msg.model === 'string' ? msg.model : '');
    if (!model) {
      deps.log(`Lesson: the answer came from a model Kea has not tested for this (${said || msg.model}); it is not used.`);
      return { error: AI.UNAVAILABLE, code: 'model_unavailable', usage };
    }
    // (Kea's own AI is counted by the account server itself; the person's own key is counted here.)
    if (route !== 'kea') tally(usage, { route: 'api', ms: Date.now() - started, stop: msg.stop_reason || 'success' });
    if (msg.stop_reason === 'max_tokens') return { error: 'That lesson was cut short. Try again.', code: 'cut', usage, model };
    if (msg.stop_reason === 'refusal') return { error: 'Kea’s AI declined to write this lesson.', code: 'refusal', usage, model };
    const said2 = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (!format) return said2.trim() ? { text: said2, model, usage, cached } : { error: NOT_WRITTEN, code: 'unreadable', usage, model };
    const json = jsonOf(said2);
    return json ? { json, model, usage, cached } : { error: NOT_WRITTEN, code: 'unreadable', usage, model };
  } catch (err) {
    if (err?.unavailable) return { error: AI.UNAVAILABLE, code: 'model_unavailable' };
    if (route === 'kea') {
      const e = deps.explainKea(err) || {};
      return { error: e.error || NOT_WRITTEN, code: e.code || 'kea', ...(e.retryAt ? { retryAt: e.retryAt } : {}) };
    }
    return { error: String(err?.message || err).slice(0, 200), code: 'api' };
  }
}

// ---------- Opening a lesson ----------
/**
 * The lesson for what the student pressed "Teach me this" on.
 *   target: { code, chapter, conceptId? | outlineId? | (k?, question), courseId?, hide?, answer?, right?, dunno?, saved? }
 *   saved: true opens only what is already saved (never a call).
 * Resolves { concept, chunked: { total, chunks, asks, held, place, legacy? } } (chunks.cjs snapshot) or
 * { error, offline?, fallback? }.
 * fallback: this isn't a concept Kea can teach this way (no chapter, no map, no concept that fits the question).
 */
async function open(target = {}, onStage = () => {}) {
  const ws = target.ws || deps.workspace();
  let { code, chapter } = target;
  let question = target.question || null;
  let courseId = target.courseId || '';
  if (target.k) {
    const w = (() => {
      try {
        return deps.study().questionOf(target.k);
      } catch {
        return null;
      }
    })();
    if (w) (code = code || w.courseCode), (chapter = chapter || w.chapter), (question = question || w.item), (courseId = courseId || w.courseId);
  }
  chapter = chapter || question?.chapter || '';
  if (!validCode(code) || !chapter) return { fallback: true, error: 'Kea doesn’t know which class and chapter this is.' };
  const maps = deps.maps();
  const online = deps.online();
  let map = maps.get(code, chapter, { ws });
  if (!map && !target.saved) {
    if (!online) return { error: OFFLINE, offline: true };
    onStage('map');
    // (Written now, as feature study:concept-map: conceptMaps.cjs.)
    const r = await maps.ensure(code, chapter, { ws }).catch((e) => ({ map: null, error: String(e?.message || e) }));
    map = r.map || null;
    if (!map) return { fallback: true, error: r.error || 'This chapter has no concept map yet.' };
  }
  if (!map) return { fallback: true, error: 'This chapter has no concept map yet.' };
  const concept = target.conceptId ? map.concepts.find((c) => c.id === target.conceptId) : target.outlineId ? map.concepts.find((c) => c.outlineId === target.outlineId) : conceptFor(map, question);
  if (!concept) return { fallback: true, error: 'Kea couldn’t tell which idea of the chapter this is.' };
  // The lesson is taught live in the chat (chunks.cjs): what the student already got opens at once, and the message
  // they are on is written when the chat asks for it. A lesson saved by an older Kea opens there too, as it is.
  const r = await require('./chunks.cjs').open({ ...target, code, chapter, question, courseId, ws }, map, concept, { online });
  if (r) return r;
  if (target.ahead) return { error: NOT_AHEAD, code: 'live' };
  if (target.saved) return { error: '', none: true };
  return online ? { error: NOT_WRITTEN } : { error: OFFLINE, offline: true };
}

/** The concept's whole lesson (the kind written before Kea 0.177), or null. `fresh`: only when it is current for that fingerprint. */
function wholeLesson(code, conceptId, ws = deps.workspace(), { fresh = null } = {}) {
  const shared = readSaved(code, conceptId, ws)?.shared;
  if (!shared?.lesson || !Array.isArray(shared.lesson.ideas)) return null;
  return fresh == null || (shared.promptId === PROMPT_ID && shared.fingerprint === fresh) ? shared.lesson : null;
}
/**
 * The read adapter for a whole lesson (Kea 0.178): its ideas as the chat's sections, [{ title, line, reading, checks }].
 * The intro opens the first section; an idea's first multiple-choice check is its section's question (its hint: the
 * idea's "another way to see it"; its why: the check's own feedback on the answer). What it's for, the worked example,
 * Your turn and Go deeper are not shown. Never a call, and the saved lesson is not changed.
 */
function asSections(lesson) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  return (Array.isArray(lesson?.ideas) ? lesson.ideas : [])
    .filter((x) => text(x?.reading))
    .map((x, i) => {
      const c = x.check;
      const mc = c && c.type !== 'num' && Array.isArray(c.choices) && c.choices.length >= 2 && Number.isInteger(c.answer) && c.answer >= 0 && c.answer < c.choices.length && text(c.q);
      return { title: text(x.heading) || text(lesson.title), line: '', reading: [i === 0 ? text(lesson.intro) : '', text(x.reading)].filter(Boolean).join('\n\n'), checks: mc ? [{ type: 'mc', q: c.q, choices: c.choices.map(String), answer: c.answer, accept: [], hint: text(x.again), why: text(c.feedback?.[c.answer]) }] : [] };
    });
}
/** Whether the concept's whole lesson (the kind written before Kea 0.177) is saved and still current. */
function wholeFresh(code, map, concept, { ws = deps.workspace() } = {}) {
  const shared = readSaved(code, concept.id, ws)?.shared;
  return !!shared?.lesson && shared.promptId === PROMPT_ID && shared.fingerprint === inputsFor(code, map, concept, { ws }).fingerprint;
}

/** Which concepts of a chapter have a lesson saved: { [concept id]: true }. Never a call. */
function savedFor(code, chapter, { ws = deps.workspace() } = {}) {
  const map = deps.maps().get(code, chapter, { ws });
  const out = {};
  if (!map || !validCode(code)) return out;
  let names = [];
  try {
    names = new Set(fs.readdirSync(lessonsDir(code, ws)));
  } catch {
    return out;
  }
  for (const c of map.concepts) if (names.has(fileName(c.id)) || names.has(fileName(c.id).replace(/\.json$/, '.chunks.json'))) out[c.id] = true;
  return out;
}

module.exports = { VERSION, PROMPT_ID, MODEL, KIND, FEATURE, OFFLINE, NOT_WRITTEN, open, savedFor, conceptFor, inputsFor, lessonFile, classKeyOf, wholeFresh, wholeLesson, asSections, classIdentity, ask, _test: { deps, ask, paramsFor, depthFor, testsFor, classIdentity, excerpt } };
