// Builds the stored profiles the data moves are tested on (test/profileFixture.mjs): a profile as a released Kea
// leaves it, filled with stand-in data by that Kea's own code. Nothing of a real person's is in them, and no AI or
// outside server is called.
//
//   node scripts/profile-fixtures.cjs --kea <a checkout of the Kea version> [--out <folder>] [--only school|work]
//
// --kea   a checkout of the released version (git worktree add <folder> v0.195.0, with node_modules), which is the
//         code that writes the data. This script only says what to make.
// --out   where the stored profiles go (default %LOCALAPPDATA%\KeaBuild\fixtures). Never inside the repo.
//
// The class database is written by the scan engine itself, so a Python with the engine's packages is needed
// (KEA_ENGINE_PYTHON, or %LOCALAPPDATA%\KeaBuild\ownclass-engine\.venv as packs/school/test/scholar/ownClass.test.mjs uses).
//
// Each stored profile is a folder: `profile` (the profile folder), `spaces` (the workspaces folder), `fixture.json`
// (what made it and what's in it) and `complete`. Paths saved inside a profile (a pipeline's triggers, a document's
// conversation) are the paths it was built at, under <out>/<name>/, as in a real profile moved from another PC.
//
// Last, the built Kea of that version (the checkout's dist/, from `npx vite build` there) is started once on each
// profile, so what Kea itself writes at start is in the stored copy too. It is started as a dry run with no account
// server (KEA_DRY_RUN, KEA_HUB_URL), so it can't reach anyone's AI or account. Without dist/ that step is skipped
// and said so.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const arg = (name, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const KEA = path.resolve(arg('kea'));
const OUT = path.resolve(arg('out', path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'fixtures')));
const ONLY = arg('only');
const ONE = arg('one'); // (set by this script when it runs itself once per profile)
if (!arg('kea') || !fs.existsSync(path.join(KEA, 'electron', 'main.cjs'))) {
  console.error('Give --kea <a checkout of the Kea version to build the profiles from>.');
  process.exit(1);
}
const version = JSON.parse(fs.readFileSync(path.join(KEA, 'package.json'), 'utf8')).version;
const NAMES = { school: `kea-${version.replace(/\.\d+$/, '')}-school`, work: `kea-${version.replace(/\.\d+$/, '')}-spaces-work` };
const kea = (rel) => require(path.join(KEA, rel));
const writeJson = (file, value) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, JSON.stringify(value, null, 2)));
const writeText = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));

/** Start that Kea once on the profile (it takes a screenshot and closes), then drop the browser caches it made. */
function startOnce(dir) {
  const exe = path.join(KEA, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  if (!fs.existsSync(path.join(KEA, 'dist', 'index.html')) || !fs.existsSync(exe)) return false;
  const shot = path.join(dir, 'first-start.png');
  const env = { ...process.env, KEA_USERDATA: path.join(dir, 'profile'), KEA_SPACES_HOME: path.join(dir, 'spaces'), KEA_CAPTURE: shot, KEA_CAPTURE_DELAY: '8000', KEA_DRY_RUN: '1', KEA_HUB_URL: 'http://127.0.0.1:9' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.KEA_EVAL;
  spawnSync(exe, ['.'], { cwd: KEA, env, stdio: 'ignore', timeout: 120000 });
  const profile = path.join(dir, 'profile');
  for (const name of fs.readdirSync(profile)) if (/Cache$/.test(name) || ['blob_storage', 'DIPS', 'DIPS-wal', 'Shared Dictionary'].includes(name)) fs.rmSync(path.join(profile, name), { recursive: true, force: true });
  return fs.existsSync(shot);
}

// ---------- The parent: one run per profile (each needs Kea's modules fresh, on its own profile folder) ----------
if (!ONE) {
  for (const which of Object.keys(NAMES)) {
    if (ONLY && ONLY !== which) continue;
    const dir = path.join(OUT, NAMES[which]);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'profile'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'spaces'), { recursive: true });
    spawnSync(process.execPath, [__filename, '--kea', KEA, '--out', OUT, '--one', which], { stdio: 'inherit', env: { ...process.env, KEA_SPACES_HOME: path.join(dir, 'spaces') } });
    // (Judged by the `complete` file: on Windows, Node can trip over a closing file watcher as it exits.)
    if (!fs.existsSync(path.join(dir, 'complete'))) {
      console.error(`${NAMES[which]}: not built.`);
      process.exit(1);
    }
    const started = startOnce(dir);
    const about = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
    writeJson(path.join(dir, 'fixture.json'), { ...about, startedOnce: started });
    console.log(`${NAMES[which]}: built in ${dir}${started ? '' : ' (not started once: the checkout has no dist/ or no Electron)'}`);
  }
  process.exit(0);
}

// ---------- One profile ----------
const DIR = path.join(OUT, NAMES[ONE]);
const PROFILE = path.join(DIR, 'profile');
const SPACES = path.join(DIR, 'spaces');
// Kea's main-process modules under plain Node: its tests' stand-in for Electron, pointed at this profile.
const electron = kea('test/worker/electronStub.cjs');
electron._paths.userData = PROFILE;
electron._paths.appData = path.join(DIR, 'appdata-unused');
electron.app.getVersion = () => version;

/** Settings every stored profile has: nothing syncs anywhere, and the removed features' settings are in use. */
function settings(extra) {
  kea('electron/settings.cjs').set({
    'scholar.cloud': 'off',
    'scholar.pcSync': false,
    'appearance.theme': 'dark',
    'areas.setupDone': true,
    'general.smoothScrolling': true,
    'audit.enabled': true,
    'lookup.lang': 'simple',
    'lookup.useModel': false,
    'lookup.qPassages': 3,
    'lookup.dictSource': 'wordnet',
    ...extra
  });
}

/** What the product audit tab kept (userData/audit). */
function auditFolder() {
  const a = path.join(PROFILE, 'audit');
  writeText(path.join(a, 'spec.md'), '# Specs\n\n## Documents\n- Opens .docx files and saves them back.\n\n## School\n- Lists each class with what is due.\n');
  writeText(path.join(a, 'spec-history', 'spec-2026-12-01T10-00-00-000Z.md'), '# Specs\n\n## Documents\n- Opens .docx files.\n');
  writeJson(path.join(a, 'config.json'), { researchModel: 'sonnet', specModel: 'opus', planModel: 'opus', categories: { bugs: true, ideas: false } });
  writeJson(path.join(a, 'findings.json'), [{ id: 'f1', category: 'bugs', title: 'Stand-in finding', detail: 'A finding kept by the audit tab.', at: '2026-12-10T09:00:00.000Z', status: 'open' }]);
  writeJson(path.join(a, 'runs.json'), [{ id: 'r1', kind: 'spec', at: '2026-12-10T08:55:00.000Z', ok: true }]);
  writeJson(path.join(a, 'threads.json'), [{ id: 't1', title: 'Stand-in thread', messages: [{ role: 'user', text: 'Is the specs list current?' }, { role: 'assistant', text: 'It was rebuilt on 10 December.' }] }]);
}

/** The scan engine, run as Kea runs it, on this profile's class database. */
function engineFor(profiles) {
  const py = process.env.KEA_ENGINE_PYTHON || path.join(process.env.LOCALAPPDATA || '', 'KeaBuild', 'ownclass-engine', '.venv', 'Scripts', 'python.exe');
  if (!fs.existsSync(py)) throw new Error(`No Python with the scan engine's packages (looked for ${py}; set KEA_ENGINE_PYTHON).`);
  return (args) => {
    const p = profiles.paths();
    fs.mkdirSync(path.join(p.workspace, 'data'), { recursive: true });
    return execFileSync(py, ['-c', 'import sys; from academic_sync.cli import app; sys.argv[0] = "academic-sync"; app()', ...args], {
      cwd: p.workspace,
      env: { ...process.env, PYTHONPATH: path.join(KEA, 'scholar', 'engine', 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', NO_COLOR: '1', ACADEMIC_SYNC_DB_PATH: p.db, KEA_ENGINE_DATA_DIR: path.join(p.workspace, 'data') },
      encoding: 'utf8'
    });
  };
}

async function school() {
  settings({});
  auditFolder();
  const profiles = kea('packs/school/main/profiles.cjs');
  profiles.all(); // (the first workspace, "School")
  const p = profiles.paths();
  const engine = engineFor(profiles);

  // Classes: two from a class site, one made by the student. The engine writes the database.
  engine(['db-init']);
  const add = (args) => /id=([0-9a-f]+)/.exec(engine(['course', 'add', ...args]))[1];
  const bio = add(['--code', 'BIO1112', '--name', 'General Biology II', '--term', 'Fall 2026', '--section', '01', '--instructor', 'Jane Doe', '--instructor-contact', 'jane.doe@example.edu', '--start', '2026-08-24', '--end', '2026-12-12', '--d2l-id', '100001', '--d2l-url', 'https://classes.example.edu/d2l/home/100001']);
  const eng = add(['--code', 'ENG1101', '--name', 'English Composition I', '--term', 'Fall 2026', '--instructor', 'Sam Roe', '--start', '2026-08-24', '--end', '2026-12-12', '--d2l-id', '100002']);
  const own = add(['--code', 'LINALG', '--name', 'Linear Algebra (made by you)', '--term', 'Self-paced', '--synthetic']);
  const syllabus = path.join(p.workspace, 'data', 'downloads', 'BIO1112', 'syllabus.txt');
  fs.mkdirSync(path.dirname(syllabus), { recursive: true });
  fs.copyFileSync(path.join(KEA, 'scholar', 'engine', 'fixtures', 'syllabi', 'bio1112_syllabus.txt'), syllabus);
  engine(['extract', syllabus, '--course', bio, '--source-type', 'syllabus', '--title', 'BIO 1112 syllabus', '--allow-bare-dates']);

  // A study PDF in the class's folder (a "textbook" chapter).
  writeText(path.join(p.textbooks, 'BIO1112', 'Chapter 23 - Evolution of Populations.pdf'), '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

  // Study: a set the AI wrote (stand-in questions), cards the student made, attempts, stars, Learn levels, a lesson.
  const study = kea('packs/school/main/study.cjs');
  const q = (n, chapter) => ({ type: 'mc', q: `Stand-in question ${n}: which statement about ${chapter} is right?`, choices: ['The right statement', 'A near miss', 'Another near miss', 'A third near miss'], answer: 0, explain: 'Stand-in explanation.', chapter, topic: 'Stand-in topic', level: 'apply' });
  const setId = 'exam-fixture-1';
  study.addSet({ id: setId, kind: 'exam', title: 'Chapter 23 practice', courseId: bio, courseCode: 'BIO1112', chapters: ['Chapter 23'], itemId: null, itemTitle: null, createdAt: '2026-12-01T15:00:00.000Z' }, { questions: Array.from({ length: 8 }, (_, i) => q(i + 1, 'Chapter 23')) });
  const cardsId = await study.saveMine({ title: 'My vocabulary cards', courseId: '', cards: [{ front: 'allele', back: 'One version of a gene', chapter: 'Chapter 23' }, { front: 'gene pool', back: 'Every allele in a population' }, { front: 'genetic drift', back: 'Chance changes in allele frequency' }] });
  const saved = study.get(setId);
  const keys = (saved?.questions || []).map((x) => x.k).filter(Boolean);
  study.saveAttempt(setId, { score: 6, total: 8, at: '2026-12-02T16:00:00.000Z', items: keys.map((k, i) => [k, i < 6]) });
  if (keys[0]) study.star(keys[0], true);
  if (keys.length > 2) study.learnSet(setId, { [keys[0]]: 2, [keys[1]]: 1, [keys[2]]: 0 });
  if (keys[6]) study.saveLesson(keys[6], { id: 'lesson-fixture-1', at: '2026-12-02T16:05:00.000Z', text: 'Stand-in lesson: genetic drift is strongest in small populations.', tryOne: [{ q: 'Where is drift strongest?', choices: ['Small populations', 'Large populations'], answer: 0 }] });
  const mine = study.get(cardsId);
  const cardKeys = (mine?.cards || []).map((x) => x.k).filter(Boolean);
  if (cardKeys.length) study.setKnown(cardsId, cardKeys.slice(0, 1));

  return { classes: { BIO1112: bio, ENG1101: eng, LINALG: own }, study: { set: setId, cards: cardsId, questions: keys.length }, has: ['settings (with the audit tab’s and the Encyclopedia’s)', 'audit folder', 'class database (3 classes, the BIO 1112 syllabus extracted)', 'a study PDF', 'a practice set, own cards, an attempt, a star, Learn levels, a lesson'] };
}

/** A pipeline file, written through that Kea's own file format code (missing settings get its defaults). */
async function flowWriter() {
  const esbuild = kea('node_modules/esbuild');
  const out = path.join(os.tmpdir(), `kea-fixture-format-${process.pid}.cjs`);
  await esbuild.build({ entryPoints: [path.join(KEA, 'src', 'lib', 'pipelines', 'format.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  const F = require(out);
  fs.rmSync(out, { force: true });
  return (file, flow) => writeText(file, F.serializeFlow(F.parseFlow(JSON.stringify(flow), flow.name)));
}

async function work() {
  settings({});
  auditFolder();
  const spaces = kea('electron/spaces.cjs');
  const media = spaces.create(SPACES, 'Media');
  const ymca = spaces.create(SPACES, 'YMCA');

  // Files in the workspaces, with the notes Kea keeps beside them.
  const { blankOffice } = kea('electron/blankOffice.cjs');
  const script = path.join(media.dir, 'Episode 12 script.docx');
  fs.writeFileSync(script, blankOffice('docx'));
  fs.writeFileSync(path.join(ymca.dir, 'Swim lesson roster.xlsx'), blankOffice('xlsx'));
  writeText(path.join(media.dir, 'Ideas.md'), '# Ideas\n\n- Stand-in idea one\n- Stand-in idea two\n');
  writeText(path.join(media.dir, '.kea-memory.md'), '# Notes for this folder\n\n- Episodes are 8 to 10 minutes.\n- Scripts use a plain, friendly voice.\n');
  writeText(path.join(ymca.dir, '.kea-memory.md'), '# Notes for this folder\n\n- Lessons run Monday to Thursday.\n');

  // Pipelines: one run by hand, one on a schedule (turned on), and one outside any workspace. The scheduled one has
  // no AI step, so a Kea started on a copy of this profile can't spend anyone's AI when the schedule comes round.
  const write = await flowWriter();
  const node = (id, type, title, x, config = {}) => ({ id, type, title, x, y: 120, config });
  const weekly = path.join(media.dir, 'Pipelines', 'Weekly script.keaflow');
  write(weekly, { v: 1, name: 'Weekly script', nodes: [node('start', 'schedule', 'Every Monday', 80), node('keep', 'save', 'Save the week’s note', 360)], edges: [{ from: 'start', to: 'keep' }] });
  write(path.join(ymca.dir, 'Pipelines', 'Roster check.keaflow'), { v: 1, name: 'Roster check', nodes: [node('start', 'manual', 'Start', 80), node('check', 'ai', 'Check the roster', 360, { prompt: 'List any lesson with more than 8 swimmers.' })], edges: [{ from: 'start', to: 'check' }] });
  write(path.join(SPACES, 'Pipelines', 'Loose notes.keaflow'), { v: 1, name: 'Loose notes', nodes: [node('start', 'manual', 'Start', 80)], edges: [] });
  writeText(weekly.replace(/\.keaflow$/, '.kearuns'), `${JSON.stringify({ v: 1, runs: [{ id: 'run-fixture-1', trigger: 'schedule', status: 'done', startedAt: Date.parse('2026-12-14T09:00:00Z'), endedAt: Date.parse('2026-12-14T09:01:10Z'), nodes: { start: { status: 'done', items: [{ json: {}, text: 'Stand-in note.' }] }, keep: { status: 'done', items: [{ json: {} }] } } }] })}\n`);
  const triggers = kea('electron/pipelineTriggers.cjs');
  let triggerState = null;
  try {
    triggerState = triggers.setActive(weekly, true);
    triggers.shutdown?.();
  } catch (e) {
    triggerState = { error: String(e.message || e) };
  }

  // A document's conversation with the AI side panel.
  const chats = kea('electron/docChats.cjs').makeDocChats({ dir: () => path.join(PROFILE, 'doc-chats') });
  chats.put(script, { items: [{ kind: 'user', text: 'Tighten the opening paragraph.' }, { kind: 'assistant', text: 'Stand-in answer: the opening is now two sentences.' }], via: 'api', messages: [{ role: 'user', content: 'Tighten the opening paragraph.' }, { role: 'assistant', content: 'Stand-in answer: the opening is now two sentences.' }], recap: 'Tightened the opening.' });
  writeJson(path.join(PROFILE, 'recent.json'), [script, weekly]);

  // A Work organization: a KeaS server joined through that Kea's own code, against its tests' stand-in servers.
  const { fakeKeaC, fakeKeaS } = await import(pathToFileURL(path.join(KEA, 'test', 'servers', 'fakes.mjs')).href);
  const core = kea('electron/serversCore.cjs');
  const { timedFetch } = kea('electron/accountCore.cjs');
  const keac = await fakeKeaC();
  const keas = await fakeKeaS({ keys: () => [keac.jwk] });
  let org = null;
  try {
    const accountReq = async (method, p, body) => {
      const r = await timedFetch(fetch, keac.url + p, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${keac.session}` }, body: body === undefined ? undefined : JSON.stringify(body) }, 3000);
      const j = r.json();
      if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status, data: j });
      return j;
    };
    // (As electron/servers.cjs makes it; the passes are kept unsealed, as on a PC where Windows can't seal them.)
    const S = core.createServers({ file: path.join(PROFILE, 'keas-servers.json'), secretsFile: path.join(PROFILE, 'keas-secrets.bin'), fetchFn: fetch, timedFetch, account: { key: () => 'acct-fixture', req: accountReq }, client: `Kea/${version}` });
    await S.join(keas.joinLink());
    const server = S.list()[0];
    const orgs = await S.req(server.serverId ?? server.id, 'GET', '/v1/orgs');
    org = { server: server.name, orgs: (orgs.orgs || []).map((o) => o.name) };
    // The copy of shifts Work keeps for when the server can't be reached (packs/work/main/hubOrg.cjs).
    fs.writeFileSync(path.join(PROFILE, 'work-calendar.json'), JSON.stringify({ account: 'acct-fixture', events: [{ id: 'shift:fixture-1', orgId: keas.state.orgs[0].id, orgName: keas.state.orgs[0].name, title: 'Lifeguard', start: '2026-12-23T15:00:00.000Z', end: '2026-12-23T19:00:00.000Z' }], at: Date.parse('2026-12-20T12:00:00Z') }));
  } finally {
    await keas.close();
    await keac.close();
  }
  return { workspaces: ['Media', 'YMCA'], pipelines: ['Media/Pipelines/Weekly script.keaflow (on a schedule, turned on)', 'YMCA/Pipelines/Roster check.keaflow', 'Pipelines/Loose notes.keaflow'], triggers: triggerState && !triggerState.error ? 'on' : triggerState, org, has: ['settings (with the audit tab’s and the Encyclopedia’s)', 'audit folder', 'two workspaces with files and folder notes', 'three pipelines, one with a run and a schedule', 'a document’s AI conversation', 'a joined Work server with one organization, and its kept shifts'] };
}

(async () => {
  const made = await (ONE === 'school' ? school() : work());
  writeJson(path.join(DIR, 'fixture.json'), { name: NAMES[ONE], kea: version, builtAt: new Date().toISOString(), builtIn: DIR, by: 'scripts/profile-fixtures.cjs', standIn: true, ...made });
  fs.writeFileSync(path.join(DIR, 'complete'), '');
  setTimeout(() => process.exit(0), 500);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
