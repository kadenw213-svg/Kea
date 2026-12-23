// Kea's own morning pre-check, done in plain code before any Claude run: it asks the class site's data feeds what each
// class has right now (announcements, grades, assignment folders, quizzes, the content list), compares that with what
// it saw last time, and finds new class shells. Claude is started only for classes where something changed, and reads
// the answers Kea saved here instead of fetching them again. A quiet day uses no Claude at all.
// D2L's API is read here directly; a Canvas school's answers come from canvas.cjs in the same shape, so everything
// below works the same for both.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
/**
 * Write `text` to `file` only when it differs from what's there (Kea 0.116.4): these files sit in the synced folder, and
 * rewriting the same bytes every half hour made every device sync them again. Returns whether it wrote.
 */
function writeIfChanged(file, text) {
  try {
    if (fs.readFileSync(file, 'utf8') === text) return false;
  } catch {}
  fs.writeFileSync(file, text);
  return true;
}
const profiles = require('./profiles.cjs');
const browser = require('./browser.cjs');
const workspace = require('./workspace.cjs');
const proc = require('../../../electron/core/packs/api.cjs').procTree;
const db = require('./db.cjs');
const personalDates = require('./personalDates.cjs');
const { compact, htmlToText } = require('./compact.cjs');

const stateFile = () => path.join(profiles.paths().dir, 'precheck.json');
const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return { courses: {}, lastFull: null };
  }
};
// Calendar items on the student's own due date: { itemId: { course, kind, title, from, to, at } } (db.cjs marks them).
const extensionsFile = () => path.join(profiles.paths().dir, 'extensions.json');
const readExtensions = () => {
  try {
    return JSON.parse(fs.readFileSync(extensionsFile(), 'utf8')) || {};
  } catch {
    return {};
  }
};
const hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex');
const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const isCanvas = () => browser.platformOf() === 'canvas';
const canvas = () => require('./canvas.cjs');
/** The class site's name in what Claude is told ("D2L lists graded work…"). */
const SITE = () => (isCanvas() ? 'Canvas' : 'D2L');

/** The newest version D2L offers of each API product ("le" for learning tools, "lp" for the platform). */
async function versions() {
  if (isCanvas()) return null;
  const r = await browser.getJson('/d2l/api/versions/');
  const out = { le: '1.74', lp: '1.47' };
  for (const p of r.data || []) if (p.ProductCode in out && p.LatestVersion) out[p.ProductCode] = p.LatestVersion;
  return out;
}

/** Every page of a D2L list that pages with a bookmark (enrollments). */
async function allPages(rel) {
  const items = [];
  let bookmark = '';
  for (let i = 0; i < 20; i++) {
    const r = await browser.getJson(rel + (bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''));
    if (!r.data) return r.status === 200 ? items : null;
    items.push(...(r.data.Items || []));
    if (!r.data.PagingInfo?.HasMoreItems) break;
    bookmark = r.data.PagingInfo.Bookmark;
  }
  return items;
}

/**
 * A D2L answer with every page: lists like quizzes come 20 at a time with a `Next` address for the rest (CHE1011's
 * Final Exam and Practice Final were past the first page, so Kea never saw them).
 */
async function getAll(rel) {
  const r = await browser.getJson(rel);
  if (!r?.data || !Array.isArray(r.data.Objects)) return r;
  const objects = [...r.data.Objects];
  let next = r.data.Next;
  for (let i = 0; next && i < 20; i++) {
    let more;
    try {
      const u = new URL(next, browser.schoolInfo().home);
      more = await browser.getJson(u.pathname + u.search);
    } catch {
      break;
    }
    if (!more?.data || !Array.isArray(more.data.Objects)) break;
    objects.push(...more.data.Objects);
    next = more.data.Next;
  }
  return { ...r, data: { ...r.data, Objects: objects, Next: null } };
}

/** One area of a class, as D2L's API answers it (a Canvas school's answer is translated into the same shape). */
async function fetchArea(area, v, ou) {
  if (isCanvas()) return canvas().area(area, ou);
  const a = AREAS[area];
  let r = await getAll(a.rel(v, ou));
  if (a.expand && r?.data) r = { ...r, data: await a.expand(v, ou, r.data) };
  return r;
}

// A real disconnection (not one failed request): the check stops rather than work from half the data.
const OFFLINE = /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_IO_SUSPENDED|ENOTFOUND/i;
// A failed request is asked again (after these waits) before it counts as "couldn't check", which starts a Claude run.
const RETRY_MS = [1500, 5000];
// Answers worth asking again: none at all, a timeout, too many requests, a server error.
const retryable = (status) => !status || status === 408 || status === 429 || status >= 500;

/**
 * fetchArea, asked again when a request fails in passing (a 500, a dropped connection). What still fails after the
 * retries is returned (or thrown) exactly as before, so it stays a reason for the check.
 */
async function fetchAreaRetry(area, v, ou, { fetch = fetchArea, wait = RETRY_MS } = {}) {
  for (let i = 0; ; i++) {
    let r = null;
    let err = null;
    try {
      r = await fetch(area, v, ou);
    } catch (e) {
      err = e;
    }
    const again = err ? !OFFLINE.test(String(err.message || err)) : !r?.data && r?.status !== 403 && r?.status !== 404 && retryable(r?.status);
    if (!again || i >= wait.length) {
      if (err) throw err;
      return r;
    }
    await new Promise((res) => setTimeout(res, wait[i]));
  }
}

/** The signed-in student's own address (a request that makes Kea sign in when the session has expired). */
const whoamiRel = (v) => (isCanvas() ? '/api/v1/users/self' : `/d2l/api/lp/${v.lp}/users/whoami`);

/**
 * What each area looks like, reduced to the parts that matter (so a changed view counter doesn't count as news).
 * `key` names each entry for the "what's new" summary.
 */
const AREAS = {
  news: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/news/`,
    list: (d) => (Array.isArray(d) ? d : []).filter((n) => !n.IsHidden),
    entry: (n) => ({ id: n.Id, title: n.Title, at: n.LastModifiedDate || n.StartDate, body: hash(n.Body?.Text || n.Body?.Html || '') }),
    label: 'announcement'
  },
  grades: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/grades/values/myGradeValues/`,
    list: (d) => (Array.isArray(d) ? d : []),
    entry: (g) => ({ id: g.GradeObjectIdentifier, title: g.GradeObjectName, grade: g.DisplayedGrade, points: g.PointsNumerator, comment: hash(g.Comments?.Text || ''), ...(isCategory(g) ? { category: true } : {}) }),
    label: 'grade'
  },
  final: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/grades/final/values/myGradeValue`,
    list: (d) => (d ? [d] : []),
    entry: (g) => ({ id: 'final', title: 'Overall grade', grade: g.DisplayedGrade }),
    label: 'overall grade'
  },
  dropbox: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/dropbox/folders/`,
    list: (d) => (Array.isArray(d) ? d : []).filter((f) => !f.IsHidden),
    entry: (f) => ({ id: f.Id, title: f.Name, due: f.DueDate, start: f.Availability?.StartDate, end: f.Availability?.EndDate }),
    label: 'assignment'
  },
  quizzes: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/quizzes/`,
    list: (d) => (d?.Objects || []).filter((q) => q.IsActive !== false),
    entry: (q) => ({ id: q.QuizId, title: q.Name, due: q.DueDate, start: q.StartDate, end: q.EndDate }),
    label: 'quiz'
  },
  // Discussion topics (graded "online assignments" are often discussions): every forum's topics, with their dates.
  discussions: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/discussions/forums/`,
    expand: async (v, ou, forums) => {
      const out = [];
      for (const f of (Array.isArray(forums) ? forums : []).filter((x) => !x.IsHidden).slice(0, 40)) {
        const r = await browser.getJson(`/d2l/api/le/${v.le}/${ou}/discussions/forums/${f.ForumId}/topics/`).catch(() => null);
        for (const t of Array.isArray(r?.data) ? r.data : []) out.push({ ...t, ForumName: f.Name });
      }
      return out;
    },
    list: (d) => (Array.isArray(d) ? d : []).filter((t) => !t.IsHidden),
    entry: (t) => ({ id: t.TopicId, title: `${t.ForumName}: ${t.Name}`, due: t.DueDate ?? null, start: t.StartDate ?? t.UnlockStartDate ?? null, end: t.EndDate ?? t.UnlockEndDate ?? null, points: t.ScoreOutOf ?? null, grade: t.GradeItemId ?? null }),
    label: 'discussion topic'
  },
  calendar: {
    rel: (v, ou) => {
      const from = new Date(Date.now() - 7 * 864e5).toISOString();
      const to = new Date(Date.now() + 240 * 864e5).toISOString();
      return `/d2l/api/le/${v.le}/${ou}/calendar/events/myEvents/?startDateTime=${from}&endDateTime=${to}`;
    },
    // Only what's still ahead: events dropping out of the window as days pass aren't changes.
    list: (d) => (Array.isArray(d) ? d : d?.Objects || []).filter((e) => new Date(e.EndDateTime || e.StartDateTime || 0) >= new Date(Date.now() - 864e5)),
    entry: (e) => ({ id: e.CalendarEventId, title: e.Title, start: e.StartDateTime, end: e.EndDateTime }),
    label: 'calendar date'
  },
  content: {
    rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/content/toc`,
    list: (d) => {
      const out = [];
      const walk = (mods) => {
        for (const m of mods || []) {
          if (m.IsHidden) continue;
          for (const t of m.Topics || []) if (!t.IsHidden) out.push({ ...t, module: m.Title });
          walk(m.Modules);
        }
      };
      walk(d?.Modules);
      return out;
    },
    // (Table-of-contents topics carry open and close dates and the graded tool they launch, not a due date.)
    entry: (t) => ({ id: t.TopicId ?? t.Identifier, title: `${t.module}: ${t.Title}`, at: t.LastModifiedDate, due: t.DueDate ?? null, start: t.StartDateTime ?? null, end: t.EndDateTime ?? null, tool: t.ToolId ?? null, grade: t.GradeItemId ?? null }),
    label: 'content page'
  }
};

/**
 * Graded work the student can't see: a grade category that counts more points than the graded items listed under it
 * (D2L lists each category followed by its items). CHE1011's Lab Reports read 10 / 155 while the lab items shown
 * added up to 30: 125 points of lab reports, done on an outside lab site with their D2L folders hidden, were counting
 * as zeros and nothing on Kea's calendar said they existed. Returns [{ category, counted, visible, hidden }].
 */
// Words that name a category's items: its own words (singular), their initials ("Online Assignments" → oa), and the
// usual short forms. An item belongs to the category above it only when its name shares one of them.
const GRADE_ALIAS = { hw: 'homework', homeworks: 'homework', exams: 'exam', test: 'exam', tests: 'exam', labs: 'lab', quizzes: 'quiz', reports: 'report', assignments: 'assignment', discussions: 'discussion' };
const gradeTokens = (name) => {
  const words = String(name || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  return words.map((w) => GRADE_ALIAS[w] || w.replace(/s$/, '')).filter((w) => !['chapter', 'the', 'and', 'of', 'for', 'd2l', 'online'].includes(w) && !/^\d+$/.test(w));
};
const SHORT = { homework: 'hw', assignment: 'asg', examination: 'exam' };
function hiddenWork(values) {
  const list = Array.isArray(values) ? values : [];
  const isCat = (g) => g.GradeObjectType === 9 || /category/i.test(g.GradeObjectTypeName || '');
  const cats = [];
  list.forEach((g, i) => {
    if (!isCat(g) || !g.PointsDenominator) return;
    const name = String(g.GradeObjectName || '').trim();
    const words = name.toLowerCase().match(/[a-z]+/g) || [];
    const tokens = new Set(gradeTokens(name));
    for (const t of [...tokens]) if (SHORT[t]) tokens.add(SHORT[t]);
    if (words.length > 1) tokens.add(words.map((w) => w[0]).join(''));
    cats.push({ at: i, category: name, counted: +g.PointsDenominator, visible: 0, tokens });
  });
  // Each item goes to the category its name names (wherever the gradebook lists it), else to none.
  list.forEach((g, i) => {
    if (isCat(g) || !g.PointsDenominator) return;
    const words = String(g.GradeObjectName || '').toLowerCase().match(/[a-z0-9]+/g) || [];
    const names = new Set([...gradeTokens(g.GradeObjectName), ...words]);
    const hits = cats.filter((c) => [...names].some((w) => c.tokens.has(w) || [...c.tokens].some((t) => t.length >= 2 && w.startsWith(t) && (w.length > t.length + 2 || /^\d+$/.test(w.slice(t.length))))));
    if (!hits.length) return;
    // Several match: the nearest one listed above it.
    const above = hits.filter((c) => c.at < i).sort((x, y) => y.at - x.at)[0] || hits[0];
    above.visible += +g.PointsDenominator;
  });
  return cats
    .filter((c) => c.counted - c.visible > 0.5)
    .map((c) => ({ category: c.category, counted: c.counted, visible: c.visible, hidden: Math.round((c.counted - c.visible) * 100) / 100 }));
}
const hiddenWords = (h) => `the "${h.category}" grade category counts ${h.counted} points, but the graded items you can see under it add up to ${h.visible}: ${h.hidden} points of work you can't see are counting (hidden assignments, an outside platform, or zeros not shown yet)`;

// ---------- Outside platforms: every one a class links to, and when Kea last read it ----------
// Platforms where graded work (and its due dates) can live outside D2L. A class linking to one that no scan has opened
// in a week is a reason for the daily check to open it and match its assignments to the calendar: the CHE1011 lab
// reports lived on Science Interactive and were lost because nothing ever looked there.
const PLATFORM_KINDS = [
  { re: /aleks/i, host: 'aleks.com', name: 'ALEKS' },
  { re: /science ?interactive|holscience|\bhol\b|myhol/i, host: 'holscience.com', hosts: ['holscience.com', 'scienceinteractive.com'], name: 'Science Interactive' },
  { re: /connect|mcgraw|mheducation/i, host: 'mheducation.com', name: 'McGraw Hill Connect' },
  { re: /pearson|mylab|mastering/i, host: 'pearson.com', name: 'Pearson' },
  { re: /cengage|webassign|mindtap/i, host: 'cengage.com', hosts: ['cengage.com', 'webassign.net', 'cengagenow.com'], name: 'Cengage' },
  { re: /zybooks/i, host: 'zybooks.com', name: 'zyBooks' },
  { re: /perusall/i, host: 'perusall.com', name: 'Perusall' },
  { re: /wileyplus|wiley/i, host: 'wiley.com', name: 'Wiley' },
  { re: /macmillan|achieve/i, host: 'macmillanlearning.com', name: 'Macmillan' },
  { re: /labster/i, host: 'labster.com', name: 'Labster' }
];
/** The outside platforms a class's content links to: [{ name, host, launch, title }]. */
function classPlatforms(toc) {
  const found = new Map();
  const walk = (mods) => {
    for (const m of mods || []) {
      if (m.IsHidden) continue;
      for (const t of m.Topics || []) {
        if (t.IsHidden) continue;
        const lti = t.ActivityType === 7 || /type=lti|\/lti\//i.test(t.Url || '');
        // A launch tool is known by its name (and, on Canvas, the tool's own address); a plain link only by where it goes.
        const text = lti ? `${t.Title || ''} ${t.Url || ''} ${t.KeaToolUrl || ''}` : String(t.Url || '').replace(/^https?:\/\//i, '').split('/')[0];
        // (A publisher's video or media file is something to watch, not a place work is assigned.)
        if (!lti && /:\/\/(media|video|player|cdn)[.-]|\.(mp4|mp3|pdf)(\?|$)/i.test(t.Url || '')) continue;
        const kind = PLATFORM_KINDS.find((k) => k.re.test(text));
        if (kind && (lti || /^https?:/i.test(t.Url || '')) && !found.has(kind.host)) found.set(kind.host, { ...kind, re: undefined, launch: t.Url || '', title: t.Title || '' });
      }
      walk(m.Modules);
    }
  };
  walk(toc?.Modules);
  return [...found.values()];
}
/**
 * The class's own way into an outside platform (its D2L launch tool or course enrollment link), for a link to that
 * platform's generic sign-in page: those fail on their own (Science Interactive answers "No instance_id in the
 * session!") because the platform only knows the class when it's opened from the class site. Null when it's not one.
 */
function classLaunch(code, url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const kind = PLATFORM_KINDS.find((k) => (k.hosts || [k.host]).some((x) => host === x || host.endsWith(`.${x}`)));
  if (!kind) return null;
  const base = path.join(profiles.paths().workspace, 'data', 'digests', 'kea-precheck');
  let days = [];
  try {
    days = fs.readdirSync(base).sort().reverse();
  } catch {}
  for (const d of days.slice(0, 7)) {
    let toc;
    try {
      toc = JSON.parse(fs.readFileSync(path.join(base, d, `${code}-content.json`), 'utf8'));
    } catch {
      continue;
    }
    const hit = classPlatforms(toc).find((x) => x.host === kind.host);
    if (!hit?.launch) return null;
    if (/^https?:/i.test(hit.launch)) return { url: hit.launch, label: `Open ${kind.name} from your class` };
    const home = browser.schoolInfo().home;
    return home ? { url: new URL(hit.launch, home).href, label: `Open ${kind.name} from your class` } : null;
  }
  return null;
}

/**
 * How an assignment says it's done on a platform ("SI PDF & Notebook", "Take the exam in ALEKS"), by the platform's
 * host. ("SI" only in capitals: it's Science Interactive's own short name in class schedules.)
 */
const ITEM_MATCH = {
  'holscience.com': { re: '\bSI\b|[Ss]cience ?[Ii]nteractive|[Hh][Oo][Ll] ?[Ss]cience|myhol', flags: '' },
  'aleks.com': { re: '\baleks\b', flags: 'i' }
};
const platformLinksFile = () => path.join(profiles.paths().dir, 'platform-links.json');

/**
 * Every class's outside platforms with the class's own way in (its D2L launch tool or enrollment link, made absolute),
 * saved for the calendar: each assignment done on one of them gets a link to it (db.cjs). By Kea itself, no Claude.
 */
function savePlatformLinks(dir, list) {
  try {
    const home = browser.schoolInfo().home;
    const byCourse = {};
    for (const c of list) {
      let toc = null;
      try {
        toc = JSON.parse(fs.readFileSync(path.join(dir, `${c.code}-content.json`), 'utf8'));
      } catch {}
      if (!toc) continue;
      byCourse[c.code] = classPlatforms(toc)
        .filter((pl) => pl.launch)
        .map((pl) => {
          const kind = PLATFORM_KINDS.find((k) => k.host === pl.host);
          const m = ITEM_MATCH[pl.host] || { re: kind ? kind.re.source : pl.name, flags: 'i' };
          let url = pl.launch;
          try {
            url = new URL(pl.launch, home || undefined).href;
          } catch {}
          return { name: pl.name, host: pl.host, url, title: pl.title, match: m.re, flags: m.flags };
        });
    }
    let prev = {};
    try {
      prev = JSON.parse(fs.readFileSync(platformLinksFile(), 'utf8')).byCourse || {};
    } catch {}
    // (A class whose content couldn't be read this time keeps what was found before.)
    fs.writeFileSync(platformLinksFile(), JSON.stringify({ checked: new Date().toISOString(), byCourse: { ...prev, ...byCourse } }, null, 1));
    saveD2lPlaces(dir, list, home);
  } catch (err) {
    console.error('Platform links', err);
  }
}

/**
 * Every class's own D2L places for work, each with its direct page: assignment folders (to hand in), quizzes (to take)
 * and discussion topics (to post in), hidden ones left out. The calendar links each assignment to its place (db.cjs),
 * so it never has to be found in D2L's lists. By Kea itself, no Claude.
 */
function saveD2lPlaces(dir, list, home) {
  const file = path.join(profiles.paths().dir, 'd2l-places.json');
  let prev = {};
  try {
    prev = JSON.parse(fs.readFileSync(file, 'utf8')).byCourse || {};
  } catch {}
  const byCourse = {};
  for (const c of list) {
    if (!c.ou || !home) continue;
    const read = (area) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, `${c.code}-${area}.json`), 'utf8'));
      } catch {
        return null;
      }
    };
    const abs = (rel) => new URL(rel, home).href;
    const places = [];
    // (Canvas gives each piece of work its own page address.)
    for (const f of AREAS.dropbox.list(read('dropbox'))) places.push({ area: 'dropbox', id: f.Id, name: f.Name, url: f.KeaUrl || abs(`/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${f.Id}&grpid=0&isprv=0&bp=0&ou=${c.ou}`) });
    for (const q of AREAS.quizzes.list(read('quizzes'))) places.push({ area: 'quiz', id: q.QuizId, name: q.Name, url: q.KeaUrl || abs(`/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${q.QuizId}&ou=${c.ou}`) });
    for (const t of AREAS.discussions.list(read('discussions'))) places.push({ area: 'discussion', id: t.TopicId, name: `${t.ForumName}: ${t.Name}`, url: t.KeaUrl || abs(`/d2l/le/${c.ou}/discussions/topics/${t.TopicId}/View`) });
    if (places.length) byCourse[c.code] = places;
  }
  fs.writeFileSync(file, JSON.stringify({ checked: new Date().toISOString(), byCourse: { ...prev, ...byCourse } }, null, 1));
}

const lastRead = (host) =>
  Object.entries(browser.platformsRead())
    .filter(([h]) => (PLATFORM_KINDS.find((k) => k.host === host)?.hosts || [host]).some((x) => h === x || h.endsWith(`.${x}`)))
    .map(([, at]) => at)
    .sort()
    .pop() || null;

/** What changed in one area since last time, in words: "2 new announcements: Exam 3 moved; Lab 8 notes". */
function describe(area, before, now, label = AREAS[area].label) {
  const old = new Map((before || []).map((e) => [String(e.id), e]));
  const added = now.filter((e) => !old.has(String(e.id)));
  const changed = now.filter((e) => old.has(String(e.id)) && hash(old.get(String(e.id))) !== hash(e));
  const names = (list) => list.slice(0, 6).map((e) => e.title).join('; ') + (list.length > 6 ? `; and ${list.length - 6} more` : '');
  const parts = [];
  if (added.length) parts.push(`${added.length} new ${label}${added.length > 1 ? 's' : ''}: ${names(added)}`);
  if (changed.length) parts.push(`${changed.length} changed ${label}${changed.length > 1 ? 's' : ''}: ${names(changed)}`);
  return parts;
}

/**
 * The pre-check. Returns { signedIn, dir, newShells, changed: {CODE: [what changed]}, quiet: [CODE], full, commit() }.
 * `commit()` saves what was seen as the new baseline: call it only after the Claude run that handled it succeeded,
 * so a failed run is retried tomorrow instead of being forgotten.
 */
async function run({ fullEveryDays = 3, force = false } = {}) {
  const st = await browser.status();
  if (!st.setUp) return { signedIn: false, setUp: false };
  const p = profiles.paths();
  const dir = path.join(p.workspace, 'data', 'digests', 'kea-precheck', day());
  fs.mkdirSync(dir, { recursive: true });
  const save = (name, data) => {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 1));
    // Claude reads the trimmed copy (a third of the size); Kea's own code reads the full answer.
    if (name !== 'summary.json') fs.writeFileSync(path.join(dir, name.replace(/\.json$/, '.min.json')), JSON.stringify(compact(data, browser.schoolInfo().home)));
  };

  const v = await versions();
  // A request that needs a signed-in student: when the session has expired, Kea signs in here (with the saved login,
  // or by showing its window), exactly as it would for a scan.
  if (!st.signedIn) await browser.getJson(whoamiRel(v)).catch(() => null);
  if (!(await browser.status()).signedIn) return { signedIn: false, setUp: true };

  // New class shells: the engine decides which enrollments are real, not-yet-imported classes.
  let newShells = [];
  const enrollments = isCanvas() ? await canvas().enrollments() : await allPages(`/d2l/api/lp/${v.lp}/enrollments/myenrollments/?orgUnitTypeId=3`);
  // Classes the student withdrew from (withdrawn.cjs): a W grade marks one; a class gone from this term's list is only
  // suspected, and asked about from its second day. A list that couldn't be read (null) decides nothing.
  try {
    const W = require('./withdrawn.cjs');
    const termCourses = await db.termCourses(p.db);
    const a = W.assess({ courses: termCourses, enrollments, grades: readGrades().byCourse || {}, today: day() });
    const r = W.record(p.dir, a, day());
    // Classes that are over or dropped send no alerts (alertRules.cjs).
    const rules = require('./alertRules.cjs');
    rules.setInactive(rules.inactiveCodes({ courses: termCourses, withdrawnLog: W.read(p.dir).log, today: day() }));
    // A class the student can't get into any more (before it ends) is dropped: told once, with Undo on the class.
    for (const s of r.dropped || [])
      inboxNote({
        id: `dropped:${s.courseId}`,
        kind: 'update',
        course: s.code,
        title: `${s.code} is marked dropped`,
        body: `${s.reason === 'not listed' ? `Your class site no longer lists ${s.code} among this term's classes` : `Your class site no longer lets you into ${s.code}`}, so Kea treats it as dropped: no more reminders, Missing items or alerts from it. Its past work and grades stay. If you're still in it, open the class in Kea and choose Undo.`
      });
  } catch (err) {
    console.error('Withdrawn classes', err);
  }
  if (enrollments) {
    const file = path.join(p.workspace, 'data', 'digests', `enrollments-${day()}.json`);
    fs.writeFileSync(file, JSON.stringify({ Items: enrollments }));
    const uv = await workspace.findUv();
    const r = await proc.runHidden(uv, ['run', 'academic-sync', 'shells-check', '--file', file], { cwd: p.workspace, env: workspace.engineEnv(uv) });
    try {
      newShells = JSON.parse(r.out.slice(r.out.indexOf('[')));
    } catch {}
  }

  const state = readState();
  const next = { courses: { ...state.courses }, lastFull: state.lastFull };
  let offline = '';
  const full = force || !state.lastFull || (Date.now() - new Date(state.lastFull).getTime()) / 864e5 >= fullEveryDays - 0.1;
  const changed = {};
  const quiet = [];
  // Folders and quizzes with the student's own due date (an extension), and the calendar items they moved.
  const personal = [];
  const extensions = readExtensions();
  for (const c of await db.watchList(p.db)) {
    const before = state.courses[c.code] || {};
    const seen = {};
    const reasons = [];
    for (const [area, a] of Object.entries(AREAS)) {
      let r;
      try {
        r = await fetchAreaRetry(area, v, c.ou);
      } catch (err) {
        // (Only a real disconnection, not a single failed request: the check already reached the class site.)
        if (OFFLINE.test(String(err.message || err))) offline = offline || String(err.message || err).slice(0, 60);
        reasons.push(`couldn't check ${area} (${String(err.message || err).slice(0, 80)})`);
        continue;
      }
      // Areas a class doesn't use, or students can't list, answer 403/404: nothing to watch there.
      if (r.status === 403 || r.status === 404) continue;
      if (!r.data) {
        reasons.push(`couldn't check ${area} (${SITE()} answered ${r.status})`);
        continue;
      }
      // The student's own due dates (an extension shows only on their Assignments and Quizzes pages).
      if (personalDates.LISTS[area] && !isCanvas() && a.list(r.data).length) {
        try {
          const html = await browser.pageHtml(personalDates.LISTS[area].rel(c.ou), /\bDue\b/);
          for (const d of personalDates.apply(area, r.data, html)) personal.push({ course: c.code, area, ...d });
        } catch (err) {
          console.error('Personal dates', err);
        }
      }
      save(`${c.code}-${area}.json`, r.data);
      seen[area] = a.list(r.data).map(a.entry);
      if (before[area]) reasons.push(...describe(area, before[area], seen[area]));
      else if (Object.keys(before).length) reasons.push(`first look at ${area}`);
      // Points counting for work that isn't listed: the daily check finds out what it is when it first appears or
      // grows (the folders usually stay hidden, so the same gap isn't sent to Claude again every day).
      if (area === 'grades') {
        seen.hiddenWork = hiddenWork(r.data);
        const was = new Map((before.hiddenWork || []).map((h) => [h.category, h.hidden]));
        for (const h of seen.hiddenWork) if (was.get(h.category) !== h.hidden) reasons.push(`Hidden graded work: ${hiddenWords(h)}. Find what it is (course schedule, outside platform, hidden folders), make sure every piece is on the calendar, and tell the student which ones are missing`);
      }
    }
    // Everything D2L lists matched to the calendar (Kea's own check, no Claude), each item's D2L instructions and
    // rubric copied into its details (kept current when the instructor edits them); a missing or misdated item is a
    // reason for today's check to fix it, when it's new (an open one isn't re-sent every day; it's in the Inbox).
    try {
      const uv = await workspace.findUv();
      const rr = await proc.runHidden(uv, ['run', 'academic-sync', 'd2l-reconcile', '--course', c.code, '--dir', dir, '--add-missing', '--fix-details', '--fill-instructions', '--fill-links', '--restore-hidden', '--apply-extensions', '--json'], { cwd: p.workspace, env: { ...workspace.engineEnv(uv), KEA_RUN_ID: day(), KEA_TASK: 'precheck' } });
      const rec = JSON.parse(rr.out.slice(rr.out.indexOf('{')));
      const restored = new Set((rec.restored || []).map((h) => h.item_id));
      noteSiteChanges(c.code, rec);
      // Extended for this student: the calendar item is on their date now (the reconcile moved it), marked extended.
      for (const [id, x] of Object.entries(extensions)) if (x.course === c.code) delete extensions[id];
      for (const x of rec.extended || []) {
        extensions[x.item_id] = { course: c.code, kind: x.kind, title: x.title, from: x.from || null, to: x.to, later: x.later ?? null, at: new Date().toISOString() };
        if (x.moved) inboxNote({ id: `extended:${x.item_id}:${x.to}`, course: c.code, kind: 'update', title: `${x.later === false ? 'Your own due date' : 'Extended'}: ${x.item_title}`, body: `${SITE()} shows your own due date for ${x.kind === 'quiz' ? 'the quiz' : 'the assignment'} "${x.title}": ${x.to_text}${x.from ? ` (the class's is ${x.from_text})` : ''}. It's on your calendar on your date.` });
      }
      const found = [
        ...(rec.unmatched || []).map((u) => `${u.kind} "${u.title}" (${u.d2l_date || 'no date'}) isn't on the calendar [${u.key}]`),
        ...(rec.drift || []).map((d) => `"${d.title}" is on the calendar for ${d.item_date} but ${SITE()} says ${d.d2l_date} [${d.key}]`),
        // Graded work that had been cancelled (only put back by a run that checks why) and graded-looking items folded
        // into a reading week that D2L doesn't list yet: each judged once.
        ...(rec.hidden || []).filter((h) => !restored.has(h.item_id)).map((h) => `${SITE()} lists ${h.kind} "${h.title}" as graded work but its calendar item was ${h.how}: restore it (item-restore ${h.item_id.slice(0, 8)} --reason ...) unless the cancellation still holds [${h.key}]`),
        ...(rec.suspects || []).map((x) => `"${x.title}" (${x.date || 'no date'}) looks like graded work but was folded into "${x.replaced_by}" (${x.how}): item-restore ${x.item_id.slice(0, 8)} --as-type <kind> --reason ... if it's graded, else coverage-dismiss --key ${x.key} --note "not graded: ..." [${x.key}]`)
      ];
      // Put back by the check itself (D2L's gradebook says they're graded): the student hears about it, with why.
      for (const h of rec.restored || [])
        inboxNote({ id: `restored:${h.item_id}`, course: c.code, kind: 'needs_you', title: `Back on your calendar: ${h.item_title}`, body: `${SITE()} lists it as graded work (${h.kind} "${h.title}"), but it had been ${h.how}${h.replaced_by ? `, folded into "${h.replaced_by}"` : ''}. It's back on your calendar; check its due date on the class site.` });
      seen.reconcile = found;
      const was = new Set(before.reconcile || []);
      const fresh = found.filter((f) => !was.has(f));
      if (fresh.length) reasons.push(`${SITE()} lists graded work the calendar doesn't match: ${fresh.slice(0, 8).join('; ')}. Kea already added every assignment folder, quiz and discussion it could from ${SITE()}'s own records; these are the ones it couldn't be sure of. Add each one (extract it from a file with the ${SITE()} wording and date), correct its date, or dismiss it with coverage-dismiss --key <key> and the reason`);
    } catch (err) {
      console.error('Reconcile', err);
    }
    // The tests' chapter links, checked against the class's real chapters (the one step here that writes the class
    // database, so it runs in turn); then the class's files, test reviews and test notes are collected behind the
    // check, by code, without holding it up.
    await repairTestLinks(c.code).catch((err) => console.error('Test links', c.code, err));
    collectLater(c.code, c.ou, dir);
    // Outside platforms this class uses that no scan has read in a week (asked once a week per platform).
    try {
      const toc = JSON.parse(fs.readFileSync(path.join(dir, `${c.code}-content.json`), 'utf8'));
      const told = { ...(before.platformTold || {}) };
      const plats = classPlatforms(toc);
      seen.platforms = plats.map((pl) => ({ name: pl.name, host: pl.host, launch: pl.launch, last: lastRead(pl.host) }));
      for (const pl of seen.platforms) {
        const stale = !pl.last || Date.now() - Date.parse(pl.last) > 7 * 864e5;
        const recently = told[pl.host] && Date.now() - Date.parse(told[pl.host]) < 7 * 864e5;
        if (stale && !recently) {
          reasons.push(`Outside platform not checked ${pl.last ? `since ${pl.last.slice(0, 10)}` : 'yet'}: ${pl.name} (${pl.host}). Open it with d2l_open through the class's own link (${pl.launch || 'find it in the course content'}), read its assignment list with due dates (and status), and make sure every one is on the calendar with the platform's date; if it needs its own sign-in, tell the student`);
          told[pl.host] = new Date().toISOString();
        }
      }
      seen.platformTold = told;
    } catch {}
    next.courses[c.code] = { ...before, ...seen };
    if (!Object.keys(before).length) reasons.unshift('first check by Kea');
    if (reasons.length || full) changed[c.code] = reasons.length ? reasons : ['regular full check (messages and outside platforms)'];
    else quiet.push(c.code);
  }
  if (offline) return { signedIn: true, setUp: true, offline, newShells: [], changed: {}, quiet: [], commit: () => {} };
  try {
    fs.writeFileSync(extensionsFile(), JSON.stringify(extensions, null, 1));
  } catch {}
  if (full) next.lastFull = new Date().toISOString();
  save('summary.json', { checked: new Date().toISOString(), full, changed, quiet, newShells });
  await refreshSubmissions(dir, v, await db.watchList(p.db)).catch((err) => console.error('Submissions', err));
  savePlatformLinks(dir, await db.watchList(p.db));
  const ous = Object.fromEntries((await db.watchList(p.db)).map((c) => [c.code, c.ou]));
  updateGrades(dir, ous);
  updateInbox(dir, ous);
  // Past work Kea still can't confirm either way (no grade, folder, quiz attempt or post it can see): each asked of
  // Claude once, to look up where it's done (an outside platform's list or gradebook) and record what it finds.
  try {
    const iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    let done = {};
    try {
      done = JSON.parse(fs.readFileSync(p.state, 'utf8')).done || {};
    } catch {}
    const SKIP = new Set(['weekly_reading', 'reading', 'lecture', 'lab', 'recitation', 'seminar', 'office_hours', 'break', 'no_class', 'administrative_deadline']);
    const open = (await db.items(p.db, p.textbooks, done, { from: iso(-45), to: iso(-2) })).filter((i) => !SKIP.has(i.type) && !i.handIn && !i.done && !i.optional);
    for (const code of [...new Set(open.map((i) => i.courseCode))]) {
      const course = (next.courses[code] = next.courses[code] || {});
      const asked = new Set(course.askedUnconfirmed || []);
      const ask = open.filter((i) => i.courseCode === code && !asked.has(i.id)).slice(0, 12);
      if (!ask.length) continue;
      course.askedUnconfirmed = [...asked, ...ask.map((i) => i.id)].slice(-300);
      (changed[code] = (changed[code] || []).filter((r) => !/^regular full check/.test(r))).push(
        `Past work Kea can't confirm was done (due over two days ago; ${SITE()} shows no grade, hand-in, quiz attempt or post for it): ${ask.map((i) => `"${i.title}" (${i.date}, item ${i.id})`).join('; ')}. Look each one up where it's done (its outside platform's assignment list or gradebook, such as Science Interactive or ALEKS, or its ${SITE()} page) and record what you see with grade-snapshot-add --course ${code} --title "<the calendar's title, exactly>" --week-start <the Monday of its due week> --item-id <id>, adding --missing if it wasn't done and --score-percent if there's a score. Record nothing you can't see; if a platform needs the student to sign in, say so once`
      );
      const qi = quiet.indexOf(code);
      if (qi >= 0) quiet.splice(qi, 1);
    }
  } catch (err) {
    console.error('Unconfirmed', err);
  }
  // Missing and late work: each item once, as its own alert (the same rule the screens use: past due, not checked off,
  // not shown graded with a score). The first few pop up; the rest wait in Notifications. Never for a dropped or
  // finished class.
  try {
    const rules = require('./alertRules.cjs');
    if (require('../../../electron/core/packs/api.cjs').settings.get('scholar.notifyMissing', true) !== false) {
      const iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
      let done = {};
      try {
        done = JSON.parse(fs.readFileSync(p.state, 'utf8')).done || {};
      } catch {}
      const toldFile = path.join(p.dir, 'missing-told.json');
      let told = [];
      try {
        told = JSON.parse(fs.readFileSync(toldFile, 'utf8'));
      } catch {}
      const recent = await db.items(p.db, p.textbooks, done, { from: iso(-10), to: iso(0) });
      const gone = new Set([...require('./withdrawn.cjs').active(p.dir).keys()]);
      const list = rules.missingToTell(
        recent.map((i) => ({ ...i, withdrawn: gone.has(i.courseId) })),
        { told, inactive: new Set(recent.map((i) => i.courseCode).filter((c) => rules.isInactive(c))) }
      );
      list.forEach((it, i) => {
        const when = new Date(`${it.date}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        const note = { id: `missing:${it.id}`, kind: 'missed', course: it.courseCode, title: `Missing: ${it.title}`, body: `It was due ${when}${it.due ? ` at ${it.due}` : ''} and isn't checked off. If you handed it in, check it off in Kea; if it's still open, it may not be too late.`, url: it.url || '', links: (it.links || []).filter((l) => l.kind === 'submit').slice(0, 1).map((l) => ({ label: 'Open', url: l.url })) };
        if (i < 3) inboxNote(note);
        else addInboxItems([{ ...note, at: new Date().toISOString() }]);
      });
      if (list.length) fs.writeFileSync(toldFile, JSON.stringify([...told, ...list.map((i) => String(i.id))].slice(-1000)));
    }
  } catch (err) {
    console.error('Missing work alerts', err);
  }
  // Upcoming work Kea has no instructions or rubric for: Claude looks first (its guide run, forced), a set number of
  // times; only if that finds nothing is the student told, once, what's missing and where to look (gapAgent.cjs).
  try {
    const G = require('./gapAgent.cjs');
    const guides = require('./guides.cjs');
    const study = require('./study.cjs');
    const iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    let done = {};
    try {
      done = JSON.parse(fs.readFileSync(p.state, 'utf8')).done || {};
    } catch {}
    const gone = new Set([...require('./withdrawn.cjs').active(p.dir).keys()]);
    const soon = (await db.items(p.db, p.textbooks, done, { from: iso(0), to: iso(14) })).map((i) => ({ ...i, withdrawn: gone.has(i.courseId) || require('./alertRules.cjs').isInactive(i.courseCode) }));
    const files = await db.itemSources(p.db, soon.map((i) => i.id), 2000).catch(() => ({}));
    const all = study.guidesAll();
    const attempts = Number(require('../../../electron/core/packs/api.cjs').settings.get('scholar.gapAttempts', 1)) || 1;
    const r = G.plan(soon, (it) => ({ hasRubric: !!guides.rubricFor(it.courseCode, it), hasFiles: (files[it.id] || []).some((s) => (s.text || '').trim().length > 40), guide: all[it.id] || null }), G.read(p.dir), { attempts });
    G.write(p.dir, r.state);
    for (const x of r.research) require('./runner.cjs').run('guides', `${x.it.courseCode.replace(/[^\w-]/g, '')} ${String(x.it.id).replace(/[^\w-]/g, '')} force`, 'gaps');
    for (const x of r.tell) inboxNote(G.message(x.it, x.what, SITE()));
  } catch (err) {
    console.error('Gap research', err);
  }
  // Graded work with no link at all (no document, no hand-in page, no platform), due within about a month either way:
  // each asked of Claude once, to find where it's done, its document and where it's handed in.
  try {
    const iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    const SKIP = new Set(['weekly_reading', 'reading', 'lecture', 'lab', 'recitation', 'seminar', 'office_hours', 'break', 'no_class', 'administrative_deadline']);
    // (No link at all, or handed in somewhere but with no document or instructions to do it from: a lab handout with
    // only its folder.)
    const LIST = /folders_list|\/dropbox\/dropbox\.d2l|discussions\/List|quizzing\.d2l\?ou|quizzes_list|\/courses\/\d+\/(assignments|quizzes|discussion_topics|announcements|modules|grades)\/?([?#]|$)/i;
    const noDoc = (i) =>
      ['assignment', 'lab_handout', 'paper', 'project'].includes(i.type) &&
      !i.links.some((l) => l.kind !== 'submit' && !LIST.test(l.url)) &&
      !(i.platformLinks || []).length &&
      // (A lab handout is a sheet to fill in: instructions alone aren't it.)
      (i.type === 'lab_handout' || ![i.description, i.sourceWording].some((t) => t && t.replace(i.title, '').trim().length > 60));
    const bare = (await db.items(p.db, p.textbooks, {}, { from: iso(-14), to: iso(28) })).filter((i) => !SKIP.has(i.type) && ((!i.links.length && !(i.platformLinks || []).length) || noDoc(i)));
    for (const code of [...new Set(bare.map((i) => i.courseCode))]) {
      const course = (next.courses[code] = next.courses[code] || {});
      const asked = new Set(course.askedNoLinks || []);
      const ask = bare.filter((i) => i.courseCode === code && !asked.has(i.id)).slice(0, 12);
      if (!ask.length) continue;
      course.askedNoLinks = [...asked, ...ask.map((i) => i.id)].slice(-300);
      (changed[code] = (changed[code] || []).filter((r) => !/^regular full check/.test(r))).push(
        `Graded work missing what it takes to do it (no link at all, or no document or instructions): ${ask.map((i) => `"${i.title}" (${i.date}, item ${i.id})`).join('; ')}. For each, find on the class site where it's done (an outside platform's page through the class's own launch link, like Science Interactive or ALEKS), its document or handout (the lab report or assignment sheet to download), and its hand-in folder, and save every one you find with render <id> --reference-url/--resource-url/--submission-url (and their labels) --save. If the hand-in folder is hidden or not open yet, say so in the item's description`
      );
      const qi = quiet.indexOf(code);
      if (qi >= 0) quiet.splice(qi, 1);
    }
  } catch (err) {
    console.error('Unlinked', err);
  }
  return {
    signedIn: true,
    setUp: true,
    dir: path.relative(p.workspace, dir),
    newShells,
    changed,
    quiet,
    full,
    commit: () => fs.writeFileSync(stateFile(), JSON.stringify(next))
  };
}

// ---------- What's been handed in (so "missing" means missing) ----------
/** A gradebook category row (its total), not a graded item: D2L's GradeObjectType 9. */
const isCategory = (g) => g?.GradeObjectType === 9 || /^category$/i.test(String(g?.GradeObjectTypeName || ''));

/** The signed-in student's user id on the class site (for telling their own posts apart), read once. */
// (One per class site: the same person has another id at another school.)
const myIds = new Map();
async function whoami(v) {
  if (isCanvas()) return canvas().me();
  const site = profiles.active();
  if (myIds.get(site)) return myIds.get(site);
  const r = await browser.getJson(`/d2l/api/lp/${v.lp}/users/whoami`).catch(() => null);
  myIds.set(site, r?.data?.Identifier || null);
  return myIds.get(site);
}

const submissionsFile = () => path.join(profiles.paths().dir, 'submissions.json');

/**
 * From the answers the pre-check saved: every graded item counts as handed in, and each assignment folder due in the
 * last four weeks (or the next two) is asked whether it has a submission from the student. Saved per class as
 * { title, state: 'graded' | 'submitted' | 'not_submitted' } for Kea's calendar to match against its items.
 */
async function refreshSubmissions(dir, v, list) {
  let prev = {};
  try {
    prev = JSON.parse(fs.readFileSync(submissionsFile(), 'utf8')).byCourse || {};
  } catch {}
  const byCourse = {};
  // When each piece of work opens on the class site (its unlock date), for work that isn't open yet.
  const opens = {};
  const now = Date.now();
  for (const c of list) {
    const out = [];
    const read = (area) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, `${c.code}-${area}.json`), 'utf8'));
      } catch {
        return null;
      }
    };
    for (const g of AREAS.grades.list(read('grades'))) {
      // (A category's total, "Module 1: 100 %", is a group of grades, never one piece of work.)
      if (isCategory(g)) continue;
      if (g.PointsNumerator != null || (g.DisplayedGrade && String(g.DisplayedGrade).trim() && !/^-+$/.test(g.DisplayedGrade))) out.push({ title: g.GradeObjectName, state: 'graded' });
    }
    const known = new Map((prev[c.code] || []).filter((x) => x.folder).map((x) => [x.folder, x]));
    for (const f of AREAS.dropbox.list(read('dropbox'))) {
      // (A folder with only a closing date, like an exam's work upload, is checked by that date.)
      const dueAt = f.DueDate || f.Availability?.EndDate;
      const due = dueAt ? new Date(dueAt).getTime() : null;
      // Canvas: the assignment carries the student's submission. Handed in only with a submission time; missing only
      // when it's past due (or Canvas itself says missing) and wasn't excused.
      if ('KeaSubmission' in f) {
        const s = f.KeaSubmission;
        if (s?.submitted_at) out.push({ title: f.Name, folder: f.Id, state: 'submitted', at: s.submitted_at });
        else if (s && !s.excused && due && due < now && due > now - 28 * 864e5 && (s.missing || s.workflow_state === 'unsubmitted')) out.push({ title: f.Name, folder: f.Id, state: 'not_submitted' });
        continue;
      }
      if (!due || due < now - 28 * 864e5 || due > now + 14 * 864e5) {
        if (known.has(f.Id)) out.push(known.get(f.Id));
        continue;
      }
      // Once handed in, it stays handed in: no need to ask again.
      if (known.get(f.Id)?.state === 'submitted') {
        out.push(known.get(f.Id));
        continue;
      }
      const r = await browser.getJson(`/d2l/api/le/${v.le}/${c.ou}/dropbox/folders/${f.Id}/submissions/mysubmissions/`).catch(() => null);
      if (!r?.data) continue;
      const subs = (Array.isArray(r.data) ? r.data : []).flatMap((e) => e.Submissions || []);
      if (subs.length) out.push({ title: f.Name, folder: f.Id, state: 'submitted', at: subs[subs.length - 1].SubmissionDate });
      else if (due < now) out.push({ title: f.Name, folder: f.Id, state: 'not_submitted' });
    }
    // Quizzes and discussions due in the last four weeks: whether the student made an attempt or posted (once seen,
    // it stays seen). A discussion's thread starts are its initial posts; replies are its response posts.
    const knownBy = new Map((prev[c.code] || []).filter((x) => x.ref).map((x) => [x.ref, x]));
    const recent = (at) => at && Date.parse(at) < now && Date.parse(at) > now - 28 * 864e5;
    for (const q of AREAS.quizzes.list(read('quizzes'))) {
      const ref = `quiz:${q.QuizId}`;
      if (knownBy.get(ref)?.state === 'submitted') {
        out.push(knownBy.get(ref));
        continue;
      }
      if ('KeaSubmission' in q) {
        // Canvas: the quiz's own submission (an ungraded practice quiz has none to show).
        const s = q.KeaSubmission;
        if (s?.submitted_at || (s?.attempt ?? 0) > 0) out.push({ title: q.Name, ref, state: 'submitted' });
        else if (s && !s.excused && recent(q.DueDate || q.EndDate)) out.push({ title: q.Name, ref, state: 'not_submitted' });
        continue;
      }
      if (!recent(q.DueDate || q.EndDate)) continue;
      const r = await browser.getJson(`/d2l/api/le/${v.le}/${c.ou}/quizzes/${q.QuizId}/attempts/`).catch(() => null);
      if (!r?.data) continue;
      const tries = Array.isArray(r.data) ? r.data : r.data.Objects || [];
      out.push({ title: q.Name, ref, state: tries.length ? 'submitted' : 'not_submitted' });
    }
    const me = await whoami(v);
    if (me)
      for (const t of AREAS.discussions.list(read('discussions'))) {
        const ref = `topic:${t.TopicId}`;
        const had = (prev[c.code] || []).filter((x) => x.ref === ref || x.ref === `${ref}:reply`);
        if (had.length === 2 && had.every((x) => x.state === 'submitted')) {
          out.push(...had);
          continue;
        }
        if (!recent(t.DueDate || t.EndDate || t.UnlockEndDate) || !t.ForumId) continue;
        const posts = isCanvas() ? await canvas().topicPosts(c.ou, t.TopicId).catch(() => null) : await browser.getJson(`/d2l/api/le/${v.le}/${c.ou}/discussions/forums/${t.ForumId}/topics/${t.TopicId}/posts/`).then((r) => (r?.data ? (Array.isArray(r.data) ? r.data : r.data.Objects || []) : null)).catch(() => null);
        if (!posts) continue;
        const mine = posts.filter((x) => String(x.PostingUserId) === String(me));
        const started = mine.some((x) => !x.ParentPostId);
        const replied = mine.some((x) => x.ParentPostId);
        out.push({ title: `${t.Name} initial post`, ref, state: started ? 'submitted' : 'not_submitted' });
        out.push({ title: `${t.Name} response posts`, ref: `${ref}:reply`, state: replied ? 'submitted' : 'not_submitted' });
      }
    byCourse[c.code] = out;
    const ahead = [];
    const later = (at) => at && Date.parse(at) > now;
    for (const t of AREAS.discussions.list(read('discussions'))) if (later(t.StartDate ?? t.UnlockStartDate)) ahead.push({ title: t.Name, opens: t.StartDate ?? t.UnlockStartDate });
    for (const f of AREAS.dropbox.list(read('dropbox'))) if (later(f.Availability?.StartDate)) ahead.push({ title: f.Name, opens: f.Availability.StartDate });
    for (const q of AREAS.quizzes.list(read('quizzes'))) if (later(q.StartDate)) ahead.push({ title: q.Name, opens: q.StartDate });
    for (const t of AREAS.content.list(read('content'))) if (later(t.StartDateTime)) ahead.push({ title: t.Title, opens: t.StartDateTime });
    opens[c.code] = ahead;
  }
  // (Only when what's handed in or opening changed: the check time alone isn't a change worth syncing.)
  let old = null;
  try {
    old = JSON.parse(fs.readFileSync(submissionsFile(), 'utf8'));
  } catch {}
  if (!old || JSON.stringify({ byCourse: old.byCourse, opens: old.opens }) !== JSON.stringify({ byCourse, opens })) fs.writeFileSync(submissionsFile(), JSON.stringify({ checked: new Date().toISOString(), byCourse, opens }));
}

// ---------- The Inbox: announcements, straight from D2L (no Claude) ----------
const inboxFile = () => path.join(profiles.paths().dir, 'inbox.json');

/**
 * Write a JSON file whole or not at all (a temporary file, then renamed over it), plus a `.bak` copy of what was
 * written, for readSafe to fall back on if the file is ever cut short or damaged.
 */
function writeSafe(file, value) {
  const data = JSON.stringify(value);
  // (Kea 0.116.4: the same contents again: nothing to write, so nothing for the other devices to sync.)
  try {
    if (fs.readFileSync(file, 'utf8') === data) return;
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const put = (f) => {
    fs.writeFileSync(`${f}.tmp`, data);
    try {
      fs.renameSync(`${f}.tmp`, f);
    } catch (err) {
      // (Windows can refuse the rename while another program has the file open: then a plain write.)
      fs.writeFileSync(f, data);
      fs.rmSync(`${f}.tmp`, { force: true });
    }
  };
  put(file);
  try {
    put(`${file}.bak`);
  } catch {}
}
/** A JSON file; its `.bak` when the file is there but damaged; `fallback` when there's none yet. */
function readSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback;
  }
  try {
    return JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'));
  } catch {
    return fallback;
  }
}
// (A damaged inbox read as empty would bring every announcement back unseen and forget what the student deleted.)
const readInbox = () => readSafe(inboxFile(), { items: [], seeded: false });
const writeInbox = (box) => writeSafe(inboxFile(), box);
const plain = (html) =>
  String(html || '')
    .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * Merge the announcements the pre-check just saved into the Inbox. New ones raise a Windows notification, except on
 * the very first check (when every old announcement would otherwise pop up at once).
 */
function updateInbox(dir, ous = {}) {
  const box = readInbox();
  const known = new Map(box.items.map((i) => [i.id, i]));
  const deleted = new Set(box.deleted || []);
  // A class seen for the first time brings its history in as already read, without notifications (only what's new
  // from then on is news), and nothing older than two weeks ever counts as new.
  const seenCourses = new Set(box.items.map((i) => i.course));
  const isOld = (at) => !at || Date.now() - new Date(at).getTime() > 14 * 864e5;
  const home = browser.schoolInfo().home;
  const fresh = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('-news.json'))) {
    const code = f.replace(/-news\.json$/, '');
    let list;
    try {
      list = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    const ou = ous[code];
    for (const n of Array.isArray(list) ? list : []) {
      if (n.IsHidden) continue;
      const id = `news:${code}:${n.Id}`;
      // Deleted by the student: it stays gone, even though the class site still lists it.
      if (deleted.has(id)) continue;
      const at = n.StartDate || n.CreatedDate || n.LastModifiedDate;
      // Shown with its links (as [text](address), which Kea turns into buttons); compared as plain text, the way older
      // items were saved, so keeping links doesn't make every old announcement look edited.
      const key = plain(n.Body?.Html || n.Body?.Text);
      const body = n.Body?.Html ? htmlToText(n.Body.Html, home) : key;
      const prev = known.get(id);
      const changed = prev && ((prev.bodyKey ?? prev.body) !== key || prev.title !== n.Title);
      const url = n.KeaUrl || (home && n.Id && ou ? new URL(`/d2l/le/news/${ou}/${n.Id}/view?ou=${ou}`, home).href : '');
      const quiet = !box.seeded || !seenCourses.has(code) || isOld(at);
      const item = { id, kind: 'announcement', course: code, title: n.Title || 'Announcement', body, bodyKey: key, at, url, read: prev ? prev.read && !changed : quiet, updated: !!changed };
      if ((!prev && !quiet) || changed) fresh.push(item);
      known.set(id, item);
    }
  }
  const items = [...known.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 500);
  writeInbox({ ...box, items, seeded: true });
  if (box.seeded && fresh.length) {
    const { Notification, BrowserWindow } = require('electron');
    for (const n of fresh.filter((x) => require('../../../electron/core/packs/api.cjs').notify.wanted(x.kind || 'announcement', x.course)).slice(0, 5)) if (Notification.isSupported()) new Notification({ title: `${n.course}: ${n.title}`, body: n.body, silent: require('../../../electron/core/packs/api.cjs').notify.silent() }).show();
    BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('scholar:news', { course: '', title: '', body: '' }));
    // An announcement telling the class what to practice for a test counts like an instructor's message.
    const { noteHint } = require('./messages.cjs');
    for (const n of fresh.filter((x) => !x.updated)) noteHint({ id: n.id, course: n.course, from: '', subject: n.title, folder: 'inbox', announcement: true }, key0(n.body));
    // (Each new announcement is a School trigger event for pipelines: "An instructor posts an announcement".)
    for (const n of fresh.filter((x) => !x.updated)) require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent({ kind: 'announcement', id: n.id, course: n.course, title: n.title, subject: n.title, body: key0(n.body), date: n.at, url: n.url });
  }
}
const key0 = (s) => String(s || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

/**
 * A light check for new announcements between daily checks: one request per class, only while Kea is already signed
 * in (it never opens a sign-in window for this), and no Claude.
 */
async function pollAnnouncements() {
  const st = await browser.status();
  if (!st.signedIn) return false;
  const p = profiles.paths();
  const dir = path.join(p.workspace, 'data', 'digests', 'kea-inbox');
  fs.mkdirSync(dir, { recursive: true });
  const v = await versions();
  const list = await db.watchList(p.db);
  for (const c of list) {
    for (const area of ['news', 'grades', 'final', 'dropbox']) {
      const r = await fetchArea(area, v, c.ou).catch(() => null);
      if (r?.data) writeIfChanged(path.join(dir, `${c.code}-${area}.json`), JSON.stringify(r.data));
    }
  }
  const ous = Object.fromEntries(list.map((c) => [c.code, c.ou]));
  updateGrades(dir, ous);
  updateInbox(dir, ous);
  await updateAlerts(list).catch((err) => console.error('Alerts', err));
  return true;
}

// ---------- Messages and replies: the class site's own alert menus ----------
/**
 * D2L's home page has alert menus: messages (the envelope) and updates (the bell: replies to your posts, feedback,
 * new grades). Kea reads them the way the page does and turns each new entry into an Inbox item and a notification.
 */
const ALERT_KINDS = [
  { cat: 1, kind: 'message', label: 'Message' },
  { cat: 2, kind: 'update', label: 'Update' },
  { cat: 0, kind: 'update', label: 'Update' }
];

/** Entries in an alert menu's HTML: { text, url, at }. */
function parseAlerts(html, home) {
  const out = [];
  for (const m of String(html || '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const inner = m[1];
    const text = plain(inner).replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (!text || text.length < 4 || /no (new )?(alerts|messages|updates)/i.test(text)) continue;
    const href = (inner.match(/href="([^"]+)"/i) || [])[1] || '';
    const at = (inner.match(/data-date="([^"]+)"|title="([^"]*\d{4}[^"]*)"/i) || []).slice(1).find(Boolean) || '';
    // Only an https link (any case of "JavaScript:", file: or another scheme is dropped): it's opened in Kea's window.
    let url = '';
    try {
      const u = href ? new URL(href.replace(/&amp;/g, '&'), home) : null;
      url = u && u.protocol === 'https:' ? u.href : '';
    } catch {}
    out.push({ text, url, at });
  }
  return out;
}

const notes = [];
async function updateAlerts(list) {
  // (D2L's alert menus. A Canvas school's messages come from its Inbox, read by the mailbox check.)
  if (isCanvas()) return;
  const home = browser.schoolInfo().home;
  const homeOu = (home.match(/\/d2l\/home\/(\d+)/) || [])[1];
  if (!home || !homeOu) return;
  const box = readInbox();
  const known = new Set([...box.items.map((i) => i.id), ...(box.deleted || [])]);
  const fresh = [];
  for (const k of ALERT_KINDS) {
    const r = await browser
      .fetchText(new URL(`/d2l/MiniBar/${homeOu}/ActivityFeed/GetAlertsDaylight?Category=${k.cat}&_d2l_prc%24headingLevel=2&_d2l_prc%24scope=&_d2l_prc%24hasActiveForm=false&isXhr=true&requestId=1`, home).href, 0, true)
      .catch(() => null);
    if (!r || r.status !== 200) continue;
    // D2L answers these with a small JSON wrapper around the menu's HTML.
    let html = r.text;
    try {
      const j = JSON.parse(r.text.replace(/^while\(1\);/, ''));
      html = j.Payload?.Html || j.Html || html;
    } catch {}
    for (const a of parseAlerts(html, home)) {
      const id = `alert:${k.kind}:${crypto.createHash('sha1').update(a.text).digest('hex').slice(0, 16)}`;
      if (known.has(id)) continue;
      known.add(id);
      // Grades and feedback already arrive as their own messages (from the gradebook, with the score and comment).
      if (k.kind === 'update' && /\b(grade|graded|feedback|evaluat)/i.test(a.text)) continue;
      const [first, ...rest] = a.text.split('\n');
      const course = list.find((c) => a.text.includes(c.code))?.code || '';
      fresh.push({ id, kind: k.kind, course, title: first.slice(0, 160), body: rest.join('\n').trim() || first, at: a.at || new Date().toISOString(), url: a.url, read: !box.seeded });
    }
  }
  if (!fresh.length) return;
  // Read again now: the student may have read or deleted messages while the menus were being fetched.
  const now = readInbox();
  const gone = new Set(now.deleted || []);
  const add = fresh.filter((n) => !gone.has(n.id) && !now.items.some((i) => i.id === n.id));
  now.items = [...add, ...now.items].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 500);
  writeInbox({ ...now, seeded: true });
  // School trigger events for pipelines: updates, and messages only while the class site's mailbox hasn't been read
  // yet (once it has, messages.cjs sends each message with its whole text, so it isn't sent twice).
  if (box.seeded) {
    let mailboxRead = false;
    try {
      mailboxRead = !!JSON.parse(fs.readFileSync(path.join(profiles.paths().dir, 'messages.json'), 'utf8'))?.box?.seeded;
    } catch {}
    for (const n of add) if (n.kind === 'update' || (n.kind === 'message' && !mailboxRead)) require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent({ ...n, date: n.at, from: '' });
  }
  if (box.seeded) {
    const { Notification } = require('electron');
    const notify = require('../../../electron/core/packs/api.cjs').notify;
    for (const n of fresh.filter((x) => notify.wanted(x.kind, x.course)).slice(0, 5)) {
      if (!Notification.isSupported()) continue;
      const note = new Notification({ title: n.course ? `${n.course}: ${n.title}` : n.title, body: `${n.body}${n.kind === 'message' ? '\n(Click to reply)' : ''}`, silent: notify.silent() });
      // Clicking a message's notification opens it with Reply pressed; anything else opens on the class site.
      note.on('click', () => {
        if (n.kind === 'message') {
          const ou = list.find((c) => c.code === n.course)?.ou;
          browser.reply(n.url, ou).catch(() => {});
        } else if (n.url) browser.show(n.url).catch(() => {});
      });
      note.show();
      // (Kept, or Windows can drop the click once the notification object is collected.)
      notes.push(note);
      notes.splice(0, Math.max(0, notes.length - 20));
    }
  }
}

// ---------- Grades (from D2L directly) ----------
const gradesFile = () => path.join(profiles.paths().dir, 'grades.json');
const readGrades = () => {
  try {
    return JSON.parse(fs.readFileSync(gradesFile(), 'utf8'));
  } catch {
    return { byCourse: {}, seeded: false };
  }
};

/** Each class's overall grade and graded items. A newly graded item goes to the Inbox (and a notification). */
function updateGrades(dir, ous) {
  const old = readGrades();
  const byCourse = { ...old.byCourse };
  const fresh = [];
  const home = browser.schoolInfo().home;
  for (const code of Object.keys(ous)) {
    let items, final;
    try {
      items = JSON.parse(fs.readFileSync(path.join(dir, `${code}-grades.json`), 'utf8'));
    } catch {
      continue;
    }
    try {
      final = JSON.parse(fs.readFileSync(path.join(dir, `${code}-final.json`), 'utf8'));
    } catch {}
    const was = new Map((old.byCourse[code]?.items || []).map((g) => [g.id, g]));
    const list = (Array.isArray(items) ? items : [])
      .filter((g) => g.PointsNumerator != null || (g.DisplayedGrade && !/^-+$/.test(String(g.DisplayedGrade).trim())))
      .map((g) => ({
        id: String(g.GradeObjectIdentifier),
        title: g.GradeObjectName,
        score: g.PointsDenominator ? `${+(+g.PointsNumerator).toFixed(2)} / ${+g.PointsDenominator}` : '',
        percent: g.PointsDenominator ? Math.round((g.PointsNumerator / g.PointsDenominator) * 1000) / 10 : null,
        shown: String(g.DisplayedGrade || '').trim(),
        comment: (g.Comments?.Text || '').trim(),
        at: g.LastModified || null
      }));
    // A class Kea is seeing for the first time: its grades so far are history, not news. Same for a grade first seen
    // weeks after it was given. A real regrade or new feedback always counts.
    const firstLook = !old.byCourse[code];
    for (const g of list) {
      const p = was.get(g.id);
      if (!p && (firstLook || (g.at && Date.now() - new Date(g.at).getTime() > 14 * 864e5))) continue;
      // Each is its own message: the grade, and (separately) the instructor's feedback when it's new or changed.
      if (!p || p.score !== g.score) fresh.push({ code, g, kind: 'grade', updated: !!p });
      if (g.comment && (!p || p.comment !== g.comment)) fresh.push({ code, g, kind: 'feedback', updated: !!p?.comment });
    }
    const pct = final?.PointsDenominator ? Math.round((final.PointsNumerator / final.PointsDenominator) * 1000) / 10 : null;
    const hidden = hiddenWork(items);
    // Hidden graded work goes straight to the Inbox, without waiting for Claude: when it first appears, and again if
    // it grows.
    const wasHidden = new Map((old.byCourse[code]?.hidden || []).map((h) => [h.category, h.hidden]));
    for (const h of hidden) if (!firstLook && wasHidden.get(h.category) !== h.hidden) fresh.push({ code, h, kind: 'hidden' });
    const gradesPage = isCanvas() ? `/courses/${ous[code]}/grades` : `/d2l/lms/grades/my_grades/main.d2l?ou=${ous[code]}`;
    byCourse[code] = { final: final ? { shown: String(final.DisplayedGrade || '').trim(), percent: pct } : old.byCourse[code]?.final || null, items: list, hidden, url: home && ous[code] ? new URL(gradesPage, home).href : '', checked: new Date().toISOString() };
  }
  writeIfChanged(gradesFile(), JSON.stringify({ byCourse, seeded: true }));
  if (!old.seeded || !fresh.length) return;
  // New grades and new feedback show in the Inbox as their own messages, like announcements.
  const box = readInbox();
  const deleted = new Set(box.deleted || []);
  const add = [];
  for (const { code, g, h, kind, updated } of fresh) {
    if (kind === 'hidden') {
      const id = `hidden:${code}:${h.category}:${h.hidden}`;
      if (!deleted.has(id))
        add.push({ id, kind: 'needs_you', course: code, title: `${h.category}: ${h.hidden} points counting for work you can't see`, body: `${hiddenWords(h)[0].toUpperCase()}${hiddenWords(h).slice(1)}. Check the course schedule and any outside platform for work in this category, and ask your instructor which items are counting.`, at: new Date().toISOString(), url: byCourse[code].url, links: byCourse[code].url ? [{ label: 'Open grades', url: byCourse[code].url }] : [], read: false });
      continue;
    }
    const shown = g.score || g.shown;
    const item =
      kind === 'grade'
        ? { id: `grade:${code}:${g.id}:${g.score}`, kind, title: `${updated ? 'Grade updated' : 'Graded'}: ${g.title}`, body: '', score: shown, percent: g.percent, hasComment: !!g.comment }
        : { id: `feedback:${code}:${g.id}:${hash(g.comment).slice(0, 12)}`, kind, title: `${updated ? 'Updated feedback' : 'Feedback'}: ${g.title}`, body: g.comment, score: shown, percent: g.percent };
    if (deleted.has(item.id)) continue;
    add.push({ ...item, course: code, at: g.at || new Date().toISOString(), url: byCourse[code].url, links: byCourse[code].url ? [{ label: 'Open grades', url: byCourse[code].url }] : [], read: false });
  }
  box.items.unshift(...add);
  writeInbox({ ...box, items: box.items.slice(0, 500) });
  // (Each new grade and piece of feedback is a School trigger event for pipelines.)
  for (const x of add) require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent(x);
  const { Notification } = require('electron');
  // Pop-ups only for what's worth it: grades under 95% (Settings → Notifications → Advanced), every instructor
  // comment and hidden work; a high grade with no comment waits quietly in Notifications. Nothing for a dropped or
  // finished class.
  const rules = require('./alertRules.cjs');
  const threshold = Number(require('../../../electron/core/packs/api.cjs').settings.get('scholar.quietGradeAt', rules.DEFAULT_THRESHOLD)) || rules.DEFAULT_THRESHOLD;
  // (A grade whose comment is new pops up once, as the feedback message; a grade with an older comment pops up itself.)
  const feedbackNow = new Set(add.filter((x) => x.kind === 'feedback').map((x) => `${x.course}:${String(x.id).split(':')[2]}`));
  const pops = add.filter((x) => {
    if (rules.isInactive(x.course) || !require('../../../electron/core/packs/api.cjs').notify.wanted(x.kind, x.course)) return false;
    if (x.kind === 'grade' && x.hasComment) return !feedbackNow.has(`${x.course}:${String(x.id).split(':')[2]}`);
    return rules.gradeAlert({ kind: x.kind, percent: x.percent }, threshold) === 'notify';
  });
  for (const n of pops.slice(0, 5)) if (Notification.isSupported()) new Notification({ title: `${n.course}: ${n.title}`, body: n.kind === 'grade' ? `${n.score}${n.percent != null ? ` (${n.percent}%)` : ''}` : n.body, silent: require('../../../electron/core/packs/api.cjs').notify.silent() }).show();
}

/**
 * One message straight into the Inbox (and a notification), once per id. Nothing at all for a class that's dropped or
 * over, except the message saying it was marked dropped.
 */
/**
 * What d2l-reconcile changed by itself from the site's own records (work added, due times and points corrected), told
 * to the student once in the Inbox.
 */
function noteSiteChanges(code, rec) {
  // (Kea 0.117, from the AI audit: graded work the site lists with a due date is added from the site's own record,
  // name, day, time and points exactly, and due times and points are corrected to the site's, by code, not by
  // the daily check's Claude retyping them. The student hears what changed; nothing here starts a Claude run.)
  const when = (x) => `${new Date(`${x.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}${x.due_time ? `, ${new Date(`2000-01-01T${x.due_time}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}`;
  // (Each new piece of work is a School trigger event for pipelines: pipelineTriggers.cjs.)
  for (const x of rec.added || []) require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent({ kind: 'assignment', id: `assignment:${code}:${x.item_id}`, course: code, title: x.title, date: x.date, due: x.due_time || null, points: x.points ?? null });
  if ((rec.added || []).length)
    inboxNote({ id: `added:${code}:${rec.added.map((x) => x.item_id).join(',').slice(0, 200)}`, course: code, kind: 'update', title: `Added to your calendar from ${SITE()}`, body: rec.added.map((x) => `${x.title}: ${when(x)}${x.points ? `, ${x.points} points` : ''}`).join('\n') });
  if ((rec.details_fixed || []).length)
    inboxNote({ id: `fixed:${code}:${rec.details_fixed.map((x) => `${x.item_id}:${x.field}:${x.site}`).join(',').slice(0, 200)}`, course: code, kind: 'update', title: `Corrected from ${SITE()}`, body: rec.details_fixed.map((x) => (x.field === 'points' ? `${x.item_title}: worth ${x.site} points${x.calendar != null ? ` (was ${x.calendar})` : ''}` : `${x.item_title}: due at ${new Date(`2000-01-01T${x.site}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${x.calendar ? ` (was ${new Date(`2000-01-01T${x.calendar}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})` : ''}`)).join('\n') });
}

function inboxNote(n) {
  if (require('./alertRules.cjs').isInactive(n.course) && !String(n.id).startsWith('dropped:')) return;
  const box = readInbox();
  if ((box.deleted || []).includes(n.id) || box.items.some((i) => i.id === n.id)) return;
  box.items.unshift({ at: new Date().toISOString(), read: false, links: [], ...n });
  writeInbox({ ...box, items: box.items.slice(0, 500) });
  // (Missing or late work, updates and notes that need the student are School trigger events for pipelines; each
  // trigger picks its own kinds.)
  require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent({ ...n, date: n.date || new Date().toISOString() });
  const { Notification } = require('electron');
  if (require('./alertRules.cjs').popsUp(n) && Notification.isSupported()) new Notification({ title: `${n.course}: ${n.title}`, body: String(n.body || '').slice(0, 200) }).show();
}

/** Items into Notifications without a pop-up of their own (their sender already showed one), once per id. */
function addInboxItems(list) {
  const box = readInbox();
  const gone = new Set(box.deleted || []);
  const add = list.filter((n) => !gone.has(n.id) && !box.items.some((i) => i.id === n.id));
  if (!add.length) return;
  box.items = [...add.map((n) => ({ read: false, links: [], ...n })), ...box.items].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 500);
  writeInbox(box);
}

function markInboxRead(ids) {
  const box = readInbox();
  for (const i of box.items) if (!ids || ids.includes(i.id)) i.read = true;
  writeInbox(box);
}

/** What identifies the same message on the PC and the phone (whose own checks give it a different id). */
const inboxKey = (i) => `${i.course}|${i.title}|${String(i.body || '').slice(0, 60)}`;

/**
 * Delete Inbox items, by id or by `inboxKey` (deletions made on the phone). They're remembered, so the next look at
 * the class site doesn't bring them back. Returns the keys of what was deleted.
 */
function deleteInbox(ids = [], keys = []) {
  const box = readInbox();
  const idSet = new Set(ids);
  const keySet = new Set(keys);
  const gone = box.items.filter((i) => idSet.has(i.id) || keySet.has(inboxKey(i)));
  box.items = box.items.filter((i) => !gone.includes(i));
  box.deleted = [...new Set([...(box.deleted || []), ...ids, ...gone.map((i) => i.id)])].slice(-3000);
  box.deletedKeys = [...new Set([...(box.deletedKeys || []), ...keys, ...gone.map(inboxKey)])].slice(-3000);
  writeInbox(box);
  return gone.map(inboxKey);
}

/**
 * Where work can be handed in: every class's assignment folders (from Kea's latest look at the class site), with
 * their due dates and whether something is already handed in. Soonest due first; closed folders last.
 */
async function handInTargets() {
  const p = profiles.paths();
  const base = path.join(p.workspace, 'data', 'digests');
  const dirs = [path.join(base, 'kea-inbox')];
  try {
    dirs.push(...fs.readdirSync(path.join(base, 'kea-precheck')).sort().reverse().map((d) => path.join(base, 'kea-precheck', d)));
  } catch {}
  let sub = {};
  try {
    sub = JSON.parse(fs.readFileSync(submissionsFile(), 'utf8')).byCourse || {};
  } catch {}
  const now = Date.now();
  const out = [];
  for (const c of await db.watchList(p.db)) {
    const dir = dirs.find((d) => fs.existsSync(path.join(d, `${c.code}-dropbox.json`)));
    if (!dir) continue;
    let folders = [];
    try {
      folders = AREAS.dropbox.list(JSON.parse(fs.readFileSync(path.join(dir, `${c.code}-dropbox.json`), 'utf8')));
    } catch {}
    const done = new Set((sub[c.code] || []).filter((x) => x.state === 'submitted').map((x) => x.folder));
    const list = folders
      // (Canvas: only assignments that take a file. On-paper work, text entries and outside tools aren't handed in here.)
      .filter((f) => !f.KeaSubmissionTypes || f.KeaSubmissionTypes.includes('online_upload'))
      .map((f) => {
        const end = f.Availability?.EndDate ? new Date(f.Availability.EndDate).getTime() : null;
        return { id: f.Id, name: f.Name, due: f.DueDate || null, closed: !!(end && end < now), submitted: done.has(f.Id) };
      })
      .sort((a, b) => Number(a.closed) - Number(b.closed) || Math.abs(new Date(a.due || 8e15) - now) - Math.abs(new Date(b.due || 8e15) - now));
    out.push({ code: c.code, ou: c.ou, folders: list });
  }
  return out;
}

// ---------- The weekly update's own check (no Claude) ----------
// The daily check already reads announcements, grades and links that just unlocked. What only the weekly update does
// is follow the class's structure: new or moved content, assignment folders, quizzes and calendar dates, and the next
// week's reading. Kea compares those with what it saw at the last weekly update and starts Claude only when one of them
// moved, a saved link may have unlocked, or the next week still needs building.
const syncStateFile = () => path.join(profiles.paths().dir, 'sync-state.json');
const readSyncState = () => {
  try {
    return JSON.parse(fs.readFileSync(syncStateFile(), 'utf8'));
  } catch {
    return { courses: {} };
  }
};

const SYNC_AREAS = {
  content: AREAS.content,
  dropbox: AREAS.dropbox,
  quizzes: AREAS.quizzes,
  discussions: AREAS.discussions,
  calendar: AREAS.calendar
};

/**
 * One class's weekly check: { dir, reasons: [what moved], brief, first, commit() }. `brief` is the engine's kea-brief
 * (saved links, links that may have unlocked, whether the next week needs building). `commit()` saves what was seen
 * as the new baseline: call it once the Claude run (or the decision to skip it) is settled.
 */
async function syncCheck(code, ou) {
  const p = profiles.paths();
  const dir = path.join(p.workspace, 'data', 'digests', 'kea-sync', day());
  fs.mkdirSync(dir, { recursive: true });
  const uv = await workspace.findUv();
  const r = await proc.runHidden(uv, ['run', 'academic-sync', 'kea-brief', '--course', code], { cwd: p.workspace, env: workspace.engineEnv(uv) });
  const brief = JSON.parse(r.out.slice(r.out.indexOf('{')));
  fs.writeFileSync(path.join(dir, `${code}-brief.json`), JSON.stringify(brief, null, 1));

  const v = await versions();
  const before = readSyncState().courses[code] || null;
  const seen = {};
  const reasons = [];
  for (const [area, a] of Object.entries(SYNC_AREAS)) {
    let got;
    try {
      got = await fetchAreaRetry(area, v, ou);
    } catch (err) {
      reasons.push(`couldn't check ${area} (${String(err.message || err).slice(0, 80)})`);
      continue;
    }
    if (got.status === 403 || got.status === 404) continue;
    if (!got.data) {
      reasons.push(`couldn't check ${area} (${SITE()} answered ${got.status})`);
      continue;
    }
    fs.writeFileSync(path.join(dir, `${code}-${area}.min.json`), JSON.stringify(compact(got.data, browser.schoolInfo().home)));
    seen[area] = a.list(got.data).map(a.entry);
    if (before?.[area]) reasons.push(...describe(area, before[area], seen[area], a.label));
  }
  const missing = brief.not_on_calendar || [];
  if (missing.length) reasons.push(`${missing.length} dated item${missing.length > 1 ? 's' : ''} written in the class's documents ${missing.length > 1 ? "aren't" : "isn't"} on the calendar: ${missing.map((i) => `${i.title} (${i.date})`).slice(0, 6).join('; ')}`);
  if (brief.next_banner_needed) reasons.push(`the next week's reading still needs building (weeks are built through ${brief.banners_through || 'none yet'})`);
  if (brief.needs_link_refresh.length) reasons.push(`${brief.needs_link_refresh.length} saved item${brief.needs_link_refresh.length > 1 ? 's' : ''} whose link may have unlocked: ${brief.needs_link_refresh.map((i) => i.title).slice(0, 6).join('; ')}`);
  return {
    dir: path.relative(p.workspace, dir),
    reasons,
    brief,
    first: !before,
    commit: () => {
      const st = readSyncState();
      st.courses[code] = { ...(st.courses[code] || {}), ...seen, at: new Date().toISOString() };
      fs.writeFileSync(syncStateFile(), JSON.stringify(st));
    }
  };
}

// ---------- Old run logs (kept two weeks); the class site's raw copies: every distinct version kept ----------
const KEEP_DAYS = 14;
// (Per scan folder: each class site's is pruned on its own day.)
const prunedOn = new Map();
/**
 * Removes run logs older than two weeks, at most once a day. The class site's raw copies (the pre-check's and weekly
 * check's day folders, the saved enrollment lists) are no longer deleted by age (Kea 0.170): they are what the class
 * posted, and an announcement or a review page that has left the site exists nowhere else. Only an old copy that is
 * byte-identical to the next newer day's goes. `workspaceDir` is the scan folder; `now` for tests.
 */
function prune(workspaceDir, now = new Date()) {
  const today = day(now);
  if (prunedOn.get(workspaceDir) === today) return 0;
  prunedOn.set(workspaceDir, today);
  const cutoff = day(new Date(now.getTime() - KEEP_DAYS * 864e5));
  const data = path.join(workspaceDir, 'data');
  let removed = 0;
  const gone = (f) => {
    try {
      fs.rmSync(f, { recursive: true, force: true });
      removed++;
    } catch {}
  };
  const list = (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  };
  // (Kea's stream-json logs, one per task a day: kea-<task>-<date>.log.)
  for (const f of list(path.join(data, 'logs'))) {
    const m = /^kea-.+-(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
    if (m && m[1] < cutoff) gone(path.join(data, 'logs', f));
  }
  // Raw copies: every distinct version stays. A file in a day folder older than two weeks goes only when the next
  // newer day folder holds the same file byte for byte (so nothing the site ever showed is lost, but an unchanged
  // page isn't kept once per day). The newest three day folders are never touched.
  const same = (a, b) => {
    try {
      const sa = fs.statSync(a);
      const sb = fs.statSync(b);
      return sa.isFile() && sb.isFile() && sa.size === sb.size && fs.readFileSync(a).equals(fs.readFileSync(b));
    } catch {
      return false;
    }
  };
  const dedupe = (oldDir, newDir) => {
    for (const name of list(oldDir)) {
      const o = path.join(oldDir, name);
      let st;
      try {
        st = fs.statSync(o);
      } catch {
        continue;
      }
      if (st.isDirectory()) dedupe(o, path.join(newDir, name));
      else if (same(o, path.join(newDir, name))) gone(o);
    }
    if (!list(oldDir).length) gone(oldDir);
  };
  for (const kind of ['kea-precheck', 'kea-sync']) {
    const base = path.join(data, 'digests', kind);
    const days = list(base).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    for (let i = 0; i < days.length - 3; i++) if (days[i] < cutoff) dedupe(path.join(base, days[i]), path.join(base, days[i + 1]));
  }
  const lists = list(path.join(data, 'digests')).filter((f) => /^enrollments-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (let i = 0; i < lists.length - 1; i++) if (lists[i].slice(12, 22) < cutoff && same(path.join(data, 'digests', lists[i]), path.join(data, 'digests', lists[i + 1]))) gone(path.join(data, 'digests', lists[i]));
  return removed;
}

// ---------- The curriculum, collected by code (Kea 0.170) ----------
// After a check has saved a class's lists, Kea collects what they point to, with no AI: every content file as text
// (library.cjs), the questions of every quiz the student already handed in (testQuestions.cjs; never a new attempt),
// what the teacher said is and isn't on each test (testNotes.cjs), and the tests' chapter links checked against the
// class's real chapters (chapterLinks.cjs). One class at a time, behind the check, so a scan never waits for it.
let collecting = Promise.resolve();
const aheadFor = new Set(); // the classes collected since the last write-ahead run
let aheadQueued = 0;
function collectLater(code, ou, dir) {
  aheadQueued++;
  collecting = collecting
    .then(() => collectCurriculum(code, ou, dir))
    .then((r) => r && aheadFor.add(code))
    .catch((err) => console.error('Curriculum', code, err))
    .then(() => {
      // Once the last class of this check is collected: questions are written ahead for what is taught now and what a
      // coming test covers, nearest first, a capped number a day (ahead.cjs). (Teaching is live since Kea 0.179.)
      if (--aheadQueued > 0 || !aheadFor.size) return null;
      const codes = [...aheadFor];
      aheadFor.clear();
      return require('./ahead.cjs').run({ codes }).catch((err) => console.error('Written ahead', err));
    });
  return collecting;
}
/**
 * The repair pass for test → chapter links: scans save them as free text ("Ch. 7", "7.1-7.4", a stray "33"); each is
 * resolved to the class's own chapters and written back through the engine. Returns the fixes made (none once the
 * links are right, so running it again changes nothing and starts no engine).
 */
async function repairTestLinks(code) {
  const p = profiles.paths();
  const links = require('./chapterLinks.cjs');
  const mine = (await db.testLinks(p.db)).find((x) => x.code === code);
  const fixes = mine ? links.fixes(mine.tests, mine.chapters) : [];
  if (!fixes.length) return fixes;
  for (const f of fixes) console.log(links.logLine(code, f));
  const lib = require('./library.cjs');
  const file = path.join(lib.libraryDir(code), 'link-fixes.json');
  lib.writeJson(file, fixes.map((f) => ({ id: f.id, to: f.to })));
  const uv = await workspace.findUv();
  await proc.runHidden(uv, ['run', 'academic-sync', 'test-links-set', '--file', file], { cwd: p.workspace, env: { ...workspace.engineEnv(uv), KEA_RUN_ID: day(), KEA_TASK: 'precheck' } });
  return fixes;
}
async function collectCurriculum(code, ou, dir) {
  const settings = require('../../../electron/core/packs/api.cjs').settings;
  // (Never for a shared-Claude job: that scan reads through someone else's Kea, which collects its own.)
  if (settings.get('scholar.library', true) === false || require('./remote.cjs').active()) return null;
  if (!(await browser.status()).signedIn) return null;
  const p = profiles.paths();
  const inbox = path.join(p.workspace, 'data', 'digests', 'kea-inbox');
  const read = (area) => {
    for (const d of [dir, inbox]) {
      try {
        return JSON.parse(fs.readFileSync(path.join(d, `${code}-${area}.json`), 'utf8'));
      } catch {}
    }
    return null;
  };
  const log = (line) => console.log(line);
  const v = await versions();
  const links = require('./chapterLinks.cjs');
  const uv = await workspace.findUv();
  const engine = (args) => proc.runHidden(uv, ['run', 'academic-sync', ...args], { cwd: p.workspace, env: { ...workspace.engineEnv(uv), KEA_RUN_ID: day(), KEA_TASK: 'precheck' } });
  // 1. The class's chapters and its tests, each test with its chapters as the class's own labels (resolved here on
  //    read; repairTestLinks writes them back in the check's own turn).
  const mine = (await db.testLinks(p.db)).find((x) => x.code === code) || { chapters: [], tests: [] };
  const tests = mine.tests.map((t) => ({ ...t, chapters: links.resolve(t.saved.length ? t.saved : t.inferred, mine.chapters).chapters }));
  const news = AREAS.news.list(read('news'));
  // 2. The materials library: only new or changed files are downloaded.
  const lib = await require('./library.cjs').sync(code, {
    toc: read('content'),
    news,
    dropbox: AREAS.dropbox.list(read('dropbox')),
    ou,
    home: browser.schoolInfo().home,
    le: v.le,
    chapters: mine.chapters,
    browser,
    docText: (file) => engine(['doc-text', file]),
    max: Math.max(1, Number(settings.get('scholar.libraryPerCheck', 40)) || 40),
    log
  });
  // 3. The real questions of tests already handed in, and the practice exams to ask the student to take once.
  const tq = await require('./testQuestions.cjs').collect(code, { ou, le: v.le, platform: isCanvas() ? 'canvas' : 'd2l', quizzes: AREAS.quizzes.list(read('quizzes')), tests, chapters: mine.chapters, browser, log });
  // (Each ask reaches the student once, quietly, in the Inbox: Kea never starts the practice exam itself.)
  for (const a of tq.asks || [])
    inboxNote({ id: `ask:practice:${code}:${a.quiz_id}`, course: code, kind: 'update', title: a.text, body: `${a.name} is open on ${SITE()} and you haven't taken it yet. Kea never starts a quiz for you. Once you have taken it, Kea saves its review and writes practice in the same format.`, links: a.url ? [{ label: 'Open the practice exam', url: a.url }] : [] });
  // 4. What the teacher said is on each test, and the feedback on grades.
  const notes = require('./testNotes.cjs').update(code, { news, grades: AREAS.grades.list(read('grades')), tests, chapters: mine.chapters });
  if (lib.fetched || lib.failed || tq.saved || notes.scope || notes.feedback)
    log(`Curriculum ${code}: ${lib.fetched} file${lib.fetched === 1 ? '' : 's'} collected (${lib.total} in the library, ${lib.waiting} waiting, ${lib.failed} failed), ${tq.saved} test review${tq.saved === 1 ? '' : 's'} saved, ${notes.scope} test note${notes.scope === 1 ? '' : 's'}.`);
  // 5. Concept maps (Kea 0.171) for the chapters whose files, lists or test questions changed: a few a day at most
  //    (scholar.conceptMapsPerDay), online only. The one step here that uses the AI.
  //    The chapters taught now or on a coming test go first: their questions are written ahead in the same run.
  //    A class being set up (ahead.cjs firstRun: no questions yet and maps for fewer than half its chapters) gets a
  //    large batch of maps in this run and its ideas' questions right after, and again every two hours until the
  //    whole class is done (Kea 0.179).
  const soon = await require('./ahead.cjs').windowChapters(code).catch(() => []);
  const setUp = (() => {
    try {
      return require('./ahead.cjs').firstRun(code, mine.chapters);
    } catch {
      return false;
    }
  })();
  const maps = await require('./conceptMaps.cjs')
    .buildChanged(code, { chapters: mine.chapters, tests, first: soon, all: setUp, allMax: require('./ahead.cjs').FIRST_MAPS, log })
    .catch((err) => (console.error('Concept maps', code, err), null));
  // (How many chapters still wait for their map: the class's setup ends only when none do.)
  if (setUp) require('./ahead.cjs').setupMaps(code, maps);
  return { library: lib, questions: tq, notes, maps };
}

/**
 * One class's own lists from its site (assignment folders, quizzes, discussions, content, grades), saved where the
 * daily check keeps them, with the trimmed copies a Claude run reads. { dir, got: [areas saved] }.
 */
async function classLists(code, ou) {
  const p = profiles.paths();
  const dir = path.join(p.workspace, 'data', 'digests', 'kea-precheck', day());
  const got = [];
  if (!(await browser.status()).signedIn) return { dir, got };
  fs.mkdirSync(dir, { recursive: true });
  const v = await versions();
  for (const area of ['dropbox', 'quizzes', 'discussions', 'content', 'grades']) {
    try {
      const r = await fetchAreaRetry(area, v, ou);
      if (r?.data) {
        writeSafe(path.join(dir, `${code}-${area}.json`), r.data);
        writeSafe(path.join(dir, `${code}-${area}.min.json`), compact(r.data, browser.schoolInfo().home));
        got.push(area);
      }
    } catch (err) {
      console.error('Class lists', area, err);
    }
  }
  if (got.length) collectLater(code, ou, dir);
  return { dir, got };
}

/**
 * One class's graded work straight from its site's records, right after Kea first imports it (Kea 0.117, from the AI
 * audit: a new class otherwise waited for the next day's check, and its Claude run retyped what the site lists). Saves
 * the class's assignment folders, quizzes, discussions, content and grades where the daily check keeps them, then
 * adds what's missing and corrects due times and points by code. Returns the reconcile's answer, or null.
 */
async function siteFill(code, ou = null) {
  const p = profiles.paths();
  const c = ou ? { ou } : (await db.watchList(p.db, { all: true })).find((x) => x.code === code);
  if (!c?.ou) return null;
  const { dir, got } = await classLists(code, c.ou);
  if (!got.length) return null;
  const uv = await workspace.findUv();
  const rr = await proc.runHidden(uv, ['run', 'academic-sync', 'd2l-reconcile', '--course', code, '--dir', dir, '--add-missing', '--fix-details', '--fill-instructions', '--fill-links', '--apply-extensions', '--json'], { cwd: p.workspace, env: { ...workspace.engineEnv(uv), KEA_RUN_ID: day(), KEA_TASK: 'precheck' } });
  const rec = JSON.parse(rr.out.slice(rr.out.indexOf('{')));
  noteSiteChanges(code, rec);
  return rec;
}

module.exports = { versions, whoami, prune, classLaunch, savePlatformLinks, run, pollAnnouncements, readInbox, addInboxItems, markInboxRead, deleteInbox, inboxKey, readGrades, handInTargets, syncCheck, siteFill, classLists, collectCurriculum, repairTestLinks, _test: { collecting: () => collecting, parseAlerts, fetchAreaRetry, writeSafe, readSafe, prune, resetPrune: () => prunedOn.clear(), AREAS, refreshSubmissions, saveD2lPlaces, classPlatforms, updateGrades, updateInbox, hiddenWork } };
