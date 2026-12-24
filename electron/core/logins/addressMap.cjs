// Learned address maps (Kea 0.139): recurring jobs (class scans, a pipeline's Web agent) click through the same pages
// every run to reach the same deep pages (class home → Content → Week 9 → a topic). Kea notes the addresses it ends up
// reading, and on later runs gives the AI a short list of them, so it opens known deep pages directly instead of
// clicking through again: far fewer pages and tokens.
// The owner's warning (2026-12-07): skipping pages risks missing something new, like an assignment added to the home
// page. So:
// - "front door" pages (a class's home, its announcements and its content list; a pipeline step's start pages) are
//   always read fresh and never offered as shortcuts. Kea keeps a fingerprint of each one's links: when they change,
//   the AI is told what's new there and clicks through to it as usual;
// - only deep pages go in the list. A listed address that fails (an error, a redirect to another page, a sign-in page,
//   a different title) is dropped at once, the AI is told to click through instead, and the click-through teaches the
//   map the page's new address;
// - entries not seen for 6 runs are dropped, and the map stays small (150 pages, 40 shown to the AI);
// - no secrets: only addresses on the class site (or the step's allowed sites), with sign-in tokens, signatures,
//   session ids, codes, keys and anything that looks like a token taken out of the query.
// Everything here except the scholar file is pure, so the rules are tested directly (packs/school/test/addressmap).
'use strict';
const crypto = require('crypto');

const IDLE_RUNS = 6;
const MAX_PAGES = 150;
const MAX_FRONT = 24;
const MAX_LINKS = 300;
const BRIEF_MAX = 40;

// Query parameters that can carry a sign-in or a secret (by name), and values that look like one (long random strings).
const SECRET_NAME = /token|sig|session|sess_?id|^sid$|auth|key|secret|passw|pwd|ticket|saml|nonce|jwt|credential|otp|bearer|hmac|cookie|^code$|^state$|^access|^expires$|^x-amz-|^policy$|^hash$/i;
// Cache-busting parameters that change on every visit (they'd make a front door look new every run).
const VOLATILE = /^(_|t|ts|time|timestamp|cb|cachebust(er)?|d2l_cachebust|rnd|rand|random|nocache|_dc)$/i;
const SECRET_VALUE = (v) => v.length >= 24 && /^[A-Za-z0-9_\-.~+/=%]+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v);

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);

/**
 * The address as the map keeps it, or '' when it mustn't be kept: http(s) only, `allowed(url)` (the class site, or the
 * step's allowed sites) must say yes, no user name or password, no #part, and no query parameter that could carry a
 * secret. (A course id like D2L's `ou` stays.)
 */
function cleanAddress(url, allowed = () => true) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return '';
  }
  if (!/^https?:$/.test(u.protocol)) return '';
  u.username = '';
  u.password = '';
  u.hash = '';
  for (const [k, v] of [...u.searchParams]) if (SECRET_NAME.test(k) || SECRET_VALUE(v) || VOLATILE.test(k)) u.searchParams.delete(k);
  // (A path segment that is itself a token, as some sign-in links carry, makes the whole address unsafe to keep.)
  if (u.pathname.split('/').some((seg) => seg.length >= 40 && SECRET_VALUE(seg))) return '';
  const out = u.href.replace(/\?$/, '');
  try {
    if (!allowed(out)) return '';
  } catch {
    return '';
  }
  return out.length > 600 ? '' : out;
}

const newMap = (now = Date.now()) => ({ v: 1, created: now, runs: 0, front: {}, pages: {} });
const isMap = (m) => !!m && typeof m === 'object' && m.v === 1 && m.front && typeof m.front === 'object' && m.pages && typeof m.pages === 'object';

/** A saved map to use (a copy), or a new one: when it's missing, damaged, or older than "Forget learned addresses". */
function freshMap(saved, forgotAt = 0, now = Date.now()) {
  if (!isMap(saved) || (forgotAt && !(Number(saved.created) > Number(forgotAt)))) return newMap(now);
  return JSON.parse(JSON.stringify(saved));
}

/** A new run on this map: counted, and pages (and front doors) not seen for `idle` runs dropped. */
function beginRun(map, idle = IDLE_RUNS) {
  map.runs = (Number(map.runs) || 0) + 1;
  for (const kind of ['pages', 'front']) for (const [a, e] of Object.entries(map[kind])) if (map.runs - (Number(e.lastRun) || 0) > idle) delete map[kind][a];
  return map;
}

/** Keep the map small: the most recently seen pages and front doors win. */
function cap(map) {
  for (const [kind, max] of [['pages', MAX_PAGES], ['front', MAX_FRONT]]) {
    const list = Object.entries(map[kind]);
    if (list.length <= max) continue;
    list.sort((a, b) => (b[1].lastRun || 0) - (a[1].lastRun || 0) || (b[1].last || 0) - (a[1].last || 0));
    for (const [a] of list.slice(max)) delete map[kind][a];
  }
  return map;
}

/**
 * A page read in this run. `page`: { url (cleaned), title, text, links: [{ text, url (cleaned) }] }; `front`: whether it
 * is a front door; `via`: how it was reached ("opened by address", 'clicked "Week 9" on Content').
 * For a front door: { first } on its first visit, or { added: [{ text, url }], removed } when its links changed since
 * the last run (nothing when they didn't). A deep page is added or refreshed.
 */
function observe(map, page, { front = false, via = '', now = Date.now() } = {}) {
  const addr = String(page?.url || '');
  if (!addr) return {};
  const title = String(page.title || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (front) {
    const links = [...new Map((page.links || []).filter((l) => l && l.url).map((l) => [l.url, String(l.text || '').replace(/\s+/g, ' ').trim().slice(0, 100)])).entries()];
    const urls = links.map(([u]) => u).sort();
    const h = hash(urls.join('\n'));
    const prev = map.front[addr];
    map.front[addr] = { title, hash: h, links: urls.slice(0, MAX_LINKS), first: prev?.first || now, last: now, lastRun: map.runs, times: (prev?.times || 0) + (prev?.lastRun === map.runs ? 0 : 1) };
    // A page that is a front door is never also a shortcut.
    delete map.pages[addr];
    cap(map);
    if (!prev) return { first: true };
    if (prev.hash === h) return {};
    const had = new Set(prev.links || []);
    const now_ = new Set(urls);
    // (When the old list was cut at MAX_LINKS, links past the cut aren't "new".)
    const added = prev.links?.length >= MAX_LINKS ? [] : links.filter(([u]) => !had.has(u)).map(([url, text]) => ({ text, url }));
    const removed = (prev.links || []).filter((u) => !now_.has(u)).length;
    return { added, removed, changed: true };
  }
  if (map.front[addr]) return {};
  const e = map.pages[addr] || { first: now, times: 0 };
  const h = hash(String(page.text || ''));
  if (e.hash && e.hash !== h) e.changed = now;
  e.hash = h;
  e.title = title || e.title || '';
  // (How it was first reached by clicking is the useful part: a direct open keeps it.)
  if (via && (!e.via || !/^opened/.test(via))) e.via = String(via).slice(0, 160);
  if (e.lastRun !== map.runs) e.times = (e.times || 0) + 1;
  e.last = now;
  e.lastRun = map.runs;
  delete e.fails;
  map.pages[addr] = e;
  cap(map);
  return {};
}

const GENERIC = new Set(['the', 'and', 'for', 'with', 'page', 'home', 'course', 'class', 'content', 'view', 'topic', 'brightspace', 'canvas', 'd2l', 'module', 'modules']);
const words = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !GENERIC.has(w)));
const ERROR_TITLE = /\b(not found|404|error|access denied|not authori[sz]ed|forbidden|unavailable|no longer available|does not exist|page can.?t be found|sign ?in|log ?in)\b/i;
const samePath = (a, b) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.host.toLowerCase() === y.host.toLowerCase() && x.pathname.replace(/\/+$/, '').toLowerCase() === y.pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return false;
  }
};

/**
 * Whether a known address still leads to its page. `entry`: the map's entry; `page`: what opening it gave ({ url
 * (final, cleaned), title, signIn, status, error }). '' when it did, or why not, in plain words.
 */
function checkKnown(entry, requested, page) {
  if (!entry) return '';
  if (page?.error) return `it didn't open (${String(page.error).replace(/\s+/g, ' ').slice(0, 120)})`;
  if (Number(page?.status) >= 400) return `the site answered ${page.status}`;
  if (page?.signIn) return 'it showed a sign-in page';
  if (page?.url && !samePath(page.url, requested)) return 'it went to a different page';
  const title = String(page?.title || '');
  if (ERROR_TITLE.test(title) && !ERROR_TITLE.test(entry.title || '')) return `it showed “${title.slice(0, 80)}”`;
  const was = words(entry.title);
  const now = words(title);
  if (was.size && now.size && ![...was].some((w) => now.has(w))) return `its title changed from “${String(entry.title).slice(0, 60)}” to “${title.slice(0, 60)}”`;
  return '';
}

/** Take a known address out of the map (it failed: the click-through puts the page back under its new address). */
function repair(map, addr) {
  delete map.pages[addr];
  return map;
}

/** The known deep pages to offer the AI: the most used and most recent first, at most `max`. */
function briefList(map, max = BRIEF_MAX) {
  return Object.entries(map?.pages || {})
    .filter(([a]) => !map.front[a])
    .sort((a, b) => (b[1].lastRun || 0) - (a[1].lastRun || 0) || (b[1].times || 0) - (a[1].times || 0))
    .slice(0, max)
    .map(([url, e]) => ({ url, title: e.title || '', ...(e.via ? { via: e.via } : {}) }));
}

/** Every front door the map knows, always to be read fresh. */
const frontList = (map) => Object.entries(map?.front || {}).map(([url, e]) => ({ url, title: e.title || '', read: 'always' }));

const RULES =
  'How to use them: read the front-door pages first, fresh, every run. Then open the known pages below directly by their address instead of clicking through to them. If a front-door page shows something new (Kea marks it: a new link, module or item), click through to it as usual. If a known address fails or leads somewhere else, Kea says so: go back to the front door and click through to that page instead. Never skip a front-door page because a known address looks enough.';

/**
 * The note the AI gets: front doors (always read) and known pages, compactly. `front`: [{ title, url }] or a sentence
 * naming them when none is known yet; `pages`: briefList(). '' when there are no known pages (nothing to shortcut).
 */
function briefText({ front = [], frontWords = '', pages = [], heading = 'Addresses Kea learned on earlier runs' } = {}) {
  if (!pages.length) return '';
  const line = (p) => `- ${p.title ? `${p.title.slice(0, 80)}: ` : ''}${p.url}`;
  return [
    `${heading}:`,
    RULES,
    front.length ? `Front-door pages (always read these first): \n${front.map(line).join('\n')}` : `Front-door pages (always read these first): ${frontWords || 'the start pages'}.`,
    `Known pages (open directly):\n${pages.map(line).join('\n')}`
  ].join('\n');
}

/** The note added to a page result when a front door changed since the last run. */
function newsNote(news) {
  if (!news?.changed) return '';
  const add = (news.added || []).slice(0, 25);
  return `Something is new on this front-door page since the last run${add.length ? `: ${add.length === (news.added || []).length ? '' : `${news.added.length} new links, the first ${add.length}: `}${add.map((l) => `${l.text ? `“${l.text}” ` : ''}${l.url}`).join('; ')}` : ''}${news.removed ? ` (${news.removed} link${news.removed === 1 ? '' : 's'} gone)` : ''}. Click through to what's new as usual; don't rely on known addresses for it.`;
}
const failNote = (why) => `This address was on Kea's list of known pages, but ${why}. Kea took it off the list: go back to the front door (the class home or its content list, or the start page) and click through to the page instead.`;

/**
 * One run's learning (a class scan's tool calls, or a Web agent's): `load(key)` gives that key's map (each key is begun
 * once per run), `store(key, map)` keeps it, `keyOf(addr)` picks the map for an address (a course), `clean(url)` gives
 * the address to keep or '', `isFront(addr)` says whether it is a front door.
 * read(requested, page, { click }) → the note for the AI ('' for none): `requested` is the address the AI asked to open
 * ('' for a click), `click` what it clicked; failed(requested, err) → the note for an error.
 */
function createSession({ load, store, keyOf = () => '', clean = (u) => cleanAddress(u), isFront = () => false, now = () => Date.now() }) {
  const maps = new Map(); // key -> { map, known: Set of addresses known when the run began }
  const mapOf = (key) => {
    if (!maps.has(key)) {
      const map = beginRun(load(key) || newMap(now()));
      maps.set(key, { map, known: new Set(Object.keys(map.pages)) });
    }
    return maps.get(key);
  };
  let lastTitle = '';
  return {
    read(requested, page, { click = '' } = {}) {
      if (!page) return '';
      const addr = clean(page.url);
      const want = requested ? clean(requested) : '';
      const notes = [];
      // A known address opened directly: does it still lead to its page?
      if (want && !isFront(want)) {
        const m = mapOf(keyOf(want));
        if (m.known.has(want) && m.map.pages[want]) {
          const why = checkKnown(m.map.pages[want], want, { ...page, url: addr || page.url });
          if (why) {
            repair(m.map, want);
            m.known.delete(want);
            store(keyOf(want), m.map);
            notes.push(failNote(why));
          }
        }
      }
      // (A sign-in page or an error page is never learned.)
      const bad = page.signIn || Number(page.status) >= 400 || ERROR_TITLE.test(String(page.title || ''));
      if (addr && !bad) {
        const key = keyOf(addr);
        const m = mapOf(key);
        const front = isFront(addr);
        const pageLinks = (page.links || []).map((l) => ({ text: l.text, url: clean(l.url || l.href) })).filter((l) => l.url);
        const r = observe(m.map, { url: addr, title: page.title, text: page.text, links: pageLinks }, { front, via: click ? `clicked “${String(click).slice(0, 60)}”${lastTitle ? ` on “${lastTitle}”` : ''}` : requested ? 'opened by address' : '', now: now() });
        store(key, m.map);
        const n = newsNote(r);
        if (n) notes.push(n);
      }
      lastTitle = String(page.title || '').slice(0, 80);
      return notes.join(' ');
    },
    failed(requested, err) {
      const want = requested ? clean(requested) : '';
      if (!want || isFront(want)) return '';
      const m = mapOf(keyOf(want));
      if (!m.known.has(want) || !m.map.pages[want]) return '';
      repair(m.map, want);
      m.known.delete(want);
      store(keyOf(want), m.map);
      return failNote(`it didn't open (${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 120)})`);
    },
    /** The map for a key, begun for this run (expired entries already gone). */
    map: (key = '') => mapOf(key).map,
    maps: () => new Map([...maps].map(([k, v]) => [k, v.map]))
  };
}

// ---------- Class scans: one map per course, in the class site's profile ----------
// Front doors: the class (or site) home, its announcements or news, and its content or modules list.
const SCHOLAR_FRONT = [
  /\/d2l\/home(\/\d+)?\/?$/i,
  /\/d2l\/(le|lms)\/news\b/i,
  /\/d2l\/le\/content\/\d+\/home\/?$/i,
  /\/d2l\/le\/lessons\/\d+\/?$/i,
  /\/d2l\/lms\/announcements?\b/i,
  /^\/?$/,
  /^\/courses\/\d+\/?$/i,
  /^\/courses\/\d+\/(announcements|modules|discussion_topics)\/?$/i,
  /^\/courses\/?$/i
];
/** Whether a class-site address is a front door (always read fresh). */
function scholarFront(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (/^\/courses\/\d+\/discussion_topics\/?$/i.test(u.pathname)) return /only_announcements=(true|1)/i.test(u.search);
  return SCHOLAR_FRONT.some((re) => re.test(u.pathname));
}
/** The course an address belongs to (D2L's org unit, Canvas's course id), or '_site'. */
function courseKey(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return '_site';
  }
  const m = /\/d2l\/(?:home|le\/[a-z]+|lms\/[a-z]+(?:\/[a-z]+)?|lp\/[a-z]+)\/(\d+)\b/i.exec(u.pathname) || /\/courses\/(\d+)\b/i.exec(u.pathname);
  if (m) return m[1];
  const ou = u.searchParams.get('ou');
  return ou && /^\d+$/.test(ou) ? ou : '_site';
}

// (Kept in the class site's own folder, which its pack names; without one nothing is learned or read.)
const deps = { classDir: () => require('../packs/loader.cjs').ask('addressMap.dir') };
const scholarFile = () => {
  const dir = deps.classDir();
  if (!dir) throw new Error('No class site.');
  return require('path').join(dir, 'address-map.json');
};
function scholarRead() {
  try {
    const j = JSON.parse(require('fs').readFileSync(scholarFile(), 'utf8'));
    return j && j.v === 1 && j.courses && typeof j.courses === 'object' ? j : { v: 1, courses: {} };
  } catch {
    return { v: 1, courses: {} };
  }
}
function scholarWrite(j) {
  try {
    // (At most 40 courses: the most recently used.)
    const list = Object.entries(j.courses).sort((a, b) => Math.max(0, ...Object.values(b[1].pages || {}).map((e) => e.last || 0)) - Math.max(0, ...Object.values(a[1].pages || {}).map((e) => e.last || 0)));
    j.courses = Object.fromEntries(list.slice(0, 40));
    const file = scholarFile();
    require('fs').mkdirSync(require('path').dirname(file), { recursive: true });
    require('fs').writeFileSync(file, JSON.stringify(j));
  } catch {}
}
/** Forget the class site's learned addresses (Settings → Classes and study, Advanced). */
function scholarForget() {
  try {
    require('fs').rmSync(scholarFile(), { force: true });
  } catch {}
  return true;
}
/** A class scan's session on the active class site (`home`: its address; only its own host's pages are kept). */
function scholarSession(home) {
  let host = '';
  try {
    host = new URL(home).hostname.toLowerCase();
  } catch {}
  const j = scholarRead();
  return createSession({
    load: (key) => (isMap(j.courses[key]) ? j.courses[key] : null),
    store: (key, map) => {
      j.courses[key] = map;
      scholarWrite(j);
    },
    keyOf: courseKey,
    clean: (u) => cleanAddress(u, (x) => !!host && new URL(x).hostname.toLowerCase() === host && new URL(x).protocol === 'https:'),
    isFront: scholarFront
  });
}
/** The note for a scan of these courses (their class-site ids), or '' when nothing is known for them. */
function scholarBrief(keys, store = scholarRead()) {
  const front = [];
  const pages = [];
  const maps = [...new Set(keys.map(String))].map((k) => store.courses[k]).filter(isMap);
  // (Shared fairly between the classes in this scan.)
  const each = Math.max(5, Math.ceil(BRIEF_MAX / Math.max(1, maps.length)));
  for (const m of maps) {
    front.push(...frontList(m));
    pages.push(...briefList(m, each));
  }
  return briefText({
    front: front.slice(0, 15),
    frontWords: 'each class’s home page, its announcements and its content (or modules) list',
    pages: pages.slice(0, BRIEF_MAX),
    heading: 'Class-site addresses Kea learned on earlier scans (only shortcuts: the front door still comes first)'
  });
}

module.exports = {
  _test: { deps },
  IDLE_RUNS,
  MAX_PAGES,
  BRIEF_MAX,
  cleanAddress,
  newMap,
  freshMap,
  beginRun,
  observe,
  checkKnown,
  repair,
  briefList,
  frontList,
  briefText,
  newsNote,
  createSession,
  scholarFront,
  courseKey,
  scholarSession,
  scholarBrief,
  scholarForget,
  scholarRead
};
