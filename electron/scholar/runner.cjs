// Runs a class scan: Claude Code, started hidden in the profile's workspace with Kea's guidelines and skills, the Kea
// Connector's tools, and nothing else allowed. One run at a time; progress and news go to Kea as they happen.
// (Kea 0.186: with Settings → AI on another AI of the person's own, the same run goes through Kea's own agent loop on
// that AI instead, ownAgent.cjs: the same instructions, tools and limits, no Claude Code and no shared Claude.)
const { app, BrowserWindow, Notification } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const profiles = require('./profiles.cjs');
const workspace = require('./workspace.cjs');
const mcp = require('./mcp.cjs');
const { killTree } = require('./procTree.cjs');
const { within, safeCode } = require('./safePaths.cjs');

const KEA_TOOLS = ['d2l_open', 'd2l_fetch', 'd2l_download', 'd2l_status', 'kea_progress', 'kea_notify'].map((t) => `mcp__kea__${t}`);
// Reading and searching stay inside this scan folder: course pages can carry planted instructions, and a scan must
// never be able to read the rest of the computer.
const FILES = ['Read(./**)', 'Glob(./**)', 'Grep(./**)', 'Skill', 'ToolSearch', 'Edit(data/**)', 'Write(data/**)'];
// The engine commands each kind of run may use (its skill's and Kea's CLAUDE.md's), never the whole engine: Bash is
// only ever these. (The owner's own Claude Code settings never load in a run: see isolation below.)
const engine = (...names) => names.map((n) => `Bash(uv run academic-sync ${n}:*)`);
const LOOKUPS = ['courses', 'course list', 'status', 'prefs get', 'plan', 'completeness', 'unresolved', 'needs-link-refresh', 'item-history', 'changes', 'portal-link-list', 'course-rules'];
const CALENDAR = [
  ...LOOKUPS, 'course add', 'prefs set', 'render', 'record-sync', 'extract', 'export', 'coverage', 'coverage-dismiss', 'unresolved-add', 'unresolved-resolve',
  'weekly-reading-add', 'chapter-topic-add', 'd2l-reconcile', 'item-retype', 'item-supersede', 'item-cancel', 'item-restore', 'kea-brief', 'portal-link-set',
  'shells-check', 'doc-text', 'audit', 'grade-snapshot-add', 'course-grade-snapshot-add'
];
const DIGEST = ['digest-deadlines', 'digest-ingest', 'digest-render', 'digest-record-sent', 'diagnostic-compute', 'diagnostic-render', 'diagnostic-record-sync'];
const COMMANDS = {
  daily: [...CALENDAR, ...DIGEST],
  import: CALENDAR,
  sync: [...CALENDAR, 'digest-ingest'],
  probe: [],
  practice: ['courses', 'practice-check', 'study-image'],
  steps: ['courses', 'practice-check'],
  transcribe: ['courses', 'doc-text', 'coverage'],
  curriculum: ['courses', 'status', 'coverage', 'doc-text', 'chapter-topic-add', 'curriculum', 'outcome-add', 'guideline-add', 'guideline-remove', 'course-textbook', 'curriculum-dismiss', 'depth-due', 'depth-review', 'chapter-summary-set'],
  lookup: ['courses', 'doc-text'],
  guides: ['courses', 'doc-text']
};
const BASE = FILES;
// Files that decide what `uv run` starts and how the engine is set up (the project and its lock, uv's own settings, the
// Python version, a virtual environment), and Python code itself. A run may write under data/, and `cd data` then
// `uv run` would otherwise take them from there. (runEnv below also ties uv to the workspace, whatever the folder.)
const ENGINE_CONFIG = ['**/.env', '**/.env.*', '**/pyproject.toml', '**/*.py', '**/uv.lock', '**/uv.toml', '**/.python-version', '**/.python-versions', '**/pylock.toml', '**/pyvenv.cfg', '**/.venv/**'];
// Never, in any run, whatever a settings file says: other programs, other engine entry points, or commands that would
// change how the engine itself runs. (dontAsk already refuses anything not allowed; these are the explicit backstop.)
const DENY = [
  'Read(**/*.pdf)', 'Read(./src/**/*.py)', 'Edit(data/*.db)', 'Write(data/*.db)', 'Edit(data/logs/**)', 'Write(data/logs/**)', 'Edit(data/backups/**)', 'Write(data/backups/**)',
  // (Kea's own records of the class: the materials index, test questions and test notes are written by code only.)
  'Edit(data/library/**)', 'Write(data/library/**)',
  'Edit(./.claude/**)', 'Write(./.claude/**)', ...ENGINE_CONFIG.flatMap((f) => [`Edit(${f})`, `Write(${f})`]), 'PowerShell', 'NotebookEdit',
  'Bash(uv run academic-sync study-pdf-plot:*)', 'Bash(uv run academic-sync db-init:*)', 'Bash(uv run academic-sync prefs unset:*)',
  'Bash(uv run python:*)', 'Bash(uv run --:*)', 'Bash(uv pip:*)', 'Bash(uv add:*)', 'Bash(uv tool:*)', 'Bash(uvx:*)', 'Bash(python:*)', 'Bash(python3:*)', 'Bash(py:*)',
  'Bash(node:*)', 'Bash(npm:*)', 'Bash(npx:*)', 'Bash(pnpm:*)', 'Bash(yarn:*)', 'Bash(git:*)', 'Bash(gh:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(powershell:*)',
  'Bash(pwsh:*)', 'Bash(cmd:*)', 'Bash(start:*)', 'Bash(explorer:*)', 'Bash(rundll32:*)', 'Bash(certutil:*)', 'Bash(bitsadmin:*)', 'Bash(mshta:*)', 'Bash(wscript:*)', 'Bash(cscript:*)',
  'Bash(regsvr32:*)', 'Bash(schtasks:*)', 'Bash(reg:*)', 'Bash(sc:*)', 'Bash(claude:*)'
];
const inWorker = () => !!process.env.KEA_WORKER_JOB;
// Another AI of the person's own for everything (ownRoute.cjs). Never in a worker copy: that is the Kea owner's Claude.
const ownAi = () => require('./ownRoute.cjs');
const onOwnAi = () => !inWorker() && ownAi().active();
// A worker job's Claude usage, added up over all its runs (usage.cjs): sent with the job's finish (worker.cjs), in all
// and per backend (the owner's API credits or plan: backend.cjs).
const workerTally = require('./usage.cjs').tally(require('./usage.cjs').OPUS);
const backendTally = { api: require('./usage.cjs').tally(require('./usage.cjs').OPUS), plan: require('./usage.cjs').tally(require('./usage.cjs').OPUS) };
// The same runs one by one, as per-call rows (usage.cjs callRows): sent with the job's finish as `calls`, so the owner's
// research sees a shared job's runs the way it sees a run on someone's own Claude plan. At most 200 a job.
const workerCalls = [];
/**
 * The feature name of a run's per-call row. One scheme, area:thing. A task that Kea also writes as plain calls keeps
 * that call's name, so the same work has one name on every route (direct.cjs): practice:set, practice:steps,
 * guide:assignment. The other runs keep the names they always had: scholar.import (a class's first scan),
 * scholar.sync (the light weekly check), scholar.daily, scholar.curriculum, scholar.lookup, scholar.ownclass…
 * (The day's totals in the Usage menu and at the Kea account keep their own names, `scholar.<task>`: unchanged.)
 */
const CALL_FEATURES = { practice: 'practice:set', steps: 'practice:steps', guides: 'guide:assignment' };
const callFeature = (task) => CALL_FEATURES[task] || `scholar.${String(task || 'job')}`;
// Where a worker's runs go (worker.cjs sets it for its job): the plan (the claude command), or the API credits (the
// Agent SDK with the owner's key, agentRun.cjs). The key is only ever held here, in memory, for the job.
let workerBackend = { run: 'plan', apiKey: null };
function useBackend(b) {
  workerBackend = b?.run === 'api' && b.apiKey ? { run: 'api', apiKey: String(b.apiKey) } : { run: 'plan', apiKey: null };
}
const viaApi = () => inWorker() && workerBackend.run === 'api';
/**
 * How Claude Code is started for every run, so only Kea's own rules apply: only the workspace's project settings load
 * (its skills and CLAUDE.md, written by Kea), never the computer owner's own ~/.claude settings (their allow rules,
 * hooks, plugins and skills); no hooks at all; and a cap on how many steps one run takes.
 */
function isolationArgs() {
  return ['--setting-sources', 'project', '--settings', JSON.stringify({ disableAllHooks: true, enableAllProjectMcpServers: false }), '--max-turns', String(maxTurns())];
}
/** How many steps one run may take (Settings → Classes and study → Advanced; a worker's own cap). */
function maxTurns() {
  const turns = inWorker() ? Number(settings().get('hub.workerMaxTurns', 200)) : Number(settings().get('scholar.maxTurns', 400));
  return Math.max(10, Math.min(2000, Math.round(turns) || 200));
}
/** What a run may use: its task's tools, its engine commands, and the extra tools a pre-check gave it. A worker run (the
 * owner's Claude, for someone else's class) never searches the web or reads any college site: nothing it reads can be
 * sent anywhere through a crafted address. */
function allowedTools(task, t, extra = []) {
  const list = [...t.tools, ...engine(...(COMMANDS[task] || [])), ...extra];
  return inWorker() ? list.filter((x) => x !== 'WebSearch' && x !== 'WebFetch(domain:*.edu)') : list;
}
// The syllabus check may look things up only on reference sites (nothing it reads can be posted anywhere else).
// (Claude Code matches a domain exactly: "openstax.org" doesn't cover "www.openstax.org", so each site is allowed with
// its subdomains too.)
const fetchFrom = (domains) => domains.flatMap((d) => [`WebFetch(domain:${d})`, `WebFetch(domain:*.${d})`]);
const REFERENCE = fetchFrom(['wikipedia.org', 'wikimedia.org', 'openstax.org', 'libretexts.org', 'khanacademy.org', 'nih.gov', 'nist.gov']);

/** What each kind of run does, and the only tools it may use. */
const TASKS = {
  // The daily check: news per class, new class shells (imported in full), small calendar upkeep.
  daily: { prompt: (arg) => `/daily-overview ${arg || ''}`.trim(), tools: [...BASE, ...KEA_TOOLS], label: 'Daily check' },
  // A class's first full scan (or every new class, with no argument).
  import: { prompt: (arg) => `/academic-import ${arg || ''}`.trim(), tools: [...BASE, ...KEA_TOOLS], label: 'Scanning a new class' },
  // The weekly re-scan: next weeks' readings, refreshed links.
  sync: { prompt: (arg) => `/academic-sync ${arg || ''}`.trim(), tools: [...BASE, ...KEA_TOOLS], label: 'Weekly class update' },
  // Setup's "Test connection": Claude Code reaches Kea's tools and says what it sees (a few seconds, tiny usage).
  probe: {
    prompt: () => 'This is a connection test from Kea. Call mcp__kea__kea_progress with the message "Connection test", then mcp__kea__d2l_status, then reply with one short sentence saying whether the class site is set up and signed in. Do nothing else.',
    tools: ['mcp__kea__kea_progress', 'mcp__kea__d2l_status'],
    label: 'Connection test'
  },
  // A practice exam or flashcard deck the student asked for, written from the brief Kea prepares (the tests' focus, the
  // chapters' notes and review sheets Kea downloaded itself): Claude only reads that and writes.
  practice: { prompt: (arg) => require('./study.cjs').prompt(arg), tools: [...BASE, 'mcp__kea__kea_progress'], label: 'Making study material' },
  // A class's chapters held to its syllabus: outcomes and topical outline recorded and each taught by a chapter whose
  // notes carry it, every chapter's notes complete (sections from the slides or the book), the textbook and testing
  // guidelines recorded. Reads the class site, the book's own contents and the school's published course outlines.
  // Worked step-by-step solutions for one chapter's saved questions that have none ("CODE Chapter 5").
  steps: { prompt: (arg) => `/kea-steps ${arg || ''}`.trim(), tools: [...BASE, 'mcp__kea__kea_progress'], label: 'Writing step-by-step solutions' },
  // Scanned (image-only) class documents, written out as text once from their page images ("CODE <file>|<file>").
  transcribe: {
    prompt: (arg) => {
      const [code, ...rest] = String(arg || '').split(' ');
      const files = rest.join(' ').split('|').filter(Boolean);
      return [
        `These ${code} class documents are scanned images with no text, so Kea's own checks can't read them:`,
        ...files.map((f) => `- ${f}`),
        '',
        'For each one:',
        '1. Run `uv run academic-sync doc-text "<file>"`. It renders every page without text to `<file>.page-N.png` and lists them.',
        '2. Read each page image (the Read tool shows it) and write everything on it, word for word, into `<file>.transcribed.txt` beside the file: headings, tables (one row per line, cells separated by " | "), every date, point value and due time. Mark each page with `--- page N ---`. Don’t summarize or leave anything out; write [unreadable] for anything you truly can’t make out.',
        '3. Call mcp__kea__kea_progress after each file.',
        `Then run \`uv run academic-sync coverage --course ${code}\` and report what it lists (don't change the calendar here: the weekly update handles anything it finds). End with one short paragraph for the student saying which files are now readable.`
      ].join('\n');
    },
    tools: [...BASE, 'mcp__kea__kea_progress'],
    label: 'Reading scanned documents'
  },
  curriculum: { prompt: (arg) => `/kea-curriculum ${arg || ''}`.trim(), tools: [...BASE, ...KEA_TOOLS, ...REFERENCE, 'WebSearch'], label: 'Matching chapters to the syllabus' },
  // Each assignment's step-by-step guide ("CODE", or "CODE <id>,<id>"), from the brief Kea gathers (guides.cjs). It may
  // open the class site, but only to read and download a document an assignment points to.
  // The Claude tab asked about class work Kea doesn't have: go and read it (lookups.cjs). Read-only, like guides.
  lookup: {
    prompt: (arg) => `/kea-lookup ${String(arg || '').split(' ').slice(1).join(' ')}`.trim(),
    tools: [...BASE, 'mcp__kea__d2l_status', 'mcp__kea__d2l_open', 'mcp__kea__page_click', 'mcp__kea__d2l_fetch', 'mcp__kea__d2l_download', 'mcp__kea__kea_progress'],
    label: 'Looking something up for the chat',
    model: () => (settings().get('scholar.lookupModel', 'sonnet') === 'opus' ? 'opus' : 'sonnet')
  },
  // Add a class → Make your own class (ownClass.cjs): a whole class on any topic, on the person's own AI only. On their
  // Claude plan this agent run writes the research and outline (no chapter notes since 2026-12-11), or a chapter's
  // question items, into the class folder; it may open only open textbook and university sites to find and check
  // readings. Kea checks and saves the class after.
  ownclass: {
    prompt: (arg) => `/kea-make-class data/own-class/${String(arg || '').trim().split(/\s+/)[0]}/brief.md`,
    tools: [...BASE, ...fetchFrom(['openstax.org', 'libretexts.org', 'mit.edu', 'open.umn.edu', 'opentextbc.ca', 'pressbooks.pub', 'saylor.org', 'oercommons.org', 'open.edu', 'khanacademy.org']), 'WebSearch', 'mcp__kea__kea_progress'],
    label: 'Making your class'
  },
  guides: {
    prompt: (arg) => `/kea-guides ${arg || ''}`.trim(),
    tools: [...BASE, 'mcp__kea__d2l_status', 'mcp__kea__d2l_open', 'mcp__kea__page_click', 'mcp__kea__d2l_fetch', 'mcp__kea__d2l_download', 'mcp__kea__kea_progress'],
    label: 'Writing assignment guides',
    model: () => (settings().get('scholar.guidesModel', 'opus') === 'sonnet' ? 'sonnet' : 'opus')
  }
};
// Publishers' contents pages, colleges' sites (published course outlines and master syllabi) and the course-catalog
// services colleges publish them through.
const PUBLISHERS = [...fetchFrom(['mheducation.com', 'mheducation.ca', 'pearson.com', 'cengage.com', 'wiley.com', 'macmillanlearning.com', 'norton.com', 'smartcatalogiq.com', 'acalog.com', 'coursedog.com', 'courseleaf.com']), 'WebFetch(domain:*.edu)'];

// ---------- Kea's shared Claude as the fallback (claudeRoute.cjs) ----------
// Only a class scan and a question batch: what Kea's shared Claude does for an account. Never in a worker copy.
const FALLBACK_TASKS = ['import', 'practice'];
const { fallbackOn, fallbackReason, noteFor } = require('./claudeRoute.cjs');
/**
 * Asks Kea's shared Claude for this run's work ('none': no Claude here; 'limit' or 'signedOut': their own couldn't).
 * Resolves { ok: true, note } when it took it, or { ok: false, error? } (the setting is off, not signed in to the Kea
 * account, or the shared Claude said no, with its sentence).
 */
async function sharedInstead(job, reason, hub = require('../hub.cjs')) {
  if (inWorker() || !FALLBACK_TASKS.includes(job.task) || !fallbackOn()) return { ok: false };
  try {
    if (!hub.signedIn()) return { ok: false };
    if (job.task === 'import') {
      const code = /^([A-Za-z]{2,5}\d{3,5}[A-Za-z]?)\s+--\s+new class shell:/.exec(String(job.arg || '').trim())?.[1];
      const r = await hub.requestScan(code ? { codes: [code] } : {});
      return { ok: true, note: `${noteFor(reason)} ${r.message || 'Your class scan is in its queue; your classes come in with a later sync.'}`, shared: r };
    }
    // A question set: one batch of new questions on its first chapter.
    const e = require('./study.cjs').list().find((x) => x.id === String(job.arg || '').trim().split(/\s+/)[0]);
    const chapter = e?.chapters?.[0];
    // (Never a class the person made with their own AI: that runs on their own AI only, ownClass.cjs.)
    if (!e?.courseId || !chapter || e.own) return { ok: false };
    const r = await hub.requestQuestions({ courseId: e.courseId, chapter });
    const note = `${noteFor(reason)} New practice questions for ${chapter} come in with a later sync.`;
    require('./study.cjs').handedOff(e.id, note);
    return { ok: true, note, shared: r };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

// ---------- Plain-code steps before a run (no Claude usage) ----------
// Each may answer { skip: summary } (nothing for Claude to do), { prompt, after(ok) } (run Claude with this prompt),
// or { split: [args] } (queue one run per class or chapter instead: each starts with a small, fresh conversation,
// which costs far less than one long one, and a usage-limit stop loses at most one of them).
const precheck = () => require('./precheck.cjs');
const settings = () => require('../settings.cjs');
const db = () => require('./db.cjs');

/**
 * The learned-address note for the classes a scan's prompt names on its first line ('' when there's nothing known, in a
 * worker copy, or with "Remember the addresses of pages Kea keeps opening" off).
 */
async function addressNote(prompt) {
  try {
    if (inWorker() || settings().get('scholar.addressMap', true) === false) return '';
    const named = new Set(String(prompt).split('\n')[0].split(/\s+/).map((w) => w.toUpperCase()));
    const list = await db().watchList(profiles.paths().db);
    const keys = list.filter((c) => named.has(String(c.code).toUpperCase())).map((c) => String(c.ou));
    const text = keys.length ? require('../addressMap.cjs').scholarBrief(keys) : '';
    return text ? `\n\n${text}` : '';
  } catch {
    return '';
  }
}

async function engineJson(args) {
  const uv = await workspace.findUv();
  const cwd = profiles.paths().workspace;
  const r = await workspace.runHidden(uv, ['run', 'academic-sync', ...args], { cwd, env: workspace.engineEnv(uv) });
  const at = r.out.search(/[[{]/);
  return at < 0 ? null : JSON.parse(r.out.slice(at));
}

TASKS.daily.pre = async (job, step) => {
  if (/\bresume\b/.test(job.arg) || job.arg.trim()) return {};
  step('Checking your classes for anything new…');
  const r = await precheck().run({ fullEveryDays: Number(settings().get('scholar.fullCheckDays', '1')) || 1 });
  if (!r.setUp) return { skip: 'No class site is set up yet.', ok: false };
  if (!r.signedIn) return { skip: 'Kea isn’t signed in to your class site, so nothing was checked. Sign in under Add a class → From your school.', ok: false };
  // The computer was asleep or offline while checking: don't work from half the data (and don't record a check);
  // the next check tries again.
  if (r.offline) return { skip: `The computer was offline or asleep during the check (${r.offline}). Kea tries again shortly.`, ok: false };
  for (const s of r.newShells) run('import', `${s.course_code} -- new class shell: ${JSON.stringify(s)}`, job.why);
  const codes = Object.keys(r.changed);
  const shells = r.newShells.length ? ` Found ${r.newShells.length} new class${r.newShells.length > 1 ? 'es' : ''} to scan: ${r.newShells.map((s) => s.course_code).join(', ')}.` : '';
  if (!codes.length) {
    r.commit();
    return { skip: `Nothing new in ${r.quiet.join(', ') || 'your classes'}. Checked by Kea itself, so no AI usage.${shells}`, ok: true };
  }
  const what = codes.map((c) => `${c}: ${r.changed[c].join('; ')}`).join('\n');
  step(`Something new in ${codes.join(', ')}: reading it…`);
  return {
    prompt: `/daily-overview only ${codes.join(' ')} -- Kea pre-check: ${r.dir.replace(/\\/g, '/')}\n\nWhat Kea saw change since its last check:\n${what}${r.quiet.length ? `\n\nNothing changed in: ${r.quiet.join(', ')} (skip them).` : ''}`,
    after: (ok) => ok && r.commit()
  };
};

TASKS.import.pre = async (job, step) => {
  // Never scan a class that already ended (an old enrollment can stay open for months): it's last year's class.
  const shell = /-- new class shell: (\{.*\})/s.exec(job.arg);
  if (shell) {
    let s = null;
    try {
      s = JSON.parse(shell[1]);
      const end = s.end_date;
      if (end && end < new Date().toISOString().slice(0, 10)) return { skip: `Skipped ${s.course_code}: that class ended on ${end}, so it isn't scanned.`, ok: true };
    } catch {}
    // (Kea 0.117, from the AI audit: the class site's own lists of graded work, read first. Kea adds every dated
    // assignment folder, quiz and discussion from them right after the run, so the scan spends its turns on what
    // only reading can find.)
    if (s?.org_unit_id && s.course_code && !/\bresume\b/.test(job.arg)) {
      try {
        step(`Reading ${s.course_code}'s assignment and quiz lists…`);
        const { dir, got } = await precheck().classLists(String(s.course_code).toUpperCase(), String(s.org_unit_id));
        if (got.length) {
          const rel = path.relative(profiles.paths().workspace, dir).split(path.sep).join('/');
          return { prompt: `${TASKS.import.prompt(job.arg)}\n\nKea already read this class site's own lists for ${s.course_code}: ${got.map((a) => `${rel}/${s.course_code}-${a}.min.json`).join(', ')}. Right after this run, Kea adds every assignment folder, quiz and discussion listed there with a due date to the calendar from those records itself (exact name, date, time, points, instructions and hand-in link), so don't spend turns opening each one just to copy its name and date. Do still open any that the steps need for what a record lacks (a printout or handout, a separate place to hand it in, an unlock date, the lecture or reading it belongs to), and still extract graded work that appears only in the syllabus, calendar, content or announcements.` };
        }
      } catch (err) {
        console.error('Class lists', err);
      }
    }
  }
  if (job.arg.trim()) return {};
  step('Looking for classes Kea hasn’t scanned yet…');
  const r = await precheck().run({ fullEveryDays: 1e9 });
  if (!r.signedIn) return { skip: 'Kea isn’t signed in to your class site, so it couldn’t look for classes.', ok: false };
  if (!r.newShells.length) return { skip: 'Every class you’re enrolled in is already in Kea.', ok: true };
  return { split: r.newShells.map((s) => `${s.course_code} -- new class shell: ${JSON.stringify(s)}`), summary: `Scanning ${r.newShells.length} new class${r.newShells.length > 1 ? 'es' : ''}, one at a time: ${r.newShells.map((s) => s.course_code).join(', ')}.` };
};

// The weekly update: one run per class, each first checked by Kea itself (precheck.syncCheck). A class whose content,
// assignment folders, quizzes and calendar haven't moved since last week, with every coming week built and no link
// waiting to unlock, is skipped without Claude. Any other argument (`CODE full`, `resume`) always runs Claude.
TASKS.sync.pre = async (job, step) => {
  const arg = job.arg.trim();
  const list = await db().watchList(profiles.paths().db);
  if (!arg) {
    if (!list.length) return { skip: 'No classes to update yet.', ok: true };
    return { split: list.map((c) => c.code), summary: `Updating ${list.length} classes, one at a time: ${list.map((c) => c.code).join(', ')}.` };
  }
  const course = list.find((c) => c.code === arg);
  if (!course) return {};
  step(`Checking ${course.code} for changes…`);
  const r = await precheck().syncCheck(course.code, course.ou);
  // No baseline yet, right after a weekly update that ran with Claude: that run already saw all this.
  const last = readJson(activityFile(), []).find((e) => e.task === 'sync' && e.ok && e.arg === course.code && !/no (?:Claude|AI) usage/.test(e.summary || ''));
  const recent = last && Date.now() - new Date(last.end || last.start).getTime() < 8 * 864e5;
  if (!r.reasons.length && (!r.first || recent)) {
    r.commit();
    return { skip: `${course.code}: nothing moved since the last update, every coming week is built and no link is waiting to unlock. Checked by Kea itself, so no AI usage.`, ok: true };
  }
  step(`${course.code}: ${r.reasons[0] || 'first weekly check'}. Reading it…`);
  return {
    prompt: `/academic-sync ${course.code} -- Kea pre-check: ${r.dir.replace(/\\/g, '/')}\n\nWhat Kea saw since the last weekly update:\n${r.reasons.join('\n') || 'Nothing: this is the first weekly update Kea has checked, so do the usual light re-scan.'}`,
    after: (ok) => ok && r.commit()
  };
};

// Only the classes whose chapters fall short of their syllabus (Kea's own check, no Claude), one class per run, with
// the list of what to fix. The school's own site may be read for its published course outlines.
// Whether Kea starts depth reviews by itself (the scheduled check below). Off since 2026-12-14.
const DEPTH_SCHEDULED = false;
// How many chapters one depth review reads (each is its notes and question bank).
const DEPTH_PER_RUN = 6;
// How close a test must be for new material on it to start a depth review.
const DEPTH_DAYS = 21;

// A depth review is only justified by something new from the teacher (the student's rule, 2026-10-21: "rewriting hundreds
// of questions at a time feels like a waste, it needs to be justified"): a test's study focus or description, a review
// sheet, an answer key, on a chapter with a test still to come. Never on a timer, and never because of something Kea
// wrote itself (that made each review start the next). What each chapter's last review saw is kept here.
const contextFile = () => path.join(profiles.paths().dir, 'depth-context.json');

/**
 * The engine's depth rows, with Kea's own `due`: a chapter with a test still to come whose teacher material the last
 * review hasn't seen (`fresh`), within DEPTH_DAYS of that test. `next_test` carries its id.
 */
async function depthRows(code) {
  const rows = (await engineJson(['depth-due', '--course', code, '--json']).catch(() => null)) || [];
  const ctx = await require('./study.cjs').teacherContext(code).catch(() => null);
  const seen = readJson(contextFile(), {});
  if (!seen[code]) {
    // (The first check under this rule: whatever reviewed chapters already had counts as seen.)
    seen[code] = {};
    for (const r of rows) if (r.reviewed_at) seen[code][r.label] = seenOf(ctx?.chapters.get(r.label)?.items || []);
    fs.writeFileSync(contextFile(), JSON.stringify(seen));
  }
  // Class files used to be keyed by path and size, now by name only: the files reviewed chapters had already count as
  // seen under the new key (once per class), so the change itself never starts a review.
  const filesKey = `${code}:files-by-name`;
  if (!seen[filesKey]) {
    for (const r of rows) if (r.reviewed_at && seen[code][r.label]) seen[code][r.label] = seenOf((ctx?.chapters.get(r.label)?.items || []).filter((i) => i.file), seen[code][r.label]);
    seen[filesKey] = true;
    fs.writeFileSync(contextFile(), JSON.stringify(seen));
  }
  return rows.map((r) => {
    const c = ctx?.chapters.get(r.label);
    const old = seen[code][r.label] || { h: [], w: [] };
    const fresh = (c?.items || []).filter((i) => !(old.h || []).includes(i.h) && !(i.words && (old.w || []).some((w) => alike(w, i.words))));
    // (Material for a test further off waits until it's within three weeks, when the student studies for it.)
    const soon = c && (Date.parse(c.test.date) - Date.now()) / 864e5 <= DEPTH_DAYS;
    // (Only the rule decides. It used to also need `textbook_source`, a generated textbook PDF, so classes without one,
    // every class since Kea stopped writing textbooks, never got a review. The engine's own `due` isn't used.)
    const due = Boolean(fresh.length && soon);
    return { ...r, next_test: c?.test || null, fresh, items: c?.items || [], due, why: due ? `new from the teacher for ${c.test.title}` : null };
  });
}

// What a review saw: each piece's hash, and the words of written text.
const seenOf = (items, old = { h: [], w: [] }) => ({ h: [...new Set([...(old.h || []), ...items.map((i) => i.h)])], w: [...new Set([...(old.w || []), ...items.filter((i) => i.words).map((i) => i.words)])] });
// Written text counts as the same when most of its words were there before (a reworded study focus isn't new material).
const alike = (a, b) => {
  const x = new Set(a.split(' '));
  const y = b.split(' ').filter(Boolean);
  return y.length > 0 && y.filter((w) => x.has(w)).length / y.length >= 0.7;
};

/** After a review: these chapters' teacher material counts as seen (so the same material never starts another). */
function depthSeen(code, rows) {
  const seen = readJson(contextFile(), {});
  seen[code] = seen[code] || {};
  for (const r of rows) seen[code][r.label] = seenOf(r.items, seen[code][r.label]);
  fs.writeFileSync(contextFile(), JSON.stringify(seen));
}

/**
 * `CODE depth`: Claude reviews the chapters with new teacher material (soonest test first) against what that material
 * says will be tested: the chapter's notes and its saved questions. Kea writes each chapter's notes and a readable copy
 * of its questions first. Explanations are fixed only on questions the student has missed. A chapter judged to have gaps
 * gets a practice set aimed at its next test. Nothing is written as a textbook chapter (owner, 2026-12-11).
 */
async function depthPre(job, step, code) {
  const due = (await depthRows(code))
    .filter((c) => c.due)
    .sort((a, b) => String(a.next_test?.date || '9999').localeCompare(String(b.next_test?.date || '9999')))
    .slice(0, DEPTH_PER_RUN);
  if (!due.length) return { skip: `${code}: nothing new from the teacher since the last depth review. Checked by Kea itself, so no AI usage.`, ok: true };
  const uv = await workspace.findUv();
  const cwd = profiles.paths().workspace;
  const study = require('./study.cjs');
  step(`Gathering ${code}'s chapter notes and questions…`);
  await study.notesFor(code, (file) => docText(uv, cwd, file), step).catch((err) => console.error('Chapter notes', err));
  const course = (await db().courses(profiles.paths().db, profiles.paths().textbooks, {}).catch(() => [])).find((c) => c.code === code);
  const dir = within(path.join(cwd, 'data', 'study', 'depth'), safeCode(code));
  fs.mkdirSync(dir, { recursive: true });
  const rel = (f) => path.relative(cwd, f).replace(/\\/g, '/');
  const lines = [];
  const tried = study.history();
  for (const c of due) {
    const qs = course ? study.catalog('exam', course.id, [c.label], false, { banks: true }) : [];
    const file = path.join(dir, `${c.label}.md`);
    const levels = ['recall', 'apply', 'multistep'].map((l) => `${qs.filter((q) => q.level === l).length} ${l}`).join(', ');
    // Kea's own check of each explanation (math as code, formulas with unexplained symbols, too thin to learn from).
    const tmp = path.join(dir, `${c.label}.check.json`);
    fs.writeFileSync(tmp, JSON.stringify({ questions: qs }));
    const weak = new Map();
    try {
      const r = await workspace.runHidden(uv, ['run', 'academic-sync', 'practice-check', tmp], { cwd, env: workspace.engineEnv(uv) });
      for (const p of JSON.parse(r.out.slice(r.out.indexOf('{'))).problems || []) {
        const m = /^question (\d+) \([^)]*\): (.*)$/.exec(p);
        // (Explanation problems only: the fixes can't change the choices or their notes.)
        if (m && !/gives itself away by length|`wrong`|shuffles choices/.test(m[2])) weak.set(Number(m[1]) - 1, [...(weak.get(Number(m[1]) - 1) || []), m[2]]);
      }
    } catch {}
    fs.rmSync(tmp, { force: true });
    const missed = (q) => tried[q.k] && tried[q.k].lastRight === false;
    const answerOf = (q) => (q.type === 'mc' ? q.choices?.[q.answer] : q.type === 'multi' ? (q.answer || []).map((i) => q.choices?.[i]).join('; ') : String(q.answer));
    fs.writeFileSync(
      file,
      [
        `# ${code} ${c.label}: the ${qs.length} saved questions (${levels}; ${qs.filter(missed).length} MISSED by the student, ${qs.filter((q, i) => missed(q) && weak.has(i)).length} of them with explanations flagged WEAK by Kea's check)`,
        '',
        ...qs.map((q, i) =>
          [
            `${i + 1}. k=${q.k} [${q.type}${q.level ? `, ${q.level}` : ''}${q.section ? `, ${q.section}` : ''}]${missed(q) ? ' MISSED' : ''}${missed(q) && weak.has(i) ? ` WEAK: ${weak.get(i).join('; ')}` : ''}${missed(q) && q.type !== 'short' && !(q.steps || []).length ? ' NO-STEPS' : ''}`,
            `   Q: ${String(q.q).replace(/\s+/g, ' ')}`,
            ...(q.choices ? [`   Choices: ${q.choices.join(' | ')}`] : []),
            `   Answer: ${answerOf(q)}${q.unit ? ` ${q.unit}` : ''}`,
            `   Explanation: ${String(q.explain || '').replace(/\s+/g, ' ')}`,
            ...((q.steps || []).length ? [`   Steps: ${q.steps.map(require('./study.cjs').stepLine).join(' / ')}`] : [])
          ].join('\n')
        )
      ].join('\n')
    );
    const notes = within(path.join(cwd, 'data', 'study', 'notes'), safeCode(code), `${c.label}.md`);
    lines.push(`- ${c.label}${c.title ? `: ${c.title}` : ''} (next test: ${c.next_test.title} on ${c.next_test.date})\n  new from the teacher since the last review (what this review is for):\n${c.fresh.map((f) => `    - ${f.text}`).join('\n')}\n  notes: ${fs.existsSync(notes) ? rel(notes) : '(none)'}\n  questions: ${rel(file)} (${qs.length}, ${weak.size} WEAK)\n  explanation fixes go in: ${rel(path.join(dir, `${c.label}.fixes.json`))}`);
  }
  const started = localStamp();
  return {
    prompt: `/kea-curriculum ${code} depth\n\nThe chapters to review:\n${lines.join('\n')}`,
    after: (ok) => {
      if (!ok) return;
      depthSeen(code, due);
      return depthAfter(code, course, started);
    }
  };
}

// The engine stamps reviews in local time (YYYY-MM-DDTHH:MM:SS), so runs compare against the same.
const localStamp = (t = Date.now()) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

/** After a depth review: chapters with gaps get a practice set for their next test. */
async function depthAfter(code, course, started) {
  if (!course) course = (await db().courses(profiles.paths().db, profiles.paths().textbooks, {}).catch(() => [])).find((c) => c.code === code);
  // The explanations the review rewrote go into the saved questions (each keeps its key, so progress carries on).
  const dir = path.join(profiles.paths().workspace, 'data', 'study', 'depth', code);
  let fixed = 0;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.fixes.json')) : []) {
    try {
      if (course) fixed += require('./study.cjs').applyFixes(course.id, readJson(path.join(dir, f), []));
      fs.renameSync(path.join(dir, f), path.join(dir, `${f}.applied-${Date.now()}`));
    } catch (err) {
      console.error('Explanation fixes', err);
    }
  }
  if (fixed) send('scholar:changed');
  // More chapters with new teacher material (over DEPTH_PER_RUN): the next review starts right after. Those just
  // reviewed are marked seen first (also after a resumed run), so this ends.
  depthSeen(code, (await depthRows(code)).filter((r) => r.reviewed_at && r.reviewed_at.slice(0, 19) >= started));
  const rows = await depthRows(code);
  if (rows.some((r) => r.due)) run('curriculum', `${code} depth`, 'depth');
  if (fixed)
    addNews({ course: code, kind: 'study', title: `${code}: ${fixed} explanation${fixed > 1 ? 's' : ''} improved on questions you missed`, body: 'Each now names what every symbol in its formula stands for and why each step is taken. Your progress on those questions is kept.' });
  const gaps = rows.filter((r) => r.verdict === 'gaps' && r.reviewed_at && r.reviewed_at.slice(0, 19) >= started);
  if (!gaps.length) return;
  const study = require('./study.cjs');
  if (!course) return;
  // One practice set per upcoming test, on its chapters with gaps, aimed at the review's notes (they go in its brief).
  const byTest = new Map();
  for (const g of gaps) if (g.next_test?.id) byTest.set(g.next_test.id, [...(byTest.get(g.next_test.id) || []), g]);
  for (const [itemId, list] of byTest) {
    const r = await study.request({ kind: 'exam', courseId: course.id, itemId, chapters: list.map((g) => g.label), count: Math.min(40, 15 * list.length), mode: 'new', auto: true }).catch((err) => (console.error('Depth review set', itemId, err), null));
    if (r?.id) run('practice', r.id, 'depth');
  }
  addNews({
    course: code,
    kind: 'study',
    title: `${code}: new practice for ${[...new Set(gaps.map((g) => g.next_test?.title).filter(Boolean))].join(', ') || 'your next test'}`,
    body: `The teacher posted new material that these chapters didn't fully cover yet:\n${gaps.map((g) => `• ${g.label}: ${String(g.note || '').slice(0, 220)}`).join('\n')}`
  });
}

// (A depth review continued after a stop still rewrites what it found: anything it judged in the last day.)
TASKS.curriculum.afterResume = (job) => (ok) => {
  if (ok && /\bdepth\b/.test(job.arg)) depthAfter(String(job.arg).trim().split(/\s+/)[0], null, localStamp(Date.now() - 864e5)).catch(() => {});
};

TASKS.curriculum.pre = async (job, step) => {
  const code = String(job.arg || '').trim().split(/\s+/)[0];
  if (/\bdepth\b/.test(job.arg)) return depthPre(job, step, code);
  const list = await db().watchList(profiles.paths().db);
  if (!code) {
    const due = [];
    for (const c of list) {
      step(`Checking ${c.code}'s chapters against its syllabus…`);
      const r = await engineJson(['curriculum', '--course', c.code, '--json']).catch(() => null);
      if (r && !r.ok) due.push(c.code);
    }
    if (!due.length) return { skip: 'Every class’s chapters match its syllabus. Checked by Kea itself, so no AI usage.', ok: true };
    return { split: due, summary: `Matching ${due.join(', ')} to ${due.length > 1 ? 'their syllabi' : 'its syllabus'}, one class at a time.` };
  }
  step(`Checking ${code}'s chapters against its syllabus…`);
  const r = await engineJson(['curriculum', '--course', code, '--json']).catch(() => null);
  if (r && r.ok && !/\bresume\b/.test(job.arg)) return { skip: `${code}: its chapters match its syllabus. Checked by Kea itself, so no AI usage.`, ok: true };
  const fix = (r?.problems || []).filter((p) => p.severity === 'fix');
  return {
    prompt: `/kea-curriculum ${job.arg.trim()}${fix.length ? `\n\nWhat Kea's check found (\`curriculum --course ${code} --json\` has the whole report):\n${fix.map((p) => `- ${p.key}: ${p.text}`).join('\n')}` : ''}`,
    tools: curriculumTools()
  };
};
/** What a syllabus run may read besides the class site: publishers' and colleges' pages, and the school's own site. */
function curriculumTools() {
  const site = require('./browser.cjs').schoolInfo().home || '';
  const root = (() => {
    try {
      return mcp.schoolDomain(new URL(site).hostname);
    } catch {
      return '';
    }
  })();
  return [...PUBLISHERS, ...(root ? fetchFrom([root]) : [])];
}
// A run continued in its stopped conversation skips the pre-check, so the tools it gave come back here. (A depth review
// never had them.)
TASKS.curriculum.resumeTools = (job) => (/\bdepth\b/.test(job.arg) ? [] : curriculumTools());

TASKS.practice.afterResume = (job) => (ok) => require('./study.cjs').ingest(job.arg, ok);

// Make your own class: every part Kea can do itself (and, on the person's own key, the writing too) happens here; on
// their Claude plan the outline and notes come from an agent run, and Kea carries on after it (ownClass.cjs).
TASKS.ownclass.pre = (job, step) => require('./ownClass.cjs').pre(job, step);
TASKS.ownclass.afterResume = (job) => (ok) => require('./ownClass.cjs')._continue(String(job.arg || '').trim().split(/\s+/)[0], ok);

// Steps: Kea lists the chapter's questions without a worked solution (with their answers and explanations); Claude
// writes the steps into a file; Kea saves them into the questions (each keeps its key, so progress carries on).
async function stepsTarget(arg) {
  const [code, ...rest] = String(arg || '').trim().replace(/\s+resume$/, '').split(/\s+/);
  const label = rest.join(' ');
  const course = (await db().courses(profiles.paths().db, profiles.paths().textbooks, {}).catch(() => [])).find((c) => c.code === code);
  return { code, label, course };
}
function stepsAfter(code, label, course) {
  if (!course) return;
  const study = require('./study.cjs');
  const out = path.join(profiles.paths().workspace, 'data', 'study', 'steps', code, `${label}.steps.json`);
  if (!fs.existsSync(out)) return;
  const n = study.applyFixes(course.id, readJson(out, []));
  fs.renameSync(out, `${out}.applied-${Date.now()}`);
  if (n) send('scholar:changed');
}
TASKS.steps.pre = async (job, step) => {
  const { code, label, course } = await stepsTarget(job.arg);
  if (!course || !label) return { skip: 'Kea couldn’t find that chapter.', ok: false };
  step(`Listing ${label}'s questions that need worked steps…`);
  const b = require('./study.cjs').stepsBrief(course.id, code, label);
  if (!b.count) return { skip: `${code} ${label}: every question already has its worked steps.`, ok: true };
  if (job.direct) {
    const r = await require('./direct.cjs').steps(b.brief, b.output, { ws: profiles.paths().workspace, step, ctl: job.direct });
    tallyDirect('study.steps', r.usage, undefined, 'practice:steps');
    if (r.ok) stepsAfter(code, label, course);
    return { skip: `${code} ${label}: ${r.summary}`, ok: r.ok };
  }
  return { prompt: `/kea-steps ${b.brief} ${b.output}`, after: (ok) => ok && stepsAfter(code, label, course) };
};
TASKS.steps.afterResume = (job) => (ok) => {
  if (ok) stepsTarget(job.arg).then(({ code, label, course }) => stepsAfter(code, label, course));
};

// Guides: Kea finds the assignments that need one (new, or changed by the teacher) and gathers each class's brief;
// Claude writes the guides (and the class's templates) into a file; Kea checks and saves them.
const guidesArg = (arg) => {
  const [code = '', ids = '', force = ''] = String(arg || '').trim().replace(/\s+resume$/, '').split(/\s+/);
  return { code, ids: ids ? ids.split(',').filter(Boolean) : null, force: force === 'force' };
};
// (A failing pre-check would otherwise start Claude with no brief: here it ends the run instead.)
TASKS.guides.pre = (job, step) => guidesPre(job, step).catch((err) => ({ skip: `Kea couldn't gather the assignments (${String(err?.message || err).slice(0, 160)}).`, ok: false }));
async function guidesPre(job, step) {
  const guides = require('./guides.cjs');
  const { code, ids, force } = guidesArg(job.arg);
  step('Finding the assignments that need a guide…');
  // (Rescan: the student did what unlocks the instructions, so these are written again even though nothing changed.)
  const need = force && ids ? (await guides.current()).filter((it) => ids.includes(it.id)) : guides.needing(await guides.current());
  if (!code) {
    await guides.prune().catch(() => {});
    const codes = [...new Set(need.map((it) => it.courseCode).filter(Boolean))];
    if (!codes.length) return { skip: 'Every assignment already has its guide.', ok: true };
    return { split: codes, summary: `Writing guides for ${need.length} assignment${need.length === 1 ? '' : 's'}, one class at a time: ${codes.join(', ')}.` };
  }
  const mine = need.filter((it) => it.courseCode === code && (!ids || ids.includes(it.id)));
  if (!mine.length) return { skip: `${code}: every assignment already has its guide.`, ok: true };
  step(`Gathering ${code}'s instructions, rubrics, handouts and messages…`);
  // (Writing work is written from the student's own posts, hand-ins and the teacher's feedback.)
  const writing = mine.some((it) => /paper|essay|discussion|project|presentation|proposal|bibliograph|report|reflection|review|argument|analysis/i.test(`${it.type} ${it.title}`));
  if (writing) step(`Reading your own posts and your instructor's feedback in ${code}…`);
  const own = writing ? await guides.ownWork(code).catch(() => '') : '';
  const b = await guides.brief(code, mine, { rescan: force, own });
  // (Too much for one conversation: the class's assignments in two runs.)
  if (b.tooLong) {
    const half = Math.ceil(mine.length / 2);
    return { split: [mine.slice(0, half), mine.slice(half)].map((l) => `${code} ${l.map((it) => it.id).join(',')}${force ? ' force' : ''}`) };
  }
  step(`Writing ${b.count} guide${b.count === 1 ? '' : 's'}…`, 2);
  // (Kea 0.117, from the AI audit: on Kea's AI or the person's own key, one direct conversation with the same
  // instructions, brief and tools; on their own Claude plan, the agent run as before.)
  if (job.direct) {
    const uv = await workspace.findUv();
    const cwd = profiles.paths().workspace;
    const r = await require('./direct.cjs').guides(b.brief, b.output, mine.map((it) => it.id), { ws: cwd, step, ctl: job.direct, docText: (file) => docText(uv, cwd, file) });
    tallyDirect('scholar.guides', r.usage, r.model, 'guide:assignment');
    if (r.ok) guidesAfter(code, r.model);
    return { skip: `${code}: ${r.summary}`, ok: r.ok };
  }
  return { prompt: `/kea-guides ${b.brief} ${b.output}`, after: (ok) => ok && guidesAfter(code) };
}
function guidesAfter(code, model = TASKS.guides.model()) {
  require('./guides.cjs')
    .apply(code, model)
    .then((n) => n && send('scholar:changed'))
    .catch((err) => console.error('Guides', err));
}
TASKS.guides.afterResume = (job) => (ok) => ok && guidesAfter(guidesArg(job.arg).code);

TASKS.practice.pre = async (job, step) => {
  const study = require('./study.cjs');
  step('Gathering the chapters, review sheets and what the test covers…', 1);
  const id = String(job.arg || '').split(/\s+/)[0];
  const uv = await workspace.findUv();
  const cwd = profiles.paths().workspace;
  await study.prepare(id, (file) => docText(uv, cwd, file), step, engineJson);
  step('Writing the set…', 10);
  if (job.direct) {
    const r = await require('./direct.cjs').practice(id, { ws: cwd, engine: engineJson, step, ctl: job.direct });
    tallyDirect('study.practice', r.usage, undefined, 'practice:set');
    // Out of AI credits on an account allowed to overflow: the shared question queue (Kea's owner's plan) writes them.
    if (r.overflow) {
      const fb = await sharedInstead(job, 'credits');
      if (fb.ok) return { skip: fb.note, ok: true };
    }
    const e = study.ingest(job.arg, r.ok);
    // Pictures the repair took off a question (its file had been reused) come back now the engine is up, each under its own name.
    await study.refetchPictures(engineJson).catch(() => 0);
    // (A set cut short keeps what was written, and says why it's short.)
    return { skip: e ? `${e.count} ready to study${r.ok ? '' : ` (cut short: ${r.summary})`}.` : r.summary || 'The set wasn’t written.', ok: !!e };
  }
  return { prompt: study.prompt(job.arg), after: (ok) => study.ingest(job.arg, ok) };
};

/** A downloaded PDF or Word file's text, written next to it by the engine (`doc-text`). */
async function docText(uv, cwd, file) {
  const r = await workspace.runHidden(uv, ['run', 'academic-sync', 'doc-text', file], { cwd, env: workspace.engineEnv(uv) });
  const at = r.out.indexOf('{');
  return at < 0 ? null : JSON.parse(r.out.slice(at));
}

// One run at a time for anything that reads the class site or changes classes and textbooks (`current`); writing
// questions and walkthroughs, which only read Kea's own briefs and write their own files, runs several at once
// (`side`, up to Settings → Scholar → "Question sets written at once", 3 unless changed).
let current = null;
const side = new Set();
const queue = [];
const PARALLEL = new Set(['practice', 'steps']);
// (The tasks direct.cjs writes as plain calls when AI runs on Kea or the person's own key.)
const DIRECT_TASKS = new Set(['practice', 'steps', 'guides', 'ownclass']);
/**
 * A direct run's tokens on the person's own key, for the Usage menu (Kea's own AI is counted on the server): the day's
 * total under `what` (its long-standing name), and one per-call row under `feature`, the same name the run has on
 * Kea's AI (practice:set, practice:steps, guide:assignment). The row is the whole run: its calls added up.
 */
function tallyDirect(what, usage, model = 'claude-sonnet-5-5', feature = '') {
  try {
    // (Another AI of their own: under its provider and model, with the same feature name as on every other route.)
    if (usage && require('./direct.cjs').way() === 'own') return ownAi().tally(what, feature, usage, { kind: 'scholar' });
    if (!usage || require('./direct.cjs').way() !== 'key') return;
    const T = require('../usageTally.cjs');
    T.record(what, { [model]: usage });
    if (feature) for (const row of require('./usage.cjs').callRows({ byModel: { [model]: usage } }, { route: 'api', kind: 'scholar', feature })) T.addCall(row);
  } catch {}
}
const parallelMax = () => Math.max(1, Math.min(20, Math.round(Number(settings().get('scholar.parallelRuns', 3))) || 3));
const slots = () => [current, ...side].filter(Boolean);
/**
 * Tell the screens how runs are going: the first one running (with how many more run beside it), or the one that just
 * ended once nothing is left running. Parallel runs report through this one stream so the screens show one bar.
 */
function emit(ended) {
  const all = slots();
  if (all.length) send('scholar:run', { ...all[0].entry, running: true, others: all.length - 1 });
  else if (ended) send('scholar:run', { ...ended, running: false });
}

const send = (channel, payload) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, payload));

// ---------- What Kea keeps about runs and news (per profile) ----------
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
const activityFile = () => path.join(profiles.paths().dir, 'activity.json');
const newsFile = () => path.join(profiles.paths().dir, 'news.json');
function saveActivity(entry) {
  const list = readJson(activityFile(), []).filter((e) => e.id !== entry.id);
  list.unshift(entry);
  fs.mkdirSync(path.dirname(activityFile()), { recursive: true });
  fs.writeFileSync(activityFile(), JSON.stringify(list.slice(0, 60), null, 1));
}
/**
 * After an import or weekly update: graded work written in a class's documents that still isn't on the calendar, or a
 * document Kea couldn't read, becomes a "needs you" message, so a gap is never silent.
 */
async function coverageCheck(arg) {
  const uv = await workspace.findUv();
  const cwd = profiles.paths().workspace;
  const first = String(arg || '').trim().split(/\s+/)[0];
  const codes = /^[A-Z]{2,5}\d{3,5}[A-Z]?$/i.test(first) ? [first.toUpperCase()] : (await db().watchList(profiles.paths().db)).map((c) => c.code);
  for (const code of codes) {
    const r = await workspace.runHidden(uv, ['run', 'academic-sync', 'coverage', '--course', code, '--json'], { cwd, env: { ...workspace.engineEnv(uv), KEA_TASK: 'coverage', KEA_RUN_ID: `${Date.now()}` } });
    let out;
    try {
      out = JSON.parse(r.out.slice(r.out.indexOf('{')));
    } catch {
      continue;
    }
    // Plus everything D2L itself lists (folders, quizzes, discussions, grade items) that the calendar lacks or has
    // on another day.
    let rec = {};
    try {
      const rr = await workspace.runHidden(uv, ['run', 'academic-sync', 'd2l-reconcile', '--course', code, '--json'], { cwd, env: workspace.engineEnv(uv) });
      rec = JSON.parse(rr.out.slice(rr.out.indexOf('{')));
    } catch {}
    const site = require('./browser.cjs').platformOf() === 'canvas' ? 'Canvas' : 'D2L';
    const items = [
      ...(out.uncovered || []),
      ...(rec.unmatched || []).map((u) => ({ key: u.key, title: `${u.title} (in ${site}'s ${u.kind === 'dropbox' ? 'assignments' : u.kind === 'grade' ? 'grades' : `${u.kind}s`})`, date: u.d2l_date })),
      ...(rec.drift || []).map((d) => ({ key: d.key, title: `${d.title}: ${site} says ${d.d2l_date}, your calendar ${d.item_date}`, date: d.d2l_date })),
      // Taken off the calendar earlier although D2L grades it, or graded-looking and folded into a reading week.
      ...(rec.hidden || []).map((h) => ({ key: h.key, title: `${h.item_title} (taken off your calendar: ${h.how})`, date: h.d2l_date })),
      ...(rec.suspects || []).map((x) => ({ key: x.key, title: `${x.title} (folded into "${x.replaced_by}"; may be graded work)`, date: x.date }))
    ];
    const unreadable = out.unreadable || [];
    // Scanned files get transcribed by Claude once (from their page images); the alert only names what's left.
    const scanned = unreadable.filter((u) => /no text: scanned/.test(u)).map((u) => String(u).split(' (')[0]);
    // Told once per change (the same open gap isn't repeated after every update).
    const seenFile = path.join(profiles.paths().dir, 'coverage-told.json');
    const told = readJson(seenFile, {});
    // (Tried at most every three days per class, so a file Claude can't read doesn't use the plan over and over.)
    // (Counted as tried only once Claude starts on it or it's set aside to continue: a run stopped or never started
    // is tried again at the next check. One at a time per class.)
    const tKey = `transcribe:${code}`;
    if (scanned.length && Date.now() - new Date(told[tKey] || 0).getTime() > 3 * 864e5 && !queuedOrRunning('transcribe', (a) => a.startsWith(`${code} `))) {
      run('transcribe', `${code} ${scanned.slice(0, 4).join('|')}`, 'schedule').then((r) => {
        if (!tried(r)) return;
        const now = readJson(seenFile, {});
        now[tKey] = new Date().toISOString();
        fs.writeFileSync(seenFile, JSON.stringify(now));
      });
    }
    const sig = JSON.stringify([items.map((i) => i.key), unreadable]);
    if (told[code] === sig) continue;
    told[code] = sig;
    fs.writeFileSync(seenFile, JSON.stringify(told));
    if (!items.length && !unreadable.length) continue;
    const lines = [
      ...items.slice(0, 8).map((i) => `• ${i.title} (${i.date || 'no date found'})`),
      ...unreadable.slice(0, 4).map((u) => `• ${/no text: scanned/.test(u) ? 'Scanned, being transcribed now' : "Couldn't read"}: ${path.basename(String(u).split(' (')[0])}`)
    ];
    addNews({
      course: code,
      kind: 'needs_you',
      title: items.length ? `${items.length} piece${items.length > 1 ? 's' : ''} of graded work in ${code}'s documents ${items.length > 1 ? "aren't" : "isn't"} on your calendar` : `Kea couldn't read ${unreadable.length} of ${code}'s documents`,
      body: `${lines.join('\n')}\nThe next weekly update looks into each one; check your class site for any that are due soon.`
    });
  }
}

/**
 * Every class's chapters against its syllabus (Kea's own check, no Claude). A class with something to fix gets a
 * curriculum run, once per new set of problems (and again after a week if they're still open); what a run couldn't
 * close becomes one "needs you" message, once per change.
 */
async function curriculumCheck(why = 'schedule') {
  const list = await db().watchList(profiles.paths().db);
  const file = path.join(profiles.paths().dir, 'curriculum-told.json');
  const told = readJson(file, {});
  const due = [];
  for (const c of list) {
    const r = await engineJson(['curriculum', '--course', c.code, '--json']).catch(() => null);
    if (!r) continue;
    const fix = (r.problems || []).filter((p) => p.severity === 'fix');
    const sig = JSON.stringify(fix.map((p) => p.key).sort());
    const t = told[c.code] || {};
    if (!fix.length) {
      told[c.code] = { sig, at: new Date().toISOString() };
      continue;
    }
    const week = Date.now() - new Date(t.ranAt || 0).getTime() > 7 * 864e5;
    // A new version of Kea may read what the last run couldn't (PowerPoint slides, a new site): try again at once.
    const ver = require('electron').app.getVersion();
    if (t.ranSig !== sig || week || (t.ranVer && t.ranVer !== ver)) {
      // (Recorded as run once Claude starts on it or it's set aside to continue, below: a run that never started
      // isn't "already tried", so it's queued again at the next check.)
      if (!queuedOrRunning('curriculum', (a) => a === c.code)) due.push({ code: c.code, ran: { ranSig: sig, ranVer: ver } });
      told[c.code] = { ...t, sig };
    } else if (t.toldSig !== sig) {
      // A run already tried these: tell the student what's still open, once.
      told[c.code] = { ...t, sig, toldSig: sig };
      addNews({
        course: c.code,
        kind: 'needs_you',
        title: `${c.code}'s chapters don't fully match its syllabus yet`,
        body: `${fix.slice(0, 6).map((p) => `• ${p.text}`).join('\n')}${fix.length > 6 ? `\n…and ${fix.length - 6} more.` : ''}\nKea tries again next week; anything you can find (a syllabus page, the book's contents) helps.`
      });
    }
  }
  // Depth: a class gets a depth review when a chapter with a test still to come has new material from the teacher
  // (Kea's own check, no Claude), at most once a day.
  const deep = [];
  // (Not started by Kea any more: the owner's learning redesign, 2026-12-13, retires depth reviews. DEPTH_SCHEDULED is
  // off, so `deep` stays empty; the review itself, its data and "CODE depth" by hand are untouched for now.)
  for (const c of !DEPTH_SCHEDULED || settings().get('scholar.depthReviews', true) === false ? [] : list) {
    if (!(await depthRows(c.code)).some((r) => r.due)) continue;
    const t = told[c.code] || {};
    if (Date.now() - new Date(t.depthAt || 0).getTime() > 864e5 && !queuedOrRunning('curriculum', (a) => a === `${c.code} depth`)) deep.push(c.code);
  }
  fs.writeFileSync(file, JSON.stringify(told, null, 1));
  // What a run that really went (or waits to continue) records, read and written again then (the run ends later).
  const mark = (code, fields) => (r) => {
    if (!tried(r)) return;
    const now = readJson(file, {});
    now[code] = { ...(now[code] || {}), ...fields() };
    fs.writeFileSync(file, JSON.stringify(now, null, 1));
  };
  for (const d of due) run('curriculum', d.code, why).then(mark(d.code, () => ({ ...d.ran, ranAt: new Date().toISOString() })));
  for (const code of deep) run('curriculum', `${code} depth`, why).then(mark(code, () => ({ depthAt: new Date().toISOString() })));
  await guideSets(list, why).catch((err) => console.error('Study guide sets', err));
  return due.map((d) => d.code);
}

/** The study-guide check on every class now (index.cjs: at start and hourly). */
async function guideSetsNow(why = 'schedule') {
  return guideSets(await db().watchList(profiles.paths().db), why);
}

/**
 * Every quiz and exam in the next 30 days gets its review set, and new study guides or review sheets for one add a
 * set from them (guideSets.cjs). The material is recorded as used only once its set was asked for; a set that then
 * fails gives it back (plan() retries it).
 */
async function guideSets(list, why) {
  if (settings().get('scholar.guideSets', true) === false) return;
  const g = require('./guideSets.cjs');
  const study = require('./study.cjs');
  const file = path.join(profiles.paths().dir, 'guide-sets.json');
  let seen = readJson(file, {});
  const save = () => fs.writeFileSync(file, JSON.stringify(seen, null, 1));
  for (const c of list) {
    try {
      const tests = await db().upcomingTests(profiles.paths().db, c.code).catch(() => []);
      const r = g.plan({ tests, files: study.classFiles(c.code), seen, sets: study.list() });
      seen = r.seen;
      save();
      for (const { test, fresh, record } of r.make) {
        const made = await study
          .request({ kind: 'exam', courseId: c.code, itemId: test.id, chapters: test.chapters || [], count: g.countFor(test), mode: 'new', auto: true })
          .catch((err) => (console.error('Test review set', test.title, err), null));
        // (Not asked for: nothing is marked seen, so the next pass tries again.)
        if (!made?.id) continue;
        seen = g.record(seen, test.id, record, made.id);
        save();
        if (!made.ready) run('practice', made.id, why);
        addNews(g.newsFor(c.code, test, fresh));
      }
    } catch (err) {
      // (One class's trouble never stops the others.)
      console.error('Test review sets', c.code, err);
    }
  }
}

/**
 * A message from Kea or Claude in Notifications. One alert per problem (alertRules.cjs): the same problem coming up
 * again (on the next sync, with a different count) updates the open message in place instead of popping up again.
 * Nothing for a class that's dropped or over.
 */
function addNews(n) {
  const rules = require('./alertRules.cjs');
  if (rules.isInactive(n.course)) return;
  const r = rules.mergeNews(readJson(newsFile(), []), rules.isFiled(n) ? { ...n, read: true } : n);
  fs.mkdirSync(path.dirname(newsFile()), { recursive: true });
  fs.writeFileSync(newsFile(), JSON.stringify(r.list.slice(0, 300), null, 1));
  send('scholar:news', r.item);
  if (r.isNew && rules.popsUp(n) && Notification.isSupported()) new Notification({ title: n.course ? `${n.course}: ${n.title}` : n.title, body: String(n.body || '').slice(0, 220) }).show();
}

// ---------- A run stopped partway: pause, then continue where it stopped ----------
// A run can stop partway three ways: the student's Claude usage limit, a server or connection problem Claude Code
// couldn't get past, or Kea closing (or the computer shutting down) in the middle of it. In each, everything saved so far
// stays saved (every engine command is its own transaction, and the database is copied before the run). The stopped
// run is set aside with every run waiting behind it, and continues later in the same Claude conversation (`--resume`),
// so nothing it had read but not yet saved has to be found again.
const LIMIT = /hit your (?:session |usage |weekly |daily |5-hour |opus )?limit|usage limit reached|limit (?:will )?resets?|Claude AI usage limit/i;
// A problem that passes by itself (Claude Code has already retried it a few times by the time it gives up).
const TRANSIENT = /API Error|overloaded|\b(?:500|502|503|504|529)\b|internal server error|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|fetch failed|connection error|network error|request timed out|timed out|rate.?limit/i;
/**
 * The server or connection problem a run ended on (the matched words), or null. Read only from what reports errors:
 * Claude Code's error output, a failed result's kind, and an error message of Claude Code's own ("API Error: 529 …",
 * "Request timed out") as a failed result's text or the last message. Never Claude's own writing, where "500 points"
 * or "the quiz timed out" are just words.
 */
const ERROR_TEXT = /^\s*(?:API Error|[A-Za-z]*Error:|Request timed out|Connection error|fetch failed|overloaded|internal server error)/i;
function transientError(result, lastText, errText) {
  const resultText = String(result?.result || '');
  const sources = [
    errText,
    result?.is_error && ERROR_TEXT.test(resultText) ? resultText : '',
    result?.subtype && result.subtype !== 'success' ? String(result.subtype) : '',
    // (Claude Code's own message for a failed request, never anything Claude wrote.)
    /^\s*API Error\b/i.test(lastText || '') ? lastText : ''
  ];
  for (const s of sources) {
    const m = s && String(s).match(TRANSIENT);
    if (m) return m[0];
  }
  return null;
}
// How many times a run that hit server problems is tried again, and how long apart.
const RETRIES = 3;
const RETRY_MINUTES = [10, 30, 60];

/** When a "resets 8:10pm" message means the limit is over (local time), or in an hour when it can't be read. */
function resetTime(msg, now = new Date()) {
  // (Older Claude Code: "Claude AI usage limit reached|1760035200", the reset time in seconds.)
  const epoch = /\|(\d{10})\b/.exec(msg || '');
  if (epoch) return new Date(Number(epoch[1]) * 1000 + 3 * 60000);
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(msg || '');
  if (!m) return new Date(now.getTime() + 60 * 60000);
  let h = Number(m[1]) % 12;
  if ((m[3] || '').toLowerCase() === 'pm') h += 12;
  if (!m[3] && Number(m[1]) === 12) h = 12;
  const at = new Date(now);
  at.setHours(h, Number(m[2] || 0), 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  // A couple of minutes' grace so the limit has really reset.
  return new Date(at.getTime() + 3 * 60000);
}

const resumeFile = () => path.join(profiles.paths().dir, 'resume.json');
// The run Claude is working on right now, kept on disk: if Kea closes in the middle of it, the next start knows.
const inflightFile = () => path.join(profiles.paths().dir, 'inflight.json');
/** Where a run records itself while Claude works: inflight.json, or (a run beside it) inflight-<id>.json. */
const inflightOf = (slot) => (slot && side.has(slot) ? path.join(profiles.paths().dir, `inflight-${slot.entry.id}.json`) : inflightFile());
/** Every run Kea was in the middle of (the one-at-a-time run's record, and each parallel run's). */
const inflightFiles = () => {
  const dir = profiles.paths().dir;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /^inflight(-[\w-]+)?\.json$/.test(n));
  } catch {}
  return names.map((n) => path.join(dir, n));
};

/**
 * The runs waiting to continue, if any: { until, reason ('limit' | 'error' | 'closed'), runs: [{ task, arg, label,
 * session, started, tries }] }, plus the first run's task, arg and label (what the Scans page shows) and how many more.
 */
function pending() {
  const p = readJson(resumeFile(), null);
  if (!p) return null;
  // (Before v0.35 only one run waited: { task, arg, label, until }.)
  const runs = Array.isArray(p.runs) ? p.runs.filter((r) => TASKS[r.task]) : p.task ? [{ task: p.task, arg: p.arg || '', label: p.label, started: true }] : [];
  if (!runs.length) return null;
  return { until: p.until, reason: p.reason || 'limit', runs, task: runs[0].task, arg: runs[0].arg, label: runs[0].label || TASKS[runs[0].task].label, more: runs.length - 1 };
}
function setPending(p) {
  if (p) {
    const tmp = `${resumeFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ until: p.until, reason: p.reason, runs: p.runs }, null, 1));
    fs.renameSync(tmp, resumeFile());
  } else fs.rmSync(resumeFile(), { force: true });
  send('scholar:resume', pending());
}

/**
 * Set runs aside to continue at `until`: the one that stopped (with its Claude conversation) and every run queued
 * behind it, which would only stop the same way. Runs already waiting stay, each run once.
 */
function pause(until, reason, stopped) {
  const old = pending();
  const waiting = queue.splice(0);
  for (const j of waiting) {
    if (j.batch) batches.delete(j.batch);
    j.resolve({ paused: until.toISOString(), task: j.task, arg: j.arg });
  }
  const here = profiles.active();
  const runs = [...(stopped ? [stopped] : []), ...(old?.runs || []), ...waiting.filter((j) => j.profile === here).map(runOf)];
  // (The earliest of the two times when runs were already waiting for a later one.)
  const at = old && new Date(old.until) < until && old.reason === reason ? new Date(old.until) : until;
  setPending({ until: at.toISOString(), reason, runs: eachOnce(runs) });
  // Another class site's runs queued behind it wait with that site's own runs, for the same time.
  for (const site of new Set(waiting.map((j) => j.profile).filter((p) => p !== here && profiles.exists(p))))
    profiles.within(site, () => {
      const o = pending();
      setPending({ until: o && new Date(o.until) < at ? o.until : at.toISOString(), reason: o ? o.reason : reason, runs: eachOnce([...(o?.runs || []), ...waiting.filter((j) => j.profile === site).map(runOf)]) });
    });
}

/** A queued run as it's kept with the runs waiting to continue. */
const runOf = (j) => ({ task: j.task, arg: j.arg, label: TASKS[j.task].label, session: j.session || null, started: !!j.started, tries: j.tries || 0 });
/** Each run once (the first kept): a continued run's `resume` argument doesn't make it another run. */
function eachOnce(runs) {
  const seen = new Set();
  return runs.filter((r) => {
    const k = `${r.task}|${String(r.arg || '').replace(/\s*\bresume\b/, '').trim()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A scheduled run reached while runs wait to continue: it joins them (same time, same reason) instead of being dropped. */
function setAside(job, p) {
  if (job.batch) batches.delete(job.batch);
  setPending({ until: p.until, reason: p.reason, runs: eachOnce([...p.runs, runOf(job)]) });
  job.resolve({ paused: p.until, task: job.task, arg: job.arg });
}

/** Whether a run of this task is queued or running now (its argument by `match`, `resume` aside). */
const queuedOrRunning = (task, match) => [...slots().map((x) => x.job), ...queue].some((j) => j && j.task === task && match(String(j.arg || '').replace(/\s*\bresume\b/, '').trim()));
/** Whether a run counts as tried: Claude started on it, or it was set aside to continue later (not stopped or dropped). */
const tried = (r) => Boolean(r && (r.paused || r.claude));

/** The argument that makes a task continue instead of starting over (see "Continuing a run" in Kea's CLAUDE.md). */
const resumeArg = (arg) => (/\bresume\b/.test(arg || '') ? arg : `${arg || ''} resume`.trim());

/** Continue the waiting runs now (the schedule calls this once their time comes; Scans has a button for it). */
function resume() {
  const p = pending();
  if (!p) return false;
  setPending(null);
  for (const r of p.runs) run(r.task, r.started ? resumeArg(r.arg) : r.arg, 'resume', null, { session: r.session || null, started: !!r.started, tries: r.tries || 0, stopReason: p.reason });
  return true;
}

/** Continue the last stopped run of a task (for a run that stopped before Kea could pause it). */
function resumeLast(task) {
  const last = readJson(activityFile(), []).find((e) => e.task === task);
  run(task, resumeArg(last?.arg || ''), 'resume', null, { session: last?.session || null, started: true });
  return true;
}

/**
 * At start: a run Kea was in the middle of when it closed (or the computer shut down) continues as soon as Kea is
 * ready; a run that stopped at a usage limit before Kea could pause runs (v0.21) is picked up the same way.
 */
function adoptStopped() {
  let adopted = false;
  for (const file of inflightFiles()) {
    const f = readJson(file, null);
    fs.rmSync(file, { force: true });
    if (!f || !TASKS[f.task]) continue;
    const now = new Date();
    saveActivity({ id: `${Date.now()}${adopted ? Math.random().toString(36).slice(2, 5) : ''}`, task: f.task, label: TASKS[f.task].label, arg: f.arg || '', why: f.why || '', start: f.start || now.toISOString(), end: now.toISOString(), ok: false, paused: now.toISOString(), claude: true, session: f.session || null, summary: 'Interrupted: Kea closed (or the computer shut down) during this run. Everything it saved is kept, and it continues where it stopped.', steps: [] });
    pause(now, 'closed', { task: f.task, arg: f.arg || '', label: TASKS[f.task].label, session: f.session || null, started: true, tries: f.tries || 0 });
    adopted = true;
  }
  if (adopted) return;
  if (pending()) return;
  const last = readJson(activityFile(), [])[0];
  if (!last || last.ok || last.paused || !LIMIT.test(last.summary || '')) return;
  const until = resetTime(last.summary, new Date(last.end || last.start));
  last.paused = until.toISOString();
  saveActivity(last);
  setPending({ until: until.toISOString(), reason: 'limit', runs: [{ task: last.task, arg: last.arg || '', label: last.label, session: last.session || null, started: true }] });
}

/**
 * Kea is quitting: stop Claude (an orphaned run would keep writing with no one watching), but remember the run (its
 * inflight.json, picked up by adoptStopped at the next start) and every run waiting behind it, which continue then too.
 */
function shutdown() {
  if (quitting) return;
  quitting = true;
  const waiting = queue.splice(0);
  // (A run still in Kea's own pre-check has no inflight.json yet: it waits with the others, first.)
  for (const x of slots().reverse()) if (!x.entry.claude) waiting.unshift(x.job);
  // Each class site's waiting runs are kept in that site's own folder.
  for (const site of new Set(waiting.map((j) => j.profile).filter((p) => profiles.exists(p))))
    profiles.within(site, () => {
      try {
        // Runs already waiting keep their time and reason (a usage limit still holds); else they go at the next start.
        const old = pending();
        setPending({ until: old ? old.until : new Date().toISOString(), reason: old ? old.reason : 'closed', runs: eachOnce([...(old?.runs || []), ...waiting.filter((j) => j.profile === site).map(runOf)]) });
      } catch (err) {
        console.error('Saving the waiting runs', err);
      }
    });
  for (const x of slots())
    if (x.child) killTree(x.child.pid).then((ok) => ok || x.child.kill()).catch(() => {});
}
let quitting = false;

// ---------- How long a run takes (for the progress bar and "about 4 min left") ----------
// Typical length of a run that used Claude, before Kea has seen one of its own: minutes.
const TYPICAL = { daily: 4, import: 25, sync: 6, study: 10, practice: 2, probe: 1, ownclass: 15 };
const classOf = (arg) => (/^([A-Z]{2,5}\d{3,5})\b/.exec(String(arg || '').trim()) || [])[1] || '';
// Old entries don't say whether Claude ran: a skip (Kea's own check found nothing) is short and says so.
const usedClaude = (e) =>
  e.claude !== undefined ? e.claude : !/no (?:Claude|AI) usage|Dry run|one at a time|already has its reading|already in Kea|^Skipped|isn’t signed in|aren’t set up|No classes to update/i.test(e.summary || '') && new Date(e.end) - new Date(e.start) > 20000;
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);

/** What a run of this task (for this class, when known) usually takes: { ms, turns }. Learned from past runs. */
function estimate(task, arg) {
  if (task === 'practice') return estimatePractice(arg);
  const typical = (TYPICAL[task] || 5) * 60000;
  const took = (e) => new Date(e.end) - new Date(e.claudeStart || e.start);
  // A run far longer than usual (an early all-classes scan, a usage-limit pause) would throw every bar off.
  const past = readJson(activityFile(), []).filter((e) => e.task === task && e.ok && e.end && !e.paused && usedClaude(e) && took(e) < Math.max(6 * typical, 30 * 60000));
  const code = classOf(arg);
  const same = code ? past.filter((e) => classOf(e.arg) === code) : [];
  const pick = same.length ? same : past;
  const ms = median(pick.slice(0, 8).map(took)) || typical;
  const turns = median(pick.filter((e) => e.turns).slice(0, 8).map((e) => e.turns)) || 0;
  return { ms, turns };
}

// A study set's time grows with its size: learned as a fixed part plus time per question, from past sets.
function estimatePractice(arg) {
  const sizes = new Map(require('./study.cjs').list().map((e) => [e.id, e.count]));
  const idOf = (a) => String(a || '').split(/\s+/)[0];
  const n = sizes.get(idOf(arg)) || 50;
  const per = readJson(activityFile(), [])
    .filter((e) => e.task === 'practice' && e.ok && e.end && !e.paused && e.claudeStart && sizes.get(idOf(e.arg)))
    .slice(0, 8)
    .map((e) => (new Date(e.end) - new Date(e.claudeStart) - 40000) / sizes.get(idOf(e.arg)));
  // Before any: about 40 s to read the brief, then about 2.5 s a question (Claude writes each with its answer).
  const each = Math.max(1000, Math.min(15000, median(per) || 2500));
  return { ms: 40000 + n * each, turns: 0 };
}

// Runs split into one per class are a batch: "2 of 4" and one bar across all of them.
const batches = new Map();

/**
 * Queue a run. Resolves when it finishes, with its summary. `cont` continues a stopped run: { session (its Claude
 * conversation), started, tries }.
 */
function run(task, arg = '', why = 'manual', batch = null, cont = {}) {
  // (Kea 0.118, R2 of plans/kea/study-textbook-routing-plan.md: Kea no longer writes readings. A request from an older
  // Kea on another device, or an old schedule, does nothing.)
  if (task === 'study') return Promise.resolve(null);
  if (!TASKS[task]) throw new Error(`Unknown run: ${task}`);
  return new Promise((resolve) => {
    const job = { task, arg, why, resolve, batch, profile: profiles.active(), session: cont.session || null, started: !!cont.started, tries: cont.tries || 0, stopReason: cont.stopReason || null };
    // (Something the student is waiting on goes ahead of scheduled runs.)
    if (cont.front) queue.unshift(job);
    else queue.push(job);
    next();
  });
}

// While a run goes, the computer doesn't fall asleep under it (a laptop that slept at 6 AM left the 10/20 daily check
// waiting five hours on one command). The screen may still turn off; only system sleep waits.
let awake = null;
function stayAwake(on) {
  try {
    const { powerSaveBlocker } = require('electron');
    if (on && (awake === null || !powerSaveBlocker.isStarted(awake))) awake = powerSaveBlocker.start('prevent-app-suspension');
    else if (!on && awake !== null) {
      if (powerSaveBlocker.isStarted(awake)) powerSaveBlocker.stop(awake);
      awake = null;
    }
  } catch {}
}

async function next() {
  if (quitting) return;
  const max = parallelMax();
  const at = queue.findIndex((j) => (PARALLEL.has(j.task) ? side.size < max : !current));
  if (at < 0) {
    if (!slots().length && !queue.length) stayAwake(false);
    return;
  }
  stayAwake(true);
  const [job] = queue.splice(at, 1);
  // A run belongs to the class site it was queued for, and works on that site's folder from start to end, whichever
  // site anything else is busy with. (A site that's gone: nothing to run.)
  if (!profiles.exists(job.profile)) {
    job.resolve(null);
    return next();
  }
  return profiles.within(job.profile, () => begin(job));
}

async function begin(job) {
  // While paused for a usage limit, scheduled runs wait (they'd only hit the same limit): each joins the runs set aside,
  // so it starts with them instead of being dropped. Runs the student starts still go.
  const p = pending();
  if (p && job.why === 'schedule' && new Date(p.until) > new Date()) {
    setAside(job, p);
    return next();
  }
  const t = TASKS[job.task];
  const est = estimate(job.task, job.arg);
  const b = job.batch && batches.get(job.batch);
  // phase: 'check' while Kea looks by itself, 'claude' once Claude is reading. turns: Claude's steps so far.
  const entry = { id: `${Date.now()}`, task: job.task, label: t.label, arg: job.arg, why: job.why, start: new Date().toISOString(), end: null, ok: null, summary: '', steps: [], phase: 'check', claudeStart: null, expectedMs: est.ms, expectedTurns: est.turns, turns: 0, percent: null, claude: false, site: job.profile, batch: b ? { id: job.batch, done: b.done, total: b.total } : null };
  const slot = { entry, child: null, server: null, job };
  if (PARALLEL.has(job.task)) side.add(slot);
  else current = slot;
  // (More can start beside it.)
  setImmediate(next);
  const step = (message, percent) => {
    entry.steps.push({ at: new Date().toISOString(), message });
    if (entry.steps.length > 200) entry.steps.shift();
    if (Number.isFinite(percent)) entry.percent = Math.max(0, Math.min(100, percent));
    emit();
  };
  // (Once per run: a Claude Code that fails to start reports both 'error' and 'close'.)
  let finished = false;
  const finish = (ok, summary) => {
    if (finished || quitting) return;
    finished = true;
    fs.rmSync(inflightOf(slot), { force: true });
    entry.end = new Date().toISOString();
    entry.ok = ok;
    entry.summary = summary;
    if (b) {
      b.done++;
      if (b.done >= b.total) batches.delete(job.batch);
    }
    saveActivity(entry);
    // (Only this run's own: never another run's connection or slot.)
    slot.server?.close();
    if (current === slot) current = null;
    side.delete(slot);
    emit(entry);
    send('scholar:changed');
    job.resolve(entry);
    next();
  };
  try {
    const claude = await workspace.findClaude();
    let uv = await workspace.findUv();
    // (A worker run on the owner's API credits doesn't need the claude command: the Agent SDK brings its own.)
    const api = viaApi();
    // Practice sets and worked steps on Kea's own AI or the person's own API key: plain calls written in the pre-step,
    // no Claude Code at all (direct.cjs). Stop ends the call; nothing is continued later (no conversation to resume).
    // (Kea 0.155: a made class whose every remaining part runs on the person's own AI connections is plain calls too,
    // whatever their usual route: ownClass.cjs runsOnOwnAi.)
    const direct = DIRECT_TASKS.has(job.task) && !inWorker() && (!!require('./direct.cjs').way() || (job.task === 'ownclass' && require('./ownClass.cjs').runsOnOwnAi(job.arg)));
    // Another AI of the person's own (Settings → AI): every run that isn't plain calls goes through Kea's own agent
    // loop on that AI (ownAgent.cjs). Never Claude Code, and never Kea's shared Claude, whatever is installed here:
    // when that AI can't run (Kea Plus, no model chosen, the connection gone), the run says why and stops.
    const ownRun = onOwnAi() && !direct;
    if (onOwnAi()) {
      const why = ownAi().problem();
      if (why) return finish(false, why);
    }
    if (ownRun) {
      const tools = await workspace.ensureTools(step);
      if (!tools.ok) return finish(false, tools.error);
      uv = await workspace.findUv();
      // (No conversation to reopen on this route: a run that stopped continues from what it saved, with `resume`.)
      job.session = null;
    }
    if (direct) {
      // (Kea's study tools, set up the first time they're needed: nobody has to find a setup button first.)
      const tools = await workspace.ensureTools(step);
      if (!tools.ok) return finish(false, tools.error);
      uv = await workspace.findUv();
      job.session = null;
      job.direct = { stopped: false };
      slot.child = { pid: undefined, kill: () => ((job.direct.stopped = true), job.direct.abort?.()) };
    }
    // No Claude on this PC: Kea's shared Claude does a scan or a question batch instead (claudeRoute.cjs).
    if (!claude && !api && !direct && !ownRun) {
      const fb = await sharedInstead(job, 'none');
      if (fb.ok) return finish(true, fb.note);
    }
    if ((!claude && !api && !direct && !ownRun) || !uv) return finish(false, direct || ownRun ? 'Kea’s study tools aren’t set up yet. Try again in a minute.' : 'Class scans aren’t set up yet (Claude Code and uv are needed).');
    const cwd = workspace.prepare();
    // Check folders and run logs older than two weeks go (at most once a day).
    try {
      precheck().prune(cwd);
    } catch (err) {
      console.error('Pruning old checks', err);
    }
    let prompt = t.prompt(job.arg);
    let after = null;
    let extraTools = [];
    // Continuing a stopped conversation: Claude already has its instructions and everything it read.
    if (job.session) {
      after = t.afterResume ? t.afterResume(job) : null;
      try {
        extraTools = t.resumeTools ? t.resumeTools(job) : [];
      } catch (err) {
        console.error('Resume tools', err);
      }
    } else if (t.pre) {
      // A failing pre-check never blocks a run: it falls back to the full run Claude would have done anyway.
      const pre = await t.pre(job, step).catch((err) => {
        step(`Kea's own check didn't work (${String(err?.message || err).slice(0, 120)}), so this is a full check.`);
        return {};
      });
      if (pre.skip) return finish(pre.ok !== false, pre.skip);
      if (pre.split) {
        const id = `${entry.id}-batch`;
        batches.set(id, { done: 0, total: pre.split.length, label: t.label });
        for (const a of pre.split) run(job.task, a, job.why, id);
        return finish(true, pre.summary);
      }
      if (pre.prompt) prompt = pre.prompt;
      after = pre.after || null;
      extraTools = pre.tools || [];
      // (Kea 0.139) The daily check and the weekly update go back to the same deep pages: the addresses Kea learned for
      // these classes, so known pages open directly (the front door is still read first: addressMap.cjs).
      if (['daily', 'sync'].includes(job.task)) prompt += await addressNote(prompt);
    }
    // Kea started quitting during the pre-check: no Claude now (shutdown set this run aside to continue at next start).
    if (quitting) return;
    // Testing Kea's own checks: say what Claude would be asked, without starting it.
    // (A development hook only: never in an installed Kea.)
    if (process.env.KEA_DRY_RUN && !app?.isPackaged) return finish(true, `Dry run, ${ownRun ? 'the AI' : 'Claude'} not started. Prompt: ${prompt}`);
    const hooks = { progress: step, notify: (n) => addNews(n), docText: (file) => docText(uv, cwd, file) };
    // (On another AI the Kea Connector's tools are called in this process, mcp.cjs inProcess: no server, no file.)
    const server = ownRun ? null : await mcp.start(hooks);
    slot.server = server;
    // One connection file per run: a finished run's cleanup must never delete the next run's file.
    const cfg = path.join(cwd, 'data', `kea-mcp-${entry.id}.json`);
    if (server) fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { kea: { type: 'http', url: server.url, headers: { Authorization: `Bearer ${server.token}` } } } }));
    const log = path.join(cwd, 'data', 'logs', `kea-${job.task}-${entry.start.slice(0, 10)}.log`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const out = fs.createWriteStream(log, { flags: 'a' });
    out.write(`\n=== ${entry.start} ${job.task} ${job.arg} (${job.why}) ===\n`);
    // Scans always run on Opus (the user's choice: accuracy over usage), whatever Claude Code's own default is.
    // PDFs are never read directly (every page would go to Claude as a picture): downloads come with a text copy.
    // Nor is the engine's source: its commands are listed in Kea's CLAUDE.md, and reading the code to find them was
    // the biggest waste in early runs.
    // Nor may it touch the database file or the run logs directly: every change goes through the engine, which keeps
    // the item history.
    const how = job.session
      ? ['-p', `Kea stopped this run partway (${{ limit: 'your Claude usage limit', error: 'a server or connection problem', closed: 'Kea closed' }[job.stopReason] || 'it was interrupted'}) and is continuing it now. Carry on exactly where you stopped: everything you saved is still saved, so don't start over or re-read what you already have. Call mcp__kea__kea_progress first if you have it (the connection to Kea is new).`, '--resume', job.session]
      : ['-p', prompt];
    const args = claudeArgs(how, job.task, t, extraTools, cfg);
    // A copy of the database before every run that can change it (the newest 30 are kept), and the run's id for the
    // item history, so every change can be traced to this run and undone from its copy.
    if (['import', 'sync', 'daily'].includes(job.task)) {
      try {
        const dbFile = profiles.paths().db;
        const backups = path.join(path.dirname(dbFile), 'backups');
        fs.mkdirSync(backups, { recursive: true });
        const name = path.join(backups, `${new Date().toISOString().replace(/[:.]/g, '-')}-${job.task}-${entry.id}.db`);
        fs.copyFileSync(dbFile, name);
        // (With its journal files, if SQLite left any, so the copy is complete.)
        for (const x of ['-wal', '-shm', '-journal']) if (fs.existsSync(dbFile + x)) fs.copyFileSync(dbFile + x, name + x);
        const old = fs.readdirSync(backups).filter((f) => f.endsWith('.db')).sort();
        for (const f of old.slice(0, Math.max(0, old.length - 30))) fs.rmSync(path.join(backups, f), { force: true });
      } catch (err) {
        console.error('Backup before run', err);
      }
    }
    entry.phase = 'claude';
    entry.claude = true;
    entry.claudeStart = new Date().toISOString();
    entry.session = job.session || null;
    // On disk while Claude works, so a run cut off by Kea closing is found and continued at the next start.
    const inflight = () => {
      try {
        fs.writeFileSync(inflightOf(slot), JSON.stringify({ task: job.task, arg: job.arg, why: job.why, start: entry.start, session: entry.session, tries: job.tries || 0 }));
      } catch {}
    };
    inflight();
    step(`${job.session ? 'Continuing: ' : ''}${t.label}…`);
    const aiName = ownRun ? ownAi().label() : 'Claude';
    const child = ownRun
      ? require('./ownAgent.cjs').start({
          prompt,
          allowed: allowedTools(job.task, t, extraTools),
          denied: DENY,
          cwd,
          env: runEnv(uv, entry.id, job.task),
          uv,
          model: ownAi().brain(),
          label: aiName,
          usageName: ownAi().usageName(),
          call: mcp.inProcess(hooks),
          keaTools: mcp.TOOLS,
          maxTurns: maxTurns(),
          maxTokens: Math.max(100000, Number(settings().get('scholar.ownAgent.maxTokens', require('./ownAgent.cjs').DEFAULT_TOKENS)) || require('./ownAgent.cjs').DEFAULT_TOKENS),
          contextChars: Math.max(40000, Number(settings().get('scholar.ownAgent.contextChars', require('./ownAgent.cjs').DEFAULT_CONTEXT)) || require('./ownAgent.cjs').DEFAULT_CONTEXT),
        })
      : api
        ? require('./agentRun.cjs').start(args, { cwd, env: runEnv(uv, entry.id, job.task), apiKey: workerBackend.apiKey })
        : spawn(claude, args, { cwd, env: runEnv(uv, entry.id, job.task), windowsHide: true });
    const ranOn = api ? 'api' : 'plan';
    slot.child = child;
    let buf = '';
    let result = null;
    let errText = '';
    let lastText = '';
    const usedTools = [];
    child.stdout.on('data', (d) => {
      out.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          // The conversation's id, as soon as Claude Code gives it: what a stopped run continues in.
          if (ev.session_id && ev.session_id !== entry.session) {
            entry.session = ev.session_id;
            inflight();
          }
          if (ev.type === 'assistant') for (const c of ev.message?.content || []) if (c.type === 'text' && c.text) lastText = String(c.text).slice(-2000);
          // (The tools it called, by name only, for the usage report.)
          if (ev.type === 'assistant') for (const c of ev.message?.content || []) if (c.type === 'tool_use' && c.name && usedTools.length < 500) usedTools.push(String(c.name));
          if (ev.type === 'result') {
            result = ev;
            if (ownRun) {
              // (Another AI of their own: the day's total under its provider and model, and one per-call row under the
              // run's own feature name. Counts only.)
              const u = ev.usage || {};
              ownAi().tally(`scholar.${String(entry.task || 'job')}`, callFeature(entry.task), { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 }, { kind: 'scholar', conv: `run-${entry.id}`, ms: ev.duration_ms, tools: usedTools.splice(0), calls: ev.num_turns || 1, stop: typeof ev.subtype === 'string' ? ev.subtype : null });
            } else if (inWorker()) {
              workerTally.add(ev);
              backendTally[ranOn].add(ev);
              // (One row per model for this run: its feature, tokens, tool calls, how it ended and how long it took.
              // No effort: a run is started without one, so Claude Code's own default applies; see claudeArgs.)
              try {
                const U = require('./usage.cjs');
                const rows = U.callRows(U.usageOf(ev, U.OPUS), { route: ranOn, kind: 'scholar', feature: callFeature(entry.task), conv: `run-${entry.id}`, ms: ev.duration_ms, toolCalls: usedTools.splice(0).length, stop: typeof ev.subtype === 'string' ? ev.subtype : null });
                if (workerCalls.length + rows.length <= 200) workerCalls.push(...rows);
              } catch {}
            } else {
              // (The person's own Claude: counted for the Usage menu, Kea 0.101. The day's total keeps its name,
              // scholar.<task>; the per-call row carries the call's own feature name and its run as the conversation.)
              try {
                require('../usageTally.cjs').recordResult(`scholar.${String(entry.task || 'job')}`, ev, usedTools.splice(0), undefined, { kind: 'scholar', feature: callFeature(entry.task), conv: `run-${entry.id}` });
              } catch {}
            }
            if (ev.num_turns) entry.turns = ev.num_turns;
          } else if (ev.type === 'assistant') {
            entry.turns++;
            // The bar moves with each of Claude's steps (not every one: a run takes dozens).
            if (entry.turns % 3 === 0) emit();
          }
        } catch {}
      }
    });
    child.stderr.on('data', (d) => {
      out.write(d);
      errText = (errText + d).slice(-4000);
    });
    // Whichever of 'error' and 'close' comes first decides how the run ended (a failed start can send both).
    let settled = false;
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      out.end();
      fs.rmSync(cfg, { force: true });
      try {
        after?.(false);
      } catch {}
      finish(false, ownRun ? `Couldn’t start the run on ${aiName}: ${err.message}` : `Couldn’t start Claude Code: ${err.message}`);
    });
    // The run's work went to Kea's shared Claude instead: said in the run's summary and a notification.
    const fellBack = (note) => {
      // (Shown in the run's summary, no pop-up: nothing for the student to do.)
      finish(true, note);
    };
    child.on('close', (code) => {
      if (!out.writableEnded) {
        out.write(`\n=== exit ${code} ===\n`);
        out.end();
      }
      if (server) fs.rmSync(cfg, { force: true });
      // Kea is quitting: the in-flight record stays, and the next start continues this run.
      if (quitting || settled) return;
      settled = true;
      const text = String(result?.result || '');
      const said = `${text}\n${lastText}\n${errText}`;
      // A server or connection problem, read only from real error output (never Claude's own words: "500 points").
      const transient = transientError(result, lastText, errText);
      // (On another AI there's no conversation to reopen: the run continues from what it saved, as when one is lost.)
      const stoppedRun = (tries) => ({ task: job.task, arg: ownRun ? resumeArg(job.arg) : job.arg, label: t.label, session: entry.session, started: true, tries });
      const atTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const failed = !result || result.is_error;
      if (job.stopping) {
        try {
          after?.(false);
        } catch {}
        finish(false, 'Stopped.');
      } else if (child.billing) {
        // On the owner's API credits, and the API said the credit balance is too low: the worker decides what's next
        // (backend.cjs: an auto job runs again on the plan; an API-only one fails).
        try {
          after?.(false);
        } catch {}
        entry.billing = true;
        finish(false, require('./backend.cjs').BILLING_REASON);
      } else if (!ownRun && (LIMIT.test(text) || (failed && LIMIT.test(said)))) {
        // Out of Claude usage: everything saved so far stays; continue once the limit resets.
        const pauseIt = (also = '') => {
          const until = resetTime(LIMIT.test(text) ? text : said);
          entry.paused = until.toISOString();
          pause(until, 'limit', stoppedRun(job.tries || 0));
          // (Shown in Scans, no pop-up: Kea continues by itself.)
          finish(false, `Paused: your Claude usage limit was reached. Everything found so far is saved, and Kea continues where it stopped at ${atTime(until)}.${also ? ` ${also}` : ''}`);
        };
        // A class scan or a question batch: Kea's shared Claude takes it instead, if it can (its limits apply).
        if (FALLBACK_TASKS.includes(job.task)) {
          sharedInstead(job, 'limit').then((fb) => (fb.ok ? fellBack(fb.note) : pauseIt(fb.error)), () => pauseIt());
          return;
        }
        pauseIt();
      } else if (!ownRun && failed && FALLBACK_TASKS.includes(job.task) && fallbackReason(said) === 'signedOut') {
        // Claude Code is signed out: Kea's shared Claude instead, if it can; else how to sign in again.
        try {
          after?.(false);
        } catch {}
        // (Without the shared Claude, say how to fix it: Scans shows the steps to sign in again.)
        const signedOut = (also = '') => {
          if (Notification.isSupported()) new Notification({ title: 'Your Claude is signed out', body: 'Kea couldn’t run a scan. Open Kea → Scans and click “Sign in to Claude again”.' }).show();
          finish(false, `Your Claude is signed out (its sign-in expires about once a month). Sign in again at the top of Scans.${also ? ` ${also}` : ''}`);
        };
        sharedInstead(job, 'signedOut').then((fb) => (fb.ok ? fellBack(fb.note) : signedOut(fb.error)), () => signedOut());
      } else if (job.session && failed && /no conversation found|session.{0,40}not found|could not (?:find|resume)/i.test(said)) {
        // The stopped conversation couldn't be reopened (Claude Code cleared it): continue from what's saved instead.
        queue.unshift({ ...job, session: null, resolve: () => {}, started: true, arg: resumeArg(job.arg) });
        finish(false, 'Couldn’t reopen the stopped conversation, so this run continues from what was saved.');
      } else if (failed && (ownRun ? ownTransient(errText) : transient || (!result && code !== 0 && code !== null)) && (job.tries || 0) < RETRIES) {
        // A server or connection problem (or Claude Code itself crashing): try again later, in the same conversation.
        const tries = (job.tries || 0) + 1;
        const until = new Date(Date.now() + RETRY_MINUTES[tries - 1] * 60000);
        entry.paused = until.toISOString();
        pause(until, 'error', stoppedRun(tries));
        finish(false, `Paused: ${aiName} couldn’t be reached (${(transient || 'the connection dropped').trim()}). Everything found so far is saved, and Kea continues where it stopped at ${atTime(until)} (try ${tries} of ${RETRIES}).`);
      } else if (result && !result.is_error) {
        try {
          after?.(true);
        } catch {}
        // Every import and weekly update ends with Kea's own coverage check (not left to Claude remembering).
        // (Kea 0.117, from the AI audit: a newly imported class gets its graded work from the site's own records at
        // once, by code, before the check below looks for gaps.)
        const fresh = job.task === 'import' && job.arg.trim() && !/\bresume\b/.test(job.arg) ? job.arg.trim().split(/\s+/)[0].toUpperCase() : null;
        if (job.task === 'import' || job.task === 'sync' || job.task === 'daily')
          (fresh ? precheck().siteFill(fresh).catch((err) => console.error('Site fill', err)) : Promise.resolve())
            .then(() => coverageCheck(job.task === 'daily' ? '' : job.arg))
            .catch((err) => console.error('Coverage', err));
        // A class's first scan is held to its syllabus straight away.
        if (job.task === 'import' && job.arg.trim() && !/\bresume\b/.test(job.arg)) run('curriculum', job.arg.trim().split(/\s+/)[0], job.why);
        finish(true, text.trim().slice(0, 4000) || 'Done.');
      } else {
        try {
          after?.(false);
        } catch {}
        finish(false, result?.result ? String(result.result).slice(0, 2000) : code === null ? 'Stopped.' : `The scan ended early (code ${code}). Details are in the scan log.`);
      }
    });
  } catch (err) {
    finish(false, String(err?.message || err));
  }
}

/**
 * Whether a run on another AI stopped on a problem that passes by itself (the provider busy or rate-limiting, the
 * connection dropping): read only from the provider's error, never from anything the model wrote.
 */
const ownTransient = (errText) => /overloaded|busy|\b(?:429|500|502|503|504|529)\b|internal server error|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|fetch failed|connection error|network error|couldn’t reach|timed out|too many requests|rate.?limit/i.test(String(errText || ''));

/** Claude Code's command line for a run (isolated, its own tools only, no prompts). */
function claudeArgs(how, task, t, extraTools, cfg) {
  // A worker run (the owner's Claude, for someone else) runs only on the locked model for shared jobs, whatever this
  // task or anyone's settings would pick: Opus (usage.cjs). Never Fable or another model.
  const model = inWorker() ? require('./usage.cjs').lockedFor('initial_scan').model : t.model ? t.model() : 'opus';
  // (No --effort: Claude Code's own default for the model applies. `claude --help` lists the levels (low, medium, high,
  // xhigh, max) but not the default, so none is pinned here: pinning a guess would change how scans run.)
  return [...how, '--model', model, '--output-format', 'stream-json', '--verbose', '--mcp-config', cfg, '--strict-mcp-config', ...isolationArgs(), '--permission-mode', 'dontAsk', '--allowedTools', ...allowedTools(task, t, extraTools), '--disallowedTools', ...DENY];
}
/**
 * A run's environment: the engine's minimal one (no tokens, keys or Kea's own variables, and uv tied to the workspace's
 * project) and the run's id and task. In a run, uv also reads no settings files and no .env at all: nothing in a folder
 * Claude can write changes what `uv run academic-sync` starts.
 */
const runEnv = (uv, id, task) => ({ ...workspace.engineEnv(uv), UV_NO_CONFIG: '1', UV_NO_ENV_FILE: '1', KEA_RUN_ID: String(id), KEA_TASK: task });

/**
 * Stop the run (the student's choice, or a shared-Claude job's time limit: it isn't continued later) and clear the
 * queue. Claude Code ends with everything it started (Bash, uv, Python). Resolves once each has been told to end.
 */
function stop() {
  for (const j of queue.splice(0)) j.resolve(null);
  const ending = [];
  for (const x of slots())
    if (x.child) {
      x.job.stopping = true;
      const child = x.child;
      ending.push(killTree(child.pid).then((ok) => ok || child.kill()));
    }
  return Promise.all(ending);
}

// Waiting runs carry their own estimate, so the time left covers the whole queue.
const status = () => ({ running: slots().length ? { ...slots()[0].entry, running: true, others: slots().length - 1 } : null, parallel: [...side].map((x) => ({ ...x.entry, running: true })), queued: queue.map((j) => ({ task: j.task, arg: j.arg, label: TASKS[j.task].label, site: j.profile, expectedMs: profiles.within(j.profile, () => estimate(j.task, j.arg)).ms })) });
const activity = () => readJson(activityFile(), []);
const news = () => readJson(newsFile(), []);
function markNewsRead(ids) {
  const list = readJson(newsFile(), []);
  for (const n of list) if (!ids || ids.includes(n.id)) n.read = true;
  fs.writeFileSync(newsFile(), JSON.stringify(list, null, 1));
  return true;
}

/** Delete what scans reported, by id or by the Inbox's content key (deletions made on the phone). */
function deleteNews(ids = [], keys = []) {
  const { inboxKey } = require('./precheck.cjs');
  const idSet = new Set(ids);
  const keySet = new Set(keys);
  const list = readJson(newsFile(), []);
  const gone = list.filter((n) => idSet.has(n.id) || keySet.has(inboxKey({ course: n.course || '', title: n.title, body: n.body })));
  fs.writeFileSync(newsFile(), JSON.stringify(list.filter((n) => !gone.includes(n)), null, 1));
  return gone.map((n) => inboxKey({ course: n.course || '', title: n.title, body: n.body }));
}

module.exports = { workerCalls: () => workerCalls.slice(), callFeature, workerUsage: () => workerTally.get(), workerUsageByBackend: () => ({ api: backendTally.api.get(), plan: backendTally.plan.get() }), useBackend, run, stop, status, activity, news, markNewsRead, deleteNews, pending, resume, resumeLast, resetTime, adoptStopped, shutdown, curriculumCheck, guideSetsNow, TASKS, _test: { sharedInstead, FALLBACK_TASKS, claudeArgs, runEnv, allowedTools, COMMANDS, DENY, depthRows, transientError, eachOnce, queue: () => queue, current: () => current, side: () => side } };
