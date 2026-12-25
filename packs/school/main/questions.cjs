// Practice questions written on demand (Kea 0.173): what a real class's Study asks.
//
// A question belongs to one must-know line of one concept of a chapter's concept map (conceptMaps.cjs). A concept's
// questions are written the first time the student studies it (prompt questions-2026-12-c, questionsPrompt.cjs: Opus
// 5.5, structured output, feature study:questions), one plain exam-level question per must-know line, in the class's
// own test format. Kea checks them in code (questionChecks.cjs), asks once for the failing ones again, and drops any
// that still fail: a dropped question is logged and never shown. They are saved per concept in the class's library:
//   data/library/<CODE>/questions/<concept id>.json
//     { version, concept: { id, name, chapter, code }, promptId, fingerprint, model, at, asks, tries,
//       questions: [{ id, conceptId, line, type, q, choices?, answer, accept?, tolerance?, unit?, calc?, working?,
//                     pairs?, spare? }], dropped: [{ line, rules, at }], missing: [line], counted: [{ at, id, wording }] }
// Kea 0.179 (the 2026-12-15 audit): what is written again is decided line by line, not for the whole concept.
//   - `lines` in the file: each must-know line's id with a short hash of its text, as it was when its question was
//     written. A line whose id and text are unchanged keeps its question, its spares, the wordings counted right and
//     the student's answers. A reworded line (same id, new text) gets a new question under the same id, so the
//     progress stays with it. A new line gets a question. A line the concept no longer covers has its question taken
//     out (the answers stay in the student's history).
//   - How the class tests, the class's saved test questions, the concept's name and gist and the quoted material
//     shape what is written next; a change in them rewrites nothing. (They used to be in one fingerprint for the
//     whole concept: the first quiz review of a class made every written question of the class out of date.)
//   - The file is read again just before it is saved, so a wording counted right or a spare saved while the AI was
//     writing is not lost.
// One computer writes (the one that checks the class site); the student's other computers read the copies it shares
// and ask it for what is missing (devices.cjs).
//
// The slim shape has no explanation, wrong or steps blocks: the lesson teaches (lesson.cjs). `working` is on number
// questions only, to ground the lesson in arithmetic Kea computed. `tolerance` is relative (0.02: within 2%).
//
// On demand: opening a chapter's study writes its first concepts' questions (open); the next concept's are written
// while the student works (next). "Count it as right" adds the student's wording to a question's accept list and
// keeps a record of it (countRight).
//
// No repeat questions (the owner, 2026-12-24; research/ai-reviews/school-reading-and-variants-review-2026-12-24.md).
// A line's first question is the one written above. Once the student has answered on a line, the line keeps a reserve
// of new versions of it, its variants: one not yet seen for practice and one not yet seen for tests, topped up in the
// background each time one is answered (reserve; and for chapters with a test coming, ahead.cjs), up to
// `scholar.variantsPerLine` questions a line (8), after which the one answered longest ago comes back.
//   - A variant is saved beside the line's question as { …, spare: true, v: its number (1 to 7), use: 'practice' |
//     'test', how: how it differs, by: 'ai' | 'code' }. Its id is its place (idFor: concept, line, number), as a
//     spare's always was, so an older Kea reads it as a spare.
//   - Written by the AI in one call for everything a concept needs (produce with spare.variants: the VARIANT_RULES
//     block of questionsPrompt.cjs, feature study:question-spare), or made by code (variants.cjs: a calculation with
//     new numbers always; a matching question's sides swapped or some of its pairs when no AI can write). Kea's
//     included AI writes none: it does nothing behind the screen.
//   - Which one is asked is decided here, never in the window (variants.cjs pick): forClass gives one question a
//     line, so a round, a Practice test and the phone feed each hold one question a line. A variant kept for tests is
//     never asked in practice.
//   - A repeat, between the questions of one line, is nearly the same stem with the same right answer
//     (questionChecks.cjs repeats). The other side of a question, or the same calculation with new numbers, is a new
//     version. Against the lesson's cases and the class's real test questions the strict test (mirrors) stays.
//   - An answered variant is never deleted: a past test's review opens it again, and what was earned on it counts. A
//     line reworded, or dropped from the concept, loses its unanswered variants; its answered ones stay, `retired`
//     (never asked again). A variant not yet seen that a lesson's own check question turns out to match is taken out.
//
// A class the student made studies the same way (Kea 0.174, madeStudy.cjs): its concepts come from the class outline
// (conceptMaps.cjs fromOutline), and each concept's must-know lines are its question kinds (define, apply…: its first
// two, always two, so the two questions of the "What do you already know?" probe cover the whole concept). Its questions are written from the outline's
// concept, its teaching note and the chapter's objectives: there is no class material. The old question banks stay
// on disk in the profile's study folder, unread by a real class's study; the hidden setting study.legacyBanks (off)
// shows them again. Study is online only: offline nothing is written and OFFLINE is the whole message.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');
const { strip } = require('./fence.cjs');
const { OPUS } = require('../../../electron/core/packs/api.cjs').usage;
const QC = require('./questionChecks.cjs');
const V = require('./variants.cjs');
const P = require('./questionsPrompt.cjs');
const AI = require('../../../electron/core/packs/api.cjs').aiCall;
const PJ = require('../../../electron/core/packs/api.cjs').partialJson;
const T = require('./lessonChecks.cjs')._text;

const VERSION = 1;
const PROMPT_ID = P.PROMPT_ID;
const MODEL = OPUS;
const KIND = 'questions'; // x-kea-kind
const FEATURE = 'study:questions';
const SPARE_FEATURE = 'study:question-spare';
const EFFORT = 'medium';
const ROOM = { write: 12000, revise: 8000, variant: (n) => Math.min(12000, 3000 + 1500 * n) };
const FIRST = 2; // concepts written before the first question shows
const MAX_VARIANT = V.MAX_V; // a line's variants are numbered 1 to this
const OFFLINE = 'Studying needs internet: Kea teaches with Claude';
const WAIT = 'Writing questions from your class…';
const NOT_WRITTEN = 'Kea couldn’t write questions for this just now. Try again.';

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
  keaClient: (kind, tags) => require('../../../electron/core/packs/api.cjs').claudeRoute.keaClient(kind, tags),
  explainKea: (err) => require('../../../electron/core/packs/api.cjs').claudeRoute.explainKea(err),
  ownKey: () => require('../../../electron/core/packs/api.cjs').claudeRoute.claudeKey(),
  keyClient: (key) => new (require('@anthropic-ai/sdk'))({ apiKey: key, maxRetries: 2 }),
  /** One turn on the person's own Claude plan (Claude Code, no tools): { text, usage } or { error }. */
  planTurn: (id, system, message) => require('./teach.cjs')._turn(id, message, null, () => {}, { system, model: MODEL, effort: EFFORT, checks: 0 }),
  maps: () => require('./conceptMaps.cjs'),
  lesson: () => require('./lesson.cjs'),
  study: () => require('./study.cjs'),
  testQuestions: (code, ws) => require('./testQuestions.cjs').read(code, ws).questions || [],
  /** Whether this class code is a class the student made (Make your own class). */
  made: (code) => {
    try {
      return !!require('./madeStudy.cjs').outlineFor(code);
    } catch {
      return false;
    }
  },
  /** A made class's own AI for its questions ({ brain, name, client() }), or null: the usual route (madeStudy.cjs aiFor). */
  classAi: (code) => {
    try {
      return require('./madeStudy.cjs').aiFor(code);
    } catch {
      return null;
    }
  },
  tally: (feature, usage, meta) => {
    const U = require('../../../electron/core/packs/api.cjs').usageTally;
    if (usage?.byModel) U.record(feature, usage.byModel);
    for (const row of require('../../../electron/core/packs/api.cjs').usage.callRows(usage, { kind: 'study', feature, ...meta })) U.addCall(row);
  },
  /**
   * Whether every computer this profile is used on counts answers on variants numbered past 3 in a class the student
   * made (devices.cjs variantRange: a Kea from before variants lists only 0 to 3 there, madeStudy.cjs overlay).
   */
  wideIds: () => {
    try {
      return require('./devices.cjs').variantRange() !== false;
    } catch {
      return true;
    }
  },
  /** Whether another of the student's computers checks the class site and writes the questions (devices.cjs). */
  follower: () => {
    try {
      return require('./devices.cjs').follower();
    } catch {
      return false;
    }
  },
  /** Ask that computer for something ({ task, req }): { relayed: its name, online } or null when it can't be asked. */
  askPrimary: (req) => {
    try {
      return require('./devices.cjs').relay(req);
    } catch {
      return null;
    }
  },
  log: (line) => console.log(line),
};

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const clean = (s) => ['class_sources', 'already_used'].reduce((t, tag) => strip(tag, t), String(s ?? ''));
const str = (v) => (typeof v === 'string' ? v : '');

// ---------- Which classes study this way ----------
/** Every class studies its concept questions (a made class since 0.174); study.legacyBanks keeps a real class's old banks. */
function active(code) {
  if (!validCode(code)) return false;
  if (deps.made(code)) return true;
  return deps.settings().get('study.legacyBanks', false) !== true;
}

// ---------- Where questions are kept ----------
const questionsDir = (code, ws = deps.workspace()) => path.join(lib.libraryDir(code, ws), 'questions');
const fileName = (id) => `${String(id).replace(/[^a-z0-9._-]/gi, '-').slice(0, 120) || 'concept'}.json`;
const questionFile = (code, conceptId, ws) => path.join(questionsDir(code, ws), fileName(conceptId));
const readSaved = (code, conceptId, ws) => {
  const s = validCode(code) ? lib.readJson(questionFile(code, conceptId, ws), null) : null;
  return s && Array.isArray(s.questions) ? s : null;
};
const usable = (saved) => !!saved && saved.promptId === PROMPT_ID;

// ---------- What goes into a concept's questions ----------
/** The stems the concept's lesson already works or asks (its worked example, Your turn and checks), when it is saved. */
function lessonStems(code, conceptId, ws) {
  try {
    const L = deps.lesson();
    const lesson = lib.readJson(L.lessonFile(code, conceptId, ws), null)?.shared?.lesson;
    if (!lesson) return [];
    return [lesson.exam?.worked?.question, lesson.exam?.turn?.question, lesson.exam?.turn?.check?.q, ...(lesson.ideas || []).flatMap((x) => [x?.check?.q, x?.retry?.q])].map((s) => one(s, 400)).filter(Boolean);
  } catch {
    return [];
  }
}
/**
 * Everything a concept's questions are written from, and its fingerprint (the lesson's own inputs, lesson.cjs
 * inputsFor: must-know lines, sources, test format; plus the class's saved test questions on this chapter).
 *   { code, chapter, label, concept, made, tests: { line, quote }, items: [{ id: 'M1', line: 'm4', text, from }],
 *     context, sources, note, examples, testStems, fingerprint }
 * The lesson's own cases are not part of the fingerprint: a lesson written later doesn't write the questions again.
 */
function inputsFor(code, map, concept, { ws = deps.workspace() } = {}) {
  const base = deps.lesson().inputsFor(code, map, concept, { ws });
  const known = new Set((map.lines || []).map((l) => l.id));
  const lineIds = (map.covers?.[concept.id] || []).filter((id) => known.has(id));
  const items = base.made ? madeItems(concept) : base.items.map((m, i) => ({ ...m, line: lineIds[i] || m.id }));
  const objectives = base.made ? base.objectives || [] : [];
  const testStems = base.made
    ? []
    : deps
        .testQuestions(code, ws)
        .filter((q) => q && q.prompt && (q.chapters || []).includes(map.chapter))
        .slice(0, 20)
        .map((q) => one(q.prompt, 300));
  // Each line's mark: what its question was written from, and nothing that changes without the line changing. A real
  // class: the line's own text. A class the student made: also what the outline says of the concept (its lines are
  // only question kinds; the outline is by code, so it is stable).
  const about = base.made ? [concept.name, concept.gist || '', base.note || '', base.examples || [], objectives] : null;
  const marks = Object.fromEntries(items.map((m) => [m.line, sha256(JSON.stringify(about ? [m.line, m.text, about] : [m.line, m.text])).slice(0, 16)]));
  // (The concept's fingerprint, kept in the file for the record: its id and its lines. Not the test format, the
  // saved test questions, the name, the gist or the quoted material: H4.)
  const fingerprint = sha256(JSON.stringify([VERSION, PROMPT_ID, map.chapter, concept.id, Object.entries(marks)]));
  return { objectives, code, chapter: base.chapter, label: base.label, concept: base.concept, made: base.made, tests: base.tests, items, context: base.context, sources: base.sources || [], note: base.note || '', examples: base.examples || [], testStems, marks, fingerprint };
}
/**
 * The lines a saved file has questions for (or tried to), each with its mark: { line: mark }. A file saved before
 * Kea 0.179 has none: its lines are taken as they are now, once (its questions were written for these line ids), so
 * updating Kea rewrites nothing.
 */
function marksOf(saved, input) {
  if (saved?.lines && typeof saved.lines === 'object' && !Array.isArray(saved.lines)) return saved.lines;
  const known = new Set([...(saved?.questions || []).map((q) => q.line), ...(saved?.missing || []), ...(saved?.dropped || []).map((d) => d.line)]);
  return Object.fromEntries(Object.entries(input.marks).filter(([line]) => known.has(line)));
}
/** The lines of the concept whose question has to be written: new ones, and ones whose text changed. */
const staleItems = (saved, input) => {
  const have = usable(saved) ? marksOf(saved, input) : {};
  return input.items.filter((m) => have[m.line] !== input.marks[m.line]);
};
/** What each question kind of a made class's concept asks for (mastery.cjs TYPE_LABELS names the rest). */
const KIND_ASKS = {
  define: 'say what it is, in the words a test would use',
  explain: 'explain how or why it works',
  apply: 'apply it to a new case',
  compute: 'work a number out with it',
  solve: 'solve a problem with it',
  identify: 'identify it in a case',
  recognize: 'recognize it in a case',
  spot: 'spot it in an example',
  predict: 'predict what happens',
  compare: 'tell it apart from what it is confused with',
  classify: 'sort a case into the right kind',
  interpret: 'interpret what a result or sign means',
  'next-step': 'choose the next step',
  case: 'reason through a short case',
  cause: 'name what causes it or what it causes',
  significance: 'say why it matters',
  sequence: 'put its steps in order',
};
/**
 * The must-know lines of a made class's concept: its first two question kinds, always exactly two, so the two right
 * answers of the "What do you already know?" probe cover every line of the concept.
 */
function madeLines(concept) {
  const kinds = [...new Set((Array.isArray(concept?.types) ? concept.types : []).map((t) => slug(t).slice(0, 24)).filter(Boolean))].slice(0, 2);
  for (const extra of ['apply', 'explain']) if (kinds.length < 2 && !kinds.includes(extra)) kinds.push(extra);
  return kinds;
}
function madeItems(concept) {
  let label = (t) => t;
  try {
    label = require('./mastery.cjs').typeLabel;
  } catch {}
  return madeLines(concept).map((t, i) => ({ id: `M${i + 1}`, line: t, text: one(`${concept.name}: ${KIND_ASKS[t] || String(label(t)).toLowerCase()}`, 300), from: 'the class outline' }));
}
/** The cases a concept's questions may not repeat or mirror: its lesson's, then the class's saved test questions. */
const usedFor = (input, ws) => [...lessonStems(input.code, input.concept.id, ws), ...input.testStems];

/** The one message a concept's questions are written from. The class's own text is fenced. */
function userMessage(input, used = []) {
  const attr = (s) => one(s, 160).replace(/[<>]/g, '');
  const n = input.items.length;
  const out = [
    `Class: ${attr(input.code)} (${input.made ? 'a class the student made' : 'real class'})`,
    `Chapter: ${attr(input.label)}${input.concept.subchapter ? ` · Section: ${attr(input.concept.subchapter)}` : ''}`,
    `Concept: ${input.concept.id}: ${attr(input.concept.name)}`,
    `How this class tests: ${input.tests.line}`,
    `Write: ${n} question${n === 1 ? '' : 's'}, one for each [M…] line`,
    '',
    '<class_sources>',
    'Must know (from the class concept map; each line is one thing a test can ask; the only things to test):',
    ...input.items.map((m) => `[${m.id}] ${clean(m.text)}${m.from ? ` (${attr(m.from)})` : ''}`),
    '',
    'What the concept map says this concept is:',
    clean(input.concept.gist) || 'none saved',
    '',
    'Context (other concepts of this chapter; don\'t test):',
    ...(input.context.length ? input.context.map((c, i) => `[X${i + 1}] ${clean(c.name)}${c.gist ? `: ${clean(c.gist)}` : ''}`) : ['none saved']),
    '',
  ];
  if ((input.objectives || []).length) out.push('The chapter\'s objectives:', ...input.objectives.map((o) => `- ${clean(o)}`), '');
  if (input.examples.length) out.push('Examples the class material uses for this concept:', ...input.examples.map((e) => `- ${clean(e)}`), '');
  out.push('Class material (quoted; copy its style, numbers and level):');
  if (input.note) out.push(`The class's own teaching note: ${clean(input.note)}`);
  for (const s of input.sources) out.push(`--- ${attr(s.title)}${s.kind ? ` (${attr(s.kind)})` : ''} ---`, clean(s.text));
  if (!input.note && !input.sources.length) out.push('none saved');
  out.push('</class_sources>', '', 'Already used (the lesson\'s own cases and this class\'s saved test questions; write different ones, never their mirror):', '<already_used>');
  out.push(...(used.length ? used.map((s) => `- ${clean(one(s, 400))}`) : ['none']));
  out.push('</already_used>');
  return out.join('\n');
}
const sourcesText = (input) => [input.note, ...input.sources.map((s) => s.text), ...input.examples].join('\n');

// ---------- The calls ----------
/** One request: Opus 5.5, adaptive thinking, structured output; no temperature, no forced tool, no prefilled answer. */
const paramsFor = (messages, { format = P.SCHEMA, maxTokens = ROOM.write } = {}) => ({
  model: MODEL,
  max_tokens: maxTokens,
  system: [{ type: 'text', text: P.SYSTEM, cache_control: { type: 'ephemeral' } }],
  messages,
  thinking: { type: 'adaptive' },
  output_config: { effort: EFFORT, format: { type: 'json_schema', schema: format } },
});
const firstMessage = (text) => ({ role: 'user', content: [{ type: 'text', text, cache_control: { type: 'ephemeral' } }] });
/** A concept's question request, exactly as it is sent. */
const questionRequest = (input, used = []) => paramsFor([firstMessage(userMessage(input, used))]);
/** The block that asks for a concept's new versions (questionsPrompt.cjs VARIANT_RULES), the class's own words fenced out of it. */
const variantText = (wants) => P.VARIANT_RULES(wants.map((w) => ({ id: w.id, mid: w.mid, base: w.base, stems: w.peers.filter((x) => x !== w.base).map((x) => clean(one(x.q, 400))) })));
/** A variant request, exactly as it is sent: the concept's own message again (read from the cache), then what is wanted. */
const variantRequest = (input, used, wants) => paramsFor([{ role: 'user', content: [...firstMessage(userMessage(input, used)).content, { type: 'text', text: variantText(wants) }] }], { format: P.VARIANT_SCHEMA, maxTokens: ROOM.variant(wants.length) });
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
 * One call on whichever AI this Kea runs on: Kea's own (the Kea account's relay, kind questions, strict model: it runs
 * Opus 5.5 or says it can't), the person's own API key, or their own Claude plan.
 * Resolves { json, model, usage } or { error, code }.
 */
async function ask(messages, { feature = FEATURE, conv, reason = null, format = P.SCHEMA, maxTokens = ROOM.write, code = '', onText = null } = {}) {
  // (onText: the answer's text so far, as it streams. The plan route answers in one piece, so it never calls it.)
  const hear = (stream) => {
    if (!onText || typeof stream?.on !== 'function') return stream;
    let said = '';
    try {
      stream.on('text', (delta) => {
        said += String(delta || '');
        try {
          onText(said);
        } catch {}
      });
    } catch {}
    return stream;
  };
  const route = deps.route();
  const started = Date.now();
  const tally = (usage, meta) => {
    try {
      deps.tally(feature, usage, { conv, effort: EFFORT, ...(reason ? { reason } : {}), ...meta });
    } catch {}
  };
  // A class the student made on their own AI (one of their connections): its questions are written there, as they
  // were before 0.174, and counted under the same feature name. Any other class takes the usual route below.
  const own = code ? deps.classAi(code) : null;
  if (own) {
    const c = own.client();
    if (!c || c.error) return { error: c?.error || NOT_WRITTEN, code: 'own' };
    // (No JSON schema on an own connection: the reply's shape is asked for in words, as on the Claude plan.)
    const last = messages[messages.length - 1];
    const noted = [...messages.slice(0, -1), { ...last, content: typeof last.content === 'string' ? `${last.content}${P.PLAN_NOTE}` : [...last.content, { type: 'text', text: P.PLAN_NOTE.trim() }] }];
    try {
      const msg = await hear(c.client.messages.stream({ system: P.SYSTEM, messages: noted, max_tokens: maxTokens })).finalMessage();
      const usage = require('../../../electron/core/packs/api.cjs').backend.usageOfMessage(msg, own.name);
      tally(usage, { route: 'own', ms: Date.now() - started, stop: msg.stop_reason || 'success' });
      if (msg.stop_reason === 'max_tokens' || msg.stop_reason === 'refusal') return { error: NOT_WRITTEN, code: msg.stop_reason === 'refusal' ? 'refusal' : 'cut', usage, model: own.name };
      const json = jsonOf((msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
      return json ? { json, model: own.name, usage } : { error: NOT_WRITTEN, code: 'unreadable', usage, model: own.name };
    } catch (err) {
      return { error: String(err?.message || err).slice(0, 200), code: 'own' };
    }
  }
  // Another AI of the person's own for everything (Settings → AI): the same message, the JSON asked for in words with
  // its schema, read leniently and asked for once more when it can't be read. Kea's own checks (questionChecks.cjs)
  // hold these questions to the same rules as Claude's.
  if (route === 'own') {
    const O = deps.own();
    const r = await O.ask({ system: P.SYSTEM, messages, maxTokens, effort: EFFORT, json: true, schema: format, note: P.PLAN_NOTE, onText });
    O.tally(feature, feature, r.usage, { conv, effort: EFFORT, ms: Date.now() - started, stop: r.stopped ? 'stopped' : r.error ? `error:${r.code || 'own'}` : r.stop || 'success' });
    if (r.error) return { error: r.code === 'unreadable' || r.code === 'cut' ? NOT_WRITTEN : r.error, code: r.code || 'own', usage: r.usage || null };
    return { json: r.json, model: r.model, usage: r.usage };
  }
  if (route === 'plan') {
    const said = messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text).join('\n\n'))).join('\n\n');
    const r = await deps.planTurn(conv, P.SYSTEM, `${said}${P.PLAN_NOTE}`);
    tally(r?.usage, { route: 'plan', ms: r?.ms ?? Date.now() - started, stop: r?.error ? 'error' : 'success' });
    if (!r || r.error || r.stopped) return { error: r?.error || NOT_WRITTEN, code: 'plan' };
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
  const params = paramsFor(messages, { format, maxTokens });
  const job = feature === SPARE_FEATURE ? 'question-spare' : 'questions';
  const run = async (model, headers) => {
    const stream = hear(client.beta.messages.stream({ ...params, model }, route === 'kea' ? { headers } : undefined));
    const msg = await stream.finalMessage();
    let said = '';
    try {
      said = String(stream.response?.headers?.get?.('x-kea-model') || '').trim();
    } catch {}
    return { msg, said };
  };
  try {
    // (Kea 0.179, aiCall.cjs. This account may not run the question model: Kea used to ask once more without
    // insisting and took whatever model the account server picked. Now it asks again only on a model that passed a
    // blind test for questions; with none, the plain "unavailable". Nothing was written or counted by the refusal.)
    const { msg, said } = await AI.strictCall(job, MODEL, run);
    const usage = require('../../../electron/core/packs/api.cjs').backend.usageOfMessage(msg, MODEL);
    const model = AI.ranOn(job, said, typeof msg.model === 'string' ? msg.model : '');
    if (!model) {
      deps.log(`Questions: the answer came from a model Kea has not tested for questions (${said || msg.model}); it is not used.`);
      return { error: AI.UNAVAILABLE, code: 'model_unavailable', usage };
    }
    // (Kea's own AI is counted by the account server itself; the person's own key is counted here.)
    if (route !== 'kea') tally(usage, { route: 'api', ms: Date.now() - started, stop: msg.stop_reason || 'success' });
    if (msg.stop_reason === 'max_tokens' || msg.stop_reason === 'refusal') return { error: NOT_WRITTEN, code: msg.stop_reason === 'refusal' ? 'refusal' : 'cut', usage, model };
    const json = jsonOf((msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
    return json ? { json, model, usage } : { error: NOT_WRITTEN, code: 'unreadable', usage, model };
  } catch (err) {
    if (err?.unavailable) return { error: AI.UNAVAILABLE, code: 'model_unavailable' };
    if (route === 'kea') {
      const e = deps.explainKea(err) || {};
      return { error: e.error || NOT_WRITTEN, code: e.code || 'kea', ...(e.retryAt ? { retryAt: e.retryAt } : {}) };
    }
    return { error: String(err?.message || err).slice(0, 200), code: 'api' };
  }
}

// ---------- From the model's answer to the slim shape ----------
const texts = (v, max = 12) => (Array.isArray(v) ? v.map((s) => str(s).trim()).filter(Boolean).slice(0, max) : []);
/** One question as the model wrote it (every field present) in the slim shape Kea keeps; `line` is the map's line id. */
function toSlim(r, items) {
  const mid = str(r?.line).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const item = items.find((x) => x.id === mid);
  const type = str(r?.type);
  const q = { line: item ? item.line : '', type, q: str(r?.q).trim() };
  if (type === 'mc') Object.assign(q, { choices: texts(r.choices), answer: r.answer });
  else if (type === 'multi') Object.assign(q, { choices: texts(r.choices), answer: Array.isArray(r.answers) ? [...new Set(r.answers)].sort((a, b) => a - b) : [] });
  else if (type === 'match') q.pairs = (Array.isArray(r.pairs) ? r.pairs : []).map((p) => [str(p?.left).trim(), str(p?.right).trim()]);
  else if (type === 'tf') q.answer = r.answer === 1 || r.answer === true ? true : r.answer === 0 || r.answer === false ? false : null;
  else if (type === 'blank') {
    q.answer = str(r.text).trim();
    const accept = texts(r.accept).filter((s) => same(s) !== same(q.answer));
    if (accept.length) q.accept = accept;
  } else if (type === 'num') {
    Object.assign(q, { answer: r.value, tolerance: typeof r.tolerance === 'number' ? r.tolerance : 0.02, unit: str(r.unit).trim(), calc: str(r.calc).trim(), working: texts(r.working, 5) });
    const accept = texts(r.accept);
    if (accept.length) q.accept = accept;
  }
  return q;
}
const same = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
/**
 * The question with its id and concept id. The id is the question's place, not its wording: its concept, its must-know
 * line, and 0 for the line's question or 1, 2… for its spares. A line's question written again (the class's material
 * changed) is still that line's question: its answer history and the wordings counted right stay with it.
 */
const idFor = (conceptId, line, variant = 0) => `q${sha256(`${conceptId}|${line}|${variant}`).slice(0, 15)}`;
function finish(q, conceptId, variant = 0) {
  return { id: idFor(conceptId, q.line, variant), conceptId, ...q };
}
/**
 * Written again: what the student built up stays. Each "Count it as right" record is kept, and its wording goes back
 * on that question's accept list when the new question has the answer the wording was counted against (a wording
 * counted right for another answer would mark a wrong answer right).
 */
function carry(saved, questions) {
  const counted = Array.isArray(saved?.counted) ? saved.counted.filter((c) => c && c.id && c.wording) : [];
  for (const q of questions) {
    if (!['blank', 'num'].includes(q.type)) continue;
    const accept = Array.isArray(q.accept) ? [...q.accept] : [];
    // (A wording counted right on one question of a line is right on every question of that line with the same answer.)
    for (const c of counted) if ((c.id === q.id || (c.line && c.line === q.line)) && same(c.answer) === same(q.answer) && ![q.answer, ...accept].some((k) => same(k) === same(c.wording))) accept.push(c.wording);
    if (accept.length) q.accept = accept;
  }
  return counted;
}

// ---------- When each question was last answered ----------
/**
 * { seen: { [id]: when it was last answered }, quiz: { [id]: when it was last answered in a quiz } }, from every saved
 * answer (a relearn answer too: it was on screen). `extra`: questions answered a moment ago that may not be saved yet,
 * oldest first. The numbers only order answers: later is larger.
 */
function seenMap(extra = []) {
  const seen = {};
  const quiz = {};
  let S = null;
  try {
    S = deps.study();
  } catch {}
  let all = null;
  try {
    if (typeof S?.attempts === 'function') all = S.attempts();
  } catch {}
  if (all && typeof all === 'object') {
    for (const list of Object.values(all))
      for (const a of Array.isArray(list) ? list : []) {
        const t = Date.parse(a?.at || '') || 1;
        const isQuiz = /^quiz-/.test(String(a?.sid || ''));
        (Array.isArray(a?.items) ? a.items : []).forEach((it, i) => {
          if (!Array.isArray(it) || typeof it[0] !== 'string' || it[1] == null) return;
          // (Within one save the order given is the order answered.)
          const at = t + i / 1000;
          if (at >= (seen[it[0]] || 0)) seen[it[0]] = at;
          if (isQuiz && at >= (quiz[it[0]] || 0)) quiz[it[0]] = at;
        });
      }
  } else {
    let h = {};
    try {
      h = S?.history?.() || {};
    } catch {}
    for (const [k, x] of Object.entries(h)) if (x && x.seen) seen[k] = Date.parse(x.last || '') || 1;
  }
  const now = Date.now();
  (Array.isArray(extra) ? extra : []).forEach((k, i) => {
    if (typeof k === 'string' && k) seen[k] = now + i;
  });
  return { seen, quiz };
}

// ---------- Writing: the call, the checks, one revision of only the failing questions ----------
/**
 * Write the questions for `items` (the concept's must-know lines), or, with `spare: { variants }`, new versions of
 * questions the concept already has (produceVariants).
 * Resolves { questions, dropped: [{ line, rules }], soft: [{ line, rules }], missing: [line], model, asks } or
 * { error, code }. After the one revision a question failing a hard rule is dropped; one failing only soft rules is
 * kept (its line is never left without a question for a soft rule) and the failure is logged.
 */
async function produce(input, { items = input.items, used = [], spare = null, log = deps.log, reason = null, onQuestion = null } = {}) {
  if (spare) return produceVariants(input, spare.variants || [], { used, log, reason });
  // (The label the Kea account keeps with the call: a code for this class and idea, never their names. aiCall.cjs.)
  const conv = AI.conv('questions', [input.code, input.concept.id]);
  const feature = FEATURE;
  const first = firstMessage(userMessage(input, used));
  // (The lines still missing: the concept's own message again, read from the cache, then which lines.)
  const some = items.length < input.items.length;
  const content = some ? [...first.content, { type: 'text', text: P.ONLY_RULES(items.map((m) => m.id)) }] : first.content;
  const lines = items.map((m) => m.line);
  const ctx = { lines, quote: input.tests.quote, used, sources: sourcesText(input) };
  // Written on demand (onQuestion): each question is handed over the moment it is complete in the answer and passes
  // every check a question can pass alone, so the first one shows while the rest are still being written. A question
  // already shown is never changed afterwards: the revision and the drops below only touch the others.
  const shown = new Map(); // line → the question as it was handed over
  const early = [];
  const reader = onQuestion ? PJ.reader('questions') : null;
  const seen = [];
  const onText = reader
    ? (text) => {
        for (const raw of reader.push(text)) {
          const q = toSlim(raw, items);
          const before = seen.map((x) => x.q);
          const first = q.line && !seen.some((x) => x.line === q.line);
          seen.push(q);
          if (!first || shown.has(q.line) || QC.check([q], { ...ctx, used: [...ctx.used, ...before] }).length) continue;
          const done = finish(q, input.concept.id, 0);
          shown.set(q.line, q);
          early.push(done);
          try {
            onQuestion(done);
          } catch {}
        }
      }
    : null;
  const a = await ask([{ role: 'user', content }], { feature, conv, code: input.code, ...(reason ? { reason } : {}), maxTokens: ROOM.write, onText });
  if (a.error) return { error: a.error, code: a.code || null, ...(a.retryAt ? { retryAt: a.retryAt } : {}), ...(early.length ? { early } : {}) };
  // (One question a line: a second one on a line, or more than were asked for, is left out by Kea itself.)
  // (So is a question on a line of the concept that wasn't asked for this time.)
  const taken = new Set();
  let raws = (Array.isArray(a.json?.questions) ? a.json.questions : []).filter((r) => {
    const l = toSlim(r, items).line;
    if (!l && toSlim(r, input.items).line) return false;
    if (l && taken.has(l)) return false;
    return !!taken.add(l || Symbol('none'));
  });
  let list = raws.map((r) => toSlim(r, items));
  // (A question already shown stays exactly as it was shown, and nothing found now is held against it.)
  list = list.map((q) => shown.get(q.line) || q);
  const isShown = (n) => !!list[n - 1] && shown.get(list[n - 1].line) === list[n - 1];
  const checkAll = () => {
    const out = QC.check(list, ctx).filter((f) => !isShown(f.n));
    // (A question too close to one shown after it in the list: it is the one written again, never the shown one.)
    list.forEach((q, i) => {
      if (isShown(i + 1) || out.some((f) => f.n === i + 1 && f.rule === 'Q11')) return;
      const later = list.slice(i + 1).filter((x, j) => isShown(i + 2 + j)).map((x) => x.q);
      if (later.length && QC.mirrors(q.q, q.type, later)) out.push({ n: i + 1, rule: 'Q11', kind: QC.HARD.has('Q11') ? 'BLOCK' : 'SOFT', line: `Q11: question ${i + 1} is too close to another question of this set. Ask about a different system or a different kind of change.` });
    });
    return out;
  };
  let failures = checkAll();
  const without = () => lines.filter((l) => !list.some((q) => q.line === l));
  let asks = 1;
  if (failures.length || without().length) {
    const bad = [...new Set(failures.map((f) => f.n))].sort((x, y) => x - y);
    const out = [P.REVISE_RULES, ''];
    const wanted = new Map();
    for (const n of bad) {
      const item = items.find((m) => m.line === list[n - 1].line);
      wanted.set(n, item ? item.line : list[n - 1].line);
      out.push(`## Question ${n}${item ? ` [${item.id}]` : ''}`, 'Problems:', ...failures.filter((f) => f.n === n).map((f) => `- ${f.line}`), 'As written:', JSON.stringify(raws[n - 1]), '');
    }
    let n = list.length;
    for (const l of without()) {
      const item = items.find((m) => m.line === l);
      // (A line whose only question is being written again is not also asked for as new.)
      if ([...wanted.values()].includes(l)) continue;
      wanted.set(++n, l);
      out.push(`## Question ${n} [${item.id}]`, 'Problems:', `- Q4: [${item.id}] has no question. Write it.`, '');
    }
    const rules = [...new Set([...failures.map((f) => f.rule), ...(without().length ? ['Q4'] : [])])].join(',');
    const b = await ask([{ role: 'user', content: [...content, { type: 'text', text: out.join('\n').trim() }] }], { feature, conv, code: input.code, reason: `${reason ? `${reason}:` : ''}revision:${rules}`.slice(0, 80), format: P.REVISE_SCHEMA, maxTokens: ROOM.revise });
    asks = 2;
    if (b.error) log(`Questions ${input.code} ${input.concept.id}: the revision failed (${b.error}); the first answer is checked as it is.`);
    else {
      // Only the questions asked for are replaced; anything else the reply holds is left out.
      const done = new Set();
      for (const r of Array.isArray(b.json?.questions) ? b.json.questions : []) {
        const at = Number(r?.n);
        if (!wanted.has(at) || done.has(at) || !r.question || typeof r.question !== 'object') continue;
        done.add(at);
        const q = toSlim(r.question, items);
        // (It stays on the line it was asked for.)
        if (lines.includes(wanted.get(at))) q.line = wanted.get(at);
        list[at - 1] = q;
        raws[at - 1] = r.question;
      }
      list = Array.from(list, (q) => q || null);
      const keep = list.map((q, i) => (q ? i : -1)).filter((i) => i >= 0);
      list = keep.map((i) => list[i]);
      raws = keep.map((i) => raws[i]);
      failures = checkAll();
    }
  }
  const bad = new Set(failures.filter((f) => f.kind === 'BLOCK').map((f) => f.n));
  const dropped = [];
  const soft = [];
  list.forEach((q, i) => {
    const mine = failures.filter((f) => f.n === i + 1);
    if (!mine.length) return;
    const gone = bad.has(i + 1);
    (gone ? dropped : soft).push({ line: q.line, rules: [...new Set(mine.map((f) => f.rule))] });
    for (const f of mine) log(`Questions ${input.code} ${input.concept.id} (${PROMPT_ID}, ${a.model}): ${gone ? 'dropped' : 'kept'}, ${f.line}`);
  });
  const questions = list.filter((_q, i) => !bad.has(i + 1)).map((q) => finish(q, input.concept.id, 0));
  const missing = lines.filter((l) => !questions.some((q) => q.line === l));
  return { questions, dropped, soft, missing, model: a.model, asks };
}

/**
 * New versions of questions a concept already has, in one call: one for each of `wants`
 *   [{ id: 'V1', mid: 'M2', line, v (its number), use: 'practice' | 'test', base (the line's first question),
 *      peers (every question the line has, and the ones made for it just now) }].
 * The same checks as any question, with the line's own rule for a repeat (questionChecks.cjs repeats: the other side
 * and new numbers are wanted) and what a version must keep of its original (variantProblems); one revision of only
 * the failing ones; one still failing a hard rule is dropped.
 * Resolves { questions: [{ …, spare: true, v, use, how, by: 'ai' }], dropped, soft, missing: [want id], model, asks,
 * usage: [each call's] } or { error, code }.
 */
async function produceVariants(input, wants, { used = [], log = deps.log, reason = null } = {}) {
  if (!wants.length) return { questions: [], dropped: [], soft: [], missing: [], asks: 0, usage: [] };
  const conv = AI.conv('questions', [input.code, input.concept.id]);
  const content = [...firstMessage(userMessage(input, used)).content, { type: 'text', text: variantText(wants) }];
  // (Each version names its entry, "V1", in "line": that is its place here. Its must-know line is the entry's.)
  const slots = wants.map((w) => ({ id: w.id, line: w.id }));
  const wantOf = (q) => wants.find((w) => w.id === q?.line) || null;
  const read = (r) => ({ ...toSlim(r, slots), how: one(r?.how, 160) });
  const usage = [];
  const a = await ask([{ role: 'user', content }], { feature: SPARE_FEATURE, conv, code: input.code, reason: reason || 'variant', format: P.VARIANT_SCHEMA, maxTokens: ROOM.variant(wants.length) });
  if (a.usage) usage.push(a.usage);
  if (a.error) return { error: a.error, code: a.code || null, ...(a.retryAt ? { retryAt: a.retryAt } : {}), usage };
  const taken = new Set();
  let raws = (Array.isArray(a.json?.questions) ? a.json.questions : []).filter((r) => {
    const w = wantOf(read(r));
    return !!w && !taken.has(w.id) && !!taken.add(w.id);
  });
  // (In the order asked for, so two versions of one line are checked against each other the same way every time.)
  raws.sort((x, y) => wants.indexOf(wantOf(read(x))) - wants.indexOf(wantOf(read(y))));
  let list = raws.map(read);
  // For the checks each question is on its real line; `at` keeps which entry it answers.
  const onLine = () => list.map((q) => ({ ...q, line: wantOf(q).line }));
  const checkAll = () => QC.check(onLine(), { lines: wants.map((w) => w.line), quote: input.tests.quote, used, sources: sourcesText(input), peers: (_q, i) => wantOf(list[i]).peers, bases: list.map((q) => wantOf(q).base) });
  let failures = checkAll();
  const without = () => wants.filter((w) => !list.some((q) => q.line === w.id));
  let asks = 1;
  if (failures.length || without().length) {
    const out = [P.REVISE_RULES, P.VARIANT_REVISE_NOTE, ''];
    const wanted = new Map();
    for (const n of [...new Set(failures.map((f) => f.n))].sort((x, y) => x - y)) {
      wanted.set(n, wantOf(list[n - 1]));
      out.push(`## Question ${n} [${list[n - 1].line}]`, 'Problems:', ...failures.filter((f) => f.n === n).map((f) => `- ${f.line}`), 'As written:', JSON.stringify(raws[n - 1]), '');
    }
    let n = list.length;
    for (const w of without()) {
      wanted.set(++n, w);
      out.push(`## Question ${n} [${w.id}]`, 'Problems:', `- Q4: [${w.id}] has no question. Write it.`, '');
    }
    const rules = [...new Set([...failures.map((f) => f.rule), ...(without().length ? ['Q4'] : [])])].join(',');
    const b = await ask([{ role: 'user', content: [...content, { type: 'text', text: out.join('\n').trim() }] }], { feature: SPARE_FEATURE, conv, code: input.code, reason: `${reason || 'variant'}:revision:${rules}`.slice(0, 80), format: P.VARIANT_REVISE_SCHEMA, maxTokens: ROOM.revise });
    asks = 2;
    if (b.usage) usage.push(b.usage);
    if (b.error) log(`Variants ${input.code} ${input.concept.id}: the revision failed (${b.error}); the first answer is checked as it is.`);
    else {
      const done = new Set();
      for (const r of Array.isArray(b.json?.questions) ? b.json.questions : []) {
        const at = Number(r?.n);
        if (!wanted.has(at) || done.has(at) || !r.question || typeof r.question !== 'object') continue;
        done.add(at);
        // (It stays the entry it was asked for.)
        list[at - 1] = { ...read(r.question), line: wanted.get(at).id };
        raws[at - 1] = r.question;
      }
      const keep = Array.from(list, (q, i) => (q ? i : -1)).filter((i) => i >= 0);
      list = keep.map((i) => list[i]);
      raws = keep.map((i) => raws[i]);
      failures = checkAll();
    }
  }
  const bad = new Set(failures.filter((f) => f.kind === 'BLOCK').map((f) => f.n));
  const dropped = [];
  const soft = [];
  list.forEach((q, i) => {
    const mine = failures.filter((f) => f.n === i + 1);
    if (!mine.length) return;
    const gone = bad.has(i + 1);
    (gone ? dropped : soft).push({ line: wantOf(q).line, rules: [...new Set(mine.map((f) => f.rule))], variant: true });
    for (const f of mine) log(`Variants ${input.code} ${input.concept.id} (${P.VARIANT_ID}, ${a.model}): ${gone ? 'dropped' : 'kept'}, ${f.line}`);
  });
  const questions = list
    .filter((_q, i) => !bad.has(i + 1))
    .map((q) => {
      const w = wantOf(q);
      return { ...finish({ ...q, line: w.line }, input.concept.id, w.v), spare: true, v: w.v, use: w.use, by: 'ai' };
    });
  const missing = wants.filter((w) => !questions.some((q) => q.line === w.line && q.v === w.v)).map((w) => w.id);
  return { questions, dropped, soft, missing, model: a.model, asks, usage };
}

// ---------- A concept's questions: saved, or written now ----------
// (Failures of one concept's call by itself: the answer cut at the limit, a refusal, an answer that can't be read.
// Anything else, offline, signed out, the allowance used, the AI busy, would fail every other call the same way.)
const ALONE = new Set(['cut', 'refusal', 'unreadable']);
const inflight = new Map();
const checked = new Set(); // concepts looked at this session (fresh, or written now): `${ws}|${code}|${id}|${fingerprint}`
const once = (key, fn) => {
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve().then(fn).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
};
/**
 * The questions of one concept: the saved ones when they are still right, else written now. Line by line (Kea 0.179):
 * only the lines that are new or reworded are written; the others keep their questions, spares and counted wordings.
 * Resolves { questions, wrote } or { questions, error, code?, offline?, follower?, stale? } (questions: the ones that
 * can still be asked, [] when there are none).
 */
function ensure(code, map, concept, { ws = deps.workspace(), online = deps.online(), onStage = () => {}, reason = null, onQuestion = null } = {}) {
  return once(`${ws}|${code}|${concept.id}`, async () => {
    const input = inputsFor(code, map, concept, { ws });
    const mark = () => checked.add(`${ws}|${code}|${concept.id}|${input.fingerprint}`);
    const file = questionFile(code, concept.id, ws);
    const read = readSaved(code, concept.id, ws);
    const saved = usable(read) ? read : null;
    const live = new Set(input.items.map((m) => m.line));
    // (What can be asked: the questions of the lines the concept covers now, less the retired ones.)
    const liveOf = (s) => (s?.questions || []).filter((q) => live.has(q.line) && !q.retired);
    // An answered variant is never deleted: a past test's review opens it again, and what was earned on it counts.
    // One whose line is gone or reworded stays in the file, retired. (`seen` is read once: answers given while the
    // AI writes are on questions that stay anyway.)
    const { seen } = seenMap();
    const answered = (q) => !!q.spare && !!seen[q.id];
    /** The questions a file keeps: those `stays` says, and the answered variants of lines that are gone or written again. */
    const fileOf = (s, stays = () => true) => (s?.questions || []).flatMap((q) => (live.has(q.line) && (q.retired || stays(q)) ? [q] : answered(q) ? [q.retired ? q : { ...q, retired: true }] : []));
    const follower = deps.follower();
    const stale = staleItems(saved, input);
    const fresh = !!saved && !stale.length;
    // (A lesson written after these questions may work one of their cases: that question is written again, once. A
    // variant nobody has seen yet that the lesson now works is simply taken out; the lesson is never rewritten for it.)
    let tidied = false;
    if (fresh && online && !follower) {
      const stems = lessonStems(code, concept.id, ws);
      const hit = stems.length ? saved.questions.filter((q) => !q.retired && QC.mirrors(q.q, q.type, stems)) : [];
      const clash = hit.filter((q) => !q.spare);
      const unseen = hit.filter((q) => q.spare && !seen[q.id]);
      if (unseen.length) {
        deps.log(`Questions ${code} ${concept.id}: ${unseen.length} variant${unseen.length === 1 ? '' : 's'} not yet seen now in the lesson (${unseen.map((q) => q.line).join(', ')}); taken out.`);
        saved.questions = saved.questions.filter((q) => !unseen.includes(q));
        tidied = true;
      }
      if (clash.length) {
        deps.log(`Questions ${code} ${concept.id}: ${clash.length} now in the lesson (${clash.map((q) => q.line).join(', ')}); written again.`);
        saved.questions = saved.questions.filter((q) => !clash.includes(q));
        saved.missing = [...new Set([...(saved.missing || []), ...clash.map((q) => q.line)])];
        saved.tries = 1;
      }
    }
    const lacking = fresh ? (saved.missing || []).filter((l) => live.has(l)) : [];
    const topUp = fresh && lacking.length > 0 && (saved.tries || 1) < 2;
    if (fresh && !topUp) {
      // (Tidied without a call: questions of lines the concept no longer covers go (their answered variants stay,
      // retired), and a file from before 0.179 gets its lines' marks. Only the computer that writes the questions
      // does this.)
      const keep = fileOf(saved);
      if (!follower && (tidied || !saved.lines || JSON.stringify(saved.questions) !== JSON.stringify(keep))) lib.writeJson(file, { ...saved, questions: keep, missing: lacking, lines: marksOf(saved, input), fingerprint: input.fingerprint });
      return mark(), { questions: liveOf(saved), wrote: false };
    }
    // (Another computer writes this class's questions: what it has shared so far is what there is here.)
    if (follower) return { questions: liveOf(saved), wrote: false, follower: true };
    if (!online) return { questions: fresh ? liveOf(saved) : [], offline: true, error: OFFLINE, wrote: false };
    onStage('writing');
    const used = usedFor(input, ws);
    const head = { version: VERSION, concept: { id: concept.id, name: concept.name, chapter: map.chapter, code }, promptId: PROMPT_ID, fingerprint: input.fingerprint };
    // What is asked for now: the lines still without a question (once more), or the new and reworded lines. With no
    // line kept, it is the whole concept, and each question goes to the window as it is written.
    const ask = topUp ? input.items.filter((m) => lacking.includes(m.line)) : stale;
    const asking = new Set(ask.map((m) => m.line));
    const whole = ask.length === input.items.length;
    // (Of a line that is asked for, nothing is kept but, on a second try, its variants. A reworded line's answered
    // variants stay in the file, retired: fileOf.)
    const stays = (q) => !asking.has(q.line) || (topUp && !!q.spare);
    const order = new Map(input.items.map((m, i) => [m.line, i]));
    /** The lines' questions in the lines' order, then the variants as they were. */
    const ordered = (list) => [...list.filter((q) => !q.spare).sort((a, b) => order.get(a.line) - order.get(b.line)), ...list.filter((q) => q.spare)];
    const keepNow = liveOf(saved).filter(stays);
    const r = ask.length ? await produce(input, { items: ask, used: [...used, ...keepNow.map((q) => q.q)], reason, onQuestion: whole ? onQuestion : null }) : { questions: [], dropped: [], soft: [], missing: [] };
    // Read again before saving (L2): a wording counted right or a spare saved while the AI was writing stays. What
    // the student built up on a line that keeps its question is never touched; a line written again gets its counted
    // wordings back where the new answer is the one they were counted against (carry).
    const nowRead = readSaved(code, concept.id, ws);
    const now = usable(nowRead) ? nowRead : saved;
    const kept = fileOf(now, stays);
    const spares = now?.spares && typeof now.spares === 'object' ? now.spares : {};
    const at = new Date().toISOString();
    const had = saved ? marksOf(saved, input) : {};
    const linesFor = (written) => Object.fromEntries(input.items.filter((m) => (asking.has(m.line) ? written : had[m.line] !== undefined)).map((m) => [m.line, asking.has(m.line) ? input.marks[m.line] : had[m.line]]));
    const without = (list) => input.items.map((m) => m.line).filter((l) => !list.some((q) => q.line === l && !q.spare));
    if (r.error && r.early?.length) {
      // (The call ended badly after questions were already shown: those are kept, the other lines are asked for again.)
      const counted = carry(now, r.early);
      const questions = ordered([...kept, ...r.early]);
      const shown = new Set(r.early.map((q) => q.line));
      const lines = { ...Object.fromEntries(Object.entries(had).filter(([l]) => live.has(l) && !asking.has(l))), ...Object.fromEntries([...shown].map((l) => [l, input.marks[l]])) };
      lib.writeJson(file, { ...head, model: MODEL, at, asks: 1, tries: 1, questions, dropped: now?.dropped || [], soft: now?.soft || [], missing: without(questions), counted, spares, lines });
      return { questions: liveOf({ questions }), wrote: true };
    }
    if (r.error) {
      // (A second try for a line's question that fails by itself, cut, refused or unreadable, is the last one.)
      if (topUp && ALONE.has(r.code)) lib.writeJson(file, { ...now, tries: 2 });
      // (Questions already saved for the concept are kept and asked; with none, the plain message. `code` says what
      // kind of failure it was: the daily check tells one idea that can't be written from an AI that can't be reached.)
      const still = liveOf(saved);
      return still.length ? { questions: still, wrote: false, stale: true, ...(r.code ? { code: r.code } : {}) } : { questions: [], error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.retryAt ? { retryAt: r.retryAt } : {}), wrote: false };
    }
    const counted = carry(now, r.questions);
    const questions = ordered([...kept, ...r.questions]);
    const next = {
      ...head,
      model: r.model || now?.model || MODEL,
      at,
      asks: r.asks || 1,
      tries: topUp ? 2 : 1,
      questions,
      dropped: [...(now?.dropped || []), ...r.dropped.map((d) => ({ ...d, at }))].slice(-200),
      soft: [...(whole ? [] : now?.soft || []), ...r.soft].slice(-200),
      missing: without(questions),
      counted,
      spares,
      lines: linesFor(true),
    };
    lib.writeJson(file, next);
    mark();
    return { questions: liveOf(next), wrote: r.questions.length > 0 };
  });
}

/** Whether a concept's saved questions are still right, with nothing left to write (never a call). */
function current(code, map, concept, { ws = deps.workspace() } = {}) {
  const saved = readSaved(code, concept.id, ws);
  if (!usable(saved)) return false;
  const input = inputsFor(code, map, concept, { ws });
  if (staleItems(saved, input).length) return false;
  const live = new Set(input.items.map((m) => m.line));
  return !((saved.missing || []).some((l) => live.has(l)) && (saved.tries || 1) < 2);
}

// ---------- For the lesson: never the same case as a counted practice question (M10) ----------
/**
 * The stems of a concept's practice questions the lesson must stay clear of: [{ q, type, line }]. Each line's first
 * question, and every variant the student has answered. A lesson's own check question must not be one of these, since
 * the lesson shows its answer. A variant nobody has seen yet is not listed: if a lesson's question turns out to match
 * one, the variant is taken out (repeatsPractice), never the lesson rewritten.
 */
function practiceStems(code, conceptId, { ws = deps.workspace() } = {}) {
  const saved = readSaved(code, conceptId, ws);
  if (!usable(saved)) return [];
  const { seen } = seenMap();
  return saved.questions.filter((q) => q && q.q && !q.retired && (!q.spare || seen[q.id])).map((q) => ({ q: q.q, type: q.type, line: q.line }));
}
/**
 * Whether a question a lesson is about to ask (`stem`, its `type`) is the same case as one of the concept's practice
 * questions: the practice question it repeats ({ q, type, line }), or null. The same test Kea uses between questions.
 * A variant not yet seen that it matches is taken out of the saved questions here, and is no reason to change the lesson.
 */
function repeatsPractice(stem, type, code, conceptId, { ws = deps.workspace() } = {}) {
  if (!String(stem || '').trim()) return null;
  const saved = readSaved(code, conceptId, ws);
  if (!usable(saved)) return null;
  const { seen } = seenMap();
  const unseen = saved.questions.filter((q) => q && q.q && q.spare && !q.retired && !seen[q.id] && QC.mirrors(String(stem), type, [q.q]));
  if (unseen.length && !deps.follower()) {
    deps.log(`Questions ${code} ${conceptId}: ${unseen.length} variant${unseen.length === 1 ? '' : 's'} not yet seen matched a lesson's question (${unseen.map((q) => q.line).join(', ')}); taken out.`);
    lib.writeJson(questionFile(code, conceptId, ws), { ...saved, questions: saved.questions.filter((q) => !unseen.includes(q)) });
  }
  const mine = practiceStems(code, conceptId, { ws });
  const hit = mine.length ? QC.mirrors(String(stem), type, mine.map((x) => x.q)) : null;
  return hit ? mine.find((x) => x.q === hit) || { q: hit, type: null, line: null } : null;
}

// ---------- A class's questions, as Study reads them ----------
// (What Kea keeps with a variant for itself: how it differs and who made it. Never shown, so not sent to a window.)
const INTERNAL = ['how', 'by', 'kind', 'retired'];
/** A saved question as the Study stream and the phone ask it: its key is its id; its topic is its concept. */
const asItem = (q, concept) => {
  const out = { ...q, k: q.id, chapter: concept.chapter || null, section: concept.name || null, topic: concept.name || null, explain: '', source: null };
  for (const f of INTERNAL) delete out[f];
  return out;
};
/** The place a question fills in a round: its concept's must-know line. A line's questions take turns in it. */
const slotOf = (q) => `${q.conceptId}|${q.line}`;
/** Every concept file saved for a class (this prompt's). */
function savedOf(code, ws) {
  if (!validCode(code)) return [];
  let names = [];
  try {
    names = fs.readdirSync(questionsDir(code, ws)).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return names.map((f) => lib.readJson(path.join(questionsDir(code, ws), f), null)).filter((s) => usable(s) && Array.isArray(s.questions) && s.concept?.id);
}
/**
 * The saved questions of a class whose concept is still must-know in its chapter's map, each as asItem.
 *   use: 'practice' (the default) or 'test': one question for each must-know line, the one to ask next (variants.cjs
 *        pick: one not seen yet, else the one answered longest ago; a test variant never in practice). Each carries
 *        `slot` (its line's place) and `also` (the line's other questions' ids), so a round, a test and the phone
 *        feed hold one question a line however many variants the line has.
 *   all: every saved question instead, variants and retired ones included (conceptStates.cjs places answers by
 *        them; a past test's review opens the question that was asked).
 *   extra: questions answered a moment ago that may not be saved yet.
 */
function forClass(code, { ws = deps.workspace(), all = false, use = 'practice', extra = [] } = {}) {
  const files = savedOf(code, ws);
  if (!files.length) return [];
  const maps = deps.maps();
  const mapOf = new Map();
  const { seen, quiz } = all ? { seen: {}, quiz: {} } : seenMap(extra);
  const out = [];
  for (const s of files) {
    const ch = s.concept.chapter || '';
    if (!mapOf.has(ch)) mapOf.set(ch, maps.get(code, ch, { ws }));
    const map = mapOf.get(ch);
    if (!map || !(map.mustKnow || []).includes(s.concept.id)) continue;
    const at = map.concepts.findIndex((x) => x.id === s.concept.id);
    // (Only the lines the concept covers now: a line the rebuilt map moved or dropped keeps its question on disk
    // until the concept is next looked at, and is not asked meanwhile. A made class's lines are its question kinds.)
    const known = new Set((map.lines || []).map((l) => l.id));
    const covered = (map.covers?.[s.concept.id] || []).filter((id) => known.has(id));
    const live = map.source === 'outline' ? null : new Set(covered.length ? covered : ['M1']);
    const concept = { chapter: map.chapter, name: map.concepts[at]?.name || s.concept.name };
    const valid = s.questions.filter((q) => q && q.id && q.q);
    let list;
    if (all) list = valid.filter((q) => !live || live.has(q.line) || (q.spare && q.retired)).map((q) => asItem(q, concept));
    else {
      const mine = valid.filter((q) => !live || live.has(q.line));
      // (A test: never the question the line's last test asked, while it has another.)
      const avoid = {};
      if (use === 'test') for (const q of mine) if (quiz[q.id] && !(quiz[avoid[q.line]] > quiz[q.id])) avoid[q.line] = q.id;
      list = V.pickLines(mine, seen, { use, avoid }).map((q) => ({ ...asItem(q, concept), slot: slotOf(q), also: mine.filter((x) => x.line === q.line && x.id !== q.id).map((x) => x.id) }));
    }
    if (list.length) out.push({ ch: map.chapter, at, list });
  }
  // (In the class's order: chapter by chapter, each chapter's concepts as its map has them.)
  out.sort((a, b) => a.ch.localeCompare(b.ch, undefined, { numeric: true }) || a.at - b.at);
  return out.flatMap((x) => x.list);
}
/** One question for each line of some saved questions (a made class's round and its tests, madeStudy.cjs): variants.cjs pick. */
function pickLines(questions, { use = 'practice', extra = [] } = {}) {
  const { seen, quiz } = seenMap(extra);
  const mine = (Array.isArray(questions) ? questions : []).filter((q) => q && q.id && !q.retired);
  const avoid = {};
  if (use === 'test') for (const q of mine) if (quiz[q.id] && !(quiz[avoid[`${q.conceptId}|${q.line}`]] > quiz[q.id])) avoid[`${q.conceptId}|${q.line}`] = q.id;
  // (Lines of different concepts can share an id: a made class's lines are its question kinds.)
  const by = new Map();
  for (const q of mine) by.set(q.conceptId, [...(by.get(q.conceptId) || []), q]);
  return [...by.values()].flatMap((list) => V.pickLines(list, seen, { use, avoid: Object.fromEntries(list.map((q) => [q.line, avoid[`${q.conceptId}|${q.line}`] || null])) }));
}
/** How a line has gone, under the key of the question it asks next: its own history and its other questions'. */
const lineHistoryOf = (q, h) => V.lineHistory([q.k, ...(q.also || [])], h);
/**
 * What the Study stream reads for a real class (the shape of study.cjs streamSet): one question a line. Each one's
 * history is its line's (so a line last missed still comes early, whichever of its questions is asked), and a line
 * with a bookmarked question is bookmarked. `use: 'test'`: what a Practice test draws from.
 */
function streamSet(courseId, code, { ws = deps.workspace(), use = 'practice', extra = [] } = {}) {
  const S = deps.study();
  const questions = forClass(code, { ws, use, extra });
  const h = S.history();
  const stars = S.starred();
  const history = {};
  for (const q of questions) {
    const x = lineHistoryOf(q, h);
    if (x) history[q.k] = x;
  }
  return { id: `stream-${courseId}`, kind: 'exam', title: 'Study', courseId, courseCode: code, chapters: [...new Set(questions.map((q) => q.chapter).filter(Boolean))], itemId: null, itemTitle: null, count: questions.length, createdAt: '', status: 'ready', source: 'saved', stream: true, concept: true, questions, history, starred: questions.filter((q) => [q.k, ...(q.also || [])].some((k) => stars[k])).map((q) => q.k), known: [] };
}
/** What the Study page reads for a real class (the shape of study.cjs pool): the saved questions of these chapters, one a line. */
function pool(code, chapters = [], { ws = deps.workspace() } = {}) {
  const S = deps.study();
  const h = S.history();
  const marks = S.marks();
  const stars = S.starred();
  const want = new Set(chapters);
  return forClass(code, { ws })
    .filter((q) => !want.size || want.has(q.chapter))
    .map((q) => {
      const ids = [q.k, ...(q.also || [])];
      const x = lineHistoryOf(q, h);
      // (The line's colour is that of whichever of its questions was answered last.)
      const lastId = ids.filter((k) => h[k]?.seen).sort((a, b) => String(h[b].last).localeCompare(String(h[a].last)))[0];
      return { k: q.k, chapter: q.chapter, section: q.section, topic: q.topic, type: q.type, level: null, seen: x?.seen || 0, right: x?.right || 0, lastRight: x?.lastRight ?? null, mark: (lastId && marks[lastId]) || marks[q.k] || 'n', box: null, starred: ids.some((k) => !!stars[k]), steps: false, ...(q.also?.length ? { also: q.also } : {}) };
    });
}
/**
 * Questions by their keys, whichever of a line's questions each is (a past Practice test's review opens the ones it
 * asked, answered variants and retired ones included): [asItem].
 */
function byKeys(code, keys = [], { ws = deps.workspace() } = {}) {
  const want = new Set((Array.isArray(keys) ? keys : []).map(String));
  return want.size ? forClass(code, { ws, all: true }).filter((q) => want.has(q.k)) : [];
}

// ---------- On demand: opening a chapter's study, and the next concept while the student works ----------
/** The must-know concepts to ask of these chapters, in order: [{ map, concept }] (topics: "chapter\0concept name"). */
async function targetsFor(code, chapters, { ws, topics = null, online, onStage = () => {} }) {
  const maps = deps.maps();
  const only = Array.isArray(topics) && topics.length ? new Set(topics) : null;
  const out = [];
  let error = '';
  for (const ch of chapters) {
    let map = maps.get(code, ch, { ws });
    if (!map && online) {
      onStage('map');
      // (Written now, as feature study:concept-map: conceptMaps.cjs.)
      const r = await maps.ensure(code, ch, { ws }).catch((e) => ({ map: null, error: String(e?.message || e) }));
      map = r.map || null;
      if (!map) error = error || r.error || '';
    }
    if (!map) continue;
    const must = new Set(map.mustKnow || []);
    // ("chapter \0 *": the chapter ticked as a whole.)
    const whole = !only || only.has(`${ch}\u0000*`) || only.has(`${map.chapter}\u0000*`);
    for (const c of map.concepts) if (must.has(c.id) && (whole || only.has(`${map.chapter}\u0000${c.name}`) || only.has(`${ch}\u0000${c.name}`))) out.push({ map, concept: c });
  }
  return { targets: out, error };
}
/** A concept's lesson was just written: its questions are looked at again the next time they are asked for. */
const forget = (code, conceptId, ws = deps.workspace()) => {
  for (const k of [...checked]) if (k.startsWith(`${ws}|${code}|${conceptId}|`)) checked.delete(k);
};
const isChecked = (ws, code, t) => [...checked].some((k) => k.startsWith(`${ws}|${code}|${t.concept.id}|`));
/** Go through the targets in order, writing at most `writes` concepts' questions (in turn). */
async function walk(code, targets, { ws, online, writes, onStage }) {
  let wrote = 0;
  let error = null;
  const fresh = [];
  for (const t of targets) {
    if (wrote >= writes) break;
    if (isChecked(ws, code, t)) continue;
    const r = await ensure(code, t.map, t.concept, { ws, online, onStage });
    // (Just written: each line's first question. A reworded line's kept variants wait their turn.)
    if (r.wrote) (wrote += 1), fresh.push(...r.questions.filter((q) => !q.spare).map((q) => ({ ...asItem(q, { chapter: t.map.chapter, name: t.concept.name }), slot: slotOf(q), also: [] })));
    if (r.error) {
      error = r;
      break;
    }
  }
  return { wrote, fresh, error };
}
/**
 * Opening Study on some chapters of a real class: the saved questions at once; with none saved for these chapters yet,
 * the first concepts' questions are written first (the visible wait).
 *   { concept: true, questions, history, starred, more, wait?: WAIT } or { concept: true, error, offline? }
 *   { concept: false }: not a class that studies this way (a made class, or study.legacyBanks).
 */
async function open({ courseId = '', code, chapters = [], topics = null, ws = deps.workspace() } = {}, onStage = () => {}, onQuestion = null) {
  if (!active(code)) return { concept: false };
  const online = deps.online();
  // (Online only, the owner's call: offline nothing is asked, saved or not.)
  if (!online) return { concept: true, offline: true, error: OFFLINE, questions: [] };
  // (On a computer that doesn't check the class site, nothing is written: the maps and questions are the copies the
  // one that does has shared. What is missing is asked of it.)
  const follower = deps.follower();
  const { targets, error: mapError } = await targetsFor(code, chapters, { ws, topics, online: online && !follower, onStage });
  const ids = new Set(targets.map((t) => t.concept.id));
  const have = forClass(code, { ws }).some((q) => ids.has(q.conceptId));
  let failed = null;
  if (follower && !have && chapters.length) {
    const set = streamSet(courseId, code, { ws });
    return { concept: true, error: fromPrimary(code, chapters), follower: true, questions: set.questions, history: set.history, starred: set.starred, more: false };
  }
  if (!have && targets.length) {
    onStage('writing');
    // The first concepts, written side by side.
    const firsts = targets.filter((t) => !isChecked(ws, code, t)).slice(0, FIRST);
    // (Each question goes to the window as soon as it is written and checked: the student starts on the first one.)
    const rs = await Promise.all(firsts.map((t) => ensure(code, t.map, t.concept, { ws, online, onQuestion: onQuestion ? (q) => onQuestion({ ...asItem(q, { chapter: t.map.chapter, name: t.concept.name }), slot: slotOf(q), also: [] }) : null })));
    failed = rs.every((r) => r.error) ? rs.find((r) => r.error) || null : null;
  }
  const set = streamSet(courseId, code, { ws });
  const mine = set.questions.filter((q) => ids.has(q.conceptId));
  if (!mine.length && chapters.length) {
    const why = failed?.error || mapError || (targets.length ? NOT_WRITTEN : NOTHING_YET);
    return { concept: true, error: why, questions: set.questions, history: set.history, starred: set.starred, more: false, ...(failed?.code ? { code: failed.code } : {}) };
  }
  return { concept: true, questions: set.questions, history: set.history, starred: set.starred, more: !follower && targets.some((t) => !isChecked(ws, code, t)) };
}
const NOTHING_YET = 'Kea has nothing to write questions from for this chapter yet. They are written once the class site has its study guide, slides or readings.';
/** A computer that only reads: ask the one that writes for these chapters, and say so plainly. */
function fromPrimary(code, chapters) {
  const key = `${code}|${chapters.join('|')}`;
  let to = asked.get(key);
  // (Asked once in a while, not on every opening of the page.)
  if (!to || Date.now() - to.at > 10 * 60000) {
    const r = deps.askPrimary({ task: 'study-ahead', req: { code, chapters: chapters.slice(0, 12) } });
    to = { at: Date.now(), name: r?.relayed || '', online: !!r?.online };
    asked.set(key, to);
  }
  const who = to.name || 'your other computer';
  return to.online
    ? `The questions for this chapter are written on ${who}, the computer that checks your class site. Kea has asked it to write them now; they arrive here in a few minutes.`
    : `The questions for this chapter are written on ${who}, the computer that checks your class site. Open Kea there, and they are written and sent here.`;
}
const asked = new Map();
/**
 * The computer that writes, asked by another one for some chapters' questions (devices.cjs, task study-ahead): their
 * maps where missing, then every must-know idea's questions, at most `max` ideas. Resolves { wrote }.
 */
async function writeFor({ code, chapters = [], ws = deps.workspace(), max = 40 } = {}) {
  if (!active(code) || deps.follower() || !deps.online()) return { wrote: 0 };
  const { targets } = await targetsFor(code, chapters.slice(0, 12).map(String), { ws, online: true });
  let wrote = 0;
  for (const t of targets.slice(0, max)) {
    if (current(code, t.map, t.concept, { ws })) continue;
    const r = await ensure(code, t.map, t.concept, { ws, reason: 'ahead' });
    if (r.wrote) wrote++;
    // (An idea that fails alone is passed over; anything else would fail the rest the same way.)
    if ((r.error || r.stale) && !ALONE.has(r.code)) break;
  }
  // (The other computer studies these chapters: the lines it has answered on get their new versions here too.)
  for (const t of targets.slice(0, max)) {
    const r = await reserve(code, t.map, t.concept, { ws, reason: 'ahead' }).catch(() => ({ wrote: 0 }));
    if (r.wrote) wrote++;
    if (r.error && !ALONE.has(r.code)) break;
  }
  return { wrote };
}
/** While the student works: the next concept of these chapters with no questions yet (or stale ones), written now. */
async function next({ code, chapters = [], topics = null, ws = deps.workspace() } = {}) {
  if (!active(code)) return { questions: [], more: false };
  const online = deps.online();
  if (!online) return { questions: [], more: false, offline: true };
  if (deps.follower()) return { questions: [], more: false };
  return once(`${ws}|${code}|next|${chapters.join('|')}`, async () => {
    const { targets } = await targetsFor(code, chapters, { ws, topics, online: false });
    const r = await walk(code, targets, { ws, online, writes: 1, onStage: () => {} });
    return { questions: r.fresh, more: !r.error && targets.some((t) => !isChecked(ws, code, t)) };
  });
}

// ---------- Variants: a line's reserve of new versions, and the line's next question ----------
/** The most questions a line keeps (Settings → Classes → Advanced: 2 to 8). */
function perLine() {
  const n = Math.floor(Number(deps.settings().get('scholar.variantsPerLine', V.MAX_LINE)));
  return Number.isFinite(n) ? Math.max(1, Math.min(V.MAX_LINE, n)) : V.MAX_LINE;
}
/**
 * The largest variant number a class may use. A class the student made counts its answers by listing every question's
 * place, and a Kea from before variants lists only numbers 0 to 3 (madeStudy.cjs overlay): until every computer the
 * profile is used on knows the longer list, such a class stays within 3, so an answer given here still counts there. A
 * real class's answers are placed by its saved questions, which that Kea reads whatever their numbers.
 */
const maxVariant = (code) => (deps.made(code) && !deps.wideIds() ? V.OLD_MAX_V : MAX_VARIANT);
/**
 * Who can write new versions for this class: 'ai' (an AI of the person's own, or their API key) or 'code' (Kea alone:
 * new numbers, a matching question's sides swapped, some of its pairs, and the order questions come back in). Kea's
 * included AI writes none (it does nothing behind the screen), and none are written with "Write new versions of
 * questions ahead" off. (A computer that only reads makes nothing either way: the one that writes does.)
 */
function variantsBy(code) {
  if (deps.settings().get('scholar.variantsAhead', true) === false) return 'code';
  let own = null;
  try {
    own = code ? deps.classAi(code) : null;
  } catch {}
  return own || deps.route() !== 'kea' ? 'ai' : 'code';
}
// (Variant numbers an AI call still running will fill: `${ws}|${code}|${concept}|${line}` → Set(number).)
const claimed = new Map();
/**
 * What a concept's lines need to have one question not yet seen for practice and one for tests, and the ones Kea can
 * make by itself, made now (no call). A line is stocked once the student has answered on it (`force`: a test is
 * coming, every line). Returns { made: [variant], wants: [for produceVariants], input } or null when there is
 * nothing to stock here (not this prompt's file, a line waiting to be written again, a computer that only reads).
 */
function stock(code, map, concept, { ws = deps.workspace(), lines = null, extra = [], force = false } = {}) {
  if (!active(code) || deps.follower()) return null;
  const saved = readSaved(code, concept.id, ws);
  if (!usable(saved)) return null;
  const input = inputsFor(code, map, concept, { ws });
  if (staleItems(saved, input).length) return null;
  const { seen } = seenMap(extra);
  const cap = Math.min(perLine(), maxVariant(code) + 1);
  const ai = variantsBy(code) === 'ai' && deps.online();
  const used = usedFor(input, ws);
  const sources = sourcesText(input);
  const made = [];
  const wants = [];
  for (const m of input.items) {
    if (lines && !lines.includes(m.line)) continue;
    const onLine = saved.questions.filter((q) => q.line === m.line);
    const base = onLine.find((q) => !q.spare && !q.retired);
    if (!base) continue;
    if (!force && !onLine.some((q) => seen[q.id])) continue;
    const peers = onLine.filter((q) => !q.retired);
    const key = `${ws}|${code}|${concept.id}|${m.line}`;
    const busy = claimed.get(key) || new Set();
    // (A number is free when no question has it and nothing was ever answered under it: a variant never takes an
    // earlier one's history.)
    const free = [];
    for (let v = 1; v <= maxVariant(code); v++) {
      // (By its id, which is its place: a spare saved before variants has no number of its own.)
      const id = idFor(concept.id, m.line, v);
      if (!onLine.some((q) => q.id === id) && !seen[id] && !busy.has(v)) free.push(v);
    }
    let room = cap - peers.length - busy.size;
    for (const use of ['practice', 'test']) {
      const unseen = peers.filter((q) => (q.use === 'test') === (use === 'test') && !seen[q.id]).length;
      // (One being written for this line counts as there, whichever it is for: the next look fills what is left.)
      if (unseen >= 1 || busy.size || room <= 0 || !free.length) continue;
      const v = free.shift();
      const q = V.byCode(base, { n: v, peers, every: !ai, sources, quote: input.tests.quote, used });
      if (q) {
        const done = { ...finish(q, concept.id, v), spare: true, v, use, by: 'code' };
        made.push(done);
        peers.push(done);
        room--;
      } else if (ai) {
        wants.push({ id: `V${wants.length + 1}`, mid: m.id, line: m.line, v, use, base, peers: [...peers], key });
        room--;
      } else free.unshift(v);
    }
  }
  return { made, wants, input, used };
}
/** Save new variants beside the concept's questions, in one write. The file is read again first: nothing saved meanwhile is lost. */
function saveVariants(code, conceptId, fresh, ws) {
  if (!fresh.length) return 0;
  const now = readSaved(code, conceptId, ws);
  if (!usable(now)) return 0;
  const add = fresh.filter((q) => !now.questions.some((x) => x.id === q.id));
  if (!add.length) return 0;
  carry(now, add);
  const spares = { ...(now.spares || {}) };
  for (const q of add) spares[q.line] = Math.max(Number(spares[q.line]) || 0, q.v);
  lib.writeJson(questionFile(code, conceptId, ws), { ...now, questions: [...now.questions, ...add], spares, variantPrompt: P.VARIANT_ID });
  return add.length;
}
const reserving = new Map();
/**
 * Top up a concept's reserve: what Kea can make itself at once, then one call for the rest, all saved in one write.
 * One at a time for a concept; a second asking waits for the first and looks again. Never throws.
 * Resolves { wrote, asked (AI calls made), usage: [each call's], error?, code? }.
 */
function reserve(code, map, concept, opts = {}) {
  const ws = opts.ws || deps.workspace();
  const key = `${ws}|${code}|${concept.id}`;
  const run = async () => {
    const st = stock(code, map, concept, { ...opts, ws });
    if (!st) return { wrote: 0, asked: 0, usage: [] };
    if (!st.wants.length) return { wrote: saveVariants(code, concept.id, st.made, ws), asked: 0, usage: [] };
    for (const w of st.wants) claimed.set(w.key, new Set([...(claimed.get(w.key) || []), w.v]));
    let r;
    try {
      r = await produce(st.input, { used: st.used, spare: { variants: st.wants }, reason: opts.reason || null });
    } catch (err) {
      r = { error: String(err?.message || err), code: 'error' };
    } finally {
      for (const w of st.wants) {
        const set = claimed.get(w.key);
        set?.delete(w.v);
        if (set && !set.size) claimed.delete(w.key);
      }
    }
    const wrote = saveVariants(code, concept.id, [...st.made, ...(r.questions || [])], ws);
    if (r.dropped?.length) {
      const now = readSaved(code, concept.id, ws);
      const at = new Date().toISOString();
      if (usable(now)) lib.writeJson(questionFile(code, concept.id, ws), { ...now, dropped: [...(now.dropped || []), ...r.dropped.map((d) => ({ ...d, at }))].slice(-200) });
    }
    return { wrote, asked: r.asks || (r.error ? 1 : 0), usage: r.usage || [], ...(r.error ? { error: r.error, code: r.code || null } : {}) };
  };
  const p = (reserving.get(key) || Promise.resolve()).then(run, run).catch((err) => ({ wrote: 0, asked: 0, usage: [], error: String(err?.message || err) }));
  reserving.set(key, p);
  p.finally(() => reserving.get(key) === p && reserving.delete(key));
  return p;
}
/**
 * Some questions were just answered outside the Study stream (a Practice test, a made class's test): their lines'
 * reserves are topped up in the background. `ids`: the questions' keys.
 */
function answered({ code, ids = [], ws = deps.workspace() } = {}) {
  if (!active(code) || deps.follower() || !ids.length) return Promise.resolve({ concepts: 0 });
  const want = new Set(ids.map(String));
  const hit = savedOf(code, ws).filter((s) => s.questions.some((q) => want.has(q.id)));
  const maps = deps.maps();
  return Promise.all(
    hit.map((s) => {
      const map = maps.get(code, s.concept.chapter || '', { ws });
      const concept = map?.concepts.find((c) => c.id === s.concept.id);
      return concept ? reserve(code, map, concept, { ws, extra: [...want] }) : null;
    })
  ).then((rs) => ({ concepts: rs.filter(Boolean).length }));
}
/**
 * After an answer to question `id` (right or wrong): the question its line asks next, so the line never shows the
 * same one twice running. One not yet seen when the line has one, else the one answered longest ago; never `id`
 * itself, and never a variant kept for tests.
 *   seen   questions answered this session that may not be saved yet, oldest first
 *   wait   false: what is ready now (what Kea can make itself is made first), and `more: true` when a new version is
 *          being written for the line. true: once that writing is done.
 * Resolves { question (as asItem, with its slot), more? } or { none: true, more? }.
 */
async function spare({ code, chapter, conceptId, id, seen: extra = [], wait = false, ws = deps.workspace() } = {}) {
  if (!active(code)) return { none: true };
  const saved = readSaved(code, conceptId, ws);
  const q = usable(saved) ? saved.questions.find((x) => x.id === id) : null;
  const map = deps.maps().get(code, chapter || saved?.concept?.chapter || '', { ws });
  const concept = map?.concepts.find((c) => c.id === conceptId);
  if (!q || !concept) return { none: true };
  const mine = [...(Array.isArray(extra) ? extra : []).filter((k) => typeof k === 'string' && k !== id), id];
  const next = () => {
    const now = readSaved(code, conceptId, ws) || saved;
    const onLine = now.questions.filter((x) => x.line === q.line);
    const p = V.pick(onLine, seenMap(mine).seen, { use: 'practice', not: id });
    if (!p || p.id === id) return null;
    return { ...asItem(p, { chapter: map.chapter, name: concept.name }), slot: slotOf(p), also: onLine.filter((x) => x.id !== p.id).map((x) => x.id) };
  };
  /** What is ready now. `writing`: a new version is being written for the line; said (`more`) unless one not yet seen is ready. */
  const result = (writing) => {
    const item = next();
    const more = writing && !(item && !seenMap(mine).seen[item.k]);
    return item ? { question: item, ...(more ? { more: true } : {}) } : { none: true, ...(more ? { more: true } : {}) };
  };
  // (A computer that only reads makes nothing: it asks the one that writes, now and then, and takes what is saved.)
  if (deps.follower()) {
    const key = `${code}|variants|${map.chapter}`;
    if (!asked.has(key) || Date.now() - asked.get(key).at > 10 * 60000) {
      asked.set(key, { at: Date.now() });
      deps.askPrimary({ task: 'study-ahead', req: { code, chapters: [map.chapter] } });
    }
    return result(false);
  }
  if (wait) {
    await reserve(code, map, concept, { ws, extra: mine });
    return result(false);
  }
  // What Kea makes itself is there at once; what the AI writes follows in the background.
  const st = stock(code, map, concept, { ws, lines: [q.line], extra: mine });
  if (st?.made.length) saveVariants(code, conceptId, st.made, ws);
  const writing = !!st?.wants.length || claimed.has(`${ws}|${code}|${conceptId}|${q.line}`);
  reserve(code, map, concept, { ws, extra: mine }).catch(() => {});
  return result(writing);
}

// ---------- "Count it as right" ----------
/**
 * The student counted their typed answer right: their wording joins that question's accept list, and the record is
 * kept with the concept's questions (`counted`) for the usage review. Resolves { ok, accept } or { ok: false }.
 */
function countRight({ code, conceptId, id, wording, ws = deps.workspace() } = {}) {
  const w = one(wording, 200);
  const saved = validCode(code) ? readSaved(code, conceptId, ws) : null;
  const q = saved?.questions.find((x) => x.id === id);
  if (!w || !q || !['blank', 'num'].includes(q.type)) return { ok: false };
  const accept = Array.isArray(q.accept) ? q.accept.filter((s) => typeof s === 'string') : [];
  if (![q.answer, ...accept].some((k) => same(k) === same(w))) accept.push(w);
  q.accept = accept;
  saved.counted = [...(Array.isArray(saved.counted) ? saved.counted : []), { at: new Date().toISOString(), id, line: q.line, wording: w, answer: String(q.answer) }].slice(-200);
  // (The line's other questions with the same answer take the wording too, and so will the ones written later: carry.)
  carry({ counted: saved.counted.slice(-1) }, saved.questions.filter((x) => x !== q && x.line === q.line));
  lib.writeJson(questionFile(code, conceptId, ws), saved);
  // (On a computer that only reads, the file is the other computer's: it is told, so the wording lasts.)
  if (deps.follower()) deps.askPrimary({ task: 'count-right', req: { code, conceptId, id, wording: w } });
  deps.log(`Questions ${code} ${conceptId}: "${w}" counted right for ${id} (the key says "${q.answer}").`);
  return { ok: true, accept };
}

// ---------- The old banks: which chapters still get them ----------
/** Of the chapters the bank runs look at ([{ courseId, code?, … }]), those of classes that still study from banks. */
const bankChapters = (chapters, codeOf = (c) => c.code || c.courseCode || '') => (Array.isArray(chapters) ? chapters.filter((c) => !active(codeOf(c))) : []);

// ---------- The phone ----------
/**
 * The concept questions of every real class in this workspace, as files of the phone feed's study folder:
 *   { 'concepts/<CODE>.json': { version, code, questions: [asItem] } }, one question for each must-know line.
 */
function phoneFiles({ ws = deps.workspace() } = {}) {
  const out = {};
  let codes = [];
  try {
    codes = fs.readdirSync(path.join(ws, 'data', 'library'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return out;
  }
  for (const dir of codes) {
    // (The folder is the class code made safe as a name; the saved files carry the code itself.)
    const code = savedOf(dir, ws)[0]?.concept?.code || dir;
    // (A class the student made isn't studied on the phone yet: its questions stay on the computer.)
    if (!active(code) || deps.made(code)) continue;
    // (One question a line, the one to ask next: the file changes when the student answers, not when a variant is
    // written. The line's other ids stay off the phone.)
    const questions = forClass(code, { ws }).map(({ slot: _slot, also: _also, ...q }) => q);
    if (questions.length) out[`concepts/${dir.replace(/[^A-Za-z0-9._-]/g, '-')}.json`] = { version: VERSION, code, questions };
  }
  return out;
}

// ---------- For a blind test, outside the app ----------
/**
 * The exact question request for one concept: { system, user, schema, model, params, input, used, check(json) }.
 *   ws: the workspace folder (…/<profile>/scholar); code, chapter, conceptId: as in the chapter's concept map.
 * `check(json)` runs Kea's own checks on an answer ({ questions: [...] } as the model returns it):
 *   { questions (slim), failures: [{ n, rule, line }], missing: [line] }.
 */
function promptFor({ ws, code, chapter, conceptId } = {}) {
  const map = deps.maps().get(code, chapter, { ws });
  if (!map) throw new Error(`No concept map is saved for ${code} ${chapter}.`);
  const concept = map.concepts.find((c) => c.id === conceptId);
  if (!concept) throw new Error(`The map of ${code} ${chapter} has no concept "${conceptId}".`);
  const input = inputsFor(code, map, concept, { ws });
  const used = usedFor(input, ws);
  const params = questionRequest(input, used);
  return {
    system: P.SYSTEM,
    user: params.messages[0].content[0].text,
    schema: P.SCHEMA,
    model: MODEL,
    params,
    input,
    used,
    check: (json) => {
      const questions = (Array.isArray(json?.questions) ? json.questions : []).map((r) => toSlim(r, input.items));
      const lines = input.items.map((m) => m.line);
      return { questions, failures: QC.check(questions, { lines, quote: input.tests.quote, used, sources: sourcesText(input) }), missing: lines.filter((l) => !questions.some((q) => q.line === l)) };
    },
  };
}

module.exports = { VERSION, PROMPT_ID, MODEL, KIND, FEATURE, SPARE_FEATURE, OFFLINE, WAIT, NOT_WRITTEN, NOTHING_YET, FIRST, MAX_VARIANT, ALONE, madeLines, idFor, active, open, next, ensure, current, spare, reserve, answered, variantsBy, maxVariant, countRight, writeFor, practiceStems, repeatsPractice, forClass, pickLines, byKeys, streamSet, pool, phoneFiles, bankChapters, inputsFor, userMessage, questionRequest, variantRequest, promptFor, questionFile, forget, _test: { deps, idFor, carry, ask, paramsFor, produce, toSlim, finish, usedFor, lessonStems, checked, inflight, staleItems, marksOf, asked, seenMap, stock, saveVariants, reserving, claimed } };
