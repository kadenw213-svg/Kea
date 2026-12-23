// "Make your own class" (Add a class → Make your own class): a whole class on any topic, built by the person's own AI
// (their own Claude plan, or their own API key through Kea Plus; never Kea's own AI or Kea's shared Claude). It is the
// old Class Calendar Import skill /custom-curriculum, brought into Kea and taken further:
//
//   1. The outline (AI): chapters in real prerequisite order, each with a summary, section headings, 6–12 objectives
//      that build on each other (from Chapter 2 on, the first names the link to an earlier chapter), 8–15 key terms,
//      study hours and up to two open readings.
//   2. Readings (Kea): every reading is opened here; one that doesn't load, isn't on an open-textbook or university
//      site, or isn't about the chapter is dropped. Nothing is linked that Kea didn't open.
//   3. Saving (Kea, the engine's own-class-save): a synthetic class ("Made by you") with its chapters, one weekly
//      reading block per week of a dated class (chapters spread over the weeks by their study hours), and a target
//      per chapter test and cumulative review. A self-paced class has no dates.
//   (No chapter notes, since 2026-12-11. The owner: "i dont want a fake textbook for any classes real or synthetic.
//   only use the teach panel for this function" (Kea Suite memory/no-generated-textbook.md). Kea used to have the AI
//   write each chapter as Markdown notes to read; it no longer does, and never shows the notes of a class made before.
//   They stay on disk, read only to give an old outline's concepts their teaching notes (mastery.cjs curriculumOf).
//   A class teaches through the Teach panel, and its chapters link only the real open readings Kea opened.)
//
// Since Kea 0.145 (owner, 2026-12-08: Kea Suite memory/mastery-classes.md) a class is studied by mastery
// (mastery.cjs):
//   0. Research (AI): on the person's own key a web-search call first (what a good course on this covers and in what
//      order, with open sources); on their Claude plan the agent run does it with WebSearch. Saved as research.md and
//      given to the outline.
//   1. The outline also has subchapters, CONCEPTS (teachable ideas, not vocabulary; stored as `keywords`), 2–4
//      question kinds per concept, a teaching note per concept, and what each concept builds on (`needs`): chapters,
//      subchapters and concepts in building order, checked here (a concept can only build on one before it, a chapter
//      only on earlier chapters).
//   5. Instead of banks: each chapter's ITEMS (concept × kind), with spare variants, written ahead as the person nears
//      the chapter (Chapter 1 now), and new variants written in the background when spares run out (requestItems).
//      They're written to the practice banks' own standard: kea-practice's question rules (exam style, distractors
//      from real misconceptions, worked explanations and walkthroughs, recall / apply / multistep), fed this class's
//      outline instead of a syllabus (practiceRules()).
//   The calendar gets a target per chapter test and per cumulative review.
//   (Kea 0.142–0.144 wrote question banks and checkpoint quizzes instead. That path is gone since 0.153: a build from
//   then is treated as a mastery build (load), so it continues, and its class opens and is studied by mastery with
//   fresh questions. Its old checkpoint quizzes stay on the calendar as they were.)
//
// Since Kea 0.155 (audit 2026-12-11 M4) each stage can also run on any of the person's own AI connections (OpenAI,
// Gemini, OpenRouter, a local model…) with Kea Plus, chosen under Make your own class (an "own:…" brain in
// advanced.model / advanced.itemsModel): the same prompts and checks through classAi.cjs, with research by the
// provider's own web search where it has one, else open textbooks Kea reads itself. The Claude path is unchanged.
//
// Every step saves as it goes (the build file and the class folder), so a stopped or interrupted build continues where
// it stopped. One build is one runner task, `ownclass <id>`: on the person's own key it's plain calls (like direct.cjs);
// on their own Claude plan an agent run writes the research and outline into the class folder (skill kea-make-class).
//
// Files: <profile>/own-classes/<id>.json (the build: what was asked, the outline, how far it got);
//        <workspace>/data/own-class/<id>/ (brief.md, research.md, outline.json, items/, save.json; notes/Chapter N.md
//        only in a class made before 2026-12-11, never shown).
'use strict';
const fs = require('fs');
const path = require('path');

const PACING = {
  light: { label: 'Light', hours: '2–4', perWeek: 0.75 },
  moderate: { label: 'Moderate', hours: '5–8', perWeek: 1 },
  intensive: { label: 'Intensive', hours: '9–14', perWeek: 1.5 },
};
const LEVELS = ['Beginner', 'High school', 'Introductory college', 'Advanced college', 'Graduate', 'Professional'];
// Where readings may come from: open textbooks and university course pages (the old skill's list).
const OPEN_SITES = ['openstax.org', 'libretexts.org', 'ocw.mit.edu', 'open.umn.edu', 'opentextbc.ca', 'pressbooks.pub', 'saylor.org', 'oercommons.org', 'open.edu', 'khanacademy.org'];
const MODEL = 'claude-opus-5-5';
// (The Claude models a class can be made with: Make your own class → Advanced. M4.)
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
// (The items are questions, written as the practice banks always were: direct.cjs's model for practice sets.)
const ITEMS_MODEL = 'claude-sonnet-5-5';
// (Variants per reply, so each reply stays well inside the output cap. On an own connection, whose answers are often
// capped lower (classAi.cjs OWN_MAX_TOKENS), fewer per reply.)
const ITEMS_PER_CALL = 45;
const ITEMS_PER_OWN_CALL = 20;

const deps = {
  mastery: () => require('./mastery.cjs'),
  /** A class has just been made: its first part's concept questions are written in the background (madeStudy.cjs). */
  prefetch: (courseId) => {
    try {
      const P = require('./profiles.cjs');
      P.within(P.home(), () => require('./madeStudy.cjs').prefetch(courseId, { first: true })).catch(() => {});
    } catch {}
  },
  // (A top-up waits this long, so answers in quick succession make one run.)
  itemDelay: 3000,
  profiles: () => require('./profiles.cjs'),
  settings: () => require('../../../electron/core/packs/api.cjs').settings,
  route: () => require('../../../electron/core/packs/api.cjs').claudeRoute.provider(),
  ownRoute: () => require('../../../electron/core/packs/api.cjs').ownRoute,
  direct: () => require('./direct.cjs'),
  study: () => require('./study.cjs'),
  db: () => require('./db.cjs'),
  runner: () => require('./runner.cjs'),
  fetch: (...a) => fetch(...a),
  // The person's own key (only reached when the route is their own: aiFor).
  client: (feature) => require('./direct.cjs').core.clientFor('questions', { feature }),
  // One of their own AI connections (Kea 0.155): classAi.cjs.
  classAi: () => require('./classAi.cjs'),
  // The engine (JSON out), in the profile's workspace.
  engine: async (args) => {
    const workspace = require('./workspace.cjs');
    const uv = await workspace.findUv();
    const cwd = deps.profiles().paths().workspace;
    const r = await require('../../../electron/core/packs/api.cjs').procTree.runHidden(uv, ['run', 'academic-sync', ...args], { cwd, env: { ...workspace.engineEnv(uv), KEA_TASK: 'ownclass' } });
    const at = r.out.search(/[[{]/);
    if (at < 0) throw new Error((r.err || r.out || 'No answer from the engine.').trim().slice(-300));
    return JSON.parse(r.out.slice(at));
  },
  // (Starts a build's run: approve and redo on the class map. Stubbed in tests.)
  begin: (id) => start(id),
  send: (channel, payload) => {
    try {
      require('electron').BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, payload));
    } catch {}
  },
};

// ---------- What the person asked for ----------
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayAt = (s) => new Date(`${s}T12:00`);
const addDays = (s, n) => {
  const d = dayAt(s);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
/** The coming Monday (today when it is Monday): the old skill's default start. */
function nextMonday(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  return isoDay(d);
}
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== '' && v != null ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

/**
 * Course length (Kea 0.164, owner 2026-12-12): every class made from now on is self-paced and sized by its total study
 * hours. The AI decides how many chapters the curriculum needs to fill them; there is no chapter count to ask for.
 * (Builds saved before 0.164 keep their weeks, pacing and chapter count in their stored request and finish as asked.)
 */
const HOURS = { min: 5, max: 300, dflt: 40 };

/** A model a class may be made with: one of Kea's Claude models, or an own connection's model (not Kea's AI, not local). */
const brainOk = (v) => MODELS.includes(v) || (typeof v === 'string' && v.startsWith('own:') && require('../../../electron/core/packs/api.cjs').aiRef.validBrain(v));
const isOwnBrain = (v) => String(v || '').startsWith('own:');

/** The form's answers, checked, with every default filled in. Throws a plain sentence when the topic is missing. */
function normalizeRequest(input = {}, now = new Date()) {
  const topic = text(input.topic, 200);
  if (topic.length < 2) throw new Error('Type the topic you want to learn.');
  const a = input.advanced || {};
  const r = {
    topic,
    notes: text(input.notes, 20000),
    level: text(input.level, 60) || 'Introductory college',
    // (Always self-paced since 0.164: no weeks, pacing or start date; `hours` sizes it.)
    selfPaced: true,
    hours: clampInt(input.hours, HOURS.min, HOURS.max, HOURS.dflt),
    // (Every class made from Kea 0.145 on is studied by mastery: mastery.cjs.)
    mastery: true,
    advanced: {
      readings: a.readings !== false,
      // (The AI for the research and outline, and the one for the questions. Empty: Kea's choice (Claude), or
      // Settings' scholar.ownClassModel / scholar.ownClassItemsModel. A Claude model, or since 0.155 one of the person's
      // own connections in the PC-independent form "own:<provider>[@name]:<model>" (aiRef.cjs).)
      model: brainOk(a.model) ? String(a.model).trim() : '',
      itemsModel: brainOk(a.itemsModel) ? String(a.itemsModel).trim() : '',
      mastery: require('./mastery.cjs').normalizeSettings(a.mastery || {}),
    },
  };
  return r;
}

// ---------- The outline ----------
const strs = (v, max, each = 300) => (Array.isArray(v) ? v : []).map((x) => text(typeof x === 'string' ? x : x?.text ?? x?.term ?? '', each)).filter(Boolean).slice(0, max);

/**
 * A list of concepts: { term, teach, types, needs? } each (types as slugs, at most 4, no repeats; `needs` the terms of
 * earlier concepts it builds on, left out when the outline didn't say).
 */
function keywordList(v, max = 16) {
  const { typeSlug } = require('./mastery.cjs');
  const seen = new Set();
  return (Array.isArray(v) ? v : [])
    .map((k) => (typeof k === 'string' ? { term: k } : k))
    .filter((k) => k && typeof k === 'object')
    .map((k) => {
      const needs = k.needs ?? k.builds_on ?? k.after;
      return { term: text(k.term ?? k.concept ?? k.keyword ?? k.name, 120), teach: text(k.teach ?? k.note ?? k.teaching, 2000), types: [...new Set((Array.isArray(k.types) ? k.types : []).map(typeSlug).filter(Boolean))].slice(0, 4), ...(Array.isArray(needs) ? { needs: needs.map((t) => text(typeof t === 'string' ? t : t?.term, 120)).filter(Boolean).slice(0, 8) } : {}) };
    })
    .filter((k) => k.term && !seen.has(k.term.toLowerCase()) && seen.add(k.term.toLowerCase()))
    .slice(0, max);
}
/** A teaching note long enough to teach from (a sentence or two at least). */
const teaches = (s) => String(s || '').split(/\s+/).filter(Boolean).length >= 15;

/**
 * A chapter's subchapters and concepts (mastery, Kea 0.145; concepts were called keywords then, and are still stored
 * as `keywords`): { subchapters, keywords, problems }. Subchapters are optional: a chapter without them keeps its
 * concepts directly. Problems are counted per chapter, so one fix round names them plainly. A concept without 2 kinds
 * gets "define" and "apply" so the class still works. Building order: a concept's `needs` may only name concepts that
 * come before it in the chapter; one naming a later or unknown concept is a problem (and that name is dropped).
 */
function masteryParts(c, name) {
  const problems = [];
  const subchapters = (Array.isArray(c.subchapters) ? c.subchapters : [])
    .filter((s) => s && typeof s === 'object' && text(s.title, 140))
    .slice(0, 8)
    .map((s) => ({ title: text(s.title, 140).replace(/^\d+(\.\d+)*\s*[:.\-–]?\s*/, ''), keywords: keywordList(s.concepts ?? s.keywords, 10) }))
    .filter((s) => {
      if (!s.keywords.length) problems.push(`${name}: subchapter “${s.title}” has no concepts.`);
      return s.keywords.length > 0;
    });
  const keywords = subchapters.length ? [] : keywordList(c.concepts ?? c.keywords);
  const all = [...subchapters.flatMap((s) => s.keywords), ...keywords];
  if (!all.length) return { subchapters: [], keywords: [], problems, none: true };
  const fewTypes = all.filter((k) => k.types.length < 2);
  const noTeach = all.filter((k) => !teaches(k.teach));
  if (fewTypes.length) problems.push(`${name}: ${fewTypes.length} concept${fewTypes.length === 1 ? ' has' : 's have'} fewer than 2 question kinds (${fewTypes.slice(0, 3).map((k) => k.term).join(', ')}); give each 2 to 4.`);
  if (noTeach.length) problems.push(`${name}: ${noTeach.length} concept${noTeach.length === 1 ? ' has' : 's have'} no teaching note of at least two sentences (${noTeach.slice(0, 3).map((k) => k.term).join(', ')}).`);
  if (all.length < 4) problems.push(`${name} has ${all.length} concept${all.length === 1 ? '' : 's'}; write 4 to 16.`);
  for (const k of all) if (k.types.length < 2) k.types = [...new Set([...k.types, 'define', 'apply'])].slice(0, 2);
  // Building order: each concept builds only on concepts before it.
  const before = new Set();
  const out = [];
  for (const k of all) {
    if (k.needs) {
      const later = k.needs.filter((t) => !before.has(t.toLowerCase()) && all.some((x) => x.term.toLowerCase() === t.toLowerCase()));
      const unknown = k.needs.filter((t) => !all.some((x) => x.term.toLowerCase() === t.toLowerCase()));
      if (later.length) out.push(`“${k.term}” builds on ${later.map((t) => `“${t}”`).join(', ')}, which come${later.length === 1 ? 's' : ''} after it`);
      if (unknown.length) out.push(`“${k.term}” builds on ${unknown.map((t) => `“${t}”`).join(', ')}, which ${unknown.length === 1 ? 'isn’t a concept' : 'aren’t concepts'} of this chapter`);
      k.needs = k.needs.filter((t) => before.has(t.toLowerCase()));
    }
    before.add(k.term.toLowerCase());
  }
  if (out.length) problems.push(`${name}: concepts out of building order (${out.slice(0, 3).join('; ')}). List concepts so each comes after everything it builds on, and name in "needs" only earlier concepts of the same chapter.`);
  return { subchapters, keywords, problems };
}

/**
 * The AI's outline, cleaned: { outline, problems }. `outline` is null when it can't be used at all (no JSON, fewer
 * than 3 chapters). `problems` are what to send back once for a fix (counts out of range, a chapter that doesn't name
 * what it builds on); an outline with problems is still usable.
 */
function validateOutline(raw, req) {
  const problems = [];
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.chapters)) return { outline: null, problems: ['The outline has no chapters list.'] };
  const seen = new Set();
  const chapters = [];
  for (const c of raw.chapters) {
    if (!c || typeof c !== 'object') continue;
    const title = text(c.title, 120).replace(/^(chapter|unit|module)\s*\d+\s*[:.\-–]\s*/i, '');
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    const n = chapters.length + 1;
    const ch = {
      label: `Chapter ${n}`,
      title,
      summary: text(c.summary, 700),
      sections: strs(c.sections, 12, 160),
      objectives: strs(c.objectives, 15),
      keyTerms: strs(c.keyTerms ?? c.key_terms ?? c.vocabulary, 20, 80),
      buildsOn: (Array.isArray(c.builds_on ?? c.buildsOn) ? c.builds_on ?? c.buildsOn : []).map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x < n),
      // (A chapter that says it builds on itself or a later one: the chapters are out of order.)
      laterRefs: (Array.isArray(c.builds_on ?? c.buildsOn) ? c.builds_on ?? c.buildsOn : []).map(Number).filter((x) => Number.isInteger(x) && x >= n),
      hours: Number(c.hours) > 0 ? Math.max(0.5, Math.min(60, Number(c.hours))) : null,
      readings: (Array.isArray(c.readings) ? c.readings : [])
        .filter((x) => x && typeof x.url === 'string' && /^https:\/\//i.test(x.url.trim()))
        .slice(0, 2)
        .map((x) => ({ url: x.url.trim().slice(0, 500), label: text(x.label, 160) || 'Open reading' })),
    };
    if (ch.objectives.length < 3) {
      problems.push(`${ch.label} (${title}) has ${ch.objectives.length} objective${ch.objectives.length === 1 ? '' : 's'}; it needs 6 to 12.`);
      continue;
    }
    // Subchapters, keywords, types and teaching notes (mastery). An outline without them is an older one: key terms.
    const m = masteryParts(c, `${ch.label} (${title})`);
    if (!m.none) {
      ch.subchapters = m.subchapters;
      ch.keywords = m.keywords;
      problems.push(...m.problems);
      if (!ch.keyTerms.length) ch.keyTerms = [...m.subchapters.flatMap((s) => s.keywords), ...m.keywords].map((k) => k.term).slice(0, 20);
    } else if (req?.mastery) problems.push(`${ch.label} (${title}) has no concepts: list its concepts (in subchapters when it has them), each with 2 to 4 question kinds and a teaching note.`);
    if (ch.laterRefs.length) problems.push(`${ch.label} (${title}) builds on Chapter ${ch.laterRefs.join(', ')}, which ${ch.laterRefs.length === 1 ? 'isn’t' : 'aren’t'} before it: put the chapters in building order (each only after the chapters it needs).`);
    delete ch.laterRefs;
    if (ch.objectives.length < 6 || ch.objectives.length > 12) problems.push(`${ch.label} (${title}) has ${ch.objectives.length} objectives; write 6 to 12.`);
    if (m.none && ch.keyTerms.length < 8) problems.push(`${ch.label} (${title}) has ${ch.keyTerms.length} key terms; write 8 to 15.`);
    if (!ch.sections.length) problems.push(`${ch.label} (${title}) has no section headings.`);
    if (n > 1 && !/\b(chapter|ch\.?)\s*\d+/i.test(ch.objectives[0]) && !ch.buildsOn.length) problems.push(`${ch.label} (${title}): its first objective must name the earlier chapter it builds on.`);
    if (req?.hours && !ch.hours) problems.push(`${ch.label} (${title}) has no hours: give every chapter its study hours.`);
    chapters.push(ch);
  }
  if (chapters.length < 2) return { outline: null, problems: [...problems, `The outline has ${chapters.length} usable chapter${chapters.length === 1 ? '' : 's'}; a class needs at least 2.`] };
  // (A build from before 0.164 asked for a number of chapters; one since asks for a length in hours, and the AI decides
  // how many chapters cover it.)
  if (req?.chapters && Math.abs(chapters.length - req.chapters) > Math.max(2, Math.round(req.chapters * 0.25))) problems.push(`The outline has ${chapters.length} chapters; the student asked for ${req.chapters}.`);
  if (req?.hours) {
    const sum = Math.round(chapters.reduce((s, c) => s + (c.hours || 0), 0) * 10) / 10;
    if (sum < req.hours * 0.8 || sum > req.hours * 1.2) problems.push(`The chapters add up to ${sum} hours; the course is about ${req.hours} hours. Cover the subject to fit ${req.hours} hours: more or fewer chapters as the curriculum needs, never thinner chapters or left-out essentials.`);
  }
  const outline = {
    title: text(raw.title, 120) || (req ? req.topic : 'My class'),
    level: text(raw.level, 60) || req?.level || '',
    description: text(raw.description, 800),
    // (What a longer course would add, when the length can't hold the whole subject: shown on the class map.)
    beyond: text(raw.beyond, 600),
    chapters,
  };
  return { outline, problems };
}

// ---------- Weeks ----------
/** A chapter's study weight: its hours, else how many objectives it has. */
const weightOf = (c) => (Number(c.hours) > 0 ? Number(c.hours) : Math.max(1, (c.objectives || []).length));

/**
 * The chapters over `weeks` calendar weeks from `start`, in order: [{ start, end, parts: [{ label, title, part, of }] }].
 * More chapters than weeks: contiguous groups balanced by weight (the heaviest week as light as it can be). Fewer: each
 * chapter gets weeks in proportion to its weight (at least one), so a long chapter spans consecutive weeks.
 */
function assignWeeks(chapters, weeks, start) {
  const n = chapters.length;
  const W = Math.max(1, Math.round(weeks));
  const w = chapters.map(weightOf);
  const groups = [];
  if (!n) return [];
  if (n >= W) {
    // best[k][i]: the lightest heaviest-week for the first i chapters in k weeks; cut[k][i] where week k starts.
    const pre = [0];
    for (const x of w) pre.push(pre[pre.length - 1] + x);
    const best = Array.from({ length: W + 1 }, () => new Array(n + 1).fill(Infinity));
    const cut = Array.from({ length: W + 1 }, () => new Array(n + 1).fill(0));
    best[0][0] = 0;
    for (let k = 1; k <= W; k++)
      for (let i = k; i <= n - (W - k); i++)
        for (let j = k - 1; j < i; j++) {
          // (Ties go to the later cut, so earlier weeks take the extra chapter and later weeks stay lighter.)
          const v = Math.max(best[k - 1][j], pre[i] - pre[j]);
          if (v <= best[k][i]) (best[k][i] = v), (cut[k][i] = j);
        }
    const bounds = [];
    for (let k = W, i = n; k > 0; k--) {
      const j = cut[k][i];
      bounds.unshift([j, i]);
      i = j;
    }
    for (const [a, b] of bounds) groups.push(chapters.slice(a, b).map((c) => ({ label: c.label, title: c.title, part: 1, of: 1 })));
  } else {
    // Each chapter one week, and the rest by the largest share of what's left.
    const total = w.reduce((s, x) => s + x, 0);
    const extra = W - n;
    const raw = w.map((x) => (x / total) * extra);
    const got = raw.map(Math.floor);
    let left = extra - got.reduce((s, x) => s + x, 0);
    raw
      .map((x, i) => [x - Math.floor(x), i])
      .sort((a, b) => b[0] - a[0] || a[1] - b[1])
      .forEach(([, i]) => left-- > 0 && got[i]++);
    chapters.forEach((c, i) => {
      const of = 1 + got[i];
      for (let p = 1; p <= of; p++) groups.push([{ label: c.label, title: c.title, part: p, of }]);
    });
  }
  return groups.map((parts, k) => ({ start: addDays(start, 7 * k), end: addDays(start, 7 * k + 6), parts }));
}

/** A week's chapters as the engine's weekly reading title: "Chapter 1: Vectors; Chapter 2: Matrices (part 1 of 2)". */
const weekTitle = (wk) => wk.parts.map((p) => `${p.label}: ${p.title}${p.of > 1 ? ` (part ${p.part} of ${p.of})` : ''}`).join('; ');

/** "Ch 1–3", "Ch 4", "Ch 1, Ch 3". */
function chapterRange(labels) {
  const nums = labels.map((l) => Number(/(\d+)$/.exec(l)?.[1]));
  if (nums.length > 1 && nums.every((x, i) => x > 0 && (!i || x === nums[i - 1] + 1))) return `Ch ${nums[0]}–${nums[nums.length - 1]}`;
  return labels.map((l) => l.replace(/^Chapter\s+/, 'Ch ')).join(', ');
}

/**
 * A mastery class's calendar: a target for each chapter's test, on the last day of the week the chapter ends, and one
 * for each cumulative review (every `reviewEvery` chapters; 0: none), on the same day as the test it follows.
 */
function targetsFor(chapters, plan, reviewEvery = 0) {
  if (!plan.length) return [];
  const lastWeek = (label) => [...plan].reverse().find((wk) => wk.parts.some((p) => p.label === label));
  const out = [];
  chapters.forEach((c, i) => {
    out.push({ title: `${c.label} test (target)`, chapters: [c.label], date: lastWeek(c.label)?.end || null, final: i === chapters.length - 1 && !(reviewEvery && (i + 1) % reviewEvery === 0), description: `Aim to pass the ${c.label} test (${c.title}) by this day. It’s a target to keep your pace, not a deadline: nothing locks by date.` });
    if (reviewEvery && (i + 1) % reviewEvery === 0) {
      const covers = chapters.slice(0, i + 1).map((x) => x.label);
      const n = (i + 1) / reviewEvery;
      out.push({ title: `Cumulative review ${n} (${chapterRange(covers)}) (target)`, chapters: covers, date: lastWeek(c.label)?.end || null, final: i === chapters.length - 1, review: true, description: `Aim to pass cumulative review ${n} by this day: new questions on everything in ${chapterRange(covers)}, older chapters more. The next chapter opens when it’s passed. A target, not a deadline: nothing locks by date.` });
    }
  });
  return out;
}

// ---------- The class code ----------
const STOP = new Set('a an the and or of for to in on with into from by at as is are be its your my our intro introduction basics basic fundamentals principles course class'.split(' '));
/** A short code for the class list ("MYLA101"), never one already used (by a class here or an earlier build). */
function classCode(title, taken = []) {
  const words = String(title || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z\s]/g, ' ')
    .split(/\s+/)
    .filter((x) => x && !STOP.has(x.toLowerCase()));
  let letters = words.length > 1 ? words.slice(0, 3).map((x) => x[0]).join('') : (words[0] || 'CLS').slice(0, 3);
  letters = letters.toUpperCase() || 'CLS';
  const used = new Set(taken.map((c) => String(c).toUpperCase()));
  for (let n = 101; n < 1000; n++) if (!used.has(`MY${letters}${n}`)) return `MY${letters}${n}`;
  return `MY${letters}${Date.now().toString().slice(-4)}`;
}

// ---------- Readings ----------
const allowedHost = (url) => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return OPEN_SITES.some((s) => h === s || h.endsWith(`.${s}`));
  } catch {
    return false;
  }
};
const READING_STOP = new Set('about after again also and are between chapter does each every from have into like more most other over part some such than that their them then there these they this those through under using what when where which while with within your basics introduction overview'.split(' '));
const wordsOf = (s) => [...new Set(String(s || '').toLowerCase().match(/[a-z]{4,}/g) || [])].filter((w) => !READING_STOP.has(w));

/**
 * Whether a reading is real and about the chapter: an open site, loads (following redirects only within open sites), is
 * a web page, and its text names the chapter's topic (a word of its title, or two of its key terms or sections).
 */
async function verifyReading(r, ch, fetchFn = deps.fetch) {
  if (!allowedHost(r.url)) return false;
  try {
    const res = await fetchFn(r.url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Kea reading check)', accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok || !allowedHost(res.url || r.url)) return false;
    if (!/html|text/i.test(res.headers.get('content-type') || 'text/html')) return false;
    const page = (await res.text()).slice(0, 600000).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').toLowerCase();
    const title = wordsOf(ch.title);
    if (title.some((w) => page.includes(w.slice(0, 7)))) return true;
    const rest = wordsOf([...(ch.keyTerms || []), ...(ch.sections || [])].join(' '));
    return rest.filter((w) => page.includes(w.slice(0, 7))).length >= 2;
  } catch {
    return false;
  }
}

/** Keep each chapter's verified readings only (at most `limit` checked at once). Returns how many were dropped. */
async function verifyReadings(outline, fetchFn = deps.fetch, step = () => {}) {
  let dropped = 0;
  const jobs = outline.chapters.flatMap((ch) => ch.readings.map((r) => ({ ch, r })));
  let i = 0;
  const ok = new Map();
  await Promise.all(
    Array.from({ length: Math.min(4, jobs.length) }, async () => {
      while (i < jobs.length) {
        const j = jobs[i++];
        step(`Opening the readings (${Math.min(i, jobs.length)} of ${jobs.length})…`);
        ok.set(j.r, await verifyReading(j.r, j.ch, fetchFn));
      }
    })
  );
  for (const ch of outline.chapters) {
    const kept = ch.readings.filter((r) => ok.get(r));
    dropped += ch.readings.length - kept.length;
    ch.readings = kept;
  }
  return dropped;
}

// ---------- Builds on disk ----------
const buildsDir = () => path.join(deps.profiles().paths(deps.profiles().home()).dir, 'own-classes');
const buildFile = (id) => path.join(buildsDir(), `${id}.json`);
const validId = (id) => /^oc-[a-z0-9]{6,20}$/.test(String(id || ''));
function load(id) {
  if (!validId(id)) return null;
  try {
    const b = JSON.parse(fs.readFileSync(buildFile(id), 'utf8'));
    // (A build from before mastery, 0.142–0.144, carries on as a mastery build: D5, audit 2026-12-11.)
    if (b && !b.mastery) Object.assign(b, { mastery: 1, fromBanks: true });
    return b;
  } catch {
    return null;
  }
}
function save(b) {
  fs.mkdirSync(buildsDir(), { recursive: true });
  b.updatedAt = new Date().toISOString();
  const f = buildFile(b.id);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(b, null, 1));
  fs.renameSync(`${f}.tmp`, f);
  return b;
}
function list() {
  try {
    return fs
      .readdirSync(buildsDir())
      .filter((f) => /^oc-[a-z0-9]+\.json$/.test(f))
      .map((f) => load(f.slice(0, -5)))
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch {
    return [];
  }
}
const workDir = (id) => path.join(deps.profiles().paths(deps.profiles().home()).workspace, 'data', 'own-class', id);
// (A class made before 2026-12-11 has the chapter notes the AI wrote then: never shown, read only by notesOf.)
const notesFile = (id, label) => path.join(workDir(id), 'notes', `${label}.md`);

/** A new build from the form: saved, not started. */
function create(input, now = new Date()) {
  const request = normalizeRequest(input, now);
  const b = { id: `oc-${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: now.toISOString(), request, mastery: 1, mapFirst: true, status: 'outline', outline: null, code: null, courseId: null, readingsChecked: false, droppedReadings: 0, agentRuns: 0, error: null };
  return save(b);
}

// ---------- The brief ----------
const longDate = (s) => dayAt(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
function lengthLine(r) {
  if (r.hours) return `Self-paced, about ${r.hours} hours of study in all (every chapter's practice, tests and readings). No dates, no weeks.`;
  if (r.selfPaced) return 'Self-paced: no dates, no weeks. The student works through it in order at their own speed.';
  const p = PACING[r.pacing];
  return `${r.weeks} week${r.weeks === 1 ? '' : 's'}, starting ${longDate(r.start)}. ${p.label} pacing: about ${p.hours} hours of study a week.`;
}
/** What the AI is told: the request, and which parts are still to write. */
function brief(b, { items = [] } = {}) {
  const r = b.request;
  const m = r.advanced.mastery;
  const lines = [`# Make a class: ${r.topic}`, '', `Class folder: data/own-class/${b.id}/`, '', '## What the student asked for', `- Topic: ${r.topic}`, `- Level: ${r.level}`, `- Length: ${lengthLine(r)}`, ...(r.hours ? [`- Course length: about ${r.hours} hours in all. You decide how many chapters the curriculum needs to fill it (no set number): cover everything a course of this length and level must, each chapter a coherent unit.`] : r.chapters ? [`- Chapters: ${r.chapters}`] : []), `- Readings: ${r.advanced.readings ? 'find real open readings for every chapter' : 'none (the student turned them off): leave every readings list empty'}`];
  if (m) {
    const s = deps.mastery().normalizeSettings(m);
    lines.push(`- Studied by mastery, strictly in order: every concept gets about ${s.typesPerKeyword} question kinds (2 to 4, chosen to fit the subject), each chapter ends with a ${s.testSize}-question test the student must pass with ${s.passMark}% to move on${s.reviewEvery ? `, and after every ${s.reviewEvery} chapters a ${s.reviewSize}-question cumulative review covers everything so far` : ''}`);
  }
  lines.push('');
  if (r.notes) lines.push('## The student’s own notes or outline (follow it)', r.notes, '');
  if (r.changes) lines.push('## Changes the student asked for on the class map (follow them in the new outline)', r.changes, '');
  const research = readResearch(b.id);
  if (research) lines.push('## Research (done first: build the outline on it)', research, '');
  lines.push('## Still to write');
  if (!b.outline && !research) lines.push(`- The research: data/own-class/${b.id}/research.md`);
  if (!b.outline) lines.push(`- The outline: data/own-class/${b.id}/outline.json`);
  for (const j of items) lines.push(`- The question items for ${j.label}: data/own-class/${b.id}/items/${j.label}.json (the list is below)`);
  if (b.outline) lines.push('', '## The outline (already saved: the class’s curriculum)', '```json', JSON.stringify(outlineForBrief(b.outline)), '```');
  // (Items written on the student's Claude plan follow the practice banks' own rules too.)
  if (items.length) lines.push('', practiceRules());
  for (const j of items) lines.push('', itemsAsk(j.pool, j.label, j.need, j.state));
  return lines.join('\n');
}
const outlineForBrief = (o) => ({ title: o.title, level: o.level, chapters: o.chapters.map((c) => ({ label: c.label, title: c.title, summary: c.summary, sections: c.sections, objectives: c.objectives, keyTerms: c.keyTerms, ...(c.subchapters?.length ? { subchapters: c.subchapters.map((s) => ({ title: s.title, concepts: s.keywords.map((k) => k.term) })) } : c.keywords?.length ? { concepts: c.keywords.map((k) => k.term) } : {}), readings: c.readings })) });
const researchFile = (id) => path.join(workDir(id), 'research.md');
function readResearch(id) {
  try {
    const t = fs.readFileSync(researchFile(id), 'utf8').trim();
    return t.length > 100 ? t.slice(0, 30000) : '';
  } catch {
    return '';
  }
}

// ---------- Plain calls on the person's own key ----------
/** The AI for the research and outline: the class's choice, else Settings, else Claude Opus. */
// (Kea 0.186: with Settings → AI on another AI of the person's own, there is no Claude to write with: a class whose AI
// is a Claude model, the default, is written by that AI instead, through the same own-connection path. A class that
// names one of their connections keeps it.)
const onOwn = (m) => {
  if (isOwnBrain(m)) return m;
  try {
    const O = deps.ownRoute();
    return O.active() && O.brain() ? O.brain() : m;
  } catch {
    return m;
  }
};
const modelFor = (b) => {
  const m = String(b.request?.advanced?.model || deps.settings().get('scholar.ownClassModel', MODEL) || MODEL);
  return onOwn(brainOk(m) ? m : MODEL);
};
/**
 * The AI for the questions: the class's choice, else (a class made on one of the person's own connections) the same
 * AI as the course, else Settings, else Claude Sonnet.
 */
const itemsModelFor = (b) => {
  const set = b.request?.advanced?.itemsModel;
  if (set && brainOk(set)) return onOwn(String(set));
  if (isOwnBrain(modelFor(b))) return modelFor(b);
  const m = String(deps.settings().get('scholar.ownClassItemsModel', ITEMS_MODEL) || ITEMS_MODEL);
  return onOwn(brainOk(m) ? m : ITEMS_MODEL);
};
/**
 * The class's own AI for its questions, when it has one: a class made on one of the person's own connections (or with
 * one chosen for its questions) has its concept questions written by that AI, as its questions always were.
 * '' when the class's questions are Claude's: those take the usual route (questions.cjs).
 */
const questionsAi = (b) => {
  const m = b ? itemsModelFor(b) : '';
  if (!isOwnBrain(m)) return '';
  return m;
};
/** How an own connection's use is counted: under its provider and model, never the connection's name. */
const ownUsageName = (model) => {
  const p = require('../../../electron/core/packs/api.cjs').aiRef.parseOwn(model);
  return `own:${require('../../../electron/core/packs/api.cjs').aiRef.splitRef(p.ref).provider}:${p.model}`;
};
/** The client for a stage: one of the person's own connections, or (Claude) as before. */
const clientOf = (b, stage, feature) => {
  const m = stage === 'items' ? itemsModelFor(b) : modelFor(b);
  return isOwnBrain(m) ? deps.classAi().client(m) : deps.client(feature);
};
const DIRECT_NOTE = `

## How this run works (this overrides the steps above wherever they differ)

Kea is calling you directly. There is no file system, no Read, Write or Edit, no WebFetch and no mcp__kea__kea_progress: ignore every instruction above to read or write a file or call such a tool. The only tool is web_search, and only in the research step, when Kea gives it to you. Kea has put the brief in the first message and says which part to write. For the research, reply with its Markdown. For the outline, reply with the outline's JSON document itself: nothing before or after it, no code fence. For question items, reply with the items' JSON document itself. Kea saves what you write and opens every reading itself.`;

async function directOutline(b, { step, ctl }) {
  const d = deps.direct();
  const c = await clientOf(b, 'main', 'class:outline');
  if (c.error) throw Object.assign(new Error(c.error), { plain: true });
  const conv = d.core.conversation(skillText() + DIRECT_NOTE, `${brief(b)}\n\n---\nWrite the outline now: one JSON document.`);
  conv.model = modelFor(b);
  step('Writing the outline: chapters in the order they build…', 5);
  try {
    let r = await d.core.reply(c, conv, { ctl, effort: 'high' });
    let v = validateOutline(d.core.jsonOf(r.text), b.request);
    if (v.problems.length) {
      step(`Fixing ${v.problems.length} thing${v.problems.length === 1 ? '' : 's'} Kea's check found in the outline…`, 12);
      conv.messages.push({ role: 'user', content: `Kea's check of the outline found:\n${v.problems.map((p) => `- ${p}`).join('\n')}\n\nReply with the whole corrected outline: one JSON document.` });
      r = await d.core.reply(c, conv, { ctl, effort: 'high' }).catch((err) => (err?.stopped ? Promise.reject(err) : null));
      const again = r ? validateOutline(d.core.jsonOf(r.text), b.request) : { outline: null };
      if (again.outline) v = again;
    }
    return { outline: v.outline, usage: conv.usage, model: conv.model, problems: v.problems };
  } catch (err) {
    throw Object.assign(new Error(d.core.words(c, err)), { stopped: !!err?.stopped, usage: conv.usage, plain: true });
  }
}

/**
 * The research, first (on the person's own key): one call with web search (at most 8 searches) on what a well-built
 * course on this topic at this level covers and in what order. Its Markdown goes to the outline's brief. A key whose
 * organization has web search turned off still gets a class: the research is then from the model's own knowledge.
 */
async function directResearch(b, { step, ctl }) {
  const d = deps.direct();
  // (On one of the person's own connections: its own web search, else open textbooks Kea reads: classAi.cjs.)
  if (isOwnBrain(modelFor(b))) {
    const ask = `${brief(b)}`;
    step('Researching the topic: what a good course covers, and in what order…', 3);
    const r = await deps.classAi().research(modelFor(b), { system: skillText() + DIRECT_NOTE, ask, topic: `${b.request.topic} ${b.request.level || ''}`.trim(), step, ctl, runId: `ownclass-${b.id}` });
    return { text: r.text, usage: r.usage, model: modelFor(b), how: r.how };
  }
  const c = await deps.client('class:research');
  if (c.error) throw Object.assign(new Error(c.error), { plain: true });
  const ask = `${brief(b)}\n\n---\nDo the research now (step 0 of the instructions): search the web, then reply with the research notes in Markdown, nothing before or after.`;
  const conv = d.core.conversation(skillText() + DIRECT_NOTE, ask);
  conv.model = modelFor(b);
  step('Researching the topic: what a good course covers, and in what order…', 3);
  const tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }];
  try {
    let r = await d.core.reply(c, conv, { ctl, effort: 'medium', tools });
    // (A long search turn pauses: sent back as it is, it carries on.)
    for (let i = 0; r.stop === 'pause_turn' && i < 3; i++) r = await d.core.reply(c, conv, { ctl, effort: 'medium', tools });
    return { text: String(r.text || '').trim(), usage: conv.usage, model: conv.model };
  } catch (err) {
    if (err?.stopped) throw Object.assign(new Error('Stopped.'), { stopped: true, usage: conv.usage });
    // (No web search on this key: research from what the model knows, without searching.)
    const plain = d.core.conversation(skillText() + DIRECT_NOTE, `${ask}\n\n(Web search isn't available on this key: research from what you know, and say so at the top.)`);
    plain.model = conv.model;
    const r = await d.core.reply(c, plain, { ctl, effort: 'medium' }).catch((e) => {
      throw Object.assign(new Error(d.core.words(c, e)), { stopped: !!e?.stopped, plain: true });
    });
    for (const k of Object.keys(conv.usage)) plain.usage[k] += conv.usage[k];
    return { text: String(r.text || '').trim(), usage: plain.usage, model: plain.model };
  }
}

function skillText() {
  const dir = deps.direct().core.deps.skillsDir();
  return fs.readFileSync(path.join(dir, 'kea-make-class', 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?\n---\s*\n/, '').trim();
}

// ---------- Saving ----------
/** What the engine saves (own-class-save): the class, its chapters, its weeks and its targets. */
function payload(b) {
  const r = b.request;
  const o = b.outline;
  const plan = r.selfPaced ? [] : assignWeeks(o.chapters, r.weeks, r.start);
  // (A target per chapter test and cumulative review. Targets only: nothing locks by date.)
  const checks = targetsFor(o.chapters, plan, deps.mastery().normalizeSettings(r.advanced.mastery).reviewEvery);
  return {
    code: b.code,
    name: `${o.title}${o.level ? ` — ${o.level}` : ''}`.slice(0, 200),
    start: plan.length ? plan[0].start : null,
    end: plan.length ? plan[plan.length - 1].end : null,
    delivery: r.selfPaced ? (r.hours ? `Self-paced · about ${r.hours} hours` : 'Self-paced') : `${r.weeks} week${r.weeks === 1 ? '' : 's'} · ${PACING[r.pacing].label} pacing`,
    chapters: o.chapters.map((c) => ({
      label: c.label,
      title: c.title,
      summary: c.summary || null,
      objectives: c.objectives,
      vocabulary: c.keyTerms.join(', '),
      sections: c.sections,
      reading_url: c.readings[0]?.url || null,
      reading_label: c.readings[0]?.label || null,
    })),
    weeks: plan.map((wk) => ({
      start: wk.start,
      end: wk.end,
      chapters: weekTitle(wk),
      // (A chapter's second reading, and the first of any chapter it shares the week with, as the week's links.)
      links: wk.parts.flatMap((p) => o.chapters.find((c) => c.label === p.label)?.readings.slice(1) || []).map((x) => ({ label: x.label, url: x.url, kind: 'other' })),
    })),
    // (A self-paced class has no dates, so no targets.)
    checkpoints: plan.length ? checks : [],
  };
}

async function saveClass(b, step) {
  const taken = [...list().map((x) => x.code).filter(Boolean)];
  try {
    const p = deps.profiles().paths();
    for (const c of await deps.db().courses(p.db, p.textbooks, {})) taken.push(c.code);
  } catch {}
  if (!b.code) b.code = classCode(b.outline.title, taken);
  const dir = workDir(b.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'save.json');
  fs.writeFileSync(file, JSON.stringify(payload(b), null, 1));
  step('Saving the class: chapters, weeks and targets…', 40);
  const r = await deps.engine(['own-class-save', file]);
  if (!r?.ok || !r.course_id) throw Object.assign(new Error('Kea couldn’t save the class.'), { plain: true });
  b.courseId = r.course_id;
  return r;
}

/**
 * Classes made on 0.145 were saved before cumulative reviews existed, so their calendars have no review targets
 * (M9, audit 2026-12-11). Once, on the PC that made the class: save it again (own-class-save is idempotent: same
 * chapters and weeks, plus the review targets) and record the review setting in the request, so it never repeats.
 */
async function addReviewTargets(b) {
  if (!b?.courseId || !b.outline || b.status === 'removed' || b.fromBanks || b.request?.advanced?.mastery?.reviewEvery != null) return false;
  const m = deps.mastery().normalizeSettings(b.request.advanced.mastery || {});
  b.request.advanced.mastery = { ...(b.request.advanced.mastery || {}), reviewEvery: m.reviewEvery };
  if (!b.request.selfPaced && m.reviewEvery) {
    const file = path.join(workDir(b.id), 'save.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(payload(b), null, 1));
    const r = await deps.engine(['own-class-save', file]).catch(() => null);
    if (!r?.ok) return false;
  }
  save(b);
  deps.send('scholar:changed');
  return true;
}

// ---------- Mastery items (Kea 0.145) ----------
const itemsDir = (id) => path.join(workDir(id), 'items');

/**
 * The practice banks' own question rules (owner, 2026-12-08: a made class's questions are the same quality as a real
 * class's practice bank, "you just will be generating questions from your own curriculum outline"): kea-practice's
 * "Exam-style questions" section, word for word, with what differs for a made class. One set of rules, never a
 * separate weaker prompt.
 */
function practiceRules() {
  let raw = '';
  try {
    raw = fs.readFileSync(path.join(deps.direct().core.deps.skillsDir(), 'kea-practice', 'SKILL.md'), 'utf8');
  } catch {}
  const at = raw.search(/^## 2\. Exam-style questions/m);
  const end = raw.search(/^## Pictures/m);
  const section = at >= 0 ? raw.slice(at, end > at ? end : undefined).trim() : '';
  return [
    "## How to write every question (the practice banks' rules: /kea-practice)",
    '',
    "Every variant is written to exactly the standard of a real class's practice bank. The rules below are kea-practice's, unchanged; for this made class:",
    "- Where they speak of the syllabus, the tests' study focus, review sheets or FunSheets, use this class's own outline (the chapter's objectives, sections, subchapters and concepts with their teaching notes): it is this class's curriculum. Set `source` to \"Outline\".",
    "- Only the formats mc, multi, tf, num and blank (Kea grades these itself): no match and no short, and no pictures. The rules on a set's mix of kinds and its share of match questions don't apply; everything else does.",
    "- Each variant tests its item's concept in its kind: a real exam question on that idea, never a bare vocabulary or spelling check. Across a concept's kinds and variants, use the levels recall, apply and multistep as the rules ask (most at apply or above).",
    "- Every mc has `wrong` (the mistake each wrong choice stands for); every question has `explain`, `level`, its walkthrough (`asks`, `steps`, `final`) and, for num, `calc`; `chapter` is the item's chapter, `section` its subchapter's title and `topic` the concept.",
    "- `explain` and the walkthrough are shown only once the student has found the answer; the lesson the student sees after \"I don't know\" is written separately and never sees the question.",
    '',
    section || "(kea-practice's rules couldn't be read here: write exam-style questions with distractors from real misconceptions, worked explanations and walkthroughs, at recall, apply and multistep levels.)",
  ].join('\n');
}

/**
 * What the AI is asked to write for a chapter: each item that needs variants (keyword, type, how many), its teaching
 * note (or a request for one), and the questions it already has, so new variants are genuinely different.
 */
function itemsAsk(pool, label, needs, st) {
  const m = deps.mastery();
  const cur = pool.curriculum;
  const ch = cur.chapters.find((c) => c.label === label);
  const lines = [`## Question items for ${label}: ${ch?.title || ''}`, '', `Write ${needs.reduce((s, x) => s + x.n, 0)} questions in all, each to the practice banks' standard above: for each item below, the number of variants it asks for. Each variant is a new question on the same concept and kind: a different case, example, scenario or wording of the problem, never the same question reworded; for a calculation, the same kind of problem with new numbers. Use only the formats mc, multi, tf, num and blank (no short or match).`, ''];
  let sub = null;
  for (const n of needs) {
    const kwId = n.id.split(':')[0];
    const kw = m._test.keywordOf(cur, kwId);
    const s = m._test.subOf(cur, kwId.split('.').slice(0, 2).join('.'));
    if (s && s.id !== sub) {
      sub = s.id;
      lines.push(`### ${s.implicit ? label : `Subchapter ${s.id}: ${s.title}`}`);
    }
    const type = n.id.split(':')[1];
    lines.push(`- item "${n.id}": concept “${kw?.term}”, kind ${type} (${m.typeLabel(type)}): write ${n.n} variant${n.n === 1 ? '' : 's'}`);
    if (kw?.teach) lines.push(`  Teaching note: ${kw.teach.replace(/\s+/g, ' ')}`);
    else lines.push(`  No teaching note yet: write one for concept "${kwId}" in "teach".`);
    const have = (pool.variants?.[n.id] || []).slice(-8);
    if (have.length) lines.push(`  Already written (write different ones): ${have.map((q) => `“${String(q.q).slice(0, 110)}”`).join(' · ')}`);
  }
  lines.push('', 'Reply (or write the file) as one JSON document: {"items": [{"item": "<item id>", "variants": [<question>, ...]}], "teach": {"<concept id>": "<teaching note>"}} ("teach" only for concepts listed without a note).');
  return lines.join('\n');
}

/** Split a chapter's needs into calls of at most ITEMS_PER_CALL variants, a subchapter's items together. */
function itemGroups(needs, per = ITEMS_PER_CALL) {
  const out = [];
  let cur = [];
  let size = 0;
  let sub = null;
  for (const n of needs) {
    const s = n.id.split(':')[0].split('.').slice(0, 2).join('.');
    if (cur.length && (size + n.n > per || (s !== sub && size >= per / 2))) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(n);
    size += n.n;
    sub = s;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** One call on the person's own key: the items for part of a chapter, as JSON. */
async function directItems(b, pool, label, needs, st, { ctl }) {
  const d = deps.direct();
  const c = await clientOf(b, 'items', 'class:items');
  if (c.error) throw Object.assign(new Error(c.error), { plain: true });
  // (The brief is the same for every part of the chapter: cached, then only the ask differs.)
  // (The make-class skill, then the practice banks' question rules: the same standard as a real class's bank.)
  const conv = d.core.conversation(`${skillText()}${DIRECT_NOTE}\n\n${practiceRules()}`, [
    { type: 'text', text: brief(b), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: `${itemsAsk(pool, label, needs, st)}\n\nWrite these items now: one JSON document.` },
  ]);
  conv.model = itemsModelFor(b);
  try {
    const r = await d.core.reply(c, conv, { ctl, effort: 'medium' });
    return { json: d.core.jsonOf(r.text), usage: conv.usage, model: conv.model };
  } catch (err) {
    throw Object.assign(new Error(d.core.words(c, err)), { stopped: !!err?.stopped, usage: conv.usage, plain: true });
  }
}

/** Take written items into the pool (and any teaching notes for concepts that had none). Returns how many variants. */
function takeItems(pool, json) {
  const m = deps.mastery();
  const added = m.addVariants(pool, pool.curriculum, json?.items, require('./study.cjs').cleanQuestion);
  for (const [kwId, note] of Object.entries(json?.teach && typeof json.teach === 'object' ? json.teach : {})) {
    const kw = m._test.keywordOf(pool.curriculum, kwId);
    if (kw && !kw.teach && typeof note === 'string') kw.teach = text(note, 2000);
  }
  return added;
}

/** Items files the agent run wrote (on the person's Claude plan): taken in, then set aside. Returns the labels. */
function ingestItemFiles(b, pool) {
  const got = [];
  let files = [];
  try {
    files = fs.readdirSync(itemsDir(b.id)).filter((f) => /^Chapter \d{1,2}\.json$/.test(f));
  } catch {}
  for (const f of files) {
    const full = path.join(itemsDir(b.id), f);
    let json = null;
    try {
      json = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch {}
    if (json) takeItems(pool, json);
    fs.renameSync(full, `${full}.taken-${Date.now()}`);
    got.push(f.slice(0, -5));
  }
  if (got.length) deps.mastery().savePool(b.courseId, pool);
  return got;
}

/**
 * Write the items the build's jobs ask for: on the person's own key, plain calls (a part of a chapter at a time, each
 * saved as it comes); on their Claude plan, { agent } for an agent run that writes data/own-class/<id>/items/<Chapter N>.json.
 */
async function writeItems(b, { direct, ctl, step }) {
  // (Questions on one of the person's own connections are always plain calls, whatever the usual route.)
  direct = direct || isOwnBrain(itemsModelFor(b));
  const m = deps.mastery();
  const pool = m.poolFor(b.courseId);
  if (!pool) return {};
  const took = ingestItemFiles(b, pool);
  const jobs = [...new Set(b.itemJobs || [])];
  const st = m.loadState(b.courseId);
  const todo = jobs.map((label) => ({ label, pool, state: st, need: m.need(pool.curriculum, st, pool, label, pool.settings) })).filter((j) => j.need.length && !(took.includes(j.label) && !direct));
  if (todo.length && !direct) {
    b.agentItems = todo.map((j) => j.label);
    return { agent: agentRun(b, step, todo) };
  }
  let n = 0;
  for (const j of todo) {
    const groups = itemGroups(j.need, isOwnBrain(itemsModelFor(b)) ? ITEMS_PER_OWN_CALL : ITEMS_PER_CALL);
    for (const [k, g] of groups.entries()) {
      step(`Writing questions for ${j.label}${groups.length > 1 ? ` (part ${k + 1} of ${groups.length})` : ''}…`, 50 + Math.round((45 * k) / groups.length));
      const r = await directItems(b, pool, j.label, g, st, { ctl });
      tally('scholar.ownclass', r.usage, r.model);
      n += takeItems(pool, r.json);
      m.savePool(b.courseId, pool);
      deps.send('scholar:changed');
    }
  }
  return { written: n, done: jobs };
}

// Top-ups in the background: requestItems adds a chapter to the build's jobs and starts (or queues) one run for them.
const writing = new Set();
const again = new Set();
const timers = new Map();
/** Whether questions for this class are being written now (or are waiting to be). */
const writingItems = (id) => !!id && (writing.has(id) || timers.has(id) || (load(id)?.itemJobs || []).length > 0);
/** The person is studying `labels`: write what they need (fresh variants, the chapter ahead, a test's worth). */
function requestItems(id, labels) {
  const b = load(id);
  if (!b || b.status === 'removed' || !b.courseId) return false;
  const jobs = [...new Set([...(b.itemJobs || []), ...labels.filter(Boolean)])];
  if (jobs.length !== (b.itemJobs || []).length) {
    b.itemJobs = jobs;
    save(b);
  }
  // (A build still being made writes them itself; Kea's own AI never writes them.)
  if (b.status !== 'done' || !aiFor(b).ok) return false;
  kick(id);
  return true;
}
function kick(id) {
  if (writing.has(id)) return void again.add(id);
  if (timers.has(id)) return;
  const t = setTimeout(() => {
    timers.delete(id);
    writing.add(id);
    deps.send('scholar:changed');
    Promise.resolve(deps.runner().run('ownclass', id, 'manual'))
      .catch(() => null)
      .finally(() => {
        writing.delete(id);
        if (again.delete(id) && (load(id)?.itemJobs || []).length) kick(id);
        deps.send('scholar:changed');
      });
  }, deps.itemDelay);
  t.unref?.();
  timers.set(id, t);
}

// ---------- The run ----------
/** The AI a build still needs: both stages while it's being made, the questions' once it's made. */
const brainsNow = (b) => (b.status === 'done' ? [itemsModelFor(b)] : [modelFor(b), itemsModelFor(b)]);
/**
 * Whether the person has their own AI for this: { ok, route, why, text? }. Without a build: whether Claude of their
 * own is set up (the usual route). With one: every AI the build still needs, each one of their own connections here
 * (with Kea Plus) or Claude on their own route. `text`: what's missing, in words, for an own connection.
 */
function aiFor(b) {
  const route = deps.route();
  const brains = b ? brainsNow(b) : [];
  for (const m of brains.filter(isOwnBrain)) {
    const why = deps.classAi().problem(m);
    if (why) return { ok: false, route, why: 'ownMissing', text: why };
  }
  // (Another AI of their own for everything: ready when that AI is; else what's missing, in words.)
  if (route === 'own') {
    const why = deps.ownRoute().problem();
    return why ? { ok: false, route, why: 'ownMissing', text: why } : { ok: true, route };
  }
  const claude = !b || brains.some((m) => !isOwnBrain(m));
  if (claude && route === 'kea') return { ok: false, route, why: 'own' };
  return { ok: true, route: claude ? route : 'own' };
}
/** Whether everything a build still needs runs on the person's own connections (the runner's plain-call run). */
function runsOnOwnAi(arg) {
  const b = load(String(arg || '').trim().split(/\s+/)[0]);
  return !!b && b.status !== 'removed' && brainsNow(b).every(isOwnBrain);
}

const tally = (what, usage, model) => {
  try {
    // (An own connection's use is counted under its provider and model, never the connection's name.)
    if (usage && isOwnBrain(model)) {
      require('../../../electron/core/packs/api.cjs').usageTally.record(what, { [ownUsageName(model)]: usage });
    } else if (usage && deps.direct().way() === 'key') require('../../../electron/core/packs/api.cjs').usageTally.record(what, { [model || MODEL]: usage });
  } catch {}
};

/**
 * The runner's pre-step for `ownclass <id>`: does every part it can (on the person's own key, all of them; on their
 * Claude plan, Kea's own parts) and returns { skip, ok } when done, or { prompt, after } for the agent run that writes
 * the research and outline (or the question items) on their Claude plan.
 */
async function pre(job, step) {
  const id = String(job.arg || '').trim().split(/\s+/)[0];
  let b = load(id);
  if (!b) return { skip: 'Kea couldn’t find this class’s plan.', ok: false };
  if (b.status === 'removed') return { skip: 'This class was removed.', ok: true };
  const topUp = b.status === 'done';
  if (topUp && !(b.itemJobs || []).length && !itemFilesWaiting(b.id)) return { skip: `${b.outline?.title || 'Your class'} is already made.`, ok: true };
  const ai = aiFor(b);
  if (!ai.ok) {
    if (topUp) {
      b.itemJobs = [];
      b.itemError = ai.text || NEEDS_AI;
      save(b);
      return { skip: b.itemError, ok: false };
    }
    b.status = 'needs-ai';
    b.error = ai.text || NEEDS_AI;
    save(b);
    return { skip: b.error, ok: false };
  }
  if (['stopped', 'failed', 'needs-ai'].includes(b.status)) b.status = b.courseId ? 'questions' : 'outline';
  b.error = null;
  save(b);
  const direct = !!job.direct;
  const ctl = job.direct || {};
  // (The course on one of the person's own connections: plain calls, whatever the usual route.)
  const plain = direct || isOwnBrain(modelFor(b));
  try {
    // 0. The research, first (on the person's own key; on their Claude plan the agent run does it).
    if (!b.outline && plain && !readResearch(b.id) && !fs.existsSync(path.join(workDir(b.id), 'outline.json'))) {
      const r = await directResearch(b, { step, ctl });
      tally('scholar.ownclass', r.usage, r.model);
      fs.mkdirSync(workDir(b.id), { recursive: true });
      fs.writeFileSync(researchFile(b.id), r.text || '(No research came back.)');
    }
    // 1. The outline.
    if (!b.outline) {
      const file = path.join(workDir(b.id), 'outline.json');
      if (fs.existsSync(file)) {
        // (Written by the agent run on their Claude plan.)
        let raw = null;
        try {
          raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {}
        const v = validateOutline(raw, b.request);
        if (v.outline) b.outline = v.outline;
        else fs.renameSync(file, `${file}.unusable-${Date.now()}`);
      }
      if (!b.outline && plain) {
        const r = await directOutline(b, { step, ctl });
        tally('scholar.ownclass', r.usage, r.model);
        if (!r.outline) throw Object.assign(new Error('The outline that came back couldn’t be used. Try again.'), { plain: true });
        b.outline = r.outline;
      }
      if (!b.outline) return agentRun(b, step);
      fs.mkdirSync(workDir(b.id), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(b.outline, null, 1));
      save(b);
      deps.send('scholar:ownClass', { id: b.id });
    }
    // 1b. The class map (Kea 0.164): the person looks over the proposed chapters and topics first, then builds it or
    // asks for changes (approve / redo). Nothing more is made, saved or spent until then.
    if (b.mapFirst && !b.approved) {
      b.status = 'map';
      save(b);
      deps.send('scholar:ownClass', { id: b.id });
      deps.send('scholar:changed');
      return { skip: `${b.outline.title}: the class map is ready. Look it over in Add a class → Make your own class, then build it.`, ok: true };
    }
    // 2. The readings, opened by Kea.
    if (!b.readingsChecked) {
      if (b.request.advanced.readings) b.droppedReadings = await verifyReadings(b.outline, deps.fetch, (m) => step(m, 30));
      else for (const c of b.outline.chapters) c.readings = [];
      b.readingsChecked = true;
      save(b);
    }
    // 3. The class itself, on the class list.
    if (!b.courseId) {
      await saveClass(b, step);
      b.status = 'questions';
      save(b);
      deps.send('scholar:changed');
    }
    // (No chapter notes since 2026-12-11: the Teach panel teaches. A build cut off while writing notes goes on here.)
    // 4. The class is made. Since Kea 0.174 it studies on concept questions written on demand (madeStudy.cjs,
    //    questions.cjs), so the build writes no questions of its own: the first part's are fetched in the background
    //    now, and each chapter's when it is opened.
    if (!topUp) {
      b.status = 'done';
      b.doneAt = new Date().toISOString();
      b.itemJobs = [];
      b.agentItems = [];
      b.agentRuns = 0;
      b.itemError = null;
      save(b);
      deps.send('scholar:changed');
      // (The outline goes into the class's pool file, which syncs: the person's other computers study from it.)
      try {
        require('./madeStudy.cjs').publish(b);
      } catch {}
      deps.prefetch(b.courseId);
      const dropped = b.droppedReadings ? ` ${b.droppedReadings} reading${b.droppedReadings === 1 ? '' : 's'} the AI suggested didn’t open or weren’t about the chapter, so they were left out.` : '';
      return { skip: `${b.code} ${b.outline.title}: ${b.outline.chapters.length} chapters saved${b.request.selfPaced ? '' : `, over ${b.request.weeks} weeks`}. Its questions are written as you reach each part.${dropped}`, ok: true };
    }
    // (A top-up of the older mastery questions: only an older Kea on another of the person's computers asks for one.)
    {
      const w = await writeItems(b, { direct, ctl, step });
      if (w.agent) return w.agent;
      // (Jobs added while this run wrote stay for the next run.)
      const now = load(id) || b;
      b.itemJobs = (now.itemJobs || []).filter((l) => !(w.done || []).includes(l) && !(b.agentItems || []).includes(l));
      b.agentItems = [];
      b.agentRuns = 0;
      b.itemError = null;
      save(b);
      deps.send('scholar:changed');
      return { skip: `${b.code}: ${w.written || 0} new question${w.written === 1 ? '' : 's'} written.`, ok: true };
    }
  } catch (err) {
    b = load(id) || b;
    if (topUp) {
      // (A made class stays made: the new questions are asked for again the next time they're needed.)
      b.itemJobs = [];
      b.itemError = err?.stopped ? null : err?.plain ? err.message : `Something went wrong: ${String(err?.message || err).slice(0, 200)}`;
      save(b);
      deps.send('scholar:changed');
      return { skip: b.itemError || 'Stopped.', ok: false };
    }
    b.status = err?.stopped ? 'stopped' : 'failed';
    b.error = err?.stopped ? 'Stopped. Everything made so far is kept: continue to pick up where it stopped.' : err?.plain ? err.message : `Something went wrong: ${String(err?.message || err).slice(0, 200)}`;
    save(b);
    deps.send('scholar:changed');
    return { skip: b.error, ok: false };
  }
}

/** What a build waiting for AI says when Claude of the person's own isn't set up (and no own connection was chosen). */
const NEEDS_AI = 'Making a whole class runs on your own AI: your own Claude plan, your own Anthropic (Claude) API key, or with Kea Plus any AI you connect (OpenAI, Gemini, OpenRouter, a local model…). Kea’s own AI isn’t used for this. Pick the AI under Make your own class, or set one up in Settings → AI.';

/** On their own Claude plan: the agent run writes the research and outline, or the question items, then Kea continues. */
function agentRun(b, step, items = []) {
  if ((b.agentRuns || 0) >= 4) {
    if (b.status === 'done') {
      b.itemJobs = [];
      b.agentRuns = 0;
      b.itemError = 'Your Claude plan’s runs didn’t write the new questions after several tries. They’re asked for again when you need them.';
      save(b);
      return { skip: b.itemError, ok: false };
    }
    b.status = 'failed';
    b.error = 'Your Claude plan’s runs didn’t finish this class after several tries. Continue to try again.';
    b.agentRuns = 0;
    save(b);
    return { skip: b.error, ok: false };
  }
  b.agentRuns = (b.agentRuns || 0) + 1;
  save(b);
  const dir = workDir(b.id);
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief.md'), brief(b, { items }));
  step(items.length ? `Writing questions for ${items.map((j) => j.label).join(', ')} on your Claude plan…` : 'Researching and writing the class on your Claude plan…', 5);
  return { prompt: `/kea-make-class data/own-class/${b.id}/brief.md`, after: (ok) => continueAfter(b.id, ok) };
}
/** Items files an agent run wrote that Kea hasn't taken in yet. */
function itemFilesWaiting(id) {
  try {
    return fs.readdirSync(itemsDir(id)).some((f) => /^Chapter \d{1,2}\.json$/.test(f));
  } catch {
    return false;
  }
}
/** After an agent run: Kea takes it from there (checks the outline, readings, saving, questions) in a fresh run. */
function continueAfter(id, ok) {
  const b = load(id);
  if (!b || b.status === 'removed') return;
  if (b.status === 'done') {
    // (A top-up on their Claude plan: take in what it wrote; if it wrote nothing, it's asked for again when needed.)
    if (itemFilesWaiting(id)) deps.runner().run('ownclass', id, 'manual');
    else {
      b.itemJobs = [];
      b.itemError = 'The run on your Claude plan didn’t write the new questions. They’re asked for again when you need them.';
      save(b);
      deps.send('scholar:changed');
    }
    return;
  }
  const wrote = fs.existsSync(path.join(workDir(id), 'outline.json'));
  if (!ok && !wrote) {
    b.status = 'stopped';
    b.error = 'The run on your Claude plan stopped before the outline was written. Continue to try again.';
    save(b);
    return;
  }
  deps.runner().run('ownclass', id, 'manual');
}

/** Builds that were cut off (Kea closed mid-way): continued shortly after Kea starts. Stopped ones wait for the person. */
function resumeAll() {
  // (0.145 classes: their review targets, once. M9.)
  for (const b of list()) if (b.mastery && b.courseId) addReviewTargets(b).catch(() => null);
  // ('notes': a build from before 2026-12-11 cut off while its notes were written. It goes on to the questions.)
  for (const b of list()) if (['outline', 'notes', 'questions'].includes(b.status) || (b.status === 'done' && (b.itemJobs || []).length)) deps.runner().run('ownclass', b.id, 'resume');
}

/**
 * A class made before 2026-12-11: the chapter notes the AI wrote then, as Markdown, or null. Never shown (no IPC, no
 * button): read only by mastery.cjs curriculumOf to give an old outline's concepts the teaching notes in its
 * "## Key terms", which the Teach panel starts from.
 */
function notesOf(courseId, label) {
  const b = list().find((x) => x.courseId === courseId);
  if (!b || !/^Chapter \d{1,2}$/.test(String(label))) return null;
  try {
    return fs.readFileSync(notesFile(b.id, label), 'utf8');
  } catch {
    return null;
  }
}

/** What the window shows of each build. */
const summary = (b) => ({
  id: b.id,
  topic: b.request.topic,
  title: b.outline?.title || b.request.topic,
  code: b.code,
  courseId: b.courseId,
  // (An older build still at 'notes' is on its way to the questions: shown as that.)
  status: b.status === 'notes' ? 'questions' : b.status,
  error: b.error || null,
  selfPaced: b.request.selfPaced,
  weeks: b.request.weeks,
  chapters: b.outline?.chapters.length || b.request.chapters || 0,
  // (Course length in hours: builds from 0.164 on.)
  hours: b.request.hours || null,
  mastery: !!b.mastery,
  createdAt: b.createdAt,
  // (The class map, while it waits to be looked over: the proposed curriculum as a tree.)
  ...(b.status === 'map' && b.outline ? { map: mapOf(b.outline) } : {}),
});
/** The outline as the class map shows it: title, length, and every chapter's subchapters and topics. */
const mapOf = (o) => ({
  title: o.title,
  level: o.level || '',
  description: o.description || '',
  beyond: o.beyond || '',
  hours: Math.round(o.chapters.reduce((s, c) => s + (c.hours || 0), 0)),
  chapters: o.chapters.map((c) => ({
    label: c.label,
    title: c.title,
    summary: c.summary || '',
    hours: c.hours || null,
    parts: c.subchapters?.length
      ? c.subchapters.map((x) => ({ title: x.title, topics: x.keywords.map((k) => k.term) }))
      : [{ title: '', topics: (c.keywords?.length ? c.keywords.map((k) => k.term) : c.keyTerms) || [] }],
  })),
});

/** Build the class the person looked over on its map (the rest of the build carries on: readings, saving, questions). */
function approve(id) {
  const b = load(id);
  if (!b || b.status !== 'map' || !b.outline) return false;
  b.approved = true;
  b.status = 'outline';
  save(b);
  deps.send('scholar:changed');
  deps.begin(id);
  return true;
}
/**
 * Draw the map again with the person's changes in words ("more on X, drop Y"): the research is kept, only the outline
 * is written again, with the changes in its brief. The old outline is kept aside, never deleted.
 */
function redo(id, note) {
  const b = load(id);
  const changes = text(note, 4000);
  if (!b || b.status !== 'map' || !changes) return false;
  b.request.changes = b.request.changes ? `${b.request.changes}\n\nThen:\n${changes}` : changes;
  b.outline = null;
  const file = path.join(workDir(b.id), 'outline.json');
  try {
    if (fs.existsSync(file)) fs.renameSync(file, `${file}.replaced-${Date.now()}`);
  } catch {}
  b.status = 'outline';
  b.agentRuns = 0;
  save(b);
  deps.send('scholar:changed');
  deps.begin(id);
  return true;
}

/** Take a made class off the class list (archived by the engine) and forget its build. Its study sets go too. */
async function remove(id) {
  const b = load(id);
  if (!b) return false;
  if (b.courseId) {
    await deps.engine(['own-class-remove', '--course', b.code]).catch(() => null);
    const study = deps.study();
    for (const e of study.list()) if (e.courseId === b.courseId) study.remove(e.id);
    try {
      deps.mastery().forget(b.courseId);
    } catch {}
  }
  b.status = 'removed';
  save(b);
  deps.send('scholar:changed');
  return true;
}

// ---------- The window ----------
function register(ipcMain, handleApp) {
  const home = (fn) => deps.profiles().within(deps.profiles().home(), fn);
  // Studying a made class by mastery: its map, learn batches, answers and chapter tests (mastery.cjs).
  deps.mastery().register(ipcMain, handleApp);
  // Since Kea 0.174 a made class studies on the same engine as a real class (madeStudy.cjs).
  require('./madeStudy.cjs').register(ipcMain, handleApp);
  // Whether a class can be made here, and if not, what's needed.
  // (Kea 0.155: `claude` is whether Claude of their own is ready; `plus` whether their own connections may be used. A
  // class can be made when the AI chosen in the form is one of them: the form checks the connection is here.)
  handleApp(ipcMain, 'scholar:ownClassReady', () =>
    home(async () => {
      let plus = false;
      try {
        plus = !require('../../../electron/core/packs/api.cjs').ownAi.gateFor('own');
      } catch {}
      const claude = await claudeReady();
      return { ...claude, claude: claude.ok, plus, ok: claude.ok || plus };
    })
  );
  handleApp(ipcMain, 'scholar:ownClassList', () => home(() => list().filter((b) => b.status !== 'removed').map(summary)));
  handleApp(ipcMain, 'scholar:ownClassStart', (_e, input) =>
    home(() => {
      const b = create(input || {});
      start(b.id);
      return summary(b);
    })
  );
  handleApp(ipcMain, 'scholar:ownClassContinue', (_e, id) => home(() => (load(id) ? (start(String(id)), true) : false)));
  handleApp(ipcMain, 'scholar:ownClassRemove', (_e, id) => home(() => remove(String(id))));
  // The class map: build it as drawn, or draw it again with changes.
  handleApp(ipcMain, 'scholar:ownClassApprove', (_e, id) => home(() => approve(String(id))));
  handleApp(ipcMain, 'scholar:ownClassRedo', (_e, id, note) => home(() => redo(String(id), String(note || ''))));
  // (Cut off by Kea closing: continued once Kea has settled.)
  setTimeout(() => home(() => resumeAll()), 90000).unref?.();
}
/** Whether Claude of the person's own is ready on this PC: { ok, route, why }. */
async function claudeReady() {
  const ai = aiFor();
  if (!ai.ok) return ai;
  // (Another AI of their own: no Claude Code to look for.)
  if (ai.route === 'own') return ai;
  if (ai.route === 'api') {
    const key = await Promise.resolve(require('../../../electron/core/packs/api.cjs').claudeRoute.claudeKey()).catch(() => '');
    return key ? ai : { ok: false, route: ai.route, why: 'nokey' };
  }
  const c = await require('./workspace.cjs').check().catch(() => null);
  if (!c?.claude) return { ok: false, route: ai.route, why: 'noclaude' };
  if (!c.account?.loggedIn) return { ok: false, route: ai.route, why: 'signedout' };
  return ai;
}

/** Start (or continue) a build: Kea's study tools first, then the run. */
function start(id) {
  const profiles = deps.profiles();
  const ws = profiles.home();
  require('./workspace.cjs')
    .ensureTools()
    .catch(() => null)
    .then(() => profiles.within(ws, () => deps.runner().run('ownclass', id, 'manual')));
}

module.exports = { questionsAi, ownUsageName, register, pre, list, load, notesOf, remove, approve, redo, resumeAll, addReviewTargets, MODELS, requestItems, writingItems, runsOnOwnAi, _continue: continueAfter, PACING, LEVELS, OPEN_SITES, _test: { deps, allowedHost, modelFor, itemsModelFor, brainOk, normalizeRequest, nextMonday, validateOutline, assignWeeks, weekTitle, targetsFor, chapterRange, classCode, verifyReading, verifyReadings, payload, brief, create, save, summary, mapOf, workDir, notesFile, DIRECT_NOTE, aiFor, itemsAsk, itemGroups, practiceRules, takeItems, writeItems, keywordList, masteryParts, timers } };
