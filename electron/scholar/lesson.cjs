// "Teach me this" (Kea 0.172): the one lesson Kea keeps for a concept of a class, and the student's own note on top.
//
// A lesson is about a concept of the chapter's concept map (conceptMaps.cjs), not about one question. It is written
// once (prompt lesson-2026-12-d, lessonPrompt.cjs: Opus 5.5, structured output), checked in code (lessonChecks.cjs),
// revised once by replacing only the sections that failed, and saved in the class's library:
//   data/library/<CODE>/lessons/<concept id>.json   { shared: { lesson, fingerprint, … }, yours: { items, key, … } }
// Opening it again is free. It is written again only when its fingerprint changes: the concept's name and gist, the
// must-know lines it covers, the class material it is grounded in, the reading depth and the test format.
//
// Shared by the class (docs/protocol.md "KeaC 0.37: the lesson store"): the lesson request carries nothing of the
// student (no question, no answer, no name, no date, no path), so it is the same request, byte for byte, for everyone
// in the class whose map and files are the same. When the Kea account server has `lessonStore`, a real class's request
// adds `share: { classKey, conceptId, promptId, fingerprint }` and the server answers it from its store when a
// classmate's Kea already had it written (x-kea-lesson-cache: hit, nothing charged). A class the student made never
// sends `share`. The revision and the student's note never do either.
//
// The student's own misses: a second, small request (feature study:lesson-patch) writes "Your questions", a short note
// on each practice question of this concept they missed or saved, and on the question they opened the lesson from. A
// question they haven't answered yet goes without its answer, so the note can't give it away.
//
// Offline nothing is written: a lesson already saved still opens; otherwise OFFLINE is the whole message.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validCode } = require('./safePaths.cjs');
const lib = require('./library.cjs');
const { strip } = require('./fence.cjs');
const { OPUS } = require('./usage.cjs');
const C = require('./lessonChecks.cjs');
const P = require('./lessonPrompt.cjs');
const Parts = require('./lessonParts.cjs');

const VERSION = 1;
const PROMPT_ID = P.PROMPT_ID;
const MODEL = OPUS;
const LESSON_MODEL = MODEL;
const KIND = 'teach'; // x-kea-kind
const FEATURE = 'study:lesson';
const PATCH_FEATURE = 'study:lesson-patch';
const EFFORT = 'medium'; // (Fixed: the request is the same for every student, whatever their own settings say.)
const LESSON_EFFORT = EFFORT;
const ROOM = { lesson: 24000, revise: 16000, patch: 4000 };
const BUDGET = { source: 6000, sources: 18000, context: 14, yours: 4 };
const OFFLINE = 'Lessons need internet: Kea teaches with Claude.';
const NOT_WRITTEN = 'Kea couldn’t write this lesson. Try again.';

const deps = {
  settings: () => require('../settings.cjs'),
  // (Only the whole-lesson writer's own tests turn this on: the app's lessons are sections, chunks.cjs.)
  whole: () => false,
  workspace: () => require('./profiles.cjs').paths().workspace,
  online: () => {
    try {
      const { net } = require('electron');
      return typeof net?.isOnline === 'function' ? net.isOnline() !== false : true;
    } catch {
      return true;
    }
  },
  route: () => require('./claudeRoute.cjs').provider(),
  features: () => require('../hubOrg.cjs').accountFeatures().catch(() => []),
  keaClient: (kind, tags) => require('../assistant.cjs').keaClient(kind, tags),
  explainKea: (err) => require('../assistant.cjs').explainKea(err),
  ownKey: () => require('../assistant.cjs').ownKey(),
  keyClient: (key) => new (require('@anthropic-ai/sdk'))({ apiKey: key, maxRetries: 2 }),
  /** One turn on the person's own Claude plan (Claude Code, no tools): { text, usage } or { error }. onText: each piece as it is written. */
  planTurn: (id, system, message, onText = () => {}, { model = MODEL, effort = EFFORT } = {}) => require('./teach.cjs')._turn(id, message, null, onText, { system, model, effort, checks: 0 }),
  maps: () => require('./conceptMaps.cjs'),
  study: () => require('./study.cjs'),
  /** A real class's concept questions (questions.cjs), each with its key and concept id; none for a made class. */
  conceptQuestions: (code, ws, { all = false } = {}) => {
    try {
      const Q = require('./questions.cjs');
      return Q.active(code) ? Q.forClass(code, { ...(ws ? { ws } : {}), all }) : [];
    } catch {
      return [];
    }
  },
  /** The concept's lesson was written: its practice questions are checked against it again (questions.cjs). */
  lessonSaved: (code, conceptId, ws) => {
    try {
      require('./questions.cjs').forget(code, conceptId, ws);
    } catch {}
  },
  testQuestions: (code, ws) => require('./testQuestions.cjs').read(code, ws).questions || [],
  /** A lesson's drawings, drawn by Kea's engine: [{ caption, src }] (none when the engine isn't set up here). */
  drawings: (text, id) => require('./teach.cjs')._test.drawingsOf(text, id),
  tally: (feature, usage, meta) => {
    const T = require('../usageTally.cjs');
    if (usage?.byModel) T.record(feature, usage.byModel);
    for (const row of require('./usage.cjs').callRows(usage, { kind: 'study', feature, ...meta })) T.addCall(row);
  },
  log: (line) => console.log(line),
};

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const clean = (s) => ['class_sources', 'student_questions'].reduce((t, tag) => strip(tag, t), String(s ?? ''));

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

/** The one message a lesson is written from (lesson-prompt-b's template). The class's own text is fenced. */
function userMessage(input) {
  const attr = (s) => one(s, 160).replace(/[<>]/g, '');
  const out = [
    `Class: ${attr(input.code)} (${input.made ? 'a class the student made' : 'real class'})`,
    `Chapter: ${attr(input.label)}${input.concept.subchapter ? ` · Section: ${attr(input.concept.subchapter)}` : ''}`,
    `Concept: ${input.concept.id}: ${attr(input.concept.name)}`,
    `Reading depth: ${input.depth}`,
    `How this class tests: ${input.tests.line}`,
    '',
    '<class_sources>',
    'Must know (each item is one thing a test can ask; Core teaches every one, in the class\'s own words):',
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

// ---------- The calls ----------
/** One request: Opus 5.5, adaptive thinking, structured output; no temperature, no forced tool, no prefilled answer. */
// (Kea 0.177, chunks.cjs: `model` and `effort` for the small teaching calls; `format: null` for an answer in plain text.)
const paramsFor = (messages, { system = P.SYSTEM, format = P.SCHEMA, maxTokens = ROOM.lesson, model = MODEL, effort = EFFORT } = {}) => ({
  model,
  max_tokens: maxTokens,
  system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
  messages,
  thinking: { type: 'adaptive' },
  output_config: { effort, ...(format ? { format: { type: 'json_schema', schema: format } } : {}) },
});
const firstMessage = (text) => ({ role: 'user', content: [{ type: 'text', text, cache_control: { type: 'ephemeral' } }] });
/** The class's shared lesson request, exactly as it is sent (the same bytes for every student of the class). */
const lessonRequest = (input, share = null) => ({ ...paramsFor([firstMessage(userMessage(input))]), ...(share ? { share } : {}) });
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
 * Opus 5.5 or says it can't), the person's own API key, or their own Claude plan. `share` goes only to Kea's own AI.
 * Resolves { json, model, usage, cached } or { error, code }. onText: the whole answer so far, each time more arrives.
 * `format: null` (Kea 0.177): the answer is plain text, resolved as { text, … } instead of { json, … }.
 */
async function ask(messages, { feature = FEATURE, conv, reason = null, share = null, system = P.SYSTEM, format = P.SCHEMA, maxTokens = ROOM.lesson, onText = () => {}, model: MODEL = LESSON_MODEL, effort: EFFORT = LESSON_EFFORT } = {}) {
  const route = deps.route();
  const started = Date.now();
  const tally = (usage, meta) => {
    try {
      deps.tally(feature, usage, { conv, effort: EFFORT, ...(reason ? { reason } : {}), ...meta });
    } catch {}
  };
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
  const params = { ...paramsFor(messages, { system, format, maxTokens, model: MODEL, effort: EFFORT }), ...(share && route === 'kea' ? { share } : {}) };
  const run = async (strict) => {
    const stream = client.beta.messages.stream(params, strict ? { headers: { 'x-kea-strict-model': '1' } } : undefined);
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
    let got;
    try {
      got = await run(route === 'kea');
    } catch (err) {
      // (This account may not run the lesson model: once more without insisting, and the account server picks the
      // model it allows. Nothing was written or counted by the refusal. Never for a shared lesson's request.)
      const e = route === 'kea' ? deps.explainKea(err) || {} : {};
      if (route !== 'kea' || share || !/model/i.test(String(e.code || ''))) throw err;
      got = await run(false);
    }
    const { msg, said, cached } = got;
    const usage = require('./backend.cjs').usageOfMessage(msg, MODEL);
    const model = (/^[a-z0-9][a-z0-9.-]{0,59}$/.test(said) ? said : '') || (typeof msg.model === 'string' && msg.model) || MODEL;
    // (Kea's own AI is counted by the account server itself; the person's own key is counted here.)
    if (route !== 'kea') tally(usage, { route: 'api', ms: Date.now() - started, stop: msg.stop_reason || 'success' });
    if (msg.stop_reason === 'max_tokens') return { error: 'That lesson was cut short. Try again.', code: 'cut', usage, model };
    if (msg.stop_reason === 'refusal') return { error: 'Kea’s AI declined to write this lesson.', code: 'refusal', usage, model };
    const said2 = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (!format) return said2.trim() ? { text: said2, model, usage, cached } : { error: NOT_WRITTEN, code: 'unreadable', usage, model };
    const json = jsonOf(said2);
    return json ? { json, model, usage, cached } : { error: NOT_WRITTEN, code: 'unreadable', usage, model };
  } catch (err) {
    if (route === 'kea') {
      const e = deps.explainKea(err) || {};
      return { error: e.error || NOT_WRITTEN, code: e.code || 'kea', ...(e.retryAt ? { retryAt: e.retryAt } : {}) };
    }
    return { error: String(err?.message || err).slice(0, 200), code: 'api' };
  }
}

// ---------- The revision: only the failing sections ----------
const SECTION_NAME = (s) => (s === 'intro' ? 'the opening (title and intro)' : s === 'whatsFor' ? '"What it\'s for"' : s === 'worked' ? 'Exam practice: the worked example' : s === 'turn' ? 'Exam practice: Your turn' : s === 'core' ? 'the ideas as a whole' : s.startsWith('idea:') ? `idea ${s.slice(5)}` : `Go deeper part ${s.slice(7)}`);
const sectionOf = (lesson, s) => {
  if (s === 'intro') return { title: lesson.title, intro: lesson.intro };
  if (s === 'whatsFor') return lesson.whatsFor;
  if (s === 'worked') return lesson.exam?.worked;
  if (s === 'turn') return lesson.exam?.turn;
  if (s === 'core') return null;
  if (s.startsWith('idea:')) return lesson.ideas?.[Number(s.slice(5)) - 1];
  return lesson.deeper?.[Number(s.slice(7)) - 1];
};
/**
 * What the one revision call is sent, after the lesson's own message: the rules, the lesson's outline, and each
 * failing section as it stands with its problems (at most 20 lines, BLOCK first). Returns { text, sections }.
 */
function reviseMessage(lesson, failures) {
  const lines = failures.slice(0, 20);
  const sections = [...new Set(lines.map((f) => f.section))];
  // ("The ideas as a whole" replaces every idea, so single ideas are not asked for beside it.)
  const whole = sections.includes('core');
  const asked = whole ? ['core', ...sections.filter((s) => s !== 'core' && !s.startsWith('idea:'))] : sections;
  const out = [P.REVISE_RULES, '', `The lesson as saved: "${one(lesson.title, 200)}". Its ideas:`];
  (lesson.ideas || []).forEach((x, i) => out.push(`${i + 1}. ${one(x?.heading, 200)} [${(x?.meta?.covers || []).join(', ')}]`));
  out.push(`Go deeper: ${(lesson.deeper || []).map((d, i) => `${i + 1}. ${one(d?.heading, 120)}`).join('; ') || 'none'}`, '');
  for (const s of asked) {
    out.push(`## ${SECTION_NAME(s)}`);
    const mine = lines.filter((f) => f.section === s || (whole && s === 'core' && f.section.startsWith('idea:')));
    out.push('Problems:', ...mine.map((f) => `- ${f.line}`));
    const now = s === 'core' ? { ideas: lesson.ideas, meta: lesson.meta } : sectionOf(lesson, s);
    out.push('As saved:', JSON.stringify(now ?? null), '');
  }
  return { text: out.join('\n').trim(), sections: asked };
}
const filled = (v) => (typeof v === 'string' ? !!v.trim() : !!v && typeof v === 'object');
/**
 * The lesson with the revision's replacements put in (a copy), for the sections that were asked for and no other:
 * anything else the reply holds is left out. Returns { lesson, replaced: [sections] }.
 */
function splice(lesson, reply, sections) {
  const next = JSON.parse(JSON.stringify(lesson));
  const replaced = [];
  const want = new Set(sections);
  if (want.has('core') && Array.isArray(reply?.ideas) && reply.ideas.length >= 3) {
    next.ideas = [...reply.ideas].sort((a, b) => (a?.n || 0) - (b?.n || 0)).map((x) => x?.idea).filter(filled);
    if (filled(reply.meta?.[0])) next.meta = reply.meta[0];
    replaced.push('core');
  } else
    for (const r of Array.isArray(reply?.ideas) ? reply.ideas : []) {
      const key = `idea:${r?.n}`;
      if (!want.has(key) || !filled(r?.idea) || !next.ideas?.[r.n - 1] || replaced.includes(key)) continue;
      next.ideas[r.n - 1] = r.idea;
      replaced.push(key);
    }
  if (want.has('intro') && filled(reply?.intro?.title) && filled(reply?.intro?.intro)) (next.title = reply.intro.title), (next.intro = reply.intro.intro), replaced.push('intro');
  if (want.has('whatsFor') && filled(reply?.whatsFor)) (next.whatsFor = reply.whatsFor), replaced.push('whatsFor');
  if (want.has('worked') && filled(reply?.worked?.[0])) (next.exam.worked = reply.worked[0]), replaced.push('worked');
  if (want.has('turn') && filled(reply?.turn?.[0])) (next.exam.turn = reply.turn[0]), replaced.push('turn');
  for (const r of Array.isArray(reply?.deeper) ? reply.deeper : []) {
    const key = `deeper:${r?.n}`;
    if (!want.has(key) || !filled(r?.text) || replaced.includes(key)) continue;
    // (A part asked for because Go deeper was one short may be a new last part.)
    const at = Math.min(Math.max(1, r.n), (next.deeper || []).length + 1) - 1;
    next.deeper = next.deeper || [];
    next.deeper[at] = { heading: String(r.heading || ''), text: r.text };
    replaced.push(key);
  }
  return { lesson: next, replaced };
}

/**
 * Write a concept's lesson: the call, Kea's own repairs, the checks, and one revision of the failing sections.
 * Resolves { lesson, model, cached, soft: [failure lines kept], revised: [sections], asks } or { error, code }.
 * onPart (Kea 0.176, lessonParts.cjs): the lesson is shown while it is written. Each part goes to onPart as soon as it
 * is whole and passes its own checks; a part that fails waits for the revision; the result then also carries
 * `seen: { lesson, drawn, shown }`, the lesson as this student saw it. What is asked, checked and kept is the same
 * with or without it.
 */
async function write(input, { share = null, onStage = () => {}, log = deps.log, reason = null, onPart = null } = {}) {
  const conv = `lesson-${slug(input.code)}-${slug(input.concept.id)}`;
  const first = firstMessage(userMessage(input));
  const ctx = { items: input.items, depth: input.depth, quote: input.tests.quote };
  const started = Date.now();
  const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const parts = onPart
    ? Parts.tracker(ctx, {
        onPart,
        drawing: async (idea, i) => (await deps.drawings(`\`\`\`draw\n${idea.draw}\n\`\`\``, `lesson-${slug(input.concept.id).slice(0, 24)}-${i}`))?.[0] || null,
      })
    : null;
  onStage('writing');
  const a = await ask([first], { conv, share, ...(reason ? { reason } : {}), ...(parts ? { onText: (whole) => parts.push(whole) } : {}) });
  const fullMs = Date.now() - started;
  if (a.error) return { error: a.error, code: a.code || null, ...(a.retryAt ? { retryAt: a.retryAt } : {}) };
  onStage('checking');
  let { lesson } = C.repair(a.json);
  let failures = C.check(lesson, ctx);
  // (The parts with nothing against them are shown now; the failing ones wait for the revision below.)
  if (parts) parts.settle(lesson, failures);
  let revised = [];
  let asks = 1;
  if (failures.length) {
    onStage('fixing');
    const rev = reviseMessage(lesson, failures);
    const rules = [...new Set(failures.map((f) => f.rule))].join(',');
    // (The lesson's own message again, so its instructions and sources are read from the cache; then only the failing
    // sections. Never with a share key: this call is this student's own.)
    const b = await ask([{ role: 'user', content: [...first.content, { type: 'text', text: rev.text }] }], { conv, reason: `${reason ? `${reason}:` : ''}revision:${rules}`.slice(0, 80), format: P.REVISE_SCHEMA, maxTokens: ROOM.revise });
    asks = 2;
    if (b.error) log(`Lesson ${input.code} ${input.concept.id}: the revision failed (${b.error}); the first answer is checked as it is.`);
    else {
      const s = splice(lesson, b.json, rev.sections);
      const fixed = C.repair(s.lesson).lesson;
      const after = C.check(fixed, ctx);
      const blocks = (list) => list.filter((f) => f.kind === 'BLOCK').length;
      // (The revision is kept only when it leaves the lesson no worse.)
      if (blocks(after) < blocks(failures) || (blocks(after) === blocks(failures) && after.length <= failures.length)) (lesson = fixed), (failures = after), (revised = s.replaced);
    }
  }
  const block = failures.filter((f) => f.kind === 'BLOCK');
  if (block.length) {
    for (const f of block) log(`Lesson ${input.code} ${input.concept.id} (${PROMPT_ID}, ${a.model}): not kept, ${f.line}`);
    return { error: NOT_WRITTEN, code: 'checks', failures: block.map((f) => f.line) };
  }
  for (const f of failures) log(`Lesson ${input.code} ${input.concept.id} (${PROMPT_ID}, ${a.model}): kept with ${f.line}`);
  const seen = parts ? await parts.finish(lesson) : null;
  // (How long the student waited: for the first idea, for the whole lesson, and for the revision when there was one.)
  const timing = { firstMs: parts?.firstMs ?? null, fullMs, doneMs: Date.now() - started };
  log(`Lesson ${input.code} ${input.concept.id}: ${timing.firstMs != null ? `first part after ${secs(timing.firstMs)}, ` : ''}full after ${secs(fullMs)}${asks === 2 ? `, revised after ${secs(timing.doneMs)}` : ''}${parts ? ` (${parts.held.length} part${parts.held.length === 1 ? '' : 's'} held for the revision)` : ''}.`);
  return { lesson, model: a.model, cached: !!a.cached, soft: failures.map((f) => f.line), revised, asks, timing, ...(seen?.early ? { seen } : {}) };
}

// ---------- "Your questions": the student's own misses ----------
const given = (q, a) => {
  if (a == null || a === '') return '';
  if (q.type === 'mc' && typeof a === 'number') return q.choices?.[a] != null ? String(q.choices[a]) : '';
  if (q.type === 'multi' && Array.isArray(a)) return a.map((i) => q.choices?.[i]).filter(Boolean).join('; ');
  if (q.type === 'tf') return a ? 'True' : 'False';
  if (q.type === 'match') return '';
  return String(a).slice(0, 300);
};
const correct = (q) => {
  if (q.type === 'mc') return String(q.choices?.[q.answer] ?? '');
  if (q.type === 'multi') return (q.answer || []).map((i) => q.choices?.[i]).filter(Boolean).join('; ');
  if (q.type === 'tf') return q.answer ? 'True' : 'False';
  if (q.type === 'num') return `${q.answer}${q.unit ? ` ${q.unit}` : ''}`;
  if (q.type === 'match') return (q.pairs || []).map(([l, r]) => `${l} → ${r}`).join('; ');
  return String(q.answer ?? '');
};
/**
 * The student's questions on this concept: the one the lesson was opened from (without its answer while it is still
 * unanswered), then the chapter's practice questions on this concept they last missed or have saved. At most four.
 */
function studentItems(map, concept, target = {}) {
  const out = [];
  const add = (q, extra) => {
    if (!q || typeof q.q !== 'string' || out.length >= BUDGET.yours || out.some((x) => x.k && x.k === extra.k)) return;
    out.push({ id: `q${out.length + 1}`, k: extra.k || '', q: one(q.q, 600), choices: (Array.isArray(q.choices) ? q.choices : []).map((c) => one(c, 200)).slice(0, 8), ...(extra.hidden ? { hidden: true } : { right: one(correct(q), 400), yours: one(extra.yours, 300) }) });
  };
  const q0 = target.question;
  if (q0 && (target.hide || target.right === false || target.dunno)) add(q0, { k: target.k || '', hidden: !!target.hide, yours: target.hide || target.dunno ? '' : given(q0, target.answer) });
  try {
    const S = deps.study();
    const h = S.history() || {};
    const starred = new Set(Object.keys((S.starred && S.starred()) || {}));
    // (A real class, Kea 0.173: the questions written for this concept, questions.cjs. Their concept is known.)
    const own = deps.conceptQuestions(target.code || map.code, target.ws).filter((q) => q.conceptId === concept.id);
    const bank = own.length ? own : target.courseId ? S.catalog('exam', target.courseId, [map.chapter]) || [] : [];
    for (const it of bank) {
      if (!it?.k || it.k === target.k) continue;
      if (!(h[it.k]?.lastRight === false || starred.has(it.k))) continue;
      if (!it.conceptId && conceptFor(map, it)?.id !== concept.id) continue;
      add(it, { k: it.k, yours: '' });
    }
  } catch {}
  return out;
}
/** The stems of the concept's own practice questions (questions.cjs) that are not among the student's `items`. */
function otherStems(code, concept, items, ws) {
  try {
    const mine = new Set(items.map((x) => x.k).filter(Boolean));
    return deps.conceptQuestions(code, ws, { all: true }).filter((q) => q.conceptId === concept.id && !mine.has(q.k)).map((q) => one(q.q, 400)).filter(Boolean).slice(0, 12);
  } catch {
    return [];
  }
}
function patchMessage(input, lesson, items, others = []) {
  const out = [`Class: ${one(input.code, 60)}`, `Concept: ${one(lesson.title || input.concept.name, 200)}`, '', 'The lesson\'s ideas:'];
  (lesson.ideas || []).forEach((x, i) => out.push(`${i + 1}. ${one(x.heading, 200)}`));
  out.push('', '<student_questions>');
  for (const it of items) {
    out.push(`[${it.id}] ${clean(it.q)}`);
    if (it.choices.length) out.push(...it.choices.map((c) => `   - ${clean(c)}`));
    if (it.hidden) out.push('   (not answered yet)');
    else out.push(`   Right answer: ${clean(it.right) || 'not saved'}`, ...(it.yours ? [`   The student answered: ${clean(it.yours)}`] : []));
  }
  out.push('</student_questions>');
  // (The concept's other practice questions, this student's own: cases the note may not work. Only in this request,
  // which is never shared; the class's shared lesson request stays the same bytes for every student.)
  if (others.length) out.push('', '<other_practice_questions>', ...others.map((s) => `- ${clean(s)}`), '</other_practice_questions>');
  return out.join('\n');
}
/** The patch request, exactly as sent: never a share key. */
const patchRequest = (input, lesson, items, others = []) => paramsFor([{ role: 'user', content: [{ type: 'text', text: patchMessage(input, lesson, items, others) }] }], { system: P.PATCH_SYSTEM, format: P.PATCH_SCHEMA, maxTokens: ROOM.patch });
const patchKey = (fingerprint, items) => sha256(JSON.stringify([fingerprint, items.map((x) => [x.k, x.q, !!x.hidden, x.yours || ''])])).slice(0, 24);
/** Write "Your questions": { items: [{ id, k, label, text, hidden }] } or { error }. */
async function writePatch(input, lesson, items, others = []) {
  const r = await ask(patchRequest(input, lesson, items, others).messages, { feature: PATCH_FEATURE, conv: `lesson-${slug(input.code)}-${slug(input.concept.id)}`, system: P.PATCH_SYSTEM, format: P.PATCH_SCHEMA, maxTokens: ROOM.patch });
  if (r.error) return { error: r.error };
  const byId = new Map((Array.isArray(r.json?.items) ? r.json.items : []).map((x) => [String(x?.id), x]));
  const out = [];
  for (const it of items) {
    const x = byId.get(it.id);
    const text = C._text.mend(String(x?.text || '')).trim();
    if (!text) continue;
    // (A note on a question not answered yet that still quotes one of its choices is left out: it could give it away.)
    if (it.hidden && it.choices.some((c) => T.words(c).length >= 2 && T.contains(text, c))) continue;
    out.push({ id: it.id, k: it.k, label: one(x.label, 120), text, ...(it.hidden ? { hidden: true } : {}) });
  }
  return { items: out, model: r.model };
}

// ---------- For the phone and the older lesson view: the lesson as one scrolling read ----------
function toMarkdown(lesson) {
  const out = [`## ${lesson.title}`, '', lesson.intro, ''];
  for (const x of lesson.ideas || []) out.push(`### ${x.heading}`, '', x.reading, '');
  out.push('### What it’s for', '', lesson.whatsFor, '');
  out.push('### Example: exam practice', '', lesson.exam?.worked?.question || '', '', lesson.exam?.worked?.solution || '', '');
  for (const d of lesson.deeper || []) out.push(`### Go deeper: ${d.heading}`, '', d.text, '');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** The ideas' first checks in the older lesson's shape ({ q, choices, answer, why }), at most five. */
const legacyChecks = (lesson) =>
  (lesson.ideas || [])
    .map((x) => x.check)
    .filter((c) => c && Array.isArray(c.choices) && Number.isInteger(c.answer))
    .slice(0, 5)
    .map((c) => ({ q: c.q, choices: c.choices.map(String), answer: c.answer, why: String(c.feedback?.[c.answer] || '') }));

// ---------- Opening a lesson ----------
const inflight = new Map();
/**
 * The lesson for what the student pressed "Teach me this" on.
 *   target: { code, chapter, conceptId? | outlineId? | (k?, question), courseId?, hide?, answer?, right?, dunno?, saved? }
 *   saved: true opens only what is already saved (never a call).
 * Resolves { concept, lesson, drawings, yours, held, model, at, cached } or { error, offline?, fallback? }.
 * fallback: this isn't a concept Kea can teach this way (no chapter, no map, no concept that fits the question).
 * onPart (Kea 0.176): while a new lesson is written, what can be shown of it so far, in the result's own shape plus
 * { writing: true, pending: [parts not there yet], more: further ideas may come }. A saved lesson never calls it.
 */
async function open(target = {}, onStage = () => {}, onPart = null) {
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
  // Kea 0.178: a lesson is sections in a chat (chunks.cjs). A lesson saved before (the small parts of 0.177, or a
  // whole lesson) opens there too, read as sections, never rewritten. Past this point only "nothing is saved and
  // nothing can be written" is left. (deps.whole: the whole-lesson writer below, for its own tests; the app never
  // sets it.)
  if (!deps.whole()) {
    const r = await require('./chunks.cjs').open({ ...target, code, chapter, question, courseId, ws }, map, concept, { online, onPart });
    if (r) return r;
    if (online && !target.saved) return { error: NOT_WRITTEN };
  }
  const key = `${ws}|${code}|${concept.id}|${target.hide ? 'h' : ''}|${target.k || ''}|${target.saved ? 's' : ''}`;
  const live = inflight.get(key);
  if (live) {
    // (The same lesson asked for again while it is written: this caller sees the parts too, from where they stand.)
    if (onPart && live.parts) live.parts.add(onPart), live.last && onPart(live.last);
    return live.p;
  }
  const entry = { parts: onPart ? new Set([onPart]) : null, last: null, p: null };
  const tell = entry.parts
    ? (snap) => {
        entry.last = snap;
        for (const f of entry.parts)
          try {
            f(snap);
          } catch {}
      }
    : null;
  entry.p = openNow({ ...target, code, chapter, question, courseId, ws }, map, concept, online, onStage, tell).finally(() => inflight.delete(key));
  inflight.set(key, entry);
  return entry.p;
}
async function openNow(target, map, concept, online, onStage, onPart = null) {
  const { code, ws } = target;
  const input = inputsFor(code, map, concept, { ws });
  const file = lessonFile(code, concept.id, ws);
  let saved = readSaved(code, concept.id, ws) || { version: VERSION };
  const fresh = saved.shared?.lesson && saved.shared.promptId === PROMPT_ID && saved.shared.fingerprint === input.fingerprint;
  let note = '';
  let seen = null; // (a lesson written just now and shown part by part: what this student saw of it)
  const about = { id: concept.id, name: concept.name, chapter: map.chapter, code, mustKnow: !!concept.mustKnow };
  const heldFor = (lesson) => (target.hide && target.question ? C.heldBack(lesson, target.question) : []);
  if (!fresh && !target.saved) {
    if (!online) {
      // (Offline: the lesson saved before still opens, even when the chapter's files have changed since.)
      if (!saved.shared?.lesson) return { error: OFFLINE, offline: true };
    } else {
      // The share key: a real class, on a Kea account server that keeps lessons, on Kea's own AI.
      let share = null;
      if (!input.made && deps.route() === 'kea' && /^[a-z0-9._:-]{1,160}$/.test(concept.id)) {
        const feats = await Promise.resolve(deps.features()).catch(() => []);
        const classKey = feats.includes('lessonStore') ? classKeyOf(classIdentity(code, ws)) : null;
        if (classKey) share = { classKey, conceptId: concept.id, promptId: PROMPT_ID, fingerprint: input.fingerprint };
      }
      // (target.ahead: written behind the daily check before anyone asked, ahead.cjs; counted with that reason.)
      const part = onPart && !target.ahead ? (p) => onPart({ concept: about, lesson: p.lesson, drawings: p.drawings, yours: [], held: heldFor(p.lesson), depth: input.depth, writing: true, pending: p.pending, more: p.more }) : null;
      const r = await write(input, { share, onStage, ...(target.ahead ? { reason: 'ahead' } : {}), ...(part ? { onPart: part } : {}) });
      if (r.error) {
        // (A lesson already saved for the concept is kept and shown; with none, the plain message.)
        if (!saved.shared?.lesson) return { error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}) };
        note = 'Kea couldn’t write the newer lesson just now, so this is the one saved before.';
      } else {
        const drawings = {};
        for (const [i, idea] of r.lesson.ideas.entries()) {
          if (!String(idea.draw || '').trim()) continue;
          // (Drawn already when the idea was shown early, from the same description.)
          const had = r.seen?.drawn.get(i);
          if (had && had.draw === idea.draw) {
            if (had.d) drawings[i] = had.d;
            continue;
          }
          const d = await Promise.resolve(deps.drawings(`\`\`\`draw\n${idea.draw}\n\`\`\``, `lesson-${slug(concept.id).slice(0, 24)}-${i}`)).catch(() => []);
          if (d?.[0]) drawings[i] = d[0];
        }
        saved = { version: VERSION, concept: { id: concept.id, name: concept.name, chapter: map.chapter, code }, shared: { promptId: PROMPT_ID, fingerprint: input.fingerprint, model: r.model, at: new Date().toISOString(), cached: r.cached, shared: !!share, lesson: r.lesson, drawings, soft: r.soft, revised: r.revised, asks: r.asks }, yours: null };
        lib.writeJson(file, saved);
        seen = r.seen || null;
        // (Its questions are looked at again: one whose case the lesson now works is written again, questions.cjs.)
        deps.lessonSaved(code, concept.id, target.ws);
      }
    }
  }
  if (!saved.shared?.lesson) return target.saved ? { error: '', none: true } : { error: NOT_WRITTEN };
  const lesson = saved.shared.lesson;

  // The student's own note, on top (never shared; written again only when their questions change).
  const items = studentItems(map, concept, target);
  let yours = null;
  if (items.length) {
    const k = patchKey(saved.shared.fingerprint, items);
    if (saved.yours?.key === k) yours = saved.yours;
    else if (online && !target.saved && !target.ahead && deps.settings().get('study.lesson.yours', true) !== false) {
      onStage('yours');
      const r = await writePatch(input, lesson, items, otherStems(target.code || map.code, concept, items, target.ws));
      if (!r.error && r.items.length) {
        yours = { key: k, at: new Date().toISOString(), model: r.model, items: r.items };
        saved = { ...saved, yours };
        lib.writeJson(file, saved);
      }
    }
  }
  // (From a question not answered yet: a note written when it was answered names its answer, so it isn't shown.)
  if (yours && target.hide) yours = { ...yours, items: yours.items.filter((x) => x.hidden || x.k !== target.k) };

  // On the phone and in the older lesson view: the same lesson as one scrolling read, kept with the question.
  if (target.k && !target.saved) {
    try {
      const S = deps.study();
      const id = `c-${sha256(`${concept.id}|${saved.shared.fingerprint}`).slice(0, 12)}`;
      if (!(S.lessons(target.k) || []).some((l) => l.id === id))
        S.saveLesson(target.k, { id, focus: '', model: saved.shared.model, via: 'kea', at: saved.shared.at, session: null, text: toMarkdown(lesson), checks: legacyChecks(lesson), followups: [], asked: { dunno: true, answer: null, right: false, hide: true }, concept: concept.id, feature: FEATURE });
    } catch {}
  }
  // (Shown part by part while it was written: the parts this student has in front of them stay as they were shown,
  // with their own drawings. The saved lesson, above, is the checked one, and opens next time.)
  const shownDrawings = { ...(saved.shared.drawings || {}) };
  if (seen)
    for (const i of seen.shown) {
      const had = seen.drawn.get(i);
      if (had?.d && had.draw === seen.lesson.ideas[i]?.draw) shownDrawings[i] = had.d;
      else delete shownDrawings[i];
    }
  const shownLesson = seen ? seen.lesson : lesson;
  return {
    concept: about,
    lesson: shownLesson,
    drawings: shownDrawings,
    yours: yours ? yours.items : [],
    held: heldFor(shownLesson),
    depth: input.depth,
    model: saved.shared.model,
    at: saved.shared.at,
    cached: !!saved.shared.cached,
    ...(note ? { note } : {}),
  };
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

module.exports = { VERSION, PROMPT_ID, MODEL, KIND, FEATURE, PATCH_FEATURE, OFFLINE, NOT_WRITTEN, open, savedFor, conceptFor, inputsFor, userMessage, lessonRequest, patchRequest, write, splice, reviseMessage, studentItems, toMarkdown, lessonFile, classKeyOf, wholeFresh, wholeLesson, asSections, classIdentity, ask, _test: { deps, ask, paramsFor, depthFor, testsFor, classIdentity, writePatch, patchKey, patchMessage, legacyChecks, excerpt } };
