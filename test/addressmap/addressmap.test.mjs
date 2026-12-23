// Kea 0.139: learned address maps for recurring jobs (class scans, a pipeline's Web agent). Kea notes the deep pages a
// run reads and offers them as shortcuts next time, but the front door (a class's home, announcements and content list;
// a pipeline step's start pages) is always read fresh, anything new there is clicked through, a known address that
// fails is dropped and found again, entries not seen for 6 runs go, and no secret is ever kept.
// Run: node --test test/addressmap/addressmap.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-addressmap-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const A = require('../../electron/core/logins/addressMap.cjs');
const HOME = 'https://d2l.school.edu';
const onSite = (u) => new URL(u).hostname === 'd2l.school.edu';
const clean = (u) => A.cleanAddress(u, onSite);

// ---------- No secrets, only the class site ----------
test('addresses are kept without sign-in tokens, signatures, session ids, codes or keys; the course id stays', () => {
  assert.equal(clean(`${HOME}/d2l/le/content/123/viewContent/456/View?ou=123`), `${HOME}/d2l/le/content/123/viewContent/456/View?ou=123`);
  assert.equal(clean(`${HOME}/d2l/le/content/123/viewContent/456/View?ou=123&token=abc&sig=zz&code=4/0AX&session=s1&auth=x&api_key=k&d2l_sessionVal=q&state=st&X-Amz-Signature=f#top`), `${HOME}/d2l/le/content/123/viewContent/456/View?ou=123`);
  // (A value that looks like a token goes too, whatever its name.)
  assert.equal(clean(`${HOME}/d2l/x?ou=5&t=Zx81KqP0aLm2Vb9wQe4Rt7Yu1Io3Pa6S`), `${HOME}/d2l/x?ou=5`);
  // (Cache-busting parameters go, so a front door doesn't look new every run.)
  assert.equal(clean(`${HOME}/d2l/home/123?_=1733500000000&d2l_cacheBust=9`), `${HOME}/d2l/home/123`);
  // (A user name or password in the address goes.)
  assert.equal(clean('https://me:pw@d2l.school.edu/d2l/home/123'), `${HOME}/d2l/home/123`);
  // Only the class site (or the step's allowed sites), only http(s).
  for (const bad of ['https://evil.example/d2l/home/123', 'javascript:alert(1)', 'file:///C:/x', 'nonsense', '']) assert.equal(clean(bad), '', bad);
  // A token as a whole path segment: the address isn't kept at all.
  assert.equal(clean(`${HOME}/d2l/lp/auth/login/ssoLogin/aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7dE9fG`), '');
  // Canvas's course and module item ids stay.
  assert.equal(A.cleanAddress('https://canvas.school.edu/courses/77/modules/items/9?module_item_id=9', () => true), 'https://canvas.school.edu/courses/77/modules/items/9?module_item_id=9');
});

// ---------- The front door ----------
test('class-site front doors are recognised: home, announcements, content or modules list', () => {
  for (const u of [`${HOME}/d2l/home`, `${HOME}/d2l/home/123`, `${HOME}/d2l/le/news/123/list`, `${HOME}/d2l/lms/news/main.d2l?ou=123`, `${HOME}/d2l/le/content/123/Home`, `${HOME}/d2l/le/lessons/123`, 'https://canvas.school.edu/courses/77', 'https://canvas.school.edu/courses/77/announcements', 'https://canvas.school.edu/courses/77/modules', 'https://canvas.school.edu/courses/77/discussion_topics?only_announcements=true'])
    assert.equal(A.scholarFront(u), true, u);
  for (const u of [`${HOME}/d2l/le/content/123/viewContent/456/View`, `${HOME}/d2l/le/content/123/Home/../module/9`, `${HOME}/d2l/lms/dropbox/user/folder_submit_files.d2l?ou=123&db=5`, 'https://canvas.school.edu/courses/77/pages/week-9', 'https://canvas.school.edu/courses/77/discussion_topics', 'https://canvas.school.edu/courses/77/assignments/5'])
    assert.equal(A.scholarFront(u), false, u);
  assert.equal(A.courseKey(`${HOME}/d2l/le/content/123/viewContent/456/View`), '123');
  assert.equal(A.courseKey(`${HOME}/d2l/lms/dropbox/user/folder_submit_files.d2l?ou=321`), '321');
  assert.equal(A.courseKey('https://canvas.school.edu/courses/77/pages/x'), '77');
  assert.equal(A.courseKey(`${HOME}/d2l/home`), '_site');
});

test('front-door pages are always marked to be read, never offered as shortcuts, and come first in the note', () => {
  const m = A.beginRun(A.newMap(1));
  const home = `${HOME}/d2l/home/123`;
  const week = `${HOME}/d2l/le/content/123/viewContent/9/View`;
  A.observe(m, { url: week, title: 'Week 9 schedule', text: 'x' }, { via: 'clicked “Week 9”' });
  A.observe(m, { url: home, title: 'BIO1112 home', links: [{ url: week, text: 'Week 9' }] }, { front: true });
  // (A page later found to be a front door leaves the shortcuts.)
  A.observe(m, { url: `${HOME}/d2l/le/content/123/Home`, title: 'Content', text: 'x' });
  A.observe(m, { url: `${HOME}/d2l/le/content/123/Home`, title: 'Content', links: [] }, { front: true });
  assert.deepEqual(A.briefList(m).map((p) => p.url), [week]);
  assert.deepEqual(A.frontList(m).map((f) => [f.url, f.read]), [[home, 'always'], [`${HOME}/d2l/le/content/123/Home`, 'always']]);
  const text = A.briefText({ front: A.frontList(m), pages: A.briefList(m) });
  assert.ok(text.indexOf('Front-door pages (always read these first)') < text.indexOf('Known pages (open directly)'));
  assert.match(text, /read the front-door pages first, fresh, every run/);
  assert.match(text, /click through to it as usual/);
  assert.match(text, /If a known address fails/);
  assert.ok(text.includes(week) && text.includes('Week 9 schedule'));
  // Nothing known: no note at all (nothing to shortcut).
  assert.equal(A.briefText({ front: A.frontList(m), pages: [] }), '');
});

test('a front door whose links changed since the last run says what is new', () => {
  const m = A.beginRun(A.newMap(1));
  const home = `${HOME}/d2l/home/123`;
  const links1 = [{ url: `${HOME}/d2l/le/content/123/Home`, text: 'Content' }, { url: `${HOME}/d2l/le/news/123/1/view`, text: 'Welcome' }];
  assert.deepEqual(A.observe(m, { url: home, title: 'Home', links: links1 }, { front: true }), { first: true });
  A.beginRun(m);
  assert.deepEqual(A.observe(m, { url: home, title: 'Home', links: [...links1].reverse() }, { front: true }), {}, 'same links (any order): nothing new');
  A.beginRun(m);
  const added = { url: `${HOME}/d2l/lms/dropbox/user/folder_submit_files.d2l?ou=123&db=77`, text: 'Lab 9 report (new)' };
  const r = A.observe(m, { url: home, title: 'Home', links: [links1[0], added] }, { front: true });
  assert.equal(r.changed, true);
  assert.deepEqual(r.added, [added]);
  assert.equal(r.removed, 1);
  const note = A.newsNote(r);
  assert.match(note, /Something is new on this front-door page/);
  assert.ok(note.includes('Lab 9 report (new)') && note.includes(added.url));
  assert.match(note, /Click through to what's new as usual/);
});

// ---------- Update, expiry, repair ----------
test('deep pages: seen counts once per run, the text fingerprint records changes, and a click path is kept', () => {
  const m = A.beginRun(A.newMap(1));
  const u = `${HOME}/d2l/le/content/123/viewContent/9/View`;
  A.observe(m, { url: u, title: 'Week 9', text: 'one' }, { via: 'clicked “Week 9” on “Content”', now: 10 });
  A.observe(m, { url: u, title: 'Week 9', text: 'one' }, { via: 'opened by address', now: 11 });
  assert.equal(m.pages[u].times, 1);
  assert.equal(m.pages[u].via, 'clicked “Week 9” on “Content”');
  assert.equal(m.pages[u].changed, undefined);
  A.beginRun(m);
  A.observe(m, { url: u, title: 'Week 9', text: 'two' }, { via: 'opened by address', now: 20 });
  assert.equal(m.pages[u].times, 2);
  assert.equal(m.pages[u].changed, 20);
  assert.equal(m.pages[u].last, 20);
});

test('entries not seen for 6 runs are dropped; the map stays small', () => {
  const m = A.beginRun(A.newMap(1));
  const old = `${HOME}/d2l/le/content/123/viewContent/1/View`;
  const kept = `${HOME}/d2l/le/content/123/viewContent/2/View`;
  A.observe(m, { url: old, title: 'Week 1', text: 'a' });
  for (let i = 0; i < 6; i++) {
    A.beginRun(m);
    A.observe(m, { url: kept, title: 'Week 2', text: 'b' });
  }
  assert.ok(m.pages[old], 'still there after 6 runs without it');
  A.beginRun(m);
  assert.equal(m.pages[old], undefined, 'gone on the 7th');
  assert.ok(m.pages[kept]);
  for (let i = 0; i < A.MAX_PAGES + 30; i++) A.observe(m, { url: `${HOME}/d2l/le/content/123/viewContent/${100 + i}/View`, title: `T${i}`, text: 'x' }, { now: i });
  assert.equal(Object.keys(m.pages).length, A.MAX_PAGES);
  assert.equal(A.briefList(m).length, A.BRIEF_MAX);
});

test('a known address that fails is spotted: an error, a redirect elsewhere, a sign-in page, a different title', () => {
  const e = { title: 'Week 9 schedule' };
  const u = `${HOME}/d2l/le/content/123/viewContent/9/View`;
  assert.equal(A.checkKnown(e, u, { url: u, title: 'Week 9 schedule - BIO1112' }), '');
  assert.equal(A.checkKnown(e, u, { url: `${u}/`, title: 'Week 9 schedule' }), '', 'a trailing slash is the same page');
  assert.match(A.checkKnown(e, u, { error: 'Not found' }), /didn't open/);
  assert.match(A.checkKnown(e, u, { url: u, title: 'Week 9', status: 404 }), /answered 404/);
  assert.match(A.checkKnown(e, u, { url: `${HOME}/d2l/login`, title: 'Login', signIn: true }), /sign-in/);
  assert.match(A.checkKnown(e, u, { url: `${HOME}/d2l/home/123`, title: 'Week 9 schedule' }), /different page/);
  assert.match(A.checkKnown(e, u, { url: u, title: 'Page Not Found' }), /showed/);
  assert.match(A.checkKnown(e, u, { url: u, title: 'Midterm review' }), /title changed/);
});

test('a session: learns on the first run, offers it next run, and repairs itself when the address fails', () => {
  let saved = null;
  const mk = () => A.createSession({ load: () => saved, store: (_k, m) => (saved = JSON.parse(JSON.stringify(m))), clean, isFront: A.scholarFront });
  const home = `${HOME}/d2l/home/123`;
  const content = `${HOME}/d2l/le/content/123/Home`;
  const week = `${HOME}/d2l/le/content/123/viewContent/9/View?ou=123&token=SECRET`;
  const weekClean = `${HOME}/d2l/le/content/123/viewContent/9/View?ou=123`;
  // Run 1: home → Content → Week 9 by clicking.
  let s = mk();
  assert.equal(s.read(home, { url: home, title: 'BIO1112', text: '', links: [{ href: content, text: 'Content' }] }), '');
  assert.equal(s.read('', { url: content, title: 'Content', text: '', links: [{ url: week, text: 'Week 9' }] }, { click: 'Content' }), '');
  s.read('', { url: week, title: 'Week 9 schedule', text: 'Lab 9 due Friday' }, { click: 'Week 9' });
  assert.deepEqual(Object.keys(saved.pages), [weekClean], 'only the deep page is a shortcut, without its token');
  assert.equal(saved.pages[weekClean].via, 'clicked “Week 9” on “Content”');
  assert.ok(!JSON.stringify(saved).includes('SECRET'));
  // Run 2: the note offers it; opening it directly works and is counted.
  const brief = A.briefText({ front: A.frontList(saved), pages: A.briefList(saved) });
  assert.ok(brief.includes(weekClean) && brief.includes(home) && brief.includes(content));
  s = mk();
  assert.equal(s.read(home, { url: home, title: 'BIO1112', text: '', links: [{ url: content, text: 'Content' }] }), '');
  assert.equal(s.read(weekClean, { url: weekClean, title: 'Week 9 schedule', text: 'Lab 9 due Friday' }), '');
  assert.equal(saved.pages[weekClean].times, 2);
  // Run 3: the teacher moved it; the known address now lands on the content list: dropped, and the AI told.
  s = mk();
  const note = s.read(weekClean, { url: content, title: 'Content', text: '', links: [] });
  assert.match(note, /was on Kea's list of known pages, but it went to a different page/);
  assert.match(note, /click through to the page instead/);
  assert.equal(saved.pages[weekClean], undefined);
  // …the click-through teaches the new address.
  const moved = `${HOME}/d2l/le/content/123/viewContent/19/View?ou=123`;
  s.read('', { url: moved, title: 'Week 9 schedule', text: 'Lab 9 due Friday' }, { click: 'Week 9' });
  assert.ok(saved.pages[moved]);
  // An address that throws (404, refused) is dropped too.
  s = mk();
  assert.match(s.failed(moved, new Error('The class site answered 404.')), /didn't open \(The class site answered 404\.\)/);
  assert.equal(saved.pages[moved], undefined);
  assert.equal(s.failed(moved, new Error('again')), '', 'only once');
  assert.equal(s.failed(home, new Error('x')), '', 'a front door is never a shortcut to drop');
  // A sign-in page is never learned.
  s.read('', { url: `${HOME}/d2l/le/content/123/viewContent/30/View`, title: 'Sign in', text: '', signIn: true }, { click: 'x' });
  assert.equal(saved.pages[`${HOME}/d2l/le/content/123/viewContent/30/View`], undefined);
});

test('“Forget learned addresses” (pipelines): a map older than the moment it was pressed starts over', () => {
  const m = A.newMap(1000);
  m.pages.x = { title: 'x', lastRun: 0 };
  assert.ok(A.freshMap(m, 0).pages.x);
  assert.ok(A.freshMap(m, 999).pages.x);
  assert.deepEqual(A.freshMap(m, 1500, 2000).pages, {});
  assert.equal(A.freshMap(m, 1500, 2000).created, 2000);
  assert.deepEqual(A.freshMap({ junk: true }).pages, {});
  // (A copy: the saved map isn't changed by the run.)
  const c = A.freshMap(m);
  c.pages.y = {};
  assert.equal(m.pages.y, undefined);
});

// ---------- Class scans: the profile file and the scan's note ----------
test('class scans: one map per course in the class site’s profile, the note for the courses a scan reads, and forgetting', () => {
  const profiles = require('../../packs/school/main/profiles.cjs');
  // (The class site's folder is the School pack's answer; here it is handed in.)
  A._test.deps.classDir = () => profiles.paths().dir;
  const s = A.scholarSession(`${HOME}/d2l/home`);
  s.read('', { url: `${HOME}/d2l/le/content/123/viewContent/9/View`, title: 'BIO Week 9', text: 'a' }, { click: 'Week 9' });
  s.read('', { url: `${HOME}/d2l/le/content/456/viewContent/3/View`, title: 'CHEM Week 3', text: 'b' }, { click: 'Week 3' });
  s.read('', { url: 'https://other.example/d2l/le/content/123/viewContent/1/View', title: 'Elsewhere', text: 'c' }, { click: 'x' });
  const file = path.join(profiles.paths().dir, 'address-map.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(j.courses).sort(), ['123', '456']);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('other.example'), 'only the class site');
  const note = A.scholarBrief(['123']);
  assert.ok(note.includes('BIO Week 9') && !note.includes('CHEM Week 3'));
  assert.match(note, /each class’s home page, its announcements and its content \(or modules\) list/);
  assert.equal(A.scholarBrief(['999']), '');
  A.scholarForget();
  assert.equal(fs.existsSync(file), false);
  assert.equal(A.scholarBrief(['123']), '');
});

test('class scans: the MCP calls learn from d2l_open and page_click and pass the notes back', async () => {
  const mcp = require('../../packs/school/main/mcp.cjs');
  const browser = require('../../packs/school/main/browser.cjs');
  const saved = { schoolInfo: browser.schoolInfo, open: browser.open, click: browser.click };
  browser.schoolInfo = () => ({ home: `${HOME}/d2l/home`, host: 'd2l.school.edu' });
  const site = {
    [`${HOME}/d2l/home/123`]: { title: 'BIO1112', text: '', links: [{ href: `${HOME}/d2l/le/content/123/Home`, text: 'Content' }] },
    [`${HOME}/d2l/le/content/123/viewContent/9/View`]: { title: 'Week 9', text: 'Lab 9' }
  };
  browser.open = async (url) => ({ url, ...(site[url] || { title: 'Not Found', text: '' }) });
  browser.click = async () => ({ clicked: 'Week 9', url: `${HOME}/d2l/le/content/123/viewContent/9/View`, ...site[`${HOME}/d2l/le/content/123/viewContent/9/View`] });
  try {
    let learn = A.scholarSession(`${HOME}/d2l/home`);
    let call = mcp.runCalls({}, learn);
    await call('d2l_open', { url: `${HOME}/d2l/home/123` });
    await call('page_click', { text: 'Week 9' });
    assert.match(A.scholarBrief(['123']), /Week 9/);
    // Next run: the home page has a new link; the known page has gone.
    site[`${HOME}/d2l/home/123`].links.push({ href: `${HOME}/d2l/le/content/123/viewContent/10/View`, text: 'Week 10' });
    delete site[`${HOME}/d2l/le/content/123/viewContent/9/View`];
    learn = A.scholarSession(`${HOME}/d2l/home`);
    call = mcp.runCalls({}, learn);
    const home = await call('d2l_open', { url: `${HOME}/d2l/home/123` });
    assert.match(home.known_pages, /Something is new/);
    assert.ok(home.known_pages.includes('Week 10'));
    const gone = await call('d2l_open', { url: `${HOME}/d2l/le/content/123/viewContent/9/View` });
    assert.match(gone.known_pages, /took it off the list/);
    assert.equal(A.scholarBrief(['123']), '');
  } finally {
    Object.assign(browser, saved);
    A.scholarForget();
  }
});

// ---------- Pipelines: the Web agent ----------
test('pipelines: start pages are the front door, the note goes to the AI, and the map comes back at the end', () => {
  const web = require('../../electron/core/connect/web.cjs');
  const { parseAllowlist } = require('../../electron/core/connect/allowlist.cjs');
  const { learnStart, learnRead } = web._test;
  const st = { rules: parseAllowlist('shop.example.com').rules, allowLocal: false };
  const start = 'https://shop.example.com/deals';
  // No start pages, or the option off: nothing learned (no front door to keep honest).
  assert.equal(learnStart({ ...st }, { learnAddresses: true, startUrls: [] }), '');
  assert.equal(learnStart({ ...st }, { learnAddresses: false, startUrls: [start] }), '');
  // Run 1: learns the deep page.
  const a = { ...st };
  assert.equal(learnStart(a, { learnAddresses: true, startUrls: [start], addressMap: null }), '');
  learnRead(a, start, { url: start, title: 'Deals', text: '', links: [{ url: 'https://shop.example.com/deals/tv?sessionid=XYZ', text: 'TVs' }] });
  learnRead(a, '', { url: 'https://shop.example.com/deals/tv?sessionid=XYZ', title: 'TV deals', text: '$499' }, 'TVs');
  learnRead(a, '', { url: 'https://elsewhere.example/x', title: 'Elsewhere', text: '' }, 'x');
  const map = a.learn.map('');
  assert.deepEqual(Object.keys(map.pages), ['https://shop.example.com/deals/tv']);
  assert.deepEqual(Object.keys(map.front), [start]);
  // Run 2: the note names the start page first and the known page.
  const b = { ...st };
  const note = learnStart(b, { learnAddresses: true, startUrls: [start], addressMap: map });
  assert.ok(note.indexOf(start) < note.indexOf('https://shop.example.com/deals/tv'));
  assert.match(note, /start pages still come first/);
  // Something new on the start page is pointed out.
  const n = learnRead(b, start, { url: start, title: 'Deals', text: '', links: [{ url: 'https://shop.example.com/deals/tv', text: 'TVs' }, { url: 'https://shop.example.com/deals/laptops', text: 'Laptops' }] });
  assert.match(n, /Something is new/);
  assert.ok(n.includes('Laptops'));
  // A known address that now shows a 404 is dropped.
  b.lastStatus = 404;
  assert.match(learnRead(b, 'https://shop.example.com/deals/tv', { url: 'https://shop.example.com/deals/tv', title: 'TV deals', text: '' }), /answered 404/);
  assert.equal(b.learn.map('').pages['https://shop.example.com/deals/tv'], undefined);
  // "Forget learned addresses" pressed after the map was made: a new map.
  const c = { ...st };
  assert.equal(learnStart(c, { learnAddresses: true, startUrls: [start], addressMap: map, forgotAt: Date.now() + 1 }), '');
});

test('pipelines: the Web agent passes the map from the step’s memory and keeps what comes back; the AI sees the notes', async () => {
  const { bundleWith, src } = await import('../../packs/pipelines/test/stubBundle.mjs');
  const sent = [];
  globalThis.__agent = sent;
  const W = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}'; export * from '${src('packs/pipelines/lib/webSpecs.ts')}'; import '${src('packs/pipelines/lib/nodes/web.ts')}';`, {
    'src/store': `export const toast = () => {}; export const editorRegistry = { get: () => null }; export const useTabs = { getState: () => ({ tabs: [] }) };`,
    'src/lib/assistant': `export const onKea = () => false; export const onOwnPlan = () => false; export const capModel = (m) => m; export const ask = async () => {}; export const stop = () => {};`,
    'src/components/assistant/assistantStore': `export const useAssistant = { getState: () => ({ chats: {} }) }; export const chatOf = () => null;`,
    'src/core/settings': `export const setting = () => undefined; export const openSettings = () => {};`,
    'src/lib/api': `export const api = {
      pipelinesWeb: async (op, a) => (globalThis.__agent.push([op, a]), op === 'agent-start' ? { id: 'ag1', problems: [], addresses: 'Addresses this step learned on earlier runs: KNOWN-NOTE' } : op === 'agent-end' ? { log: [], refused: [], captcha: [], addressMap: { v: 1, created: 5, runs: 2, front: {}, pages: { 'https://shop.example.com/deals/tv': { title: 'TV' } } } } : op === 'agent-open' ? { url: a.url, title: 'Page', text: 'Hello', address_note: 'Something is new on this front-door page' } : true),
      assistant: { stop: () => {}, send: async (id, req) => (globalThis.__agent.push(['send', req]), { content: [{ type: 'text', text: 'Summary: done.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }) },
      usage: { add: async () => {} }
    };`,
    'src/lib/save': `export const silently = (f) => f();`,
    'src/lib/open': `export const openPaths = async () => {};`,
    'src/lib/google': `export {};`
  });
  const mem = new Map([['addressMap', { v: 1, created: 1, runs: 1, front: {}, pages: {} }]]);
  const memory = () => ({ get: (k) => mem.get(k), set: (k, v) => mem.set(k, v) });
  const host = { tabId: 'pipe', folder: os.tmpdir(), ask: async () => ({ files: [] }), opened() {}, onStop() {} };
  const flow = (cfg) => ({ v: 1, name: 'T', nodes: [{ id: 'w', type: 'webagent', title: 'w', x: 0, y: 0, config: { ...W.defaultConfig('webagent'), goal: 'Find prices', sites: 'shop.example.com', collectMode: 'summary', search: false, ...cfg } }], edges: [] });
  const r = await W.executeFlow({ flow: flow({ startUrls: 'https://shop.example.com/deals' }), execId: 'm1', trigger: 'manual', host, memory, stopped: () => false, sleep: async () => {} });
  assert.equal(r.nodes.w.status, 'done', r.nodes.w.error);
  const startArgs = sent.find(([op]) => op === 'agent-start')[1];
  assert.equal(startArgs.learnAddresses, true);
  assert.deepEqual(startArgs.startUrls, ['https://shop.example.com/deals']);
  assert.equal(startArgs.addressMap.created, 1);
  const req = sent.find(([op]) => op === 'send')[1];
  assert.match(req.system, /KNOWN-NOTE/, 'the AI is given the learned addresses');
  assert.equal(mem.get('addressMap').created, 5, 'the updated map is kept in the step’s memory');
  // The option off: nothing passed, nothing kept.
  sent.length = 0;
  mem.set('addressMap', 'untouched');
  await W.executeFlow({ flow: flow({ startUrls: 'https://shop.example.com/deals', learnAddresses: false }), execId: 'm2', trigger: 'manual', host, memory, stopped: () => false, sleep: async () => {} });
  assert.equal(sent.find(([op]) => op === 'agent-start')[1].learnAddresses, undefined);
  assert.equal(mem.get('addressMap'), 'untouched');
  // A page's note reaches the AI inside the page.
  assert.match(W.wrapPage({ url: 'https://shop.example.com/deals', title: 'Deals', text: 'x', address_note: 'Something is new on this front-door page' }), /\[Kea: Something is new on this front-door page\]/);
  // The step's Advanced options.
  const spec = W.specOf('webagent');
  const learnField = spec.fields.find((f) => f.key === 'learnAddresses');
  assert.equal(learnField.label, 'Remember the addresses of pages Kea keeps opening');
  assert.equal(learnField.default, true);
  assert.equal(learnField.advanced, true);
  assert.equal(spec.fields.find((f) => f.key === 'forgetAddresses').action, 'web-forget-addresses');
});
