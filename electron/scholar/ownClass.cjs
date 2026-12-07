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
//      reading block per week of a dated class (chapters spread over the weeks by their study hours), and optional
//      checkpoint quizzes that cover every chapter so far, so the class builds. A self-paced class has no dates.
//   4. Chapter notes (AI): each chapter taught in Markdown, read in Kea (Textbook → Read). Saved one by one.
//   5. Question banks (the existing practice runs, kea-practice): a bank per chapter in Kea's own study-set format, so
//      Study, flashcards, Quiz me, spaced review and the week overview work as for any class. Then the checkpoint
//      sets, made from the saved questions (no AI).
//
// Every step saves as it goes (the build file and the class folder), so a stopped or interrupted build continues where
// it stopped. One build is one runner task, `ownclass <id>`: on the person's own key it's plain calls (like direct.cjs);
// on their own Claude plan an agent run writes the outline and notes into the class folder (skill kea-make-class).
//
// Files: <profile>/own-classes/<id>.json (the build: what was asked, the outline, how far it got);
//        <workspace>/data/own-class/<id>/ (brief.md, outline.json, notes/Chapter N.md, save.json);
//        <workspace>/data/downloads/<CODE>/chapter-review/Chapter N.md (a copy of the notes the practice brief reads).
'use strict';
const fs = require('fs');
const path = require('path');

const PACING = {
  light: { label: 'Light', hours: '2–4', perWeek: 0.75 },
  moderate: { label: 'Moderate', hours: '5–8', perWeek: 1 },
  intensive: { label: 'Intensive', hours: '9–14', perWeek: 1.5 },
};
const LEVELS = ['Beginner', 'High school', 'Introductory college', 'Advanced college', 'Graduate', 'Professional'];
const NOTES_WORDS = { short: 800, standard: 1600, long: 2800 };
// Where readings may come from: open textbooks and university course pages (the old skill's list).
const OPEN_SITES = ['openstax.org', 'libretexts.org', 'ocw.mit.edu', 'open.umn.edu', 'opentextbc.ca', 'pressbooks.pub', 'saylor.org', 'oercommons.org', 'open.edu', 'khanacademy.org'];
const MODEL = 'claude-opus-5-5';

const deps = {
  profiles: () => require('./profiles.cjs'),
  settings: () => require('../settings.cjs'),
  route: () => require('./claudeRoute.cjs').provider(),
  direct: () => require('./direct.cjs'),
  study: () => require('./study.cjs'),
  db: () => require('./db.cjs'),
  runner: () => require('./runner.cjs'),
  fetch: (...a) => fetch(...a),
  // The person's own key (only reached when the route is their own: aiFor).
  client: (feature) => require('./direct.cjs').core.clientFor('questions', { feature }),
  // The engine (JSON out), in the profile's workspace.
  engine: async (args) => {
    const workspace = require('./workspace.cjs');
    const uv = await workspace.findUv();
    const cwd = deps.profiles().paths().workspace;
    const r = await workspace.runHidden(uv, ['run', 'academic-sync', ...args], { cwd, env: { ...workspace.engineEnv(uv), KEA_TASK: 'ownclass' } });
    const at = r.out.search(/[[{]/);
    if (at < 0) throw new Error((r.err || r.out || 'No answer from the engine.').trim().slice(-300));
    return JSON.parse(r.out.slice(at));
  },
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

/** How many chapters a class gets unless the person chose: about one a week at Moderate pacing. */
function chapterCount(r) {
  if (r.advanced.chapters) return r.advanced.chapters;
  if (r.selfPaced) return 10;
  return Math.max(3, Math.min(40, Math.round(r.weeks * PACING[r.pacing].perWeek)));
}

/** The form's answers, checked, with every default filled in. Throws a plain sentence when the topic is missing. */
function normalizeRequest(input = {}, now = new Date()) {
  const topic = text(input.topic, 200);
  if (topic.length < 2) throw new Error('Type the topic you want to learn.');
  const a = input.advanced || {};
  const pacing = PACING[input.pacing] ? input.pacing : 'moderate';
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(input.start || '')) && !Number.isNaN(dayAt(input.start).getTime()) ? String(input.start) : nextMonday(now);
  const r = {
    topic,
    notes: text(input.notes, 20000),
    level: text(input.level, 60) || 'Introductory college',
    selfPaced: input.selfPaced === true,
    weeks: clampInt(input.weeks, 1, 52, 8),
    pacing,
    start,
    advanced: {
      chapters: a.chapters ? clampInt(a.chapters, 3, 40, 0) : 0,
      questions: clampInt(a.questions, 10, 100, 25),
      readings: a.readings !== false,
      checkpoints: a.checkpoints !== false,
      checkpointEvery: clampInt(a.checkpointEvery, 2, 8, 3),
      notesLength: NOTES_WORDS[a.notesLength] ? a.notesLength : 'standard',
    },
  };
  r.chapters = chapterCount(r);
  return r;
}

// ---------- The outline ----------
const strs = (v, max, each = 300) => (Array.isArray(v) ? v : []).map((x) => text(typeof x === 'string' ? x : x?.text ?? x?.term ?? '', each)).filter(Boolean).slice(0, max);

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
      hours: Math.max(0.5, Math.min(60, Number(c.hours) || 0)) || null,
      readings: (Array.isArray(c.readings) ? c.readings : [])
        .filter((x) => x && typeof x.url === 'string' && /^https:\/\//i.test(x.url.trim()))
        .slice(0, 2)
        .map((x) => ({ url: x.url.trim().slice(0, 500), label: text(x.label, 160) || 'Open reading' })),
    };
    if (ch.objectives.length < 3) {
      problems.push(`${ch.label} (${title}) has ${ch.objectives.length} objective${ch.objectives.length === 1 ? '' : 's'}; it needs 6 to 12.`);
      continue;
    }
    if (ch.objectives.length < 6 || ch.objectives.length > 12) problems.push(`${ch.label} (${title}) has ${ch.objectives.length} objectives; write 6 to 12.`);
    if (ch.keyTerms.length < 8) problems.push(`${ch.label} (${title}) has ${ch.keyTerms.length} key terms; write 8 to 15.`);
    if (!ch.sections.length) problems.push(`${ch.label} (${title}) has no section headings.`);
    if (n > 1 && !/\b(chapter|ch\.?)\s*\d+/i.test(ch.objectives[0]) && !ch.buildsOn.length) problems.push(`${ch.label} (${title}): its first objective must name the earlier chapter it builds on.`);
    chapters.push(ch);
  }
  if (chapters.length < 3) return { outline: null, problems: [...problems, `The outline has ${chapters.length} usable chapters; a class needs at least 3.`] };
  if (req && Math.abs(chapters.length - req.chapters) > Math.max(2, Math.round(req.chapters * 0.25))) problems.push(`The outline has ${chapters.length} chapters; the student asked for ${req.chapters}.`);
  const outline = {
    title: text(raw.title, 120) || (req ? req.topic : 'My class'),
    level: text(raw.level, 60) || req?.level || '',
    description: text(raw.description, 800),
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
 * The checkpoints: after every `every` chapters, one that covers every chapter so far (so earlier chapters keep coming
 * back), and a final review of all of them. Dated: each on the last day of the week its last chapter ends.
 */
function checkpointsFor(chapters, plan, every) {
  const n = chapters.length;
  const labels = chapters.map((c) => c.label);
  const out = [];
  const lastWeek = (label) => [...plan].reverse().find((wk) => wk.parts.some((p) => p.label === label));
  let k = 0;
  for (let upto = every; upto < n; upto += every) {
    // (Not one so close to the final review that they'd be the same test.)
    if (n - upto < Math.max(2, Math.ceil(every / 2))) break;
    const covers = labels.slice(0, upto);
    k++;
    out.push({ title: `Checkpoint ${k} (${chapterRange(covers)})`, chapters: covers, date: plan.length ? lastWeek(covers[covers.length - 1])?.end || null : null, final: false, description: `A check on everything so far: ${chapterRange(covers)}, newest chapters most.` });
  }
  out.push({ title: `Final review (all ${n} chapters)`, chapters: labels, date: plan.length ? plan[plan.length - 1].end : null, final: true, description: 'A review of the whole class.' });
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
    return JSON.parse(fs.readFileSync(buildFile(id), 'utf8'));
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
const notesFile = (id, label) => path.join(workDir(id), 'notes', `${label}.md`);
const hasNotes = (id, label) => {
  try {
    return fs.statSync(notesFile(id, label)).size > 200;
  } catch {
    return false;
  }
};

/** A new build from the form: saved, not started. */
function create(input, now = new Date()) {
  const request = normalizeRequest(input, now);
  const b = { id: `oc-${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: now.toISOString(), request, status: 'outline', outline: null, code: null, courseId: null, readingsChecked: false, droppedReadings: 0, agentRuns: 0, error: null };
  return save(b);
}

// ---------- The brief ----------
const longDate = (s) => dayAt(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
function lengthLine(r) {
  if (r.selfPaced) return 'Self-paced: no dates, no weeks. The student works through it in order at their own speed.';
  const p = PACING[r.pacing];
  return `${r.weeks} week${r.weeks === 1 ? '' : 's'}, starting ${longDate(r.start)}. ${p.label} pacing: about ${p.hours} hours of study a week.`;
}
/** What the AI is told: the request, and which parts are still to write. */
function brief(b, { notesFor = [] } = {}) {
  const r = b.request;
  const lines = [`# Make a class: ${r.topic}`, '', `Class folder: data/own-class/${b.id}/`, '', '## What the student asked for', `- Topic: ${r.topic}`, `- Level: ${r.level}`, `- Length: ${lengthLine(r)}`, `- Chapters: ${r.chapters}`, `- Chapter notes: about ${NOTES_WORDS[r.advanced.notesLength].toLocaleString('en-US')} words each`, `- Readings: ${r.advanced.readings ? 'find real open readings for every chapter' : 'none (the student turned them off): leave every readings list empty'}`, ''];
  if (r.notes) lines.push('## The student’s own notes or outline (follow it)', r.notes, '');
  lines.push('## Still to write');
  if (!b.outline) lines.push(`- The outline: data/own-class/${b.id}/outline.json`);
  if (notesFor.length) lines.push(`- The notes for: ${notesFor.map((c) => `${c.label}: ${c.title}`).join('; ')} (data/own-class/${b.id}/notes/<Chapter N>.md)`);
  if (!b.outline) lines.push('- Then the notes for every chapter of the outline (data/own-class/' + b.id + '/notes/<Chapter N>.md)');
  if (b.outline) lines.push('', '## The outline (already saved: write the notes from it)', '```json', JSON.stringify(outlineForBrief(b.outline)), '```');
  return lines.join('\n');
}
const outlineForBrief = (o) => ({ title: o.title, level: o.level, chapters: o.chapters.map((c) => ({ label: c.label, title: c.title, summary: c.summary, sections: c.sections, objectives: c.objectives, keyTerms: c.keyTerms, readings: c.readings })) });

// ---------- Plain calls on the person's own key ----------
const DIRECT_NOTE = `

## How this run works (this overrides the steps above wherever they differ)

Kea is calling you directly. There is no file system, no Read, Write or Edit, no web search and no mcp__kea__kea_progress: ignore every instruction above to read or write a file or call a tool. Kea has put the brief in the first message and says which part to write. For the outline, reply with the outline's JSON document itself: nothing before or after it, no code fence. For a chapter's notes, reply with the notes' Markdown itself, nothing before or after. Kea saves what you write and opens every reading itself.`;

async function directOutline(b, { step, ctl }) {
  const d = deps.direct();
  const c = await deps.client('class:outline');
  if (c.error) throw Object.assign(new Error(c.error), { plain: true });
  const conv = d.core.conversation(skillText() + DIRECT_NOTE, `${brief(b)}\n\n---\nWrite the outline now: one JSON document.`);
  conv.model = String(deps.settings().get('scholar.ownClassModel', MODEL));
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

async function directNotes(b, ch, { ctl }) {
  const d = deps.direct();
  const c = await deps.client('class:notes');
  if (c.error) throw Object.assign(new Error(c.error), { plain: true });
  // (The brief with the outline is the same for every chapter: cached once, then only the ask differs.)
  const conv = d.core.conversation(skillText() + DIRECT_NOTE, [
    { type: 'text', text: brief(b), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: `Write the notes for ${ch.label}: ${ch.title}, about ${NOTES_WORDS[b.request.advanced.notesLength].toLocaleString('en-US')} words, as Markdown.` },
  ]);
  conv.model = String(deps.settings().get('scholar.ownClassModel', MODEL));
  try {
    const r = await d.core.reply(c, conv, { ctl, effort: 'medium' });
    const md = String(r.text || '').replace(/^\s*```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, '').trim();
    return { notes: md, usage: conv.usage, model: conv.model };
  } catch (err) {
    throw Object.assign(new Error(d.core.words(c, err)), { stopped: !!err?.stopped, usage: conv.usage, plain: true });
  }
}

function skillText() {
  const dir = deps.direct().core.deps.skillsDir();
  return fs.readFileSync(path.join(dir, 'kea-make-class', 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?\n---\s*\n/, '').trim();
}

// ---------- Saving ----------
/** What the engine saves (own-class-save): the class, its chapters, its weeks and its checkpoints. */
function payload(b) {
  const r = b.request;
  const o = b.outline;
  const plan = r.selfPaced ? [] : assignWeeks(o.chapters, r.weeks, r.start);
  const checks = r.advanced.checkpoints ? checkpointsFor(o.chapters, plan, r.advanced.checkpointEvery) : [];
  return {
    code: b.code,
    name: `${o.title}${o.level ? ` — ${o.level}` : ''}`.slice(0, 200),
    start: plan.length ? plan[0].start : null,
    end: plan.length ? plan[plan.length - 1].end : null,
    delivery: r.selfPaced ? 'Self-paced' : `${r.weeks} week${r.weeks === 1 ? '' : 's'} · ${PACING[r.pacing].label} pacing`,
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
    checkpoints: plan.length ? checks : [],
    // (Self-paced checkpoints have no date: they're only study sets.)
    _checkpoints: checks,
  };
}

async function saveClass(b, step) {
  const taken = [...list().map((x) => x.code).filter(Boolean)];
  try {
    const p = deps.profiles().paths();
    for (const c of await deps.db().courses(p.db, p.textbooks, {})) taken.push(c.code);
  } catch {}
  if (!b.code) b.code = classCode(b.outline.title, taken);
  const data = payload(b);
  const { _checkpoints, ...forEngine } = data;
  const dir = workDir(b.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'save.json');
  fs.writeFileSync(file, JSON.stringify(forEngine, null, 1));
  step('Saving the class: chapters, weeks and checkpoints…', 40);
  const r = await deps.engine(['own-class-save', file]);
  if (!r?.ok || !r.course_id) throw Object.assign(new Error('Kea couldn’t save the class.'), { plain: true });
  b.courseId = r.course_id;
  b.checkpoints = _checkpoints.map((c) => ({ title: c.title, chapters: c.chapters, final: c.final, set: null }));
  return r;
}

/** The notes, copied beside the class's files where every practice brief reads a chapter's review material. */
function shareNotes(b) {
  const { safeCode, within } = require('./safePaths.cjs');
  const dest = path.join(within(path.join(deps.profiles().paths().workspace, 'data', 'downloads'), safeCode(b.code)), 'chapter-review');
  fs.mkdirSync(dest, { recursive: true });
  for (const c of b.outline.chapters) if (hasNotes(b.id, c.label)) fs.copyFileSync(notesFile(b.id, c.label), path.join(dest, `${c.label} study guide.md`));
}

// ---------- Question banks and checkpoints ----------
const banking = new Set();
/** Chapters still short of their bank: fewer saved questions than asked for, and none being written now. */
function chaptersShort(b) {
  const study = deps.study();
  const making = study.list().filter((e) => e.status === 'making' && e.courseId === b.courseId);
  return b.outline.chapters.filter((c) => study.catalog('exam', b.courseId, [c.label]).length < Math.min(b.request.advanced.questions, 10) && !making.some((e) => (e.chapters || []).includes(c.label)));
}

/**
 * Each chapter's bank, written by the ordinary practice runs (a few at once, as Settings allows), then the checkpoint
 * sets. Not awaited by the build's run: the banks show in Scans one by one. Resolves when all are done.
 */
async function writeBanks(b, why = 'manual') {
  if (banking.has(b.id)) return;
  banking.add(b.id);
  try {
    const study = deps.study();
    const runner = deps.runner();
    const todo = chaptersShort(b);
    let i = 0;
    const parallel = Math.max(1, Math.min(3, Number(deps.settings().get('scholar.parallelRuns', 3)) || 3));
    await Promise.all(
      Array.from({ length: Math.min(parallel, todo.length) }, async () => {
        while (i < todo.length) {
          const ch = todo[i++];
          const cur = load(b.id);
          if (!cur || ['stopped', 'removed', 'failed', 'needs-ai'].includes(cur.status)) return;
          const { id, ready } = await study.request({ kind: 'exam', courseId: b.courseId, chapters: [ch.label], count: b.request.advanced.questions, mode: 'new', bank: true, own: true });
          deps.send('scholar:changed');
          if (!ready) await runner.run('practice', id, why);
        }
      })
    );
    const cur = load(b.id);
    if (!cur || cur.status !== 'questions') return;
    if (chaptersShort(cur).length) {
      cur.error = 'Some chapters’ questions weren’t written. Continue the class to try them again.';
      cur.status = 'stopped';
      save(cur);
      return;
    }
    await checkpointSets(cur);
    cur.status = 'done';
    cur.error = null;
    cur.doneAt = new Date().toISOString();
    save(cur);
    deps.send('scholar:changed');
  } finally {
    banking.delete(b.id);
  }
}

/** Each checkpoint's practice test, from the saved questions on every chapter it covers (no AI). */
async function checkpointSets(b) {
  const study = deps.study();
  for (const c of b.checkpoints || []) {
    if (c.set && study.list().some((e) => e.id === c.set)) continue;
    const have = study.catalog('exam', b.courseId, c.chapters).length;
    if (!have) continue;
    const r = await study.request({ kind: 'exam', courseId: b.courseId, chapters: c.chapters, count: Math.min(c.final ? 50 : 30, have), mode: 'saved', name: `Practice exam: ${c.title}`, own: true }).catch(() => null);
    if (r?.id) c.set = r.id;
  }
  save(b);
}

// ---------- The run ----------
/** Whether the person has their own AI for this: { ok, route, why }. */
function aiFor() {
  const route = deps.route();
  if (route === 'kea') return { ok: false, route, why: 'own' };
  return { ok: true, route };
}

const tally = (what, usage, model) => {
  try {
    if (usage && deps.direct().way() === 'key') require('../usageTally.cjs').record(what, { [model || MODEL]: usage });
  } catch {}
};

/**
 * The runner's pre-step for `ownclass <id>`: does every part it can (on the person's own key, all of them; on their
 * Claude plan, Kea's own parts) and returns { skip, ok } when done, or { prompt, after } for the agent run that writes
 * the outline and notes on their Claude plan.
 */
async function pre(job, step) {
  const id = String(job.arg || '').trim().split(/\s+/)[0];
  let b = load(id);
  if (!b) return { skip: 'Kea couldn’t find this class’s plan.', ok: false };
  if (b.status === 'removed') return { skip: 'This class was removed.', ok: true };
  if (b.status === 'done') return { skip: `${b.outline?.title || 'Your class'} is already made.`, ok: true };
  const ai = aiFor();
  if (!ai.ok) {
    b.status = 'needs-ai';
    b.error = 'Making a whole class runs on your own AI: your own Claude plan, or your own API key with Kea Plus (Settings → AI).';
    save(b);
    return { skip: b.error, ok: false };
  }
  if (['stopped', 'failed', 'needs-ai'].includes(b.status)) b.status = b.outline ? (b.courseId ? 'notes' : 'outline') : 'outline';
  b.error = null;
  save(b);
  const direct = !!job.direct;
  const ctl = job.direct || {};
  try {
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
      if (!b.outline && direct) {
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
      b.status = 'notes';
      save(b);
      deps.send('scholar:changed');
    }
    // 4. The chapter notes, each saved as soon as it's written.
    const missing = b.outline.chapters.filter((c) => !hasNotes(b.id, c.label));
    if (missing.length && !direct) return agentRun(b, step, missing);
    for (const [k, ch] of missing.entries()) {
      step(`Writing the notes for ${ch.label} of ${b.outline.chapters.length}: ${ch.title}…`, 45 + Math.round((45 * k) / missing.length));
      const r = await directNotes(b, ch, { ctl });
      tally('scholar.ownclass', r.usage, r.model);
      if (r.notes.length < 200) throw Object.assign(new Error(`The notes for ${ch.label} came back empty. Continue to try again.`), { plain: true });
      fs.mkdirSync(path.dirname(notesFile(b.id, ch.label)), { recursive: true });
      fs.writeFileSync(notesFile(b.id, ch.label), r.notes);
      deps.send('scholar:changed');
    }
    shareNotes(b);
    // 5. The question banks (practice runs of their own) and then the checkpoints.
    b.status = 'questions';
    save(b);
    writeBanks(b, job.why === 'schedule' ? 'schedule' : 'manual').catch((err) => console.error('Own class banks', err));
    const dropped = b.droppedReadings ? ` ${b.droppedReadings} reading${b.droppedReadings === 1 ? '' : 's'} the AI suggested didn’t open or weren’t about the chapter, so they were left out.` : '';
    return { skip: `${b.code} ${b.outline.title}: ${b.outline.chapters.length} chapters saved with their notes${b.request.selfPaced ? '' : `, over ${b.request.weeks} weeks`}. Each chapter’s ${b.request.advanced.questions} practice questions are being written now.${dropped}`, ok: true };
  } catch (err) {
    b = load(id) || b;
    b.status = err?.stopped ? 'stopped' : 'failed';
    b.error = err?.stopped ? 'Stopped. Everything made so far is kept: continue to pick up where it stopped.' : err?.plain ? err.message : `Something went wrong: ${String(err?.message || err).slice(0, 200)}`;
    save(b);
    deps.send('scholar:changed');
    return { skip: b.error, ok: false };
  }
}

/** On their own Claude plan: the agent run writes the outline and the notes (whatever is missing), then Kea continues. */
function agentRun(b, step, notesFor = []) {
  if ((b.agentRuns || 0) >= 4) {
    b.status = 'failed';
    b.error = 'Your Claude plan’s runs didn’t finish this class after several tries. Continue to try again.';
    b.agentRuns = 0;
    save(b);
    return { skip: b.error, ok: false };
  }
  b.agentRuns = (b.agentRuns || 0) + 1;
  save(b);
  const dir = workDir(b.id);
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief.md'), brief(b, { notesFor }));
  step(b.outline ? `Writing the notes for ${notesFor.length} chapter${notesFor.length === 1 ? '' : 's'} on your Claude plan…` : 'Writing the class on your Claude plan…', 5);
  return { prompt: `/kea-make-class data/own-class/${b.id}/brief.md`, after: (ok) => continueAfter(b.id, ok) };
}
/** After an agent run: Kea takes it from there (checks the outline, readings, saving, notes) in a fresh run. */
function continueAfter(id, ok) {
  const b = load(id);
  if (!b || ['removed', 'done'].includes(b.status)) return;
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
  for (const b of list()) if (['outline', 'notes', 'questions'].includes(b.status)) deps.runner().run('ownclass', b.id, 'resume');
}

/** The person's chapter notes, for Textbook → Read: Markdown, or null. */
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
  status: b.status,
  error: b.error || null,
  selfPaced: b.request.selfPaced,
  weeks: b.request.weeks,
  chapters: b.outline?.chapters.length || b.request.chapters,
  notes: b.outline ? b.outline.chapters.filter((c) => hasNotes(b.id, c.label)).length : 0,
  createdAt: b.createdAt,
});

/** Take a made class off the class list (archived by the engine) and forget its build. Its study sets go too. */
async function remove(id) {
  const b = load(id);
  if (!b) return false;
  if (b.courseId) {
    await deps.engine(['own-class-remove', '--course', b.code]).catch(() => null);
    const study = deps.study();
    for (const e of study.list()) if (e.courseId === b.courseId) study.remove(e.id);
  }
  b.status = 'removed';
  save(b);
  deps.send('scholar:changed');
  return true;
}

// ---------- The window ----------
function register(ipcMain, handleApp) {
  const home = (fn) => deps.profiles().within(deps.profiles().home(), fn);
  // Whether a class can be made here, and if not, what's needed.
  handleApp(ipcMain, 'scholar:ownClassReady', () =>
    home(async () => {
      const ai = aiFor();
      if (!ai.ok) return ai;
      if (ai.route === 'api') {
        const key = await Promise.resolve(require('../assistant.cjs').ownKey()).catch(() => '');
        return key ? ai : { ok: false, route: ai.route, why: 'nokey' };
      }
      const c = await require('./workspace.cjs').check().catch(() => null);
      if (!c?.claude) return { ok: false, route: ai.route, why: 'noclaude' };
      if (!c.account?.loggedIn) return { ok: false, route: ai.route, why: 'signedout' };
      return ai;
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
  handleApp(ipcMain, 'scholar:ownClassNotes', (_e, courseId, label) => home(() => notesOf(String(courseId), String(label))));
  // (Cut off by Kea closing: continued once Kea has settled.)
  setTimeout(() => home(() => resumeAll()), 90000).unref?.();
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

module.exports = { register, pre, list, load, notesOf, remove, writeBanks, resumeAll, _continue: continueAfter, PACING, LEVELS, OPEN_SITES, _test: { deps, normalizeRequest, nextMonday, validateOutline, assignWeeks, weekTitle, checkpointsFor, chapterRange, classCode, verifyReading, verifyReadings, payload, brief, create, save, summary, chaptersShort, checkpointSets, workDir, notesFile, DIRECT_NOTE } };
