// Screenshots of Kea for Android at phone size, without a phone: the built app (mobile/dist) in an Electron window
// with the native side stood in for (window.__keaMock), for checking layouts by eye. Since the rebuild (0.122) the
// classes come from a sample phone feed (feedFiles below, dated around today) served as Kea cloud would.
//   npx electron mobile/test/shots.cjs <out dir>          (KEA_ONLY=<regex> for some screens only)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const [out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });
const dist = path.join(__dirname, '..', 'dist', 'index.html');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- The sample feed (what Kea on a computer publishes: packs/school/main/phoneFeed.cjs) ----------
function feedFiles() {
  const pad = (n) => String(n).padStart(2, '0');
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const courses = [
    { id: 'c1', code: 'BIO1112', name: 'General Biology II', term: 'Fall 2026', instructor: 'Dr. Patel', url: 'https://mycourses.example.edu/d2l/home/101', synthetic: false, start: null, end: null, next: null, dueThisWeek: 3, chapters: 6 },
    { id: 'c2', code: 'CHE1011', name: 'Introduction to Chemistry I', term: 'Fall 2026', instructor: 'Prof. Romero', url: 'https://mycourses.example.edu/d2l/home/102', synthetic: false, start: null, end: null, next: null, dueThisWeek: 2, chapters: 8 },
    { id: 'c3', code: 'ENG1021', name: 'English Composition II', term: 'Fall 2026', instructor: 'Ms. Okafor', url: 'https://mycourses.example.edu/d2l/home/103', synthetic: false, start: null, end: null, next: null, dueThisWeek: 1, chapters: 0 }
  ];
  const it = (id, courseId, courseCode, type, title, date, extra = {}) => Object.assign({ id, courseId, courseCode, type, title, date, dateEnd: null, start: null, end: null, due: null, module: null, location: null, locationUsual: false, instructor: null, contact: null, description: null, sourceWording: null, links: [], weeklyLinks: [], covered: [], studyFocus: [], points: null, optional: false, tentative: false, done: null, handIn: null }, extra);
  const items = [
    it('i1', 'c1', 'BIO1112', 'lecture', 'Lecture: Plant transport', day(0), { start: '09:00', end: '10:15', location: 'Science Hall, S204' }),
    it('i2', 'c1', 'BIO1112', 'assignment', 'Lab 9 Report: Transpiration', day(0), { due: '23:59', points: 25, description: 'Write up the transpiration lab: hypothesis, methods, the class data table, a graph of water loss per hour, and a discussion of what the leaf area did to the rate.', links: [{ label: 'Lab 9 handout', url: 'https://x/h.pdf', kind: 'handout' }, { label: 'Lab 9 Report folder', url: 'https://mycourses.example.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=55&ou=101', kind: 'submit' }], covered: ['Chapter 36'] }),
    it('i3', 'c2', 'CHE1011', 'quiz', 'Quiz 8: Gas laws', day(0), { due: '17:00', points: 10 }),
    it('i4', 'c2', 'CHE1011', 'lecture', 'Lecture: Ideal gases', day(0), { start: '13:00', end: '14:15' }),
    it('i5', 'c3', 'ENG1021', 'paper', 'Argument essay: final draft', day(1), { due: '23:59', points: 100 }),
    it('i6', 'c2', 'CHE1011', 'assignment', 'Online Assignment 9: Buffers', day(1), { due: '23:59', points: 20 }),
    it('i7', 'c1', 'BIO1112', 'exam', 'Exam 3: Chapters 34–37', day(4), { start: '09:00', end: '10:15', points: 100, location: 'Science Hall, S204' }),
    it('i8', 'c3', 'ENG1021', 'discussion', 'Discussion 12: Counterarguments', day(-2), { due: '23:59', points: 10 }),
    it('i9', 'c2', 'CHE1011', 'assignment', 'Online Assignment 8: Stoichiometry', day(-3), { due: '23:59', points: 20, handIn: 'graded', handScore: '18/20' }),
    it('i10', 'c1', 'BIO1112', 'assignment', 'Reading quiz 11', day(3), { due: '08:00', points: 5 }),
    it('i11', 'c1', 'BIO1112', 'break', 'Winter Break (Dec 21 – Jan 4)', day(12), { dateEnd: day(26) }),
    it('i12', 'c1', 'BIO1112', 'lab', 'Lab 10: Plant hormones', day(2), { start: '14:00', end: '16:50' }),
    it('i13', 'c3', 'ENG1021', 'assignment', 'Peer review worksheet', day(-1), { due: '23:59', points: 10, done: new Date().toISOString() })
  ];
  const grades = { BIO1112: { final: { shown: '91.4%', percent: 91.4 }, items: [{ id: 'g1', title: 'Exam 2', score: '88/100', percent: 88, shown: '88 / 100', comment: 'Good work on the diagrams.', at: null }, { id: 'g2', title: 'Lab 8 Report', score: '24/25', percent: 96, shown: '24 / 25', comment: '', at: null }], url: 'https://x/grades', checked: new Date(Date.now() - 3 * 3600e3).toISOString() }, CHE1011: { final: { shown: 'B+', percent: 87.2 }, items: [], url: '', checked: null } };
  const inbox = [
    { id: 'n1', kind: 'announcement', course: 'CHE1011', title: 'Quiz 8 moved to Friday', body: 'Because of the lab schedule, Quiz 8 will open Friday at 8 AM instead.', at: new Date(Date.now() - 2 * 3600e3).toISOString(), url: 'https://x/news/1', read: false },
    { id: 'n2', kind: 'grade', course: 'CHE1011', title: 'Graded: Online Assignment 8', body: '', score: '18/20', percent: 90, at: new Date(Date.now() - 26 * 3600e3).toISOString(), url: '', read: false },
    { id: 'n3', kind: 'announcement', course: 'BIO1112', title: 'Exam 3 study guide posted', body: 'The study guide for Exam 3 is in Content > Week 13.', at: new Date(Date.now() - 50 * 3600e3).toISOString(), url: 'https://x/news/2', read: true }
  ];
  const mail = [{ id: 'm1', course: 'ENG1021', subject: 'Re: essay extension', from: 'Ms. Okafor', date: '', first: new Date(Date.now() - 5 * 3600e3).toISOString(), read: false, url: 'https://x/mail/1', text: 'Hi, yes, you can turn the final draft in by Saturday. Let me know if you need anything else.' }];
  const qs = [
    { type: 'mc', q: 'Which tissue carries water up from the roots?', choices: ['Phloem', 'Xylem', 'Cortex', 'Epidermis'], answer: 1, wrong: ['Phloem carries sugars, mostly downward.', '', 'The cortex stores starch.', 'The epidermis covers the plant.'], explain: 'Xylem vessels and tracheids carry water and minerals upward, pulled by transpiration.', chapter: 'Chapter 36', topic: 'Water transport' },
    { type: 'tf', q: 'Stomata usually close when the plant is short of water.', answer: true, explain: 'Abscisic acid makes guard cells lose turgor and close the pore.', chapter: 'Chapter 36', topic: 'Stomata' },
    { type: 'num', q: 'A gas at 745 mmHg fills 5.60 L. What is its pressure in atm when compressed to 2.24 L at the same temperature?', answer: 2.45, tolerance: 0.02, unit: 'atm', explain: 'Boyle\'s law: P1V1 = P2V2.', chapter: 'Chapter 37', topic: 'Pressure' }
  ];
  const study = { 'index.json': [{ id: 'exam-bio-36', title: 'Chapter 36 practice', kind: 'exam', course: { code: 'BIO1112', id: 'c1' }, status: 'ready' }, { id: 'cards-bio-36', title: 'Flashcards: Plant transport', kind: 'cards', course: { code: 'BIO1112', id: 'c1' }, status: 'ready' }], 'sets/exam-bio-36.json': { questions: qs }, 'sets/cards-bio-36.json': { cards: [{ front: 'Transpiration', back: 'Water lost as vapour through the stomata, which pulls water up the xylem.' }, { front: 'Guard cells', back: 'The pair of cells around a stoma that open and close it.' }] } };
  const files = {
    'courses.json': { profile: 'School', home: 'https://mycourses.example.edu/d2l/home', platform: 'd2l', look: null, courses, details: courses.map((c) => ({ id: c.id, code: c.code, name: c.name, term: c.term, instructor: c.instructor, contact: null, campus: null, delivery: null, url: c.url, start: null, end: null, chapters: [], weeks: [], portal: [{ kind: 'grades', label: 'Grades', url: 'https://x/g' }, { kind: 'content', label: 'Content', url: 'https://x/c' }] })), withdrawn: {} },
    'grades.json': { grades }, 'inbox.json': { inbox, inboxDeleted: [] }, 'mail.json': { mail }, 'done.json': { doneLog: {} },
    'meta.json': { schema: 1, keaVersion: '0.122.0', synced: new Date(Date.now() - 40 * 60e3).toISOString(), device: 'Desktop', files: {} }
  };
  const months = {};
  for (const x of items) (months[x.date.slice(0, 7)] = months[x.date.slice(0, 7)] || []).push(x);
  for (const [m, list] of Object.entries(months)) files[`items-${m}.json`] = { month: m, items: list };
  for (const [k, v] of Object.entries(study)) files[`study/${k}`] = v;
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [`kea/Kea/School/feed/${k}`, JSON.stringify(v)]));
}

// The native side, as each scenario has it. Runs in the page before the app loads.
const mock = (cfg) => `(() => {
  const cfg = ${JSON.stringify(cfg)};
  if (cfg.backdrop) localStorage.setItem('kea.backdrop', JSON.stringify({ kind: cfg.backdrop }));
  if (cfg.look) localStorage.setItem('kea.look', JSON.stringify(cfg.look));
  const listeners = {};
  window.__keaMock = {
    state: async () => ({ home: 'https://mycourses.example.edu/d2l/home', hasLogin: !!cfg.feed, signedIn: !!cfg.feed, notifications: true }),
    readFile: async () => { if (!cfg.data) throw new Error('No Kea folder or file chosen yet'); return { text: cfg.data, modified: 0 }; },
    syncLibrary: async () => ({ root: cfg.lib || '', changed: false, files: 0 }),
    phoneInbox: async () => ({ items: [] }),
    takeOpenedFile: async () => (cfg.opened ? { file: cfg.opened } : {}),
    addListener: async (ev, cb) => ((listeners[ev] = cb), { remove() {} }),
    watch: async () => {}, checkNow: async () => ({ count: 0 }), get: async () => ({ status: 404, body: '' }),
    writeFile: async () => {}, setup: async () => {}, signIn: async () => ({ signedIn: true }), allowNotifications: async () => {},
    listFiles: async () => ({ files: cfg.files || [] }),
    appInfo: async () => ({ version: '0.52.0', build: 5200 }),
    pickFiles: async () => ({ files: ['kea-data.json'], from: cfg.from || 'google' }), pickFolder: async () => ({ folder: 'x', base: 'School', from: 'phone' }),
    drives: async () => ({ google: true, onedrive: false, dropbox: false }),
    unpair: async () => {}, open: async () => {}, share: async () => {},
    voices: async () => ({ voices: [
      { name: 'en-us-x-iol-local', locale: 'en-US', country: 'United States', quality: 400, online: false, isDefault: true },
      { name: 'en-us-x-sfg-local', locale: 'en-US', country: 'United States', quality: 400, online: false, isDefault: false },
      { name: 'en-gb-x-rjs-local', locale: 'en-GB', country: 'United Kingdom', quality: 300, online: false, isDefault: false },
      { name: 'en-us-x-tpd-network', locale: 'en-US', country: 'United States', quality: 500, online: true, isDefault: false }] }),
    say: async () => {},
    readAloud: async (o) => { setTimeout(() => listeners.speech && listeners.speech({ id: (o.items[3] || o.items[0]).id, index: 3, total: o.items.length, state: 'playing' }), 400); },
    readMore: async () => {},
    readControl: async () => ({ playing: false, id: '', sleepLeft: 0 }),
    // (The Kea accounts kept on the phone: in memory for screenshots.)
    accountsRead: async () => ({ text: sessionStorage.getItem('shots.accounts') || '' }),
    accountsWrite: async ({ text }) => sessionStorage.setItem('shots.accounts', text),
    takeOauth: async () => ({}),
    hubState: async () => ({ url: 'https://accounts.kea.test', signedIn: false, email: '', root: '' }),
    hubRequest: async () => ({ status: 200, body: JSON.stringify({ ok: true, service: 'keac', features: ['google', 'microsoft'] }) }),
    hubSetUrl: async () => {}, hubForget: async () => {}, setNotify: async () => {}, setDue: async () => {}
  };
  // Kea 0.136: nobody signed in, an account server that can sign phones in from a computer (cfg.pairing) and says a
  // newer Kea is out (cfg.update): the sign-in screen with its update card, and the code screen.
  if (cfg.pairing) {
    Object.assign(window.__keaMock, {
      appInfo: async () => ({ version: '0.123.0', build: 1, manufacturer: 'Google', model: 'Pixel 8', deviceName: 'Sam’s phone' }),
      downloadUpdate: async () => ({ path: '/x', version: cfg.update || '0.136.0' }),
      hubRequest: async (o) => {
        const p = o.path.split('?')[0];
        if (p === '/v1/health') return { status: 200, body: JSON.stringify({ ok: true, service: 'keac', features: ['google', 'microsoft', 'devicePairing'], latest: { kea: cfg.update || '0.136.0' } }) };
        if (p === '/v1/pair/start') return { status: 201, body: JSON.stringify({ id: 'p1', code: 'K7MQ-2X9P', secret: 's', link: 'kea://pair?c=K7MQ2X9P', expiresAt: 0, expiresIn: 600, wait: 25 }) };
        if (p.endsWith('/poll')) { await new Promise((r) => setTimeout(r, 60000)); return { status: 200, body: JSON.stringify({ status: 'pending' }) }; }
        return { status: 404, body: '{"error":"Not found."}' };
      }
    });
  }
  // An account on this phone (cfg.feed: online, with the sample feed in Kea cloud; cfg.empty: online, no classes yet).
  if (cfg.feed || cfg.empty) {
    const now = Date.now();
    localStorage.setItem('kea.accountUrl', 'https://accounts.kea.test');
    sessionStorage.setItem('shots.accounts', JSON.stringify({ v: 1, active: 'a1', accounts: { a1: { id: 'a1', email: 'sam@example.com', name: 'Sam Rivera', createdAt: now - 864e5, lastSignIn: now, verifier: null, hub: { id: 'acc1', url: 'https://accounts.kea.test', provider: 'google', at: now } } } }));
    const feed = cfg.feed || {};
    const list = Object.entries(feed).map(([p, t], i) => ({ path: p, size: t.length, version: i + 1, sha256: '', updatedAt: now - 60e3 }));
    Object.assign(window.__keaMock, {
      hubState: async () => ({ url: 'https://accounts.kea.test', signedIn: true, email: 'sam@example.com', root: '' }),
      hubSetUrl: async () => {}, hubForget: async () => {},
      hubRequest: async (o) => {
        const [p, q] = o.path.split('?');
        if (p === '/v1/file-changes') { const w = Number(new URLSearchParams(q).get('wait')) || 0; if (w) await new Promise((r) => setTimeout(r, 60000)); return { status: 200, body: JSON.stringify({ cursor: 5, changes: [] }) }; }
        if (p === '/v1/files') return { status: 200, body: JSON.stringify({ files: list }) };
        if (p.startsWith('/v1/files/')) { const k = decodeURIComponent(p.slice(10)); const i = list.findIndex((f) => f.path === k); if (o.method === 'PUT') return { status: 200, body: '{"version":9}' }; return i < 0 ? { status: 404, body: '{}' } : { status: 200, body: feed[k], version: String(i + 1) }; }
        if (p === '/v1/me') return { status: 200, body: JSON.stringify({ account: { id: 'acc1', email: 'sam@example.com', displayName: 'Sam Rivera' }, storage: { used: 0, quota: 5e9 } }) };
        if (p === '/v1/health') return { status: 200, body: JSON.stringify({ ok: true, service: 'keac', features: ['google', 'microsoft'] }) };
        if (p === '/v1/me/notifications') return { status: 200, body: JSON.stringify({ notifications: [], unread: 0 }) };
        if (p === '/v1/terms/changes') return { status: 200, body: JSON.stringify({ to: 1, summary: '', added: [], changed: [], removed: [] }) };
        if (p === '/v1/terms') return { status: 200, body: JSON.stringify({ terms: { version: 1, sections: [] } }) };
        return { status: 404, body: '{"error":"Not found."}' };
      },
      orgList: async () => ({ servers: [] }), takeJoin: async () => ({})
    });
  }
  // (No network in screenshots: the update check finds nothing.)
  const realFetch = window.fetch;
  window.fetch = (u, o) => (String(u).includes('api.github.com') ? Promise.resolve(new Response(JSON.stringify({ tag_name: cfg.update || 'v0.52.0', assets: [{ name: 'Kea-Android.apk', browser_download_url: 'x' }] }))) : realFetch(u, o));
  if (cfg.update) window.__keaMock.downloadUpdate = async () => ({ path: '/x', version: cfg.update });
  // A real Kea Hub (KEA_HUB=<url> KEA_HUB_TOKEN=<session token>, for example a scratch one): the native Hub client,
  // stood in for with plain requests that carry the token.
  if (cfg.hub) {
    Object.assign(window.__keaMock, {
      hubState: async () => ({ url: cfg.hub.url, signedIn: true, email: cfg.hub.email || '', root: '' }),
      hubSetUrl: async () => {}, hubForget: async () => {},
      hubRequest: async (o) => {
        const r = await realFetch(cfg.hub.url + o.path, { method: o.method, headers: { 'content-type': o.contentType || 'application/json', authorization: 'Bearer ' + cfg.hub.token }, body: o.body });
        return { status: r.status, body: await r.text(), version: (r.headers.get('etag') || '').replace(/"/g, '') };
      },
    });
  }
  // Work (cfg.work): an account online on a Kea account server with one hosted organization, as a manager there.
  // (cfg.work === 'offline': nothing answers, and the copy saved last time is shown.)
  if (cfg.work) {
    const H = 3600e3, now = Date.now(), iso = (t) => new Date(t).toISOString();
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const at = (d, h) => day0.getTime() + d * 864e5 + h * H;
    const shift = (id, d, h, len, pos, extra) => Object.assign({ id: id, scheduleId: 'sc1', accountId: 'me1', name: 'Sam Rivera', positionId: 'p1', positionName: pos, departmentId: null, date: iso(at(d, h)).slice(0, 10), start: iso(at(d, h)), end: iso(at(d, h + len)), startAt: at(d, h), endAt: at(d, h + len), status: 'published', note: null, swap: null }, extra || {});
    const org = { id: 'o1', name: 'Westside Pool', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, status: 'active', role: 'manager', memberStatus: 'active', members: 14 };
    const abilities = ['clock.self', 'timeoff.request', 'people.view', 'people.approve', 'schedule.view', 'schedule.edit', 'schedule.publish', 'swaps.decide', 'timecards.view', 'timecards.approve', 'timeoff.decide'];
    const mine = [shift('s1', 0, 15, 4, 'Lifeguard'), shift('s2', 1, 9, 6, 'Swim instructor', { note: 'Lesson block B' }), shift('s3', 3, 15, 4, 'Lifeguard')];
    const routes = {
      '/v1/health': { ok: true, service: 'keac', features: ['pass', 'hostedOrgs', 'google', 'microsoft'] },
      '/v1/me': { account: { id: 'acc1', email: 'sam@example.com', displayName: 'Sam Rivera' }, storage: { used: 0, quota: 5e9 } },
      '/v1/orgs': { orgs: [org] },
      '/v1/orgs/o1': { org: org, me: { id: 'me1', role: 'manager', status: 'active', abilities: abilities, scopes: {} } },
      '/v1/orgs/o1/my-shifts': { shifts: mine },
      '/v1/orgs/o1/swaps': { swaps: [{ id: 'w1', shiftId: 'x9', from: 'u2', fromName: 'Jordan Lee', claimant: null, claimantName: null, note: 'Family trip', status: 'offered', shift: shift('x9', 2, 12, 4, 'Lifeguard', { accountId: 'u2', name: 'Jordan Lee' }) }, { id: 'w2', shiftId: 'x8', from: 'u3', fromName: 'Ava Chen', claimant: 'u4', claimantName: 'Noah Park', note: null, status: 'claimed', shift: shift('x8', 4, 8, 5, 'Front desk', { accountId: 'u3', name: 'Ava Chen' }) }] },
      '/v1/orgs/o1/forms': { forms: [{ id: 'f1', title: 'Availability, Dec 15 – 28', status: 'open', submittedAt: null, deadlineAt: now + 3 * 864e5, periodStart: '2026-12-15', periodEnd: '2026-12-28' }] },
      '/v1/orgs/o1/clock': { clockedIn: false, punch: null, canClock: true, period: { start: iso(at(-3, 0)).slice(0, 10), end: iso(at(10, 0)).slice(0, 10) }, defaultPayCodeId: 'pc1' },
      '/v1/orgs/o1/clock/today': { date: iso(now).slice(0, 10), shifts: [{ shiftId: 's1', accountId: 'me1', positionName: 'Lifeguard', start: iso(at(0, 15)), end: iso(at(0, 19)), state: 'upcoming', minutesLate: 0 }] },
      '/v1/orgs/o1/me/pay': { period: { start: iso(at(-3, 0)).slice(0, 10), end: iso(at(10, 0)).slice(0, 10) }, current: { start: iso(at(-3, 0)).slice(0, 10), end: iso(at(10, 0)).slice(0, 10) }, codes: [{ id: 'pc1', name: 'Lifeguard', color: '#2a7fff', active: true, default: true, rateCents: 1850 }, { id: 'pc2', name: 'Swim instructor', color: '#21a67a', active: true, default: false, rateCents: 2200 }], defaultCodeId: 'pc1', hours: [{ codeId: 'pc1', name: 'Lifeguard', rateCents: 1850, minutes: 960, hours: 16 }, { codeId: 'pc2', name: 'Swim instructor', rateCents: 2200, minutes: 360, hours: 6 }], totals: { workedMin: 1320, regularMin: 1320, overtimeMin: 0, doubleTimeMin: 0 }, approved: null, note: 'Pay stubs come from payroll: open Pay stubs in KeaS Payroll, or ask your payroll admin.' },
      '/v1/orgs/o1/timecards': { person: { id: 'me1', name: 'Sam Rivera' }, period: { start: iso(at(-3, 0)).slice(0, 10), end: iso(at(10, 0)).slice(0, 10) }, days: [{ date: iso(at(-2, 12)).slice(0, 10), punches: [{ id: 'p1', type: 'in', at: iso(at(-2, 9)), source: 'phone' }, { id: 'p2', type: 'out', at: iso(at(-2, 15)), source: 'phone' }], workedMin: 360, overtimeMin: 0 }, { date: iso(at(-1, 12)).slice(0, 10), punches: [{ id: 'p3', type: 'in', at: iso(at(-1, 15)), source: 'app' }, { id: 'p4', type: 'out', at: iso(at(-1, 19)), source: 'request:r1' }], workedMin: 240, overtimeMin: 0 }], totals: { workedMin: 600, overtimeMin: 0 }, flags: [], approved: null, pendingRequests: 0, timeOff: [] },
      '/v1/orgs/o1/punch-requests': { requests: [{ id: 'r2', accountId: 'u5', name: 'Mia Lopez', shiftId: 'x1', type: 'out', at: iso(at(-1, 18)), reasonCode: 'forgot', note: 'Left in a hurry', status: 'pending' }] },
      '/v1/orgs/o1/time-off': { timeOff: [{ id: 't1', accountId: 'me1', kind: 'vacation', startDate: iso(at(20, 12)).slice(0, 10), endDate: iso(at(22, 12)).slice(0, 10), hours: null, status: 'pending' }, { id: 't2', accountId: 'u6', name: 'Liam Ortiz', kind: 'sick', startDate: iso(at(2, 12)).slice(0, 10), endDate: iso(at(2, 12)).slice(0, 10), hours: null, status: 'pending' }], kinds: ['vacation', 'sick', 'personal'] },
      '/v1/orgs/o1/members': { members: [{ id: 'me1', name: 'Sam Rivera', status: 'active' }, { id: 'u2', name: 'Jordan Lee', status: 'active' }, { id: 'u3', name: 'Ava Chen', status: 'active' }], pending: [{ id: 'u9', name: 'Riley Brooks', email: 'riley@example.com', emailVerified: false, status: 'pending' }] },
      '/v1/orgs/o1/timecards/period': { period: { start: iso(at(-17, 0)).slice(0, 10), end: iso(at(-4, 0)).slice(0, 10) }, current: {}, people: [{ accountId: 'u2', name: 'Jordan Lee', workedMin: 4440, overtimeMin: 240, approved: false, flags: 1, pendingRequests: 0, mine: false }, { accountId: 'u3', name: 'Ava Chen', workedMin: 3600, overtimeMin: 0, approved: false, flags: 0, pendingRequests: 1, mine: false }] },
      '/v1/orgs/o1/schedule': { shifts: [shift('s1', 0, 15, 4, 'Lifeguard'), shift('x5', 0, 9, 6, 'Lifeguard', { accountId: 'u2', name: 'Jordan Lee' }), shift('x6', 1, 7, 5, 'Front desk', { accountId: null, name: null })] },
      '/v1/todo': { now: now, items: [{ key: 'form:o1:f1', kind: 'form', orgId: 'o1', orgName: 'Westside Pool', title: 'Say when you can work, Dec 15 – 28', detail: '', dueAt: now + 3 * 864e5, overdue: false, urgency: 2, action: { type: 'form', formId: 'f1' } }, { key: 'ack:o1:pol1', kind: 'ack', orgId: 'o1', orgName: 'Westside Pool', title: 'Read the pool safety rules', detail: 'Updated for winter hours', dueAt: null, overdue: false, urgency: 1, action: { type: 'ack', policyId: 'pol1' } }], snoozed: [] }
    };
    localStorage.setItem('kea.accountUrl', 'https://accounts.kea.test');
    sessionStorage.setItem('shots.accounts', JSON.stringify({ v: 1, active: 'a1', accounts: { a1: { id: 'a1', email: 'sam@example.com', name: 'Sam Rivera', createdAt: now - 864e5, lastSignIn: now, verifier: null, hub: { id: 'acc1', url: 'https://accounts.kea.test', provider: 'google', at: now } } } }));
    if (cfg.work === 'offline') {
      localStorage.setItem('kea.work.hosted', '1');
      localStorage.setItem('kea.work.a1', JSON.stringify({ account: 'a1', at: now - 2 * H, seen: { hub: now - 2 * H }, orgs: [Object.assign({}, org, { abilities: abilities, scopes: {}, myId: 'me1', src: 'hub', serverName: null })], shifts: mine.map((s) => Object.assign({}, s, { orgId: 'o1', orgName: org.name, tz: org.tz, src: 'hub' })), todo: routes['/v1/todo'].items.map((t) => Object.assign({}, t, { src: 'hub' })) }));
    }
    Object.assign(window.__keaMock, {
      hubState: async () => ({ url: 'https://accounts.kea.test', signedIn: true, email: 'sam@example.com', root: '' }),
      hubSetUrl: async () => {}, hubForget: async () => {},
      hubRequest: async (o) => {
        if (cfg.work === 'offline') throw new Error('timeout');
        const p = o.path.split('?')[0];
        if (o.method === 'POST') return { status: 200, body: '{"ok":true}', version: '' };
        if (p.startsWith('/v1/orgs/o1/forms/f1')) return { status: 200, body: JSON.stringify({ form: { id: 'f1', title: 'Availability, Dec 15 – 28' }, slots: [0, 1, 2, 3].map((i) => ({ key: 'k' + i, date: iso(at(7 + i, 12)).slice(0, 10), label: i % 2 ? 'Afternoon' : 'Morning', start: i % 2 ? '13:00' : '07:00', end: i % 2 ? '19:00' : '13:00' })), response: { answers: { k0: 'A', k1: 'I' } }, prefill: {}, state: { canEdit: true } }), version: '' };
        const r = routes[p];
        return r ? { status: 200, body: JSON.stringify(r), version: '' } : { status: 404, body: '{"error":"Not found."}', version: '' };
      },
      orgList: async () => ({ servers: [] }),
      takeJoin: async () => (cfg.joinLink ? { link: cfg.joinLink } : {})
    });
  }
})();`;

// What to do in the page, by visible text.
const click = (text) => `(() => { const el = [...document.querySelectorAll('button, summary, a')].find((b) => b.innerText.trim().startsWith(${JSON.stringify(text)})); if (el) el.click(); return !!el; })()`;
// (Exactly this text: "Book" and not "Bookmark".)
const clickExact = (text) => `(() => { const el = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)}); if (el) el.click(); return !!el; })()`;
const wait = (ms) => `new Promise((r) => setTimeout(r, ${ms}))`;
// Anything wider than the screen, or a button whose text spills out of it.
const overflow = `(() => { const W = document.documentElement.clientWidth; const bad = [];
  for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (!r.width) continue;
    if (r.right > W + 1) bad.push('wide: ' + (el.className || el.tagName) + ' ' + Math.round(r.right));
    if (el.matches('button, .btn') && el.scrollWidth > el.clientWidth + 2) bad.push('spills: ' + el.innerText.slice(0, 40));
    // Text leaving its box: an element with its own text that reaches past the nearest box around it (a border, a
    // background or rounded corners), or text cut off inside it.
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    if (getComputedStyle(el).overflowX !== 'visible' ? false : el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) bad.push('text wider than its box: ' + el.innerText.slice(0, 40));
    for (let b = el.parentElement; b && b !== document.body; b = b.parentElement) {
      const cs = getComputedStyle(b);
      const boxed = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderRadius) > 0 || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
      if (!boxed) continue;
      const o = b.getBoundingClientRect();
      if (r.right > o.right + 1 || r.left < o.left - 1 || (r.bottom > o.bottom + 1 && cs.overflowY === 'visible')) bad.push('escapes ' + (b.className || b.tagName) + ': ' + el.innerText.slice(0, 40));
      break;
    } }
  return [...new Set(bad)].slice(0, 12); })()`;

const F = feedFiles();
// (Approvals, 2026-12-11: what the computer asks to approve, as electron/core/tools/outbox/approvals/core.cjs feed() writes it.)
const nowMs = Date.now();
const FA = Object.assign({}, F, {
  'kea/Kea/School/feed/approvals.json': JSON.stringify({
    schema: 1,
    phones: [],
    requests: [
      { id: 'a1', nonce: 'n'.repeat(24), kind: 'post', title: 'YouTube short, today 6:00 PM', message: 'Made by Claude.', rows: [{ key: 'p1', title: 'YouTube short', fields: [{ label: 'Caption', value: 'Three kick drills that fixed my freestyle in a week. Try the last one first. #swimming #Shorts' }, { label: 'Title', value: 'Three kick drills' }, { label: 'Video', value: 'kick-drill.mp4' }] }], urgent: false, reply: null, createdAt: nowMs - 20 * 60e3, expiresAt: 0, status: 'waiting', source: 'social' },
      { id: 'a2', nonce: 'm'.repeat(24), kind: 'email', title: 'Refunds: send 1 email', message: 'Refunds: check and approve 1 email.', rows: [{ key: '1', title: 'To ana@example.com', fields: [{ label: 'Subject', value: 'Your refund for order 1042' }, { label: 'Body', value: 'Hi Ana, your refund of $40 is on its way. It takes 3 to 5 days to show.' }] }], urgent: true, reply: { label: 'A note for the next step' }, createdAt: nowMs - 5 * 60e3, expiresAt: nowMs + 55 * 60e3, status: 'waiting', source: 'pipeline' },
      { id: 'a3', nonce: '', kind: 'post', title: 'LinkedIn post, yesterday 10:00 AM', message: 'Made by Claude.', rows: [{ key: 'p6', title: 'LinkedIn post', fields: [{ label: 'Caption', value: 'We are hiring two lifeguards for the summer season.' }] }], urgent: false, reply: null, createdAt: nowMs - 26 * 3600e3, expiresAt: 0, status: 'approved', decidedBy: 'pc', decidedAt: nowMs - 25 * 3600e3, source: 'social' }
    ]
  })
});
const scenarios = [
  { name: '01-welcome', cfg: {}, steps: [] },
  { name: 'p1-signin-update', cfg: { pairing: true, update: '0.136.0' }, steps: [wait(1500)] },
  { name: 'p2-signin-pair-code', cfg: { pairing: true, update: '0.136.0' }, steps: [wait(1200), click('Sign in with your computer'), wait(1200)] },
  { name: '02-empty', cfg: { empty: true }, steps: [] },
  { name: '03-today', cfg: { feed: F }, steps: [] },
  { name: '04-today-light', cfg: { feed: F, look: { theme: 'light', accent: 'blue' } }, steps: [] },
  { name: '05-item', cfg: { feed: F }, steps: [`[...document.querySelectorAll('.row-main')].find((r) => r.innerText.includes('Lab 9 Report'))?.click()`] },
  { name: '06-calendar', cfg: { feed: F }, steps: [clickExact('Calendar')] },
  { name: '07-agenda', cfg: { feed: F }, steps: [clickExact('Calendar'), clickExact('Agenda')] },
  { name: '08-class', cfg: { feed: F }, steps: [clickExact('BIO1112')] },
  { name: '09-class-grades', cfg: { feed: F }, steps: [clickExact('BIO1112'), clickExact('Grades')] },
  { name: '10-alerts', cfg: { feed: F }, steps: [`document.querySelector('[aria-label=Alerts]').click()`] },
  { name: '11-messages', cfg: { feed: F }, steps: [clickExact('Messages')] },
  { name: '12-study', cfg: { feed: F }, steps: [clickExact('Study')] },
  { name: '13-question', cfg: { feed: F }, steps: [clickExact('Study'), click('Study BIO1112')] },
  { name: '14-question-answered', cfg: { feed: F }, steps: [clickExact('Study'), click('Study BIO1112'), `document.querySelector('.study-opt')?.click()`] },
  { name: '15-cards', cfg: { feed: F }, steps: [clickExact('Study'), click('Plant transport'), `document.querySelector('.study-card')?.click()`] },
  { name: '16-settings', cfg: { feed: F }, steps: [`document.querySelector('[aria-label="Settings and account"]').click()`] },
  { name: '17-settings-advanced', cfg: { feed: F }, steps: [`document.querySelector('[aria-label="Settings and account"]').click()`, click('Advanced'), `document.querySelector('details.advanced').scrollIntoView()`] },
  { name: '19-approvals', cfg: { feed: FA }, steps: [wait(800), `document.querySelector('[aria-label=Approvals]')?.click()`, wait(1500)] },
  { name: '20-approvals-light', cfg: { feed: FA, look: { theme: 'light', accent: 'blue' } }, steps: [wait(800), `document.querySelector('[aria-label=Approvals]')?.click()`, wait(1500)] },
  { name: '18-today-black-nobackdrop', cfg: { feed: F, look: { theme: 'black' }, backdrop: 'none' }, steps: [] },
  // Work: shifts and swaps, the time clock with pay codes, my pay, to-dos, a manager's approvals and schedule, joining,
  // an availability form, and the saved copy while nothing answers.
  { name: 'w1-work-shifts', cfg: { feed: F, work: true }, steps: [click('Work'), wait(1200)] },
  { name: 'w2-work-time', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('Time'), wait(1200)] },
  { name: 'w3-work-pay', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('My pay'), wait(1200)] },
  { name: 'w4-work-todo', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('To do'), wait(1200)] },
  { name: 'w5-work-approvals', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('Manage'), wait(1500)] },
  { name: 'w6-work-schedule', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('Manage'), wait(800), clickExact('Schedule'), wait(1200)] },
  { name: 'w7-work-shift-edit', cfg: { feed: F, work: true }, steps: [click('Work'), wait(800), clickExact('Manage'), wait(800), clickExact('Schedule'), wait(1200), `document.querySelector('.work .card.link')?.click()`, wait(800)] },
  { name: 'w8-work-form', cfg: { feed: F, work: true }, steps: [click('Work'), wait(1200), `document.querySelector('.work .card.link')?.click()`, wait(1000)] },
  { name: 'w9-work-join-link', cfg: { feed: F, work: true, joinLink: 'kea://join?s=https%3A%2F%2Fpool.example.org&c=POOL-CODE-1234' }, steps: [wait(1500)] },
  { name: 'wa-work-offline', cfg: { feed: F, work: 'offline' }, steps: [click('Work'), wait(1500)] },
  { name: 'wb-work-offline-time', cfg: { feed: F, work: 'offline' }, steps: [click('Work'), wait(800), clickExact('Time'), wait(1200)] },
  // The Kea account in Settings with a real Hub (KEA_HUB, KEA_HUB_TOKEN): the supporter badge, storage, notifications.
  ...(process.env.KEA_HUB ? [{ name: '90-account-hub', cfg: { welcomed: true, hub: { url: process.env.KEA_HUB, token: process.env.KEA_HUB_TOKEN, email: process.env.KEA_HUB_EMAIL } }, steps: [`document.querySelector('[aria-label=Settings]').click()`, wait(2500)] }] : [])
];

// (Software drawing: capturing pages fails on some GPUs with "UnknownVizError". KEA_OFFSCREEN=1 draws without a
// window at all, for when the screen is locked or asleep.)
app.disableHardwareAcceleration();
// (Each screen gets its own window: closing the last one mustn't end the run.)
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const report = [];
  // (KEA_ONLY=<regex>: just the screens whose names match.)
  for (const s of scenarios.filter((x) => !process.env.KEA_ONLY || new RegExp(process.env.KEA_ONLY).test(x.name))) {
    const cfg = s.cfg;
    // (The stand-in has to be there before the app's own script runs: a preload.)
    const preload = path.join(out, `.preload-${s.name}.js`);
    fs.writeFileSync(preload, mock(cfg));
    const win = new BrowserWindow({ width: s.cfg.size?.[0] || 412, height: s.cfg.size?.[1] || 892, x: 20, y: 20, show: !process.env.KEA_OFFSCREEN, frame: false, useContentSize: true, backgroundColor: '#131314', webPreferences: { offscreen: !!process.env.KEA_OFFSCREEN, preload, partition: `shot-${s.name}-${Date.now()}`, contextIsolation: false, sandbox: false, webSecurity: false } });
    win.webContents.on('console-message', (e) => e.level === 'error' && report.push(`${s.name} console: ${String(e.message).slice(0, 160)}`));
    await win.loadFile(dist).catch((e) => report.push(`${s.name} load: ${e.message}`));
    await sleep(1800);
    for (const step of s.steps) {
      await win.webContents.executeJavaScript(step).catch(() => {});
      await sleep(900);
    }
    await sleep(500);
    const bad = await win.webContents.executeJavaScript(overflow).catch(() => []);
    if (bad.length) report.push(`${s.name}: ${bad.join(' | ')}`);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(out, `${s.name}.png`), img.toPNG());
    win.destroy();
    fs.rmSync(preload, { force: true });
  }
  fs.writeFileSync(path.join(out, 'report.txt'), report.join('\n') || 'no overflow found');
  console.log(report.join('\n') || 'no overflow found');
  app.quit();
});
