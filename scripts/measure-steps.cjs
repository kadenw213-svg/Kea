// How many tool calls an everyday edit takes, and what the tools cost in tokens: one launch of the built app in a
// throwaway profile that replays a fixed list of tool choices for each task through the real registry and gate
// (window.api.tools.call), then reads what the gate counted (window.api.tools.stats). No AI is called: the choices
// are scripted, so the numbers are what the tools REQUIRE at the least, not what a model does on a given day.
//
//   npx vite build
//   node scripts/measure-steps.cjs --name after
//   node scripts/measure-steps.cjs --name before --app <another checkout of Kea, built>   (e.g. a worktree at 0.198)
//   node scripts/measure-steps.cjs --report before after        (prints the two side by side)
//
// The tasks: fill a 10 × 5 range, format a table (bold filled header, number formats, borders), add a column of
// formulas, rewrite one paragraph, restyle every heading, replace a word through a document. Each starts by reading
// the file (read_document), as the AI does. For a build with the batch tools (set_range, apply_edits by paragraph)
// the script is one edit call; for an older build it is replayed two ways: "one by one" (a tool call per edit, as
// its tool descriptions led to) and "batched" (the same edits wrapped in that build's generic apply_edits).
//
// What it writes: %LOCALAPPDATA%\KeaBuild\stage2-measure\<name>\measure.json and measure.md, electron.log.
// Tokens are estimated as characters / 4. "Definitions" is what an engine with tool search keeps loaded for the
// file's chat (the pinned tools), and every tool the chat could load ("all").
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { keaBuild, REPO } = require('./harnessOut.cjs');

const args = process.argv.slice(2);
const opt = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const safe = (s) => String(s).replace(/[^\w.-]+/g, '-');
const tok = (chars) => Math.round(chars / 4);

if (args.includes('--report')) {
  const [a, b] = args.slice(args.indexOf('--report') + 1).map(safe);
  const read = (n) => JSON.parse(fs.readFileSync(path.join(keaBuild('stage2-measure', n), 'measure.json'), 'utf8'));
  const text = report(read(a), read(b));
  fs.writeFileSync(path.join(keaBuild('stage2-measure'), `${a}-vs-${b}.md`), text);
  console.log(text);
  process.exit(0);
}

const name = safe(opt('name', 'measure'));
const app = opt('app') ? path.resolve(opt('app')) : REPO;
const out = keaBuild('stage2-measure', name);
const work = keaBuild('stage2-measure', '_work', name);
const dist = path.join(app, 'dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error(`No build at ${dist}. Run "npx vite build" there first.`);
  process.exit(1);
}
const electron = path.join(REPO, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

// ---------- A clean place to run, and the files the tasks work on ----------
fs.rmSync(work, { recursive: true, force: true });
fs.rmSync(out, { recursive: true, force: true });
const profile = path.join(work, 'profile');
const home = path.join(work, 'home');
const spaces = path.join(work, 'spaces');
const filesDir = path.join(work, 'files');
for (const d of [out, profile, path.join(home, 'Documents'), spaces, filesDir]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false, 'scholar.enabled': false, 'onboarding.done': true }));
const file = (n, text) => {
  const p = path.join(filesDir, n);
  fs.writeFileSync(p, text);
  return p;
};
const ITEMS = ['Pens', 'Paper', 'Ink', 'Tape', 'Staples', 'Folders', 'Markers', 'Glue', 'Clips', 'Labels', 'Binders', 'Erasers'];
const REGIONS = ['West', 'East', 'North', 'South'];
const tableRows = ITEMS.map((it, i) => [it, REGIONS[i % 4], 12 + ((i * 7) % 40), (1.25 + i * 1.5).toFixed(2)]);
const table = file('Sales.csv', ['Item,Region,Units,Price', ...tableRows.map((r) => r.join(','))].join('\n') + '\n');
const HEADS = ['Where rivers start', 'How water wears rock', 'Floods and sediment', 'Meanders', 'Deltas', 'People and rivers'];
const para = (h, i) => `The river in section ${i + 1} is studied here: ${h.toLowerCase()} shapes how the river moves, and every river shows it in its own way.`;
const essay = file('Rivers.md', `# Rivers\n\nA river is water finding the sea. This essay follows one river from its source to its mouth.\n\n${HEADS.map((h, i) => `## ${h}\n\n${para(h, i)}\n\n${para(h, i).replace('studied here', 'worth a second look')}`).join('\n\n')}\n`);

// ---------- The scripted tool choices ----------
const fill = Array.from({ length: 10 }, (_, r) => [`Student ${r + 1}`, 60 + ((r * 7) % 35), 55 + ((r * 11) % 40), 70 + ((r * 5) % 28), `Section ${1 + (r % 3)}`]);
const last = tableRows.length + 1;
const NEW_PARA = 'A river begins as rain and snowmelt, gathers in small streams, and by the time it reaches the sea it has carried a mountain’s worth of rock with it. This essay follows that journey.';
const OLD_PARA = 'A river is water finding the sea. This essay follows one river from its source to its mouth.';
const headingLook = { font: 'Georgia', size: 16, color: '#1f3864', bold: true };
const riverParas = HEADS.flatMap((h, i) => [para(h, i), para(h, i).replace('studied here', 'worth a second look')]);
const wrap = (steps) => [{ tool: 'apply_edits', input: { edits: steps.map((s) => ({ tool: s.tool, input: s.input })) } }];

const oldFormat = [
  { tool: 'format_range', input: { range: 'A1:D1', bold: true, bg: '#1f3864', color: '#ffffff' } },
  { tool: 'format_range', input: { range: `C2:C${last}`, format: 'number', decimals: 0 } },
  { tool: 'format_range', input: { range: `D2:D${last}`, format: 'currency', decimals: 2 } },
  { tool: 'format_range', input: { range: `A1:D${last}`, borders: 'all' } }
];
const oldHeadings = HEADS.map((h) => ({ tool: 'format_text', input: { quote: h, ...headingLook } }));
// (0.198's replace_text changes one quoted passage: the two mentions in a paragraph are one passage each.)
const oldReplace = riverParas.flatMap((p) => {
  const a = p.slice(0, p.indexOf(':') + 1);
  const b = p.slice(p.indexOf(' shapes how'));
  return [
    { tool: 'replace_text', input: { quote: a, replacement: a.replace(/river/g, 'stream') } },
    { tool: 'replace_text', input: { quote: b, replacement: b.replace(/river/g, 'stream') } }
  ];
});
const tasks = [
  {
    id: 'fill-range',
    title: 'Fill a 10 × 5 range',
    open: { kind: 'sheet', name: 'Grades' },
    now: [{ tool: 'apply_edits', input: { edits: [{ op: 'set', range: 'A1', values: fill }] } }],
    old: { 'one by one': [{ tool: 'set_cells', input: { start: 'A1', rows: fill.map((r) => r.map(String)) } }] }
  },
  {
    id: 'format-table',
    title: 'Format a table (header, number formats, borders)',
    open: { kind: 'sheet', path: table },
    now: [
      {
        tool: 'apply_edits',
        input: {
          edits: [
            { op: 'format', range: 'A1:D1', bold: true, bg: '#1f3864', color: '#ffffff' },
            { op: 'format', range: `C2:C${last}`, format: 'number', decimals: 0 },
            { op: 'format', range: `D2:D${last}`, format: 'currency', decimals: 2 },
            { op: 'format', range: `A1:D${last}`, borders: 'all' }
          ]
        }
      }
    ],
    old: { 'one by one': oldFormat, batched: wrap(oldFormat) }
  },
  {
    id: 'formula-column',
    title: 'Add a column of formulas',
    open: { kind: 'sheet', path: table },
    now: [{ tool: 'apply_edits', input: { edits: [{ op: 'set', range: 'E1', values: [['Total']] }, { op: 'set', range: `E2:E${last}`, formula: '=C2*D2' }] } }],
    old: { 'one by one': [{ tool: 'set_cells', input: { start: 'E1', rows: [['Total'], ...tableRows.map((_, i) => [`=C${i + 2}*D${i + 2}`])] } }] }
  },
  {
    id: 'rewrite-paragraph',
    title: 'Rewrite one paragraph',
    open: { kind: 'doc', path: essay },
    now: [{ tool: 'apply_edits', input: { edits: [{ op: 'rewrite', para: 2, text: NEW_PARA }] } }],
    old: { 'one by one': [{ tool: 'replace_text', input: { quote: OLD_PARA, replacement: NEW_PARA } }] }
  },
  {
    id: 'restyle-headings',
    title: 'Give every heading the same style',
    open: { kind: 'doc', path: essay },
    now: [{ tool: 'apply_edits', input: { edits: [{ op: 'style', all: 'heading2', ...headingLook }] } }],
    old: { 'one by one': oldHeadings, batched: wrap(oldHeadings) }
  },
  {
    id: 'find-replace',
    title: 'Replace a word through a document',
    open: { kind: 'doc', path: essay },
    now: [{ tool: 'apply_edits', input: { edits: [{ op: 'replace', find: 'river', with: 'stream' }] } }],
    old: { 'one by one': oldReplace, batched: wrap(oldReplace) }
  },
  {
    // (Only for a build with the batch tools: before them an element's id had to be read from the slide first, so
    // there is no fixed list of calls to replay.)
    id: 'build-slides',
    title: 'Add two slides, a caption, and restyle every title',
    open: { kind: 'slides', name: 'Rivers' },
    now: [
      {
        tool: 'apply_edits',
        input: {
          edits: [
            { op: 'set_slide', slide: 1, title: 'Rivers', body: ['From source to sea'] },
            { op: 'add_slide', layout: 'content', title: 'How a river starts', body: ['Rain and snowmelt', 'Small streams join'] },
            { op: 'add_slide', layout: 'content', title: 'Where a river ends', body: ['Deltas', 'Estuaries'] },
            { op: 'add_text_box', slide: 3, x: 60, y: 440, w: 400, h: 40, text: 'Photo: the river delta', size: 14, as: 'caption' },
            { op: 'update_element', slide: 3, id: 'caption', color: '#5f6368', italic: true },
            { op: 'style', role: 'title', font: 'Georgia', color: '#1f3864' },
            { op: 'replace', find: 'river', with: 'stream' }
          ]
        }
      }
    ],
    old: {}
  }
];

// ---------- Run ----------
const evalFile = path.join(work, 'eval.js');
fs.writeFileSync(evalFile, `window.__measureCfg = ${JSON.stringify({ tasks })};\n${fs.readFileSync(path.join(__dirname, 'measure', 'eval.js'), 'utf8')}`);
const env = { ...process.env };
for (const k of Object.keys(env)) if (/^(ANTHROPIC|OPENAI|GEMINI|GOOGLE_API|CLAUDE|CODEX)_/i.test(k) || /^KEA_/i.test(k) || k === 'VITE_DEV_SERVER_URL') delete env[k];
const fake = (...extra) => JSON.stringify([process.execPath, path.join(REPO, 'test', 'sessions', 'fakeCli.cjs'), ...extra]);
Object.assign(env, {
  KEA_USERDATA: profile,
  KEA_SPACES_HOME: spaces,
  KEA_DIST: dist,
  KEA_EVAL: evalFile,
  KEA_CAPTURE: path.join(out, 'end.png'),
  KEA_CAPTURE_SIZE: '1400x900',
  KEA_CAPTURE_DELAY: '3000',
  KEA_HUB_URL: 'http://127.0.0.1:9',
  KEA_SESSIONS_CLAUDE: fake(),
  KEA_SESSIONS_CODEX: fake('--as-codex'),
  FAKE_SIGNED_OUT: '1',
  USERPROFILE: home,
  HOME: home
});
const log = fs.createWriteStream(path.join(out, 'electron.log'));
console.log(`Measuring ${app}\n  results: ${out}`);
let got = '';
const child = spawn(electron, ['.'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
child.stdout.on('data', (d) => (log.write(d), (got += d)));
child.stderr.on('data', (d) => log.write(d));
const timer = setTimeout(() => child.kill(), 6 * 60_000);
child.on('exit', () => {
  clearTimeout(timer);
  log.end();
  const line = got.split(/\r?\n/).find((l) => l.startsWith('[eval] '));
  const err = got.split(/\r?\n/).find((l) => l.startsWith('[eval error]'));
  if (!line) {
    console.error(`The app gave no result${err ? `: ${err}` : ''} (see ${path.join(out, 'electron.log')}).`);
    process.exit(1);
  }
  const res = JSON.parse(line.slice(7));
  const rec = { name, app, at: new Date().toISOString(), build: res.build, version: require(path.join(app, 'package.json')).version, definitions: res.definitions, runs: res.runs };
  fs.writeFileSync(path.join(out, 'measure.json'), JSON.stringify(rec, null, 2));
  const text = table1(rec);
  fs.writeFileSync(path.join(out, 'measure.md'), text);
  console.log(text);
  const failed = res.runs.filter((r) => r.failed || r.error);
  if (failed.length) {
    console.error(`\nNot clean:\n${failed.map((r) => `  ${r.task} (${r.variant}): ${r.error || `${r.failed} failed: ${r.firstFailure}`}`).join('\n')}`);
    process.exit(1);
  }
});

// ---------- Reports ----------
function defsLine(d) {
  return Object.entries(d || {})
    .map(([kind, x]) => `${kind}: ${x.pinned} tools kept loaded (about ${tok(x.pinnedChars)} tokens), ${x.all} in all (about ${tok(x.allChars)})`)
    .join('; ');
}
function table1(rec) {
  const rows = rec.runs.map((r) => `| ${r.title} | ${r.variant} | ${r.calls + r.searches} | ${r.edits} | ${r.searches ? `1 (${r.loads.join(', ')}: about ${tok(r.loadChars)} tokens)` : 0} | ${tok(r.inBytes)} | ${tok(r.outBytes)} |`);
  return `Kea ${rec.version} (${rec.build} tools), ${rec.at}\n\nTool definitions: ${defsLine(rec.definitions)}.\n\n| Task | How | Steps | of them edits | Tool searches first | Tokens sent in calls | Tokens of results |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nScripted tool choices replayed through the registry and gate; no AI. Steps = one read_document + the edit calls + a tool search when an edit tool isn’t kept loaded. Tokens are characters / 4.\n`;
}
function report(a, b) {
  const ids = [...new Set([...a.runs, ...b.runs].map((r) => r.task))];
  const cell = (rs) => rs.map((r) => `${r.calls + r.searches} steps (1 read${r.searches ? ' + 1 tool search' : ''} + ${r.edits} ${r.edits === 1 ? 'edit' : 'edits'}), ${tok(r.inBytes)} in / ${tok(r.outBytes)} out${rs.length > 1 ? ` [${r.variant}]` : ''}`).join('<br>') || 'n/a';
  const rows = ids.map((id) => {
    const ra = a.runs.filter((r) => r.task === id);
    const rb = b.runs.filter((r) => r.task === id);
    return `| ${(ra[0] || rb[0]).title} | ${cell(ra)} | ${cell(rb)} |`;
  });
  return `| Task | ${a.name}: Kea ${a.version} | ${b.name}: Kea ${b.version} |\n|---|---|---|\n${rows.join('\n')}\n\nTool definitions, ${a.name}: ${defsLine(a.definitions)}.\nTool definitions, ${b.name}: ${defsLine(b.definitions)}.\n\nEvery task starts with one read_document call (counted). A tool search is one more step, needed when the edit tool isn’t among the tools kept loaded. Scripted tool choices replayed through the registry and gate; no AI was called, so these are the calls the tools need at the least. Tokens are characters / 4.\n`;
}
