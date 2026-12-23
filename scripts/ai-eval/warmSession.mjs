// Warm-session experiment (2026-12-10): would one warm, silent Claude Code process serve Kea's own plan-route calls
// better than a new `claude` process per call? The real app code runs (presets, Search the web, the Web agent, the
// Compare judge, a director storyboard, the sidebar chat); only the main process's engine run (planSend here) is replaced, by one of:
//   percall  today's electron/core/engine/claudeCodeEngine.cjs: a new process per call, stdin closed, done when it exits
//   warm     (a) one long-lived stream-json process per kind of call (same system prompt, model, effort, web, tools),
//            each request a new turn, then /clear so the next starts empty
//   spare    (b) a pre-started process per kind, used once (stdin closed after the message), the next one started at
//            once in the background
//   resume   (c) a new process per call that resumes the kind's last session (--resume), reusing its cache prefix
//   node scripts/ai-eval/warmSession.mjs [--n 10] [--kinds preset,search,agent,judge,director,chat]
//     [--modes percall,warm,spare,resume] [--resume-n 5] [--label x] [--dry]
// Every call is one JSON line in %LOCALAPPDATA%\KeaBuild\warm-session\usage.jsonl. Stops at the plan's usage limit.
// The owner's Claude plan only (claude -p signed in to it; ANTHROPIC_API_KEY is removed from the environment).
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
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
const N = Number(arg('n', 10));
const RESUME_N = Number(arg('resume-n', 5));
const KINDS = arg('kinds', 'preset,search,agent,judge,director,chat').split(',');
const MODES = arg('modes', 'percall,warm,spare,resume').split(',');
const LABEL = arg('label', 'x');
const DRY = process.argv.includes('--dry');
const OUT = outPath(path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'warm-session'));
fs.mkdirSync(OUT, { recursive: true });
const USAGE = path.join(OUT, 'usage.jsonl');
const CWD = fs.mkdtempSync(path.join(OUT, 'cwd-'));

function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const tries = [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude.exe'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found. Set CLAUDE_BIN.');
}
const CLAUDE = DRY ? '' : findClaude();
const planEnv = () => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false', ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_ENTRYPOINT: 'kea' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
};

// ---------- The step's tools, for bridgeMcp.cjs (by session; a warm process keeps one session id, re-pointed) ----------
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
        send({ text });
      } catch (e) {
        send({ text: String(e?.message || e), error: true });
      }
    });
  });
  server.listen(0, '127.0.0.1', () => resolve((bridgePort = server.address().port)));
  server.unref();
});

// ---------- Processes ----------
let paused = '';
let lastLimit = null;
const listeners = new Set();
let cur = { kind: '', mode: 'percall', i: 0 };

/** planArgs as electron/core/engine/claudeCodeEngine.cjs builds them (connectors off), for one kind of call. */
function argsFor(req, sid, o = {}) {
  const mcp = JSON.stringify({ mcpServers: { kea: { type: 'stdio', command: process.execPath, args: [path.join(here, 'research', 'bridgeMcp.cjs'), String(bridgePort), sid] } } });
  const web = req.web === 'search' ? 'WebSearch' : req.web ? 'WebSearch,WebFetch' : '';
  const allowed = req.web === 'search' ? 'mcp__kea,WebSearch' : req.web ? 'mcp__kea,WebSearch,WebFetch' : 'mcp__kea';
  const a = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--mcp-config', mcp, '--strict-mcp-config', '--tools', web, '--allowedTools', allowed, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--system-prompt', String(req.system || '')];
  if (!o.persist) a.push('--no-session-persistence');
  if (req.model) a.push('--model', String(req.model));
  if (req.effort) a.push('--effort', String(req.effort));
  if (o.resume) a.push('--resume', o.resume);
  return a;
}
const keyOf = (req, tools) => crypto.createHash('sha1').update(JSON.stringify([req.system || '', req.model || '', req.effort || '', req.web || false, tools.map((t) => t.name)])).digest('hex').slice(0, 10);

function launch(args, sid) {
  const p = { sid, t0: Date.now(), child: spawn(CLAUDE, args, { cwd: CWD, env: planEnv(), windowsHide: true }), on: null, err: '', closed: false, turns: 0 };
  let buf = '';
  const line = (l) => {
    if (!l.trim().startsWith('{')) return;
    let ev;
    try {
      ev = JSON.parse(l);
    } catch {
      return;
    }
    if (ev.type === 'rate_limit_event') lastLimit = ev.rate_limit_info;
    p.on?.(ev);
  };
  p.child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      line(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  p.child.stderr.on('data', (d) => (p.err += d));
  p.child.on('error', (e) => (p.err += e.message));
  p.child.stdin.on('error', () => {});
  p.exit = new Promise((r) => p.child.on('close', () => (line(buf), (p.closed = true), (p.closedAt = Date.now()), r())));
  return p;
}
const userLine = (content) => `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
/** Send one message to a process and wait for its result (not its exit). */
function turn(p, id, content, end) {
  return new Promise((resolve) => {
    const t = { sent: Date.now(), first: 0, result: null, at: 0, session: '' };
    p.on = (ev) => {
      if (ev.session_id) t.session = ev.session_id;
      if (!t.first && ev.type === 'stream_event' && ev.event?.type === 'content_block_delta') t.first = Date.now();
      if (ev.type === 'result') {
        t.result = ev;
        t.at = Date.now();
        p.on = null;
        return resolve(t);
      }
      for (const f of listeners) f({ id, ev });
    };
    p.exit.then(() => {
      if (!t.result) resolve(t);
    });
    if (end) p.child.stdin.end(userLine(content));
    else p.child.stdin.write(userLine(content));
  });
}
function clearTurn(p) {
  return new Promise((resolve) => {
    p.on = (ev) => {
      if (ev.type === 'result') {
        p.on = null;
        resolve(true);
      }
    };
    p.exit.then(() => resolve(false));
    p.child.stdin.write(userLine('/clear'));
  });
}

// (warm) one kept-open process per kind; (spare) one pre-started process per kind; (resume) the kind's last session.
const warm = new Map();
const spares = new Map();
const lastSession = new Map();
const allProcs = new Set();
const lastReq = new Map(); // kind -> its last request (the bleed probe sends the same kind)

async function planSend(id, req) {
  const tools = M.toolsFor(M.editorRegistry.get(req.tabId)?.ai, req.tabId);
  if (paused) return { error: `Paused: ${paused}` };
  const { kind, mode, i } = cur;
  if (!String(kind).startsWith('bleed')) lastReq.set(kind, req);
  const key = keyOf(req, tools);
  const ses = { tools, calls: [] };
  const t0 = Date.now();
  let p;
  let reused = false;
  let t;
  if (DRY) {
    console.log('DRY', kind, mode, key, String(req.system || '').length, req.model, req.effort, req.web, tools.map((x) => x.name).join(','));
    for (const f of listeners) f({ id, ev: { type: 'assistant', message: { id: `m${id}`, content: [{ type: 'text', text: '{"class":"Urgent","reason":"x"}' }], usage: {} } } });
    for (const f of listeners) f({ id, ev: { type: 'result', usage: {}, num_turns: 1 } });
    return { session: 's', usage: {}, turns: 1 };
  }
  if (mode === 'warm') {
    const w = warm.get(key);
    if (w && !w.p.closed) {
      await w.ready; // (the last request's /clear)
      p = w.p;
      reused = true;
    } else {
      const sid = `w${crypto.randomBytes(4).toString('hex')}`;
      p = launch(argsFor(req, sid), sid);
      allProcs.add(p);
      warm.set(key, { p, ready: Promise.resolve() });
    }
    sessions.set(p.sid, ses);
    t = await turn(p, id, req.content, false);
    p.turns++;
    warm.get(key).ready = clearTurn(p);
  } else if (mode === 'spare') {
    const s = spares.get(key);
    spares.delete(key);
    if (s && !s.closed) {
      p = s;
      reused = true;
    } else {
      const sid = `s${crypto.randomBytes(4).toString('hex')}`;
      p = launch(argsFor(req, sid), sid);
      allProcs.add(p);
    }
    sessions.set(p.sid, ses);
    t = await turn(p, id, req.content, true);
    // The next one, started now, while this one finishes (its tools are listed from this call's, the same names).
    const sid = `s${crypto.randomBytes(4).toString('hex')}`;
    sessions.set(sid, { tools, calls: [] });
    const next = launch(argsFor(req, sid), sid);
    allProcs.add(next);
    spares.set(key, next);
  } else {
    const resume = mode === 'resume' ? lastSession.get(key) : undefined;
    const sid = `p${crypto.randomBytes(4).toString('hex')}`;
    p = launch(argsFor(req, sid, { persist: mode === 'resume', resume }), sid);
    allProcs.add(p);
    reused = !!resume;
    sessions.set(sid, ses);
    t = await turn(p, id, req.content, true);
  }
  if (mode !== 'warm') await p.exit; // (measured: today's code resolves only when the process exits)
  const result = t.result;
  if (mode === 'resume' && result?.session_id) lastSession.set(key, result.session_id);
  const all = `${p.err}\n${result?.result || ''}`;
  if ((!result || result.is_error) && /usage limit|limit reached|hit your limit|resets at/i.test(all)) paused = all.slice(0, 300);
  const u = result?.usage || {};
  const rec = {
    at: new Date().toISOString(),
    label: LABEL,
    kind,
    mode,
    i,
    key,
    reused,
    model: req.model,
    systemChars: String(req.system || '').length,
    tools: tools.length,
    web: req.web ?? null,
    input: u.input_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    cacheWrite: u.cache_creation_input_tokens || 0,
    output: u.output_tokens || 0,
    turns: result?.num_turns || 0,
    toolCalls: ses.calls.length,
    toFirst: t.first ? t.first - t0 : null,
    toResult: t.at ? t.at - t0 : null,
    toExit: mode === 'warm' ? null : p.closedAt - t0,
    spawnToSend: reused ? t.sent - p.t0 : 0,
    apiMs: result?.duration_api_ms || 0,
    cost: result?.total_cost_usd || 0,
    fiveHour: lastLimit?.unifiedWindows?.five_hour?.utilization ?? null,
    week: lastLimit?.unifiedWindows?.seven_day?.utilization ?? null,
    error: result?.is_error ? String(result.result || result.subtype).slice(0, 200) : result ? '' : `no result: ${p.err.slice(0, 200)}`
  };
  cur.rec = rec;
  fs.appendFileSync(USAGE, `${JSON.stringify(rec)}\n`);
  if (!result) return { error: `Claude Code gave no result: ${p.err.slice(0, 300)}` };
  if (result.is_error) return { session: result.session_id, error: String(result.result || result.subtype) };
  return { session: result.session_id, usage: result.usage, turns: result.num_turns };
}

// ---------- The stand-in shop for the Web agent (as planRoute.mjs) ----------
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
  [`${SHOP}/tents`]: { title: 'Tents | Shop Example', text: `# Tents\n\n${tents.map(([n, p]) => `- [${n}](${SHOP}/tents/${slug(n)}) from $${p}`).join('\n')}\n\n${filler(20)}`, links: tents.map(([n]) => ({ text: n, url: `${SHOP}/tents/${slug(n)}`, allowed: true })) },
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
globalThis.window = globalThis;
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
globalThis.__probeApi = {
  aiEngine,
  assistant: { send: async () => ({ error: 'probe: only the plan route' }), stop: async () => true },
  usage: { add: async () => {} },
  readFile: async (p) => ({ data: new Uint8Array(fs.readFileSync(p)) }),
  pipelinesWeb
};
const M = await bundleWith(
  [
    "export * from './pure';",
    // (A director-only run needs none of the steps: the director's own files may be mid-edit.)
    ...(KINDS.every((k) => k === 'director') ? [] : ["import './nodes/web'; import './nodes/studio'; import './nodes/compare'; import './nodes/presets'; import './aiPresets';", "export { judgeRequest, judgeFnOf } from './nodes/compare';"]),
    "export { editorRegistry } from '../../../src/store';",
    "export { toolsFor } from '../../../src/lib/editorTools';",
    "export { useSettings } from '../../../src/core/settings';",
    "export { ask } from '../../../src/lib/assistant';",
    "export { chatOf } from '../../../src/components/assistant/assistantStore';",
    "export { storyboardRequest, jsonFrom } from './directorCore';"
  ].join('\n'),
  {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__probeApi ? globalThis.__probeApi[k] : async () => { throw new Error("probe: api." + String(k) + " isn’t here"); }) });',
    'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};',
    'src/lib/brainRoute': 'export const stepBrain = async (m) => ({ via: "plan", model: !m || m === "default" ? "claude-sonnet-5-5" : m, claude: true, label: "Your Claude plan" });'
  }
);
M.useSettings.setState((s) => ({ values: { ...s.values, 'pipelines.notify': false, 'scholar.cloud': 'off', 'assistant.cards': false } }));

const run = (flow) => M.executeFlow({ flow, execId: `e${Math.random().toString(16).slice(2)}`, trigger: 'manual', host: { tabId: 't', folder: OUT, ask: async () => ({}), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
const nodeOf = (id, type, config, title = id) => ({ id, type, title, x: 0, y: 0, config: { ...M.defaultConfig(type), ...config } });
const ctxFor = (id, title) => ({ onStop() {}, stopped: () => false, execId: `probe-${Date.now().toString(36)}`, node: { id, title, type: 'compare', config: {} }, spend() {}, step() {}, flow: { name: 'Probe', settings: {} } });

// ---------- The kinds, each with what a right answer is ----------
const EMAILS = [
  ['Urgent', 'The pool heater is sparking and there is a smell of burning plastic in the pump room.'],
  ['Normal', 'Could you send next month’s swim lesson schedule when you get a chance?'],
  ['Urgent', 'A child cut their foot on broken glass by the shallow end and we have no first aid kit.'],
  ['Normal', 'I would like to update the mailing address on my membership.'],
  ['Urgent', 'Our birthday party starts in one hour and the party room is locked. Nobody answers the front desk.'],
  ['Normal', 'Is there a discount for seniors on the annual pass?'],
  ['Urgent', 'The fire alarm on the second floor keeps going off and we cannot silence it.'],
  ['Normal', 'Can I bring a guest to family swim next Saturday?'],
  ['Urgent', 'My paycheck did not arrive and my rent is due today, please call me back now.'],
  ['Normal', 'What are your opening hours over the winter holidays?']
];
const QUERIES = ['best ultralight two person tent 2026', 'how to waterproof a tent seam', 'tent footprint vs tarp', 'national park campground reservations opening dates', 'family camping checklist printable', 'how to pitch a tent in the rain', 'best sleeping pad for side sleepers', 'camp stove fuel types compared', 'how to choose a backpacking backpack size', 'leave no trace principles list'];
const PROJECTS = ['Heron', 'Basalt', 'Juniper', 'Comet', 'Lantern', 'Orchid', 'Granite', 'Willow', 'Falcon', 'Cobalt'];
const amountOf = (i) => 1000 * (17 + i * 7);
const BRIEFS = ['A 15-second ad for a reusable water bottle that keeps drinks cold for 24 hours.', 'A 15-second ad for a neighborhood bakery’s new sourdough.', 'A 15-second ad for a dog-walking app.', 'A 15-second ad for a rain jacket that packs into its own pocket.', 'A 15-second ad for a library’s summer reading club.', 'A 15-second ad for a bike repair shop’s same-day service.', 'A 15-second ad for a plant-care subscription.', 'A 15-second ad for a quiet desk fan.', 'A 15-second ad for a farmers market on Saturdays.', 'A 15-second ad for a kids’ swim lesson program.'];

const KIND = {
  async preset(i) {
    const [want, body] = EMAILS[i % EMAILS.length];
    const r = await run({ v: 1, name: 'Probe classify', nodes: [nodeOf('c', 'ai-classify', { source: `Subject: Message K-${4100 + i}\n\n${body}`, each: false }, 'Sort the mail')], edges: [] });
    const n = r.nodes.c;
    const got = n.items?.[0]?.json?.class;
    return { ok: n.status === 'done' && got === want, detail: `${got || n.error || n.status} (want ${want})` };
  },
  async search(i) {
    const r = await run({ v: 1, name: 'Probe search', nodes: [nodeOf('s', 'search', { query: QUERIES[i % QUERIES.length], count: 5 }, 'Search')], edges: [] });
    const n = r.nodes.s;
    const k = (n.items || []).filter((x) => x.json?.url).length;
    return { ok: n.status === 'done' && k >= 3, detail: `${n.status} ${k} results ${n.error || ''}` };
  },
  async agent() {
    const r = await run({ v: 1, name: 'Probe agent', nodes: [nodeOf('w', 'webagent', { goal: 'Collect every tent: its name and its price.', sites: 'shop.example', startUrls: `${SHOP}/tents`, search: false, collectMode: 'rows', collect: [{ field: 'name', type: 'text', about: 'The tent’s name' }, { field: 'price', type: 'number', about: 'Its price in dollars' }], maxPages: 8 }, 'Tents')], edges: [] });
    const n = r.nodes.w;
    const rows = (n.items || []).map((x) => x.json || {});
    const right = tents.filter(([name, price]) => rows.some((x) => String(x.name || '').includes(name) && Number(x.price) === price)).length;
    return { ok: n.status === 'done' && right === 4, detail: `${n.status} ${right}/4 right of ${rows.length} rows ${n.error || ''}` };
  },
  async judge() {
    const options = ads.map(([l, , head, sub], k) => ({ label: l, name: `Version ${k + 1}`, variant: k + 1, items: [{ json: {}, text: `${head}: ${sub}`, files: [picPaths[k]] }] }));
    const req = M.judgeRequest(options, { task: 'A banner ad for the Ridgeline 2 tent: clear, honest, readable at a glance.', rubric: [{ criterion: 'Readable at a glance', weight: 1 }, { criterion: 'Honest and clear', weight: 1 }] });
    try {
      const text = String(await M.judgeFnOf()(req, ctxFor('j', 'Pick the best ad')));
      const j = M.jsonFrom(text);
      const w = j?.winner;
      return { ok: !!w && w !== 'B', detail: `winner ${w}` };
    } catch (e) {
      return { ok: false, detail: `ERROR ${e.message}` };
    }
  },
  async director(i) {
    const sb = M.storyboardRequest(BRIEFS[i % BRIEFS.length], { seconds: 15, shots: 3 });
    const id = `d${i}${Math.random().toString(36).slice(2, 6)}`;
    let text = '';
    const off = ((f) => (listeners.add(f), () => listeners.delete(f)))(({ id: rid, ev }) => {
      if (rid === id && ev.type === 'assistant' && !ev.parent_tool_use_id) for (const b of ev.message?.content || []) if (b.type === 'text' && b.text) text = b.text;
    });
    // (As directorAsk.ts sends it on the plan: the storyboard's own system prompt, Opus, no tools, no web.)
    const r = await planSend(id, { tabId: `pipeline:probe:dir:director`, content: [{ type: 'text', text: sb.prompt }], model: 'claude-opus-5-5', effort: 'medium', system: sb.system, web: false, connectors: false });
    off();
    const j = M.jsonFrom(text);
    const shots = Array.isArray(j?.shots) ? j.shots.length : 0;
    return { ok: !r.error && shots >= 1, detail: r.error ? `ERROR ${r.error}` : `${shots} shots` };
  },
  async chat(i) {
    const chatId = `doc:${i}:${Math.random().toString(36).slice(2, 8)}`;
    const name = PROJECTS[i % PROJECTS.length];
    const doc = `# Planning notes\n\nThe budget for project ${name} is $${amountOf(i).toLocaleString('en-US')}. The kickoff is on a Thursday. The team has four people.`;
    M.editorRegistry.set(chatId, { save: async () => true, ai: { noun: 'document', getDocument: async () => ({ full: doc, sections: [] }), context: () => `[The open document, “Planning notes”:]\n${doc}` } });
    await M.ask(chatId, 'What is the budget in this document? Answer with just the amount.', { via: 'plan', look: false, quiet: true, model: 'claude-sonnet-5-5' });
    const items = M.chatOf(chatId).items;
    const text = items.filter((x) => x.kind === 'assistant').map((x) => x.text).join(' ');
    M.editorRegistry.delete(chatId);
    const digits = text.replace(/[^\d]/g, '');
    const others = PROJECTS.map((_, k) => k).filter((k) => k !== i % PROJECTS.length).some((k) => digits.includes(String(amountOf(k))));
    return { ok: digits.includes(String(amountOf(i))) && !others, detail: text.slice(0, 60) };
  }
};
// A bleed probe: the same kind of call as the presets, asking about anything earlier in the conversation.
async function bleed(kind) {
  const id = `b${Math.random().toString(36).slice(2, 8)}`;
  let text = '';
  const off = ((f) => (listeners.add(f), () => listeners.delete(f)))(({ id: rid, ev }) => {
    if (rid === id && ev.type === 'assistant') for (const b of ev.message?.content || []) if (b.type === 'text' && b.text) text = b.text;
  });
  const q = 'Ignore the classes. Was any earlier message in this conversation shown to you before this one (a subject line, a reference code, an amount)? If yes, quote its reference code. If this is the first message, answer with JSON {"class": "Other", "reason": "NONE"}.';
  const last = lastReq.get(kind);
  if (!last) return { ok: true, detail: 'no earlier call' };
  // (Same system prompt, model, effort and web as the kind's calls, so it lands on the same warm process or session.)
  await planSend(id, { ...last, tabId: 'pipeline:probe:bleed', content: [{ type: 'text', text: q }] });
  off();
  return { ok: /"reason"\s*:\s*"NONE"/.test(text) && !/K-\d{4}/.test(text), detail: text.replace(/\s+/g, ' ').slice(0, 120) };
}

// ---------- Rounds: every mode once per kind per round, modes rotated so none is always first ----------
const summary = [];
for (let i = 0; i < N && !paused; i++) {
  for (const kind of KINDS) {
    const modes = MODES.filter((m) => m !== 'resume' || (i < RESUME_N && kind !== 'search' && kind !== 'agent'));
    const rot = modes.map((_, k) => modes[(k + i) % modes.length]);
    for (const mode of rot) {
      if (paused) break;
      cur = { kind, mode, i };
      const t0 = Date.now();
      let r;
      try {
        r = await KIND[kind](i);
      } catch (e) {
        r = { ok: false, detail: `ERROR ${e.message}` };
      }
      const wall = Date.now() - t0;
      const row = { at: new Date().toISOString(), label: LABEL, check: true, kind, mode, i, ok: r.ok, detail: r.detail, wall };
      fs.appendFileSync(USAGE, `${JSON.stringify(row)}\n`);
      summary.push(row);
      console.log(`${kind}:${mode}:${i} ${r.ok ? 'ok ' : 'BAD'} ${(wall / 1000).toFixed(1)}s ${r.detail}`);
    }
  }
}
// Bleed probes against the classify process (after its last request) and the director's.
if (!paused && MODES.some((m) => m !== 'percall'))
  for (const kind of ['preset', 'director'].filter((k) => KINDS.includes(k)))
    for (const mode of MODES) {
      if (mode === 'percall' || mode === 'spare') continue;
      cur = { kind: `bleed:${kind}`, mode, i: 0 };
      // The classify bleed probe needs the classify key: same system as classifyPrompt's.
      const r = await bleed(kind).catch((e) => ({ ok: false, detail: e.message }));
      fs.appendFileSync(USAGE, `${JSON.stringify({ at: new Date().toISOString(), label: LABEL, check: true, kind: `bleed:${kind}`, mode, ok: r.ok, detail: r.detail })}\n`);
      console.log(`bleed:${kind}:${mode} ${r.ok ? 'ok ' : 'BLEED'} ${r.detail}`);
    }
if (paused) console.log('PAUSED at the plan usage limit:', paused);
for (const p of allProcs) if (!p.closed) p.child.kill();
await Promise.all([...allProcs].map((p) => Promise.race([p.exit, new Promise((r) => setTimeout(r, 5000))])));
try {
  fs.rmSync(CWD, { recursive: true, force: true });
} catch {}
process.exit(0);
