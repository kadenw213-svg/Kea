// Plan-route probe (2026-12-10): what a pipeline step's hidden AI request costs on the person's own Claude plan, as Kea
// sends it. The real app code runs (assistant.ts ask/askPlan, nodes/web.ts, nodes/studio.ts, nodes/compare.ts); only
// the main process is replaced: aiEngine.run (planSend here) runs Claude Code (claude -p, the owner's plan, never an API key) with
// the arguments electron/core/engine/claudeCodeEngine.cjs planArgs builds (connectors off), and the step's own tools reach it over MCP
// (research/bridgeMcp.cjs). The Web agent reads a stand-in shop (no network); Search the web uses Claude Code's real
// WebSearch; the judge looks at three made-up 1600×900 ads (sharp).
//   node scripts/ai-eval/planRoute.mjs <search|agent|judge|all> [--label before] [--n 5] [--dry]
//   --dry: no AI at all; prints what each path would send (system prompt size, tools, web, pictures).
// Every call is one JSON line in %LOCALAPPDATA%\KeaBuild\plan-route\usage.jsonl: the tag, input, cache read, cache
// write, output, turns, tool calls, system prompt characters, pictures and time. Stops at the plan's usage limit.
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const WHAT = process.argv[2] || 'all';
const LABEL = arg('label', 'x');
const N = Number(arg('n', 5));
const DRY = process.argv.includes('--dry');
const OUT = outPath(arg('out', path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'plan-route')), '--out');
fs.mkdirSync(OUT, { recursive: true });
const USAGE = path.join(OUT, 'usage.jsonl');

// ---------- Claude Code on the owner's plan ----------
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const tries = [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found. Set CLAUDE_BIN.');
}
const planEnv = () => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false', ENABLE_TOOL_SEARCH: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
};

// The step's tools, for bridgeMcp.cjs: /list and /call by session.
const sessions = new Map();
let bridgePort = 0;
await new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', async () => {
      const send = (o) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
      const m = JSON.parse(s || '{}');
      const ses = sessions.get(m.session);
      if (!ses) return send({ tools: [], text: 'No such session.', error: true });
      if (req.url === '/list') return send({ tools: ses.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
      const t = ses.tools.find((x) => x.name === m.name);
      ses.calls.push(m.name);
      try {
        if (!t) throw new Error(`No tool named ${m.name}.`);
        const text = String((await t.run(m.input || {})) ?? 'Done.');
        ses.chars += text.length;
        send({ text });
      } catch (e) {
        send({ text: String(e?.message || e), error: true });
      }
    });
  });
  server.listen(0, '127.0.0.1', () => resolve((bridgePort = server.address().port)));
  server.unref();
});

let paused = '';
const listeners = new Set();
let tag = '';
const shapes = [];
/** What electron/core/engine/claudeCodeEngine.cjs does for one message, with Claude Code on the owner's plan. */
async function planSend(id, req) {
  const tools = M.toolsFor(M.editorRegistry.get(req.tabId)?.ai, req.tabId);
  const images = (req.content || []).filter((b) => b.type === 'image').length;
  const textChars = (req.content || []).reduce((n, b) => n + (b.type === 'text' ? String(b.text || '').length : 0), 0);
  const shape = { tag, systemChars: String(req.system || '').length, web: req.web ?? null, connectors: req.connectors ?? null, tools: tools.map((t) => t.name), images, textChars, imageBytes: (req.content || []).filter((b) => b.type === 'image').reduce((n, b) => n + String(b.source?.data || '').length, 0) };
  shapes.push(shape);
  if (DRY) {
    console.log('DRY', JSON.stringify(shape));
    const ev = { type: 'result', usage: { input_tokens: 0, output_tokens: 0 }, num_turns: 1 };
    for (const f of listeners) f({ id, ev: { type: 'assistant', message: { id: `m${id}`, content: [{ type: 'text', text: DRY_ANSWER(req) }], usage: { input_tokens: 0, output_tokens: 0 } } } });
    for (const f of listeners) f({ id, ev });
    return { session: 's', usage: ev.usage, turns: 1 };
  }
  if (paused) return { error: `Paused: ${paused}` };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-planroute-'));
  const sid = `s${Math.random().toString(36).slice(2, 10)}`;
  const ses = { tools, calls: [], chars: 0 };
  sessions.set(sid, ses);
  const mcp = JSON.stringify({ mcpServers: { kea: { type: 'stdio', command: process.execPath, args: [path.join(here, 'research', 'bridgeMcp.cjs'), String(bridgePort), sid] } } });
  // (As planArgs builds them, connectors off.)
  const web = req.web === 'search' ? 'WebSearch' : req.web ? 'WebSearch,WebFetch' : '';
  const allowed = req.web === 'search' ? 'mcp__kea,WebSearch' : req.web ? 'mcp__kea,WebSearch,WebFetch' : 'mcp__kea';
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--mcp-config', mcp, '--strict-mcp-config', '--tools', web, '--allowedTools', allowed, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence', '--system-prompt', String(req.system || '')];
  if (req.model) args.push('--model', String(req.model));
  if (req.effort) args.push('--effort', String(req.effort));
  const t0 = Date.now();
  try {
    let result = null;
    let err = '';
    await new Promise((resolve) => {
      const child = spawn(findClaude(), args, { cwd: dir, env: planEnv(), windowsHide: true });
      let buf = '';
      const timer = setTimeout(() => child.kill(), 15 * 60_000);
      const line = (l) => {
        if (!l.trim().startsWith('{')) return;
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          return;
        }
        if (ev.type === 'result') result = ev;
        for (const f of listeners) f({ id, ev });
      };
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          line(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      });
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => (err += e.message));
      child.on('close', () => (clearTimeout(timer), line(buf), resolve()));
      child.stdin.on('error', () => {});
      child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: req.content } })}\n`);
    });
    const all = `${err}\n${result?.result || ''}`;
    if ((!result || result.is_error) && /usage limit|limit reached|hit your limit|resets at/i.test(all)) {
      paused = all.slice(0, 300);
      return { error: `Paused: ${paused}` };
    }
    const u = result?.usage || {};
    const rec = { at: new Date().toISOString(), label: LABEL, ...shape, model: req.model, input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0, turns: result?.num_turns || 0, toolCalls: ses.calls.length, toolNames: ses.calls, toolChars: ses.chars, ms: Date.now() - t0, cost: result?.total_cost_usd || 0, error: result?.is_error ? String(result.result || result.subtype).slice(0, 200) : result ? '' : `no result: ${err.slice(0, 200)}` };
    fs.appendFileSync(USAGE, `${JSON.stringify(rec)}\n`);
    console.log(`  ${tag}: in ${rec.input} · cache read ${rec.cacheRead} · cache write ${rec.cacheWrite} · out ${rec.output} · ${rec.turns} turns · ${rec.toolCalls} tool calls · system ${rec.systemChars} chars · ${rec.images} pictures · ${(rec.ms / 1000).toFixed(1)} s${rec.error ? ` · ERROR ${rec.error}` : ''}`);
    if (!result) return { error: `Claude Code gave no result: ${err.slice(0, 300)}` };
    if (result.is_error) return { session: result.session_id, error: String(result.result || result.subtype) };
    return { session: result.session_id, usage: result.usage, turns: result.num_turns };
  } finally {
    sessions.delete(sid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const DRY_ANSWER = (req) => {
  const t = JSON.stringify(req.content || '');
  if (/Search the web for/.test(t)) return '```json\n[{"title":"x","url":"https://example.com/","snippet":"x","published":""}]\n```';
  if (/"scores"/.test(t)) return '{"scores": {"A": {"by": [7], "reason": "x"}, "B": {"by": [6], "reason": "x"}, "C": {"by": [5], "reason": "x"}}, "winner": "A"}';
  return 'Done.';
};

// ---------- The stand-in shop for the Web agent ----------
const SHOP = 'https://shop.example';
const tents = [
  ['Ridgeline 2', 189, 'A two-person backpacking tent, 1.6 kg, two doors and vestibules.'],
  ['Summit Dome 4', 329, 'A four-person dome for family camping, 5.2 kg, full rain fly.'],
  ['Trailhead Solo', 149, 'A one-person trekking-pole tent, 0.9 kg.'],
  ['Basecamp 6', 449, 'A six-person cabin tent with a divider and an awning.']
];
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const filler = (n) => Array.from({ length: n }, (_, i) => `Our team tests every tent in wind and rain before it goes on sale (note ${i + 1}). Free returns within 30 days.`).join(' ');
const PAGES = {
  [`${SHOP}/tents`]: { title: 'Tents | Shop Example', text: `# Tents\n\n${tents.map(([n, p]) => `- [${n}](${SHOP}/tents/${slug(n)}) from $${p}`).join('\n')}\n\n${filler(20)}`, links: tents.map(([n]) => ({ text: n, url: `${SHOP}/tents/${slug(n)}`, allowed: true })).concat([{ text: 'Sleeping bags', url: `${SHOP}/bags`, allowed: true }]) },
  ...Object.fromEntries(tents.map(([n, p, d]) => [`${SHOP}/tents/${slug(n)}`, { title: `${n} | Shop Example`, text: `# ${n}\n\nPrice: $${p}.00\n\n${d}\n\n${filler(30)}`, links: [{ text: 'All tents', url: `${SHOP}/tents`, allowed: true }] }]))
};
async function pipelinesWeb(op, a = {}) {
  if (op === 'agent-start') return { id: 'a1', problems: [] };
  if (op === 'agent-open') {
    const url = String(a.url || '').replace(/\/$/, '');
    const p = PAGES[url];
    if (!p) return { error: `${url}: 404 Not Found` };
    return { url, title: p.title, text: p.text, links: p.links };
  }
  if (op === 'agent-click') return { error: 'Clicking isn’t available in this probe: open the address instead.' };
  if (op === 'agent-end') return { log: [], refused: [], captcha: [] };
  if (op === 'kea-web-search') return false;
  return {};
}

// ---------- Pictures for the judge ----------
const sharp = require('sharp');
const PIC_DIR = path.join(OUT, 'pictures');
fs.mkdirSync(PIC_DIR, { recursive: true });
const ads = [
  ['A', '#1f6f50', 'Ridgeline 2', 'Two doors. 1.6 kg. $189.', '#f5f1e6'],
  ['B', '#222222', 'RIDGELINE 2!!!', 'BUY NOW BEST TENT EVER', '#ff3355'],
  ['C', '#e9e4d8', 'Ridgeline 2', 'Light enough for any trail', '#333333']
];
const picPaths = [];
for (const [l, bg, head, sub, fg] of ads) {
  const p = path.join(PIC_DIR, `ad-${l}.png`);
  if (!fs.existsSync(p)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="${bg}"/><polygon points="500,700 800,250 1100,700" fill="${fg}" opacity="0.85"/><text x="80" y="140" font-size="96" font-family="Arial" font-weight="bold" fill="${fg}">${head}</text><text x="80" y="820" font-size="56" font-family="Arial" fill="${fg}">${sub}</text></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(p);
  }
  picPaths.push(p);
}

// ---------- The app code ----------
const { bundleWith } = await import(pathToFileURL(path.join(root, 'packs/pipelines/test/stubBundle.mjs')).href);
// (The window calls api.aiEngine (electron/core/engine): the spec becomes the request planSend takes, and what Claude
// Code prints goes through the real translation into the engine's events: test/engineStandIn.mjs.)
const { engineStandIn } = await import(pathToFileURL(path.join(root, 'test/engineStandIn.mjs')).href);
const aiEngine = engineStandIn(async (id, spec, print) => {
  const mine = (m) => void (m.id === id && print(m.ev));
  listeners.add(mine);
  try {
    return await planSend(id, { ...spec, tabId: spec.chat, session: spec.resume, connectors: spec.tools === 'all' || spec.tools === undefined ? undefined : false });
  } finally {
    listeners.delete(mine);
  }
});
globalThis.window = globalThis;
globalThis.__probeApi = {
  aiEngine,
  assistant: {
    send: async () => ({ error: 'probe: only the plan route' }),
    stop: async () => true
  },
  usage: { add: async () => {} },
  readFile: async (p) => ({ data: new Uint8Array(fs.readFileSync(p)) }),
  pipelinesWeb
};
const M = await bundleWith(
  [
    "export * from './pure';",
    "import './nodes/web'; import './nodes/studio'; import './nodes/compare';",
    "export { judgeRequest, judgeFnOf } from './nodes/compare';",
    "export { editorRegistry } from '../../../src/store';",
    "export { toolsFor } from '../../../src/lib/editorTools';",
    "export { useSettings } from '../../../src/core/settings';",
    "export * as director from './nodes/director';"
  ].join('\n'),
  {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__probeApi ? globalThis.__probeApi[k] : async () => { throw new Error("probe: api." + String(k) + " isn’t here"); }) });',
    'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};',
    'src/lib/brainRoute': 'export const stepBrain = async (m) => ({ via: "plan", model: !m || m === "default" ? "claude-sonnet-5-5" : m, claude: true, label: "Your Claude plan" });'
  }
);
// (Frames, as the app's directorAsk.ts makes them, with sharp instead of a canvas.)
M.director.setFrameTools?.({
  async still(p, maxSide) {
    const b = await sharp(p).resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
    return { data: b.data.toString('base64'), mime: 'image/jpeg', width: b.info.width, height: b.info.height };
  },
  async grab() {
    throw new Error('probe: no video');
  },
  async sheet() {
    throw new Error('probe: no sheets');
  },
  async lastFrame() {
    throw new Error('probe: no video');
  }
});
M.useSettings.setState((s) => ({ values: { ...s.values, 'pipelines.notify': false } }));

const steps = [];
const ctxFor = (id, title) => ({ onStop() {}, stopped: () => false, execId: `probe-${Date.now().toString(36)}`, node: { id, title, type: 'compare', config: {} }, spend() {}, step: (t) => steps.push(t), flow: { name: 'Probe', settings: {} } });
const run = (flow) => M.executeFlow({ flow, execId: `e${Math.random().toString(16).slice(2)}`, trigger: 'manual', host: { tabId: 't', folder: OUT, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
const nodeOf = (id, type, config, title = id) => ({ id, type, title, x: 0, y: 0, config: { ...M.defaultConfig(type), ...config } });

const QUERIES = ['best ultralight two person tent 2026', 'how to waterproof a tent seam', 'tent footprint vs tarp', 'national park campground reservations opening dates', 'family camping checklist printable'];
async function probeSearch() {
  for (let i = 0; i < N && !paused; i++) {
    tag = `search:${i + 1}`;
    const r = await run({ v: 1, name: 'Probe search', nodes: [nodeOf('s', 'search', { query: QUERIES[i % QUERIES.length], count: 5 }, 'Search')], edges: [] });
    if (r.nodes.s.status !== 'done') console.log(`  ${tag}: ${r.nodes.s.status} ${r.nodes.s.error || ''}`);
  }
}
async function probeAgent() {
  for (let i = 0; i < N && !paused; i++) {
    tag = `agent:${i + 1}`;
    const r = await run({ v: 1, name: 'Probe agent', nodes: [nodeOf('w', 'webagent', { goal: 'Collect every tent: its name and its price.', sites: 'shop.example', startUrls: `${SHOP}/tents`, search: false, collectMode: 'rows', collect: [{ field: 'name', type: 'text', about: 'The tent’s name' }, { field: 'price', type: 'number', about: 'Its price in dollars' }], maxPages: 8 }, 'Tents')], edges: [] });
    if (r.nodes.w.status !== 'done') console.log(`  ${tag}: ${r.nodes.w.status} ${r.nodes.w.error || ''}`);
  }
}
async function probeJudge() {
  const options = ads.map(([l, , head, sub], k) => ({ label: l, name: `Version ${k + 1}`, variant: k + 1, items: [{ json: {}, text: `${head}: ${sub}`, files: [picPaths[k]] }] }));
  for (let i = 0; i < N && !paused; i++) {
    tag = `judge:${i + 1}`;
    steps.length = 0;
    const req = M.judgeRequest(options, { task: 'A banner ad for the Ridgeline 2 tent: clear, honest, readable at a glance.', rubric: [{ criterion: 'Readable at a glance', weight: 1 }, { criterion: 'Honest and clear', weight: 1 }] });
    try {
      const text = await M.judgeFnOf()(req, ctxFor('j', 'Pick the best ad'));
      console.log(`  ${tag}: answer ${String(text).replace(/\s+/g, ' ').slice(0, 160)}`);
    } catch (e) {
      console.log(`  ${tag}: ERROR ${e.message}`);
    }
    if (steps.length) console.log(`  ${tag} log: ${steps.join(' | ')}`);
  }
}

if (WHAT === 'search' || WHAT === 'all') await probeSearch();
if (WHAT === 'agent' || WHAT === 'all') await probeAgent();
if (WHAT === 'judge' || WHAT === 'all') await probeJudge();
if (paused) console.log('PAUSED at the plan usage limit:', paused);
fs.writeFileSync(path.join(OUT, `shapes-${LABEL}.json`), JSON.stringify(shapes, null, 1));
process.exit(0);
