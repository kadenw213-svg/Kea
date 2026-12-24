// Classes in the vault: each class is a project, and what Kea has on it is linked notes, each with its source and
// date. The folder is inside the School workspace, so a chat there (or anywhere, by naming the project) reads a
// class's assignments, rubrics, readings and the site's pages the way it reads any other notes.
//
//   <School workspace>\<CODE>\                    the class's folder: the student's own files for it go here too
//     .kea-project.json                           { name, kind, school: { code, site, courseId } }
//     .kea-vault\brief.md                         the class in a few lines (always loaded)
//     .kea-vault\notes\assignments\<work>.md      one per piece of graded work: when it's due, its points, the site's
//                                                 own instructions word for word, links to its rubric and readings
//     .kea-vault\notes\rubrics\<work>.md          how it's graded, criterion by criterion
//     .kea-vault\notes\readings\<chapter>.md      a chapter: what it covers, the objectives, where it's read
//     .kea-vault\notes\pages\<page>.md            a page or document Kea read on the class site, as text
//     .kea-vault\notes\schedule\schedule.md       class meetings and the other dated things, in date order
//     .kea-vault\school.json                      which note each thing became (so a note the student deleted stays
//                                                 deleted, and one they edited stays theirs)
//
// Built from two things: the class database (the scan engine's, read only) and the class sync's snapshot of the
// site (sync/sync.cjs). The same piece of work in both is one note. Study and mastery data are not here: they stay
// in School's own data folder.
// Everything is written only when it changed (the vault's rule), so a second build writes nothing and sync moves
// nothing. No Electron in here: the vault and the folders are handed in.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sameWork, norm, WORK } = require('./sync/compare.cjs');
const { entriesOf } = require('./sync/sync.cjs');

const VERSION = 1;
const PROJECT_FILE = '.kea-project.json';
const STATE = 'school.json';
const PAGE_MAX = 120000;
const MEETING = new Set(['lecture', 'lab', 'recitation', 'seminar', 'office_hours']);
const READING = new Set(['reading', 'weekly_reading']);
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const slug = (s, max = 60) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
const day = (s) => (/^\d{4}-\d{2}-\d{2}/.test(String(s || '')) ? String(s).slice(0, 10) : '');
const json = (s, fallback) => {
  try {
    const v = JSON.parse(s);
    return v ?? fallback;
  } catch {
    return fallback;
  }
};
const hhmm = (t) => (/^\d{2}:\d{2}/.test(String(t || '')) ? String(t).slice(0, 5) : '');
const KIND_WORDS = { final_exam: 'final exam', lab_practical: 'lab practical', lab_handout: 'lab handout', pre_lab_quiz: 'pre-lab quiz', peer_review: 'peer review', administrative_deadline: 'deadline', no_class: 'no class', weekly_reading: 'reading', office_hours: 'office hours' };
const kindWord = (k) => KIND_WORDS[k] || String(k || 'item').replace(/_/g, ' ');
/** A class code that can be a folder's name (never "..", a slash or a drive). */
const folderOf = (code) => (/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(String(code || '')) && !String(code).includes('..') ? String(code).trim() : '');

// ---------- Reading the class database (sql.js, as db.cjs does; read only) ----------
let SQL = null;
async function openDb(file) {
  if (!fs.existsSync(file)) return null;
  if (!SQL) SQL = await require('sql.js')({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) });
  return new SQL.Database(fs.readFileSync(file));
}
function rows(db, sql, params = []) {
  const st = db.prepare(sql);
  const out = [];
  try {
    st.bind(params);
    while (st.step()) out.push(st.getAsObject());
  } finally {
    st.free();
  }
  return out;
}
const hasTable = (db, name) => rows(db, "SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [name]).length > 0;

/**
 * What the class database holds, class by class:
 * [{ course, items, sources, chapters, outcomes }] (rows as they are; superseded and cancelled items left out).
 */
async function readDatabase(file) {
  const db = await openDb(file);
  if (!db) return [];
  try {
    const out = [];
    for (const course of rows(db, "SELECT * FROM courses WHERE course_code != 'MESSAGES' ORDER BY course_code")) {
      if (!folderOf(course.course_code)) continue;
      out.push({
        course,
        items: rows(db, "SELECT * FROM academic_items WHERE course_id = ? AND status NOT IN ('superseded', 'cancelled') ORDER BY date IS NULL, date, due_time, title", [course.id]),
        sources: rows(db, 'SELECT id, source_type, title, url, local_path, retrieved_at, modified_at, substr(raw_text, 1, ?) AS text, length(raw_text) AS chars FROM sources WHERE course_id = ? AND superseded_by_id IS NULL ORDER BY title', [PAGE_MAX, course.id]),
        chapters: hasTable(db, 'chapter_topics') ? rows(db, 'SELECT * FROM chapter_topics WHERE course_id = ? ORDER BY chapter_label', [course.id]) : [],
        outcomes: hasTable(db, 'course_outcomes') ? rows(db, 'SELECT * FROM course_outcomes WHERE course_id = ? ORDER BY kind, ref', [course.id]) : []
      });
    }
    return out;
  } finally {
    db.close();
  }
}

// ---------- A class's notes, as records (pure) ----------
const isRubric = (s) => /rubric|grading (criteria|guide)|scoring guide/i.test(`${s.source_type || ''} ${s.title || ''}`);
const srcOf = (s) => ({ title: s.title || s.source_type || 'Class site document', ...(s.url ? { url: s.url } : s.local_path ? { path: s.local_path } : {}), ...(day(s.modified_at || s.retrieved_at) ? { date: day(s.modified_at || s.retrieved_at) } : {}) });
const when = (date, time) => (date ? `${date}${time ? ` at ${time}` : ''}` : '');
const rubricText = (list) =>
  list
    .map((r) => [`## ${r.name}`, ...r.criteria.map((c) => `- **${c.name || 'Criterion'}**${c.levels?.length ? `\n${c.levels.map((l) => `  - ${l.points != null ? `${l.points} pts: ` : ''}${String(l.text || '').replace(/\s+/g, ' ').trim()}`).join('\n')}` : ''}`)].join('\n'))
    .join('\n\n');
const clipText = (text, where) => {
  const t = String(text || '').replace(/\r\n/g, '\n').trim();
  return t.length > PAGE_MAX ? `${t.slice(0, PAGE_MAX)}\n\n[… cut here: the rest is in ${where || 'the original'}]` : t;
};

/**
 * The notes one class should have.
 *   c: one class of readDatabase(), or { course } alone for a class only the sync knows
 *   snapshot: the class sync's snapshot or null;  guides: { itemId: guide } or {}
 * → { brief, records: [{ key, folder, title, body, sources, created, updated, extra }] }
 * A record's body may hold «key» marks: the note that key became is linked there (resolved when writing).
 */
function recordsFor(c, snapshot = null, guides = {}) {
  const course = c.course;
  const code = course.course_code;
  const site = snapshot?.home || '';
  const snapAt = day(Object.values(snapshot?.areas || {}).map((a) => a.at).sort().pop());
  const entries = entriesOf(snapshot);
  const used = new Set();
  const entryFor = (item) => {
    const k = norm(item.title);
    const hit = entries.find((e) => !used.has(e.key) && ['dropbox', 'quizzes', 'discussions'].includes(e.area) && (norm(e.title) === k || sameWork(norm(e.title), k)) && (!e.date || !item.date || e.date === item.date)) || null;
    if (hit) used.add(hit.key);
    return hit;
  };
  const sources = new Map((c.sources || []).map((s) => [s.id, s]));
  const chapterKey = new Map((c.chapters || []).map((ch) => [String(ch.chapter_label || '').toLowerCase(), `chapter:${ch.id}`]));
  const records = [];
  const siteSource = (e) => ({ title: `${site ? new URL(site).host : 'Class site'}: ${e.title}`, ...(e.url ? { url: e.url } : {}), ...(day(e.modified) || snapAt ? { date: day(e.modified) || snapAt } : {}) });

  // ----- The site's pages and documents -----
  for (const s of c.sources || []) {
    if (!String(s.text || '').trim()) continue;
    const rubric = isRubric(s);
    records.push({
      key: `source:${s.id}`,
      folder: rubric ? 'rubrics' : 'pages',
      title: s.title || kindWord(s.source_type),
      body: [`${rubric ? 'A rubric' : `A ${kindWord(s.source_type) || 'page'}`} from ${code}'s class site, as text${s.chars > PAGE_MAX ? ' (the start of it)' : ''}.`, '', clipText(s.text, s.local_path || s.url)].join('\n'),
      sources: [srcOf(s)],
      created: day(s.retrieved_at),
      updated: day(s.modified_at || s.retrieved_at),
      extra: { class: code, type: rubric ? 'rubric' : 'page' }
    });
  }

  // ----- Graded work -----
  const assignment = (o) => {
    const { key, title, kind, date, time, points, text, wording, links = [], rubric = [], files = [], src = [], module, opens, closes, url, guide, created, updated, extra } = o;
    const lines = [`${code}: ${kindWord(kind)}${points != null && points !== '' ? `, ${points} points` : ''}.`, date ? `Due ${when(date, time)}.` : 'No due date on the class site yet.'];
    if (opens || closes) lines.push(`${opens ? `Opens ${when(...localParts(opens))}. ` : ''}${closes ? `Closes ${when(...localParts(closes))}.` : ''}`.trim());
    if (module) lines.push(`In: ${module}.`);
    if (url) lines.push(`On the class site: ${url}`);
    const own = [text, wording && wording !== text ? wording : ''].filter((x) => String(x || '').trim());
    if (own.length) lines.push('', '## Instructions, word for word', '', ...own.map((x) => clipText(x, url)));
    if (files.length) lines.push('', '## Files', '', ...files.map((f) => `- ${f.title}${f.url ? `: ${f.url}` : ''}`));
    if (guide) {
      const g = guide;
      const part = ['', "## Kea's guide", '', g.summary || ''];
      if (g.steps?.length) part.push('', ...g.steps.map((s, n) => `${n + 1}. ${s.title}: ${s.text}`));
      if (g.submit) part.push('', `Hand in: ${[g.submit.what, g.submit.where, g.submit.format, g.submit.due].filter(Boolean).join(' · ')}`);
      if (g.gaps?.length) part.push('', `Kea couldn't find: ${g.gaps.join('; ')}`);
      lines.push(...part);
    }
    const criteria = guide?.graded?.length ? [{ name: "How it's graded (Kea's guide)", criteria: guide.graded.map((x) => ({ name: `${x.criterion}${x.points != null ? ` (${x.points} pts)` : ''}`, levels: x.how ? [{ points: null, text: x.how }] : [] })) }] : [];
    const allRubric = [...rubric, ...criteria];
    if (allRubric.length) {
      records.push({ key: `rubric:${key}`, folder: 'rubrics', title: `${title}: rubric`, body: [`How «${key}» is graded.`, '', rubricText(allRubric)].join('\n'), sources: src.slice(0, 1), created, updated, extra: { class: code, type: 'rubric' } });
      links.push(`Rubric: «rubric:${key}»`);
    }
    if (links.length) lines.push('', '## Linked', '', ...links.map((l) => `- ${l}`));
    records.push({ key, folder: 'assignments', title, body: lines.join('\n'), sources: src, created, updated, extra: { class: code, type: 'assignment', work: kind, ...(date ? { due: when(date, time) } : {}), ...extra } });
  };
  for (const it of c.items || []) {
    if (!WORK.has(it.item_type)) continue;
    const e = entryFor(it);
    const mine = json(it.source_ids_json, []).map((id) => sources.get(id)).filter(Boolean);
    const links = [];
    for (const s of mine) if (String(s.text || '').trim()) links.push(`${isRubric(s) ? 'Rubric' : 'From'}: «source:${s.id}»`);
    for (const ch of json(it.covered_chapters_json, [])) {
      const k = chapterKey.get(String(ch).toLowerCase());
      if (k) links.push(`Reading: «${k}»`);
    }
    assignment({
      key: `item:${it.id}`,
      title: it.title,
      kind: it.item_type,
      date: it.date,
      time: hhmm(it.due_time),
      points: it.points ?? e?.points ?? null,
      text: e?.text || it.description || '',
      wording: it.description && e?.text ? '' : it.source_wording || '',
      links,
      rubric: e?.rubric || [],
      files: e?.files || [],
      src: [...mine.map(srcOf), ...(e ? [siteSource(e)] : []), ...(it.reference_url ? [{ title: it.reference_url_label || 'Class site', url: it.reference_url }] : [])],
      module: it.module_label || '',
      opens: e?.opens || null,
      closes: e?.closes || null,
      url: it.submission_url || e?.url || it.reference_url || '',
      guide: guides[it.id] || null,
      created: day(it.first_seen),
      updated: day(it.last_seen) || day(it.first_seen),
      extra: { item: it.id }
    });
  }
  // (Work the site lists that the database doesn't have: its own note, from the site alone.)
  for (const e of entries) {
    if (used.has(e.key) || !['dropbox', 'quizzes', 'discussions'].includes(e.area)) continue;
    assignment({ key: `site:${e.key}`, title: e.title, kind: e.kind, date: e.date, time: e.time, points: e.points, text: e.text || '', rubric: e.rubric || [], files: e.files || [], src: [siteSource(e)], opens: e.opens, closes: e.closes, url: e.url, created: snapAt, updated: day(e.modified) || snapAt });
  }

  // ----- Readings -----
  for (const ch of c.chapters || []) {
    const lines = [`${code}: ${ch.chapter_label}${ch.title ? `, ${ch.title}` : ''}.`];
    if (ch.reading_url) lines.push(`Read it: ${ch.reading_label ? `${ch.reading_label}, ` : ''}${ch.reading_url}`);
    if (ch.textbook_ref) lines.push(`In the textbook: ${ch.textbook_ref}`);
    if (ch.summary) lines.push('', ch.summary);
    const objectives = [...json(ch.objectives_json, []), ...json(ch.added_objectives_json, [])].filter(Boolean);
    if (objectives.length) lines.push('', '## Objectives', '', ...objectives.map((x) => `- ${typeof x === 'string' ? x : x.text || JSON.stringify(x)}`));
    const sections = json(ch.sections_json, []).filter(Boolean);
    if (sections.length) lines.push('', '## Sections', '', ...sections.map((x) => `- ${typeof x === 'string' ? x : x.title || x.label || JSON.stringify(x)}`));
    const vocab = [ch.vocabulary, ch.added_vocabulary].filter((x) => String(x || '').trim()).join(', ');
    if (vocab) lines.push('', '## Vocabulary', '', vocab);
    const mine = json(ch.source_ids_json, []).map((id) => sources.get(id)).filter(Boolean);
    const from = mine.filter((s) => String(s.text || '').trim()).map((s) => `- From: «source:${s.id}»`);
    if (from.length) lines.push('', '## Linked', '', ...from);
    records.push({ key: `chapter:${ch.id}`, folder: 'readings', title: `${ch.chapter_label}${ch.title ? `: ${ch.title}` : ''}`, body: lines.join('\n'), sources: [...mine.map(srcOf), ...(ch.reading_url ? [{ title: ch.reading_label || 'Reading', url: ch.reading_url }] : [])], created: day(ch.first_seen), updated: day(ch.last_seen) || day(ch.first_seen), extra: { class: code, type: 'reading' } });
  }
  const weekly = (c.items || []).filter((i) => READING.has(i.item_type));
  if (weekly.length)
    records.push({
      key: 'readings:by-week',
      folder: 'readings',
      title: 'Readings by week',
      body: [`What ${code} assigns to read, in date order.`, '', ...weekly.map((i) => `- ${i.date || 'no date'}${i.date_range_end ? ` to ${i.date_range_end}` : ''}: ${i.title}${i.resource_url ? ` (${i.resource_url})` : ''}`)].join('\n'),
      sources: uniqueSources(weekly.flatMap((i) => json(i.source_ids_json, []).map((id) => sources.get(id)).filter(Boolean)).map(srcOf)),
      updated: weekly.map((i) => day(i.last_seen)).sort().pop() || '',
      extra: { class: code, type: 'reading' }
    });
  if ((c.outcomes || []).length)
    records.push({
      key: 'readings:outcomes',
      folder: 'readings',
      title: 'Course outcomes',
      body: [`What ${code}'s syllabus says you will be able to do.`, '', ...c.outcomes.map((o) => `- ${o.ref ? `${o.ref}: ` : ''}${o.text}${o.not_tested ? ' (not tested)' : ''}`)].join('\n'),
      sources: [],
      updated: c.outcomes.map((o) => day(o.last_seen)).sort().pop() || '',
      extra: { class: code, type: 'reading' }
    });

  // ----- The site's own pages from the sync, and its announcements -----
  for (const e of entries) {
    const text = String(e.detail || e.text || '').trim();
    if ((e.area !== 'content' && e.area !== 'page') || text.length < 40) continue;
    records.push({ key: `site:${e.key}`, folder: 'pages', title: e.module ? `${e.module}: ${e.title}` : e.title, body: [`A page of ${code}'s class site, as text.`, '', clipText(text, e.url)].join('\n'), sources: [siteSource(e)], created: snapAt, updated: day(e.modified) || snapAt, extra: { class: code, type: 'page' } });
  }
  const news = entries.filter((e) => e.area === 'news').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (news.length)
    records.push({
      key: 'pages:announcements',
      folder: 'pages',
      title: 'Announcements',
      body: [`${code}'s announcements, newest first.`, ...news.slice(0, 80).map((e) => `\n## ${e.title}${e.date ? ` (${e.date})` : ''}\n\n${clipText(e.text, e.url).slice(0, 6000)}${(e.files || []).length ? `\n\nFiles: ${e.files.map((f) => `${f.title}${f.url ? ` ${f.url}` : ''}`).join('; ')}` : ''}`)].join('\n'),
      sources: news.slice(0, 20).map(siteSource),
      created: snapAt,
      updated: news.map((e) => day(e.modified) || e.date || '').sort().pop() || snapAt,
      extra: { class: code, type: 'page' }
    });

  // ----- The schedule: meetings and the other dated things -----
  const dated = (c.items || []).filter((i) => i.date && !READING.has(i.item_type));
  if (dated.length)
    records.push({
      key: 'schedule',
      folder: 'schedule',
      title: 'Schedule',
      body: [`${code}'s dated items, in order. Graded work has its own note.`, '', ...dated.map((i) => `- ${when(i.date, hhmm(i.due_time || i.start_time))}: ${WORK.has(i.item_type) ? `«item:${i.id}»` : i.title} (${kindWord(i.item_type)})${i.is_tentative ? ' (tentative)' : ''}${MEETING.has(i.item_type) && i.platform_location ? `, ${i.platform_location}` : ''}`)].join('\n'),
      sources: uniqueSources(dated.flatMap((i) => json(i.source_ids_json, []).map((id) => sources.get(id)).filter(Boolean)).map(srcOf)).slice(0, 12),
      updated: dated.map((i) => day(i.last_seen)).sort().pop() || '',
      extra: { class: code, type: 'schedule' }
    });

  // ----- The brief -----
  const work = records.filter((r) => r.folder === 'assignments').length;
  const briefLines = [
    `# ${code}${course.name ? `: ${course.name}` : ''}`,
    '',
    [course.term, course.section ? `section ${course.section}` : '', course.instructor ? `${course.instructor}${course.instructor_contact ? ` (${course.instructor_contact})` : ''}` : ''].filter(Boolean).join(' · '),
    course.start_date && course.end_date ? `Runs ${course.start_date} to ${course.end_date}.` : '',
    course.d2l_url || site ? `Class site: ${course.d2l_url || site}` : '',
    '',
    'School keeps this class’s notes here from the class site, each with its source and date:',
    `- ${work} piece${work === 1 ? '' : 's'} of graded work in notes/assignments, with rubrics in notes/rubrics`,
    `- ${records.filter((r) => r.folder === 'readings').length} reading note${records.filter((r) => r.folder === 'readings').length === 1 ? '' : 's'} in notes/readings, ${records.filter((r) => r.folder === 'pages').length} page${records.filter((r) => r.folder === 'pages').length === 1 ? '' : 's'} of the class site in notes/pages`,
    dated.length ? '- every dated item in [[schedule/schedule]]' : ''
  ];
  return { brief: briefLines.filter((l, i, a) => l || (a[i - 1] && i < a.length - 1)).join('\n').trim(), records };
}
function localParts(isoTime) {
  const d = new Date(isoTime);
  if (Number.isNaN(d.getTime())) return ['', ''];
  const p = (n) => String(n).padStart(2, '0');
  return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getHours())}:${p(d.getMinutes())}`];
}
function uniqueSources(list) {
  const seen = new Set();
  return list.filter((s) => {
    const k = `${s.url || s.path || s.title}`.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
}

// ---------- Writing them into the vault ----------
/**
 * o.vault        createVault(...) from the core
 * o.schoolDir    () => the School workspace's folder (made by the core the first time)
 * o.site         the class site's id in School's data ('school', or another site's)
 */
function createClassVault(o) {
  const { vault } = o;
  const L = { of: (dir) => path.join(dir, '.kea-vault') };
  const readState = (dir) => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(L.of(dir), STATE), 'utf8'));
      return j && j.v === VERSION ? j : { v: VERSION, notes: {}, gone: [], brief: '' };
    } catch {
      return { v: VERSION, notes: {}, gone: [], brief: '' };
    }
  };
  const writeState = (dir, st) => {
    const file = path.join(L.of(dir), STATE);
    const text = `${JSON.stringify(st, null, 1)}\n`;
    try {
      if (fs.readFileSync(file, 'utf8') === text) return false;
    } catch {}
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return true;
  };

  /** A class's project: its folder in the School workspace, made when it isn't there. */
  function project(course) {
    const folder = folderOf(course.course_code);
    if (!folder) throw new Error(`“${course.course_code}” can’t be a folder’s name.`);
    const dir = path.join(o.schoolDir(), folder);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, PROJECT_FILE);
    if (!fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify({ name: `${folder}${course.name ? ` ${course.name}` : ''}`.slice(0, 80), kind: 'personal', exclude: [], school: { code: course.course_code, site: o.site || 'school', courseId: course.id || '' } }, null, 2)}\n`);
    return vault.project(dir);
  }

  /** Put one class's records into its project. → { project, notes, wrote, kept (the student's own), removed } */
  function put(course, built) {
    const p = project(course);
    const st = readState(p.dir);
    const gone = new Set(st.gone || []);
    const have = new Map(vault.notes.all(p).map((n) => [n.id, n]));
    const ids = { ...st.notes };
    const taken = new Set([...Object.values(ids), ...have.keys()]);
    // Every record gets its note's name first, so links between them can be written.
    for (const r of built.records) {
      if (ids[r.key]) continue;
      const base = `${r.folder ? `${r.folder}/` : ''}${slug(r.title) || 'note'}`;
      let id = base;
      if (taken.has(id)) id = `${base.slice(0, 70)}-${hash(r.key).slice(0, 6)}`;
      ids[r.key] = id;
      taken.add(id);
    }
    const titles = new Map(built.records.map((r) => [r.key, r.title]));
    const link = (body) => body.replace(/«([^»]+)»/g, (_m, key) => (ids[key] && !gone.has(key) ? `[[${ids[key]}|${titles.get(key) || ids[key]}]]` : titles.get(key) || 'a note that is gone'));
    let wrote = 0;
    let kept = 0;
    for (const r of built.records) {
      const id = ids[r.key];
      const now = have.get(id);
      // A note the student deleted stays deleted; one they changed stays theirs.
      if (gone.has(r.key)) continue;
      if (!now && st.notes[r.key]) {
        gone.add(r.key);
        continue;
      }
      if (now && now.by === 'you') {
        kept++;
        continue;
      }
      const before = now ? `${now.title}\n${now.body}\n${JSON.stringify(now.sourceList)}` : null;
      const m = vault.notes.write(p, { note: id, title: r.title, body: link(r.body), sources: r.sources || [], kind: 'note', by: 'kea', created: r.created || now?.created || undefined, updated: r.updated || undefined, extra: r.extra });
      const after = vault.notes.find(p, m.id);
      if (before !== `${after.title}\n${after.body}\n${JSON.stringify(after.sourceList)}`) wrote++;
    }
    // What the class no longer has (an item the scan withdrew): its note goes, unless the student made it theirs.
    let removed = 0;
    const keys = new Set(built.records.map((r) => r.key));
    for (const [key, id] of Object.entries(ids)) {
      if (keys.has(key)) continue;
      const n = have.get(id);
      if (n && n.by !== 'you') {
        vault.notes.remove(p, id);
        removed++;
      }
      delete ids[key];
      gone.delete(key);
    }
    // The brief: Kea's until the student (or the project's own tidying) changes it.
    const brief = vault.brief.read(p).text.trim();
    const briefHash = hash(built.brief);
    let briefWrote = false;
    if (!brief || hash(brief) === st.brief) {
      if (brief !== built.brief.trim()) {
        vault.brief.write(p, built.brief);
        briefWrote = true;
      }
    }
    writeState(p.dir, { v: VERSION, code: course.course_code, site: o.site || 'school', notes: ids, gone: [...gone].sort(), brief: !brief || hash(brief) === st.brief ? briefHash : st.brief });
    return { project: p.dir, notes: built.records.length, wrote: wrote + (briefWrote ? 1 : 0), kept, removed };
  }

  /**
   * Build every class of one class database.
   *   a.db: the database file;  a.snapshot: (code) → snapshot | null;  a.guides: { itemId: guide }
   * → { classes: [{ code, project, notes, wrote, kept, removed }], notes, wrote }
   */
  async function build(a) {
    const out = [];
    for (const c of await readDatabase(a.db)) {
      try {
        out.push({ code: c.course.course_code, ...put(c.course, recordsFor(c, a.snapshot ? a.snapshot(c.course.course_code) : null, a.guides || {})) });
      } catch (err) {
        out.push({ code: c.course.course_code, error: String(err?.message || err) });
      }
    }
    return { classes: out, notes: out.reduce((n, c) => n + (c.notes || 0), 0), wrote: out.reduce((n, c) => n + (c.wrote || 0), 0) };
  }

  return { build, put, project };
}

module.exports = { createClassVault, readDatabase, recordsFor, folderOf, VERSION };
