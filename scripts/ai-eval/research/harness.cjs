// Research stress test (2026-12-09): runs pipelines against the stand-in sites (packs/pipelines/test/research/mockSites.cjs)
// inside Electron, so "Read a web page" can open pages with their scripts and the Web agent has its real hidden
// browser. The whole pipeline system is the audit's app harness (packs/pipelines/test/appHarness.mjs); on top of it:
//   - the Web agent's browser ops go to the real electron/core/connect/web.cjs;
//   - AI steps take the owner's-plan route, and each hidden chat goes to Claude Code (claude -p, the owner's plan, no
//     API key) with Kea's sidebar system prompt and the step's own tools over MCP (bridgeMcp.cjs), as Kea's plan route
//     runs it. "Search the web" and the agent's search get a stand-in index of the stand-in sites, never the web;
//   - nothing outside 127.0.0.1 is reached: Node sockets and every Electron session are fenced to loopback;
//   - every AI call's usage is logged (input, cache read and write, output, turns, tool calls, tool text, time).
// Usage: electron.exe harness.cjs <job.json>. The job: { scratch, storage, out, sites: { name: base }, ai: 'plan' |
// 'stub', steps: [{ day } | { layout } | { run: [ids], mode: 'real' | 'dry', together?: true }], flows: { id: flow } }.
'use strict';
const { app, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const netMod = require('net');
const Module = require('module');
const { spawn, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const repo = path.resolve(__dirname, '../../..');
const job = JSON.parse(fs.readFileSync(process.argv.filter((a) => a.endsWith('.json')).pop(), 'utf8'));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-research-ud-'));
app.setPath('userData', userData);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});

// ---------- Fences: loopback only ----------
const LOOP = /^(127\.\d+\.\d+\.\d+|localhost|::1|::ffff:127\.0\.0\.1)$/i;
const connect = netMod.Socket.prototype.connect;
netMod.Socket.prototype.connect = function (...args) {
  const o = typeof args[0] === 'object' && args[0] ? args[0] : { port: args[0], host: typeof args[1] === 'string' ? args[1] : 'localhost' };
  if (!o.path && o.host && !LOOP.test(String(o.host))) {
    const e = new Error(`research harness: ${o.host} isn’t a stand-in site, so it wasn’t reached`);
    process.nextTick(() => this.destroy(e));
    return this;
  }
  return connect.apply(this, args);
};
const fence = (ses) => {
  try {
    ses.setProxy({ proxyRules: 'http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9', proxyBypassRules: '<local>;127.0.0.1;localhost' });
  } catch {}
};
app.on('session-created', fence);
// (Ad blocking's full lists come from the internet: stubbed off here, as webElectron.cjs does.)
const load = Module._load;
Module._load = function (req, parent, ...rest) {
  if (/scholar[\\/]adblock\.cjs$/.test(req) || req === '../scholar/adblock.cjs') return { enable() {}, pipelineOn: () => false, pipelineBlocker: async () => null };
  return load.call(this, req, parent, ...rest);
};

// ---------- localStorage kept in a file (the steps' memory between runs survives a restart) ----------
const store = new Map(Object.entries(job.storage && fs.existsSync(job.storage) ? JSON.parse(fs.readFileSync(job.storage, 'utf8')) : {}));
const flushStore = () => job.storage && fs.writeFileSync(job.storage, JSON.stringify(Object.fromEntries(store)));
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => (store.set(k, String(v)), flushStore()), removeItem: (k) => (store.delete(k), flushStore()), clear: () => (store.clear(), flushStore()), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };

// ---------- Claude Code on the owner's plan ----------
const GUIDES = ['core', 'writing', 'academic', 'classes', 'documents', 'design', 'memory', 'notes'];
const SYSTEM = GUIDES.map((g) => fs.readFileSync(path.join(repo, 'src/lib/guidelines', `${g}.md`), 'utf8').trim()).join('\n\n');
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const tries = [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude.exe')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync('where', ['claude'], { encoding: 'utf8' });
  return String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
}
const planEnv = () => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
};
let limitHit = '';
const usage = []; // one per AI call
const sessions = new Map(); // bridge session -> { tools, calls, chars }
let bridgePort = 0;
function startBridge() {
  const server = http.createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', async () => {
      const send = (o) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
      let m = {};
      try {
        m = JSON.parse(s || '{}');
      } catch {}
      const ses = sessions.get(m.session);
      if (!ses) return send({ tools: [], text: 'No such session.', error: true });
      if (req.url === '/list') return send({ tools: ses.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
      const t = ses.tools.find((x) => x.name === m.name);
      ses.calls.push(m.name);
      try {
        if (!t) throw new Error(`No tool named ${m.name}.`);
        const text = String((await t.run(m.input || {})) ?? 'Done.');
        ses.chars += text.length;
        ses.byTool[m.name] = (ses.byTool[m.name] || 0) + text.length;
        send({ text });
      } catch (e) {
        const text = String(e?.message || e);
        ses.chars += text.length;
        send({ text, error: true });
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r((bridgePort = server.address().port))));
}
let searchIndex = null;
const SEARCH_TOOL = { name: 'web_search', description: 'Search the web. Returns results (title, address, snippet).', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, run: async (i) => JSON.stringify(searchIndex(String(i.query || ''), 8), null, 1) };

/** One hidden chat on the plan: Claude Code with Kea's system prompt, the context and the step's tools. */
async function planAsk({ prompt, model, chatId, context, tools, feature }) {
  if (limitHit) return { error: `Paused: ${limitHit}` };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-research-ask-'));
  const sid = `s${Math.random().toString(36).slice(2, 10)}`;
  const ses = { tools, calls: [], chars: 0, byTool: {} };
  sessions.set(sid, ses);
  const mcp = path.join(dir, 'mcp.json');
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { kea: { type: 'stdio', command: process.env.KEA_NODE || 'node', args: [path.join(__dirname, 'bridgeMcp.cjs'), String(bridgePort), sid] } } }));
  const m = !model || model === 'default' ? 'claude-sonnet-5-5' : model;
  const args = ['-p', '--output-format', 'json', '--model', m, '--system-prompt', SYSTEM, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--mcp-config', mcp, '--allowedTools', 'mcp__kea'];
  const t0 = Date.now();
  try {
    const { out, err } = await new Promise((resolve, reject) => {
      const child = spawn(findClaude(), args, { cwd: dir, env: planEnv(), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), 20 * 60_000);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', () => (clearTimeout(timer), resolve({ out, err })));
      child.stdin.on('error', () => {});
      child.stdin.end(`${context}\n\n${prompt}`);
    });
    const line = out.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
    let r = null;
    try {
      r = JSON.parse(line || '');
    } catch {}
    if (/usage limit|limit reached|hit your limit|resets at/i.test(String(r?.result || `${err}${out}`)) && (!r || r.is_error)) {
      limitHit = String(r?.result || err || out).slice(0, 300);
      return { error: `Paused: ${limitHit}` };
    }
    const u = r?.usage || {};
    const rec = { chatId, feature, model: m, input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0, turns: r?.num_turns || 0, toolCalls: ses.calls.length, tools: ses.calls, toolChars: ses.chars, byTool: ses.byTool, promptChars: context.length + prompt.length, systemChars: SYSTEM.length, ms: Date.now() - t0, cost: r?.total_cost_usd || 0, error: r?.is_error ? String(r.result || r.subtype) : r ? '' : `no result: ${(err || out).slice(0, 300)}` };
    usage.push(rec);
    if (!r) return { error: `Claude Code gave no result: ${(err || out).slice(0, 300)}` };
    if (r.is_error && !String(r.result || '').trim()) return { error: String(r.subtype || 'error') };
    return { text: String(r.result || ''), usage: { input: rec.input + rec.cacheWrite, output: rec.output, cached: rec.cacheRead } };
  } finally {
    sessions.delete(sid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- The run ----------
const get = (url) =>
  new Promise((resolve, reject) =>
    http
      .get(url, (res) => {
        let s = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (s += d));
        res.on('end', () => resolve(s));
      })
      .on('error', reject)
  );
const WEB_TYPES = new Set(['http', 'fetch', 'webagent', 'ideas-rss']);
const anySite = () => Object.values(job.sites)[0];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
function fileEvidence(dir) {
  const XLSX = require('xlsx');
  const out = [];
  for (const p of walk(dir)) {
    if (/\.keaflow$|\.kearuns|[\\/]\.kea|\.kea-(tmp|copy)$/i.test(p)) continue;
    const st = fs.statSync(p);
    const rec = { path: path.relative(dir, p), bytes: st.size, mtime: st.mtimeMs };
    try {
      if (/\.(xlsx|xls|csv|tsv)$/i.test(p)) {
        const wb = XLSX.read(fs.readFileSync(p), { type: 'buffer', codepage: 65001 });
        rec.sheets = Object.fromEntries(wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: '' }).slice(0, 6000)]));
      } else if (/\.(md|txt|html?|json|xml)$/i.test(p) && st.size < 2_000_000) rec.text = fs.readFileSync(p, 'utf8');
      else if (/\.docx$/i.test(p)) rec.text = docxText(p);
    } catch (e) {
      rec.error = String(e?.message || e);
    }
    out.push(rec);
  }
  return out;
}
function docxText(p) {
  try {
    const JSZip = require('jszip');
    void JSZip;
  } catch {}
  return '(docx)';
}

async function main() {
  await app.whenReady();
  fence(session.defaultSession);
  await startBridge();
  const { makeApp, gmail } = await import(pathToFileURL(path.join(repo, 'packs/pipelines/test/appHarness.mjs')).href);
  const H = await makeApp({ dir: job.scratch });
  const { K, api } = H;
  H.set({ 'pipelines.notify': false });
  globalThis.__keaOwnPlan = job.ai !== 'kea';
  const notes = [];
  K.setNotifier?.((n) => void notes.push({ ...n, at: Date.now() }));
  const web = require(path.join(repo, 'electron/core/connect/web.cjs'));
  const { parseAllowlist } = require(path.join(repo, 'electron/core/connect/allowlist.cjs'));
  const { mask } = require(path.join(repo, 'electron/core/connect/credAdapter.cjs'));
  const sites = require(path.join(repo, 'packs/pipelines/test/research/mockSites.cjs'));
  searchIndex = mockIndex(sites, job.sites);
  const baseWeb = api.pipelinesWeb;
  const local = (u) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(String(u));
  api.pipelinesWeb = async (op, args = {}) => {
    const urls = [args.url, ...(Array.isArray(args.urls) ? args.urls : []), ...(Array.isArray(args.startUrls) ? args.startUrls : [])].filter(Boolean).map(String);
    const bad = urls.find((u) => !local(u));
    if (bad) return { error: `harness: ${bad} isn’t a stand-in site, so it wasn’t reached` };
    try {
      if (op === 'agent-start') return web._agent.agentStart(args);
      if (op === 'agent-open') return await web._agent.agentOpen(args.id, args.url, args.offset, { refresh: !!args.refresh, render: !!args.render });
      if (op === 'agent-click') return await web._agent.agentClick(args.id, args.text, args.nth);
      if (op === 'agent-end') return web._agent.agentEnd(args.id);
      if (op === 'remember') return web._agent.remember(args.run, args);
      if (op === 'run-pages') return web._agent.runNotes(args.run);
      if (op === 'check-sites') return parseAllowlist(args.sites);
      return await baseWeb(op, args);
    } catch (e) {
      return { error: mask(String(e?.message || e)).replace(/^Error: /, ''), ...(e?.captcha ? { captcha: true } : {}), ...(e?.robots ? { robots: true } : {}), ...(e?.stopped ? { stopped: true } : {}) };
    }
  };
  // The AI: Kea's hidden chats (presets, the AI step, Search the web, the Web agent) on the owner's plan.
  globalThis.__keaAsk = async ({ prompt, feature, model, chatId }) => {
    const hooks = K.editorRegistry.get(chatId)?.ai;
    const context = hooks?.context ? hooks.context() : '';
    let tools = [...(hooks?.tools || [])];
    if (feature === 'pipeline:search') {
      const q = /Search the web for:\s*(.+)/.exec(prompt)?.[1] || prompt;
      const n = Number(/best (\d+) results/.exec(prompt)?.[1]) || 10;
      const res = searchIndex(q, n);
      usage.push({ chatId, feature, model: 'stand-in search', input: 0, cacheRead: 0, cacheWrite: 0, output: 0, turns: 0, toolCalls: 0, ms: 0, cost: 0, note: `stand-in search: ${res.length} results` });
      return { text: `\`\`\`json\n${JSON.stringify(res)}\n\`\`\`${/Summary:/.test(prompt) ? `\nSummary: ${res.map((r) => r.title).join('; ')}` : ''}`, usage: { input: 0, output: 0, cached: 0 } };
    }
    if (job.ai === 'stub') return { text: `Stand-in answer for ${feature}.`, usage: { input: 0, output: 0, cached: 0 } };
    if (feature === 'pipeline:web-agent' && /You may search the web/.test(context)) tools.push(SEARCH_TOOL);
    return planAsk({ prompt, model, chatId, context, tools, feature });
  };

  const results = [];
  const save = () => fs.writeFileSync(job.out, JSON.stringify({ results, usage, limit: limitHit, notes }, null, 1));
  const paths = {};
  for (const [id, flow0] of Object.entries(job.flows)) {
    // (A short form for hand-made pipelines: { short: true, nodes: [[id, type, config, title]], edges: [[from, to, port]] }.)
    const flow = flow0.short ? H.flow(id, flow0.nodes.map(([nid, type, config, title]) => ({ ...H.node(nid, type, config || {}, title || nid), x: 0, y: 0 })), flow0.edges) : JSON.parse(JSON.stringify(flow0));
    const had = {};
    for (const n of flow.nodes) if (WEB_TYPES.has(n.type)) ((had[n.id] = !!n.config.allowLocal), (n.config.allowLocal = true));
    const p = H.save(`Documents/${id}/${id}`, flow);
    paths[id] = { path: p, flow, had };
    // (Files the case starts with, e.g. a Leads.xlsx to clean: written once, never over a later run's changes.)
    for (const [name, rows] of Object.entries(job.seeds?.[id] || {})) {
      const f = path.join(path.dirname(p), name);
      if (fs.existsSync(f)) continue;
      const XLSX = require('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
      fs.writeFileSync(f, XLSX.write(wb, { type: 'buffer', bookType: /\.csv$/i.test(name) ? 'csv' : 'xlsx' }));
    }
  }
  for (const step of job.steps) {
    if (limitHit) break;
    if (step.day) await get(`${anySite()}/__admin/day?d=${step.day}`);
    if (step.layout) await get(`${anySite()}/__admin/layout?v=${step.layout}`);
    if (!step.run) continue;
    const one = async (id, k) => {
      const { path: p, flow, had } = paths[id];
      const tab = `bg:${p.toLowerCase()}:${step.mode}:${k}`;
      const t0 = Date.now();
      const sentBefore = gmail.sent.length;
      const draftsBefore = gmail.drafts.length;
      const notesBefore = notes.length;
      const feedsBefore = (globalThis.__feeds || []).length;
      const asked = [];
      const run = K.runPipeline(tab, flow, { path: p, dry: step.mode === 'dry', quiet: true, trigger: step.mode === 'dry' ? 'test' : 'manual' });
      const iv = setInterval(() => {
        const a = K.usePipelineRuns.getState().runs[tab]?.ask;
        if (a) {
          asked.push(String(a.message || '').slice(0, 200));
          a.answer({ files: [], text: 'yes', values: {}, pick: a.compare?.options?.[0]?.label, approval: a.approve ? { rows: a.approve.rows.map((r) => ({ key: r.key, approved: true })) } : undefined, approved: true });
        }
      }, 50);
      const r = await Promise.race([run.catch((e) => ({ status: 'failed', error: String(e?.message || e), nodes: {} })), new Promise((ok) => setTimeout(() => ok(null), (step.timeoutMin || 25) * 60_000))]);
      clearInterval(iv);
      if (!r) K.stopPipeline(tab);
      const log = JSON.parse(await get(`${anySite()}/__admin/log?since=${t0}`));
      const execId = r?.id;
      const nodes = Object.fromEntries(
        flow.nodes.map((n) => {
          const x = r?.nodes?.[n.id] || {};
          return [n.id, { type: n.type, title: n.title, status: x.status, error: x.error, count: (x.items || []).length, log: (x.log || x.steps || []).slice?.(0, 80), items: (x.items || []).slice(0, 300).map((i) => ({ json: i.json, text: i.text ? String(i.text).slice(0, 30000) : undefined, files: i.files })) }];
        })
      );
      const rec = { id, mode: step.mode, k, together: !!step.together, label: step.label || '', status: r ? r.status : 'HANG', error: r?.error, ms: Date.now() - t0, asked, nodes, sent: gmail.sent.slice(sentBefore).map((m) => ({ raw: String(m.raw || '').slice(0, 40000) })), drafts: gmail.drafts.slice(draftsBefore).map((m) => ({ raw: String(m.raw || '').slice(0, 40000) })), notes: notes.slice(notesBefore), feeds: (globalThis.__feeds || []).slice(feedsBefore).map((f) => JSON.parse(JSON.stringify(f)).f), files: fileEvidence(path.dirname(p)), siteLog: log.map(({ body, ...e }) => e), allowLocalSet: had, usage: usage.filter((u) => execId && String(u.chatId || '').includes(execId)) };
      results.push(rec);
      save();
      process.stdout.write(`@@ ${JSON.stringify({ id, mode: step.mode, k, status: rec.status, ms: rec.ms, failed: Object.values(nodes).filter((n) => n.status === 'failed').map((n) => `${n.title}: ${n.error}`) })}\n`);
    };
    const ids = step.run;
    const reps = step.reps || 1;
    for (let k = 1; k <= reps; k++) {
      if (step.together) await Promise.all(ids.map((id) => one(id, k)));
      else for (const id of ids) await one(id, k);
    }
  }
  save();
  flushStore();
  app.exit(0);
}

/** The stand-in index of the stand-in sites (mockSites.cjs's own), with the harness's addresses. */
function mockIndex(sites, base) {
  const fake = { base };
  const truth = sites.truthFor(base);
  const docs = [
    ...truth.news().map((a) => ({ title: a.title, url: a.url, text: `${a.title} ${a.category} ${a.body}`, published: a.published.slice(0, 10) })),
    ...truth.research().map((r) => ({ title: r.title, url: r.url, text: `${r.title} ${r.body} heat pump cold climate` })),
    ...truth.shop(1).map((p) => ({ title: p.name, url: p.url, text: `${p.name} ${p.category} shop product price` })),
    ...truth.jobs(1).slice(0, 12).map((j) => ({ title: `${j.title} at ${j.company}`, url: j.url, text: `${j.title} ${j.company} ${j.location} job` }))
  ];
  void fake;
  return (query, n = 10) => {
    const words = String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
    return docs
      .map((d) => ({ d, s: words.reduce((k, w) => k + (d.text.toLowerCase().includes(w) ? 1 : 0) + (d.title.toLowerCase().includes(w) ? 1 : 0), 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map(({ d }) => ({ title: d.title, url: d.url, snippet: d.text.slice(0, 160), ...(d.published ? { published: d.published } : {}) }));
  };
}

main().catch((e) => {
  fs.writeFileSync(job.out, JSON.stringify({ fatal: String(e?.stack || e), usage }, null, 1));
  console.error(e);
  app.exit(1);
});
