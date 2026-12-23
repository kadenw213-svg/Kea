// Pipelines audit 2026-12-09: the whole pipeline system in plain Node, as the app runs it, minus the editors.
//
// One bundle holds the engine, every step (nodes/index.ts), the templates, the runner (runner.ts: runs history,
// resume, usage ledger) and the library. The app's main process is replaced by a fake `api` that does the real thing
// where it can, inside a scratch folder:
//   - files: real reads and writes (atomic, like electron/editors/openSave.cjs file:write) under the scratch folder;
//   - HTTP, Fetch, MCP: the real main-process code (electron/core/connect/web.cjs, mcpClient.cjs) against stand-in servers;
//   - Send email, drafts and replies: the real electron/core/connect/outbound.cjs (message building, attachments) with a
//     stand-in Gmail that keeps what it got;
//   - the AI: a stand-in provider (api.assistant.send for AI: Write/Summarize/Extract/Classify, and the AI step's chat)
//     that can answer, fail, hang, send malformed JSON or rate-limit;
//   - school, contacts, calendar, Google status: sample data.
// Editors (documents, sheets open in tabs, video) aren't here: steps that drive an editor are run in the real app.
//
//   const app = await makeApp();   app.K: the bundle; app.api: the fake; app.dir: the scratch folder.
import { outPath } from '../../../scripts/harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { bundleWith, src, root } from './stubBundle.mjs';

const require = createRequire(import.meta.url);

// ---------- The browser bits the app code touches ----------
globalThis.window ??= globalThis;
if (!globalThis.localStorage) {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

// ---------- The stand-in AI ----------
/**
 * How the stand-in AI answers, set per test: a function (req) → { text?, data?, error?, hang?, status? } or one of the
 * named modes. `req`: { system, prompt, schema, feature, model }.
 */
export const ai = { mode: 'echo', calls: [], answer: null };
function aiAnswer(req) {
  ai.calls.push(req);
  if (typeof ai.answer === 'function') return ai.answer(req);
  switch (ai.mode) {
    case 'error':
      return { error: 'The AI service answered 500: internal error.' };
    case 'overloaded':
      return { error: 'Kea’s AI is busy right now (429). Try again in a minute.' };
    case 'hang':
      return { hang: true };
    case 'empty':
      return { text: '' };
    case 'malformed':
      return { text: '{"name": "Ann", "amount": 12', noTool: true };
    default: {
      // A plausible answer: for a schema, every property filled from the prompt; otherwise a short text.
      if (req.schema) {
        const props = req.schema.properties || {};
        const data = {};
        for (const [k, p] of Object.entries(props)) {
          if (p.enum) data[k] = p.enum[0];
          else if (p.type === 'number' || p.type === 'integer') data[k] = 42;
          else if (p.type === 'boolean') data[k] = true;
          else if (p.type === 'array') data[k] = [];
          else data[k] = `${k} from the text`;
        }
        return { data };
      }
      return { text: `AI answer to: ${String(req.prompt).slice(-120)}` };
    }
  }
}

// ---------- Stand-in servers ----------
/** A local HTTP server with routes that behave well and badly. Resolves { base, hits, close }. */
export async function standInServer() {
  const hits = [];
  const hung = new Set();
  const flaky = {};
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      hits.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, headers: req.headers });
      const send = (code, type, text, headers = {}) => {
        res.writeHead(code, { 'content-type': type, ...headers });
        res.end(text);
      };
      const p = u.pathname;
      if (p === '/ok') return send(200, 'application/json', JSON.stringify({ ok: true, items: [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bo' }], echo: body }));
      if (p === '/list') return send(200, 'application/json', JSON.stringify([{ id: 1, name: 'Ann', email: 'ann@example.com' }, { id: 2, name: 'Bo', email: 'bo@example.com' }]));
      if (p === '/unicode') return send(200, 'application/json; charset=utf-8', JSON.stringify({ name: 'Zoë 名前 🦜', text: 'naïve café — “quotes”' }));
      if (p === '/text') return send(200, 'text/plain; charset=utf-8', 'just some text');
      if (p === '/500') return send(500, 'application/json', JSON.stringify({ error: { message: 'internal server error' } }));
      if (p === '/429') return send(429, 'application/json', JSON.stringify({ error: 'rate limited' }), { 'retry-after': '1' });
      if (p === '/404') return send(404, 'text/html', '<h1>Not found</h1>');
      if (p === '/malformed') return send(200, 'application/json', '{"items": [1, 2,');
      if (p === '/html') return send(200, 'text/html; charset=utf-8', '<html><head><title>Stand-in page</title></head><body><main><h1>Prices</h1><p>Basil costs $3. Café crème — €2.</p><table><tr><th>Item</th><th>Price</th></tr><tr><td>Basil</td><td>3</td></tr></table></main></body></html>');
      if (p === '/huge') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const rows = [];
        for (let i = 0; i < 20000; i++) rows.push({ i, name: `row ${i}`, note: 'x'.repeat(40) });
        return res.end(JSON.stringify({ rows }));
      }
      if (p === '/hang') {
        hung.add(res);
        return; // never answers
      }
      if (p === '/slow') return setTimeout(() => send(200, 'application/json', '{"slow":true}'), 1500);
      if (p === '/rss') return send(200, 'application/rss+xml', `<?xml version="1.0"?><rss version="2.0"><channel><title>Stand-in feed</title><item><title>First post</title><link>http://example.com/1</link><description>Hello</description><pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate></item><item><title>Zweiter Beitrag – ü</title><link>http://example.com/2</link><description>Grüße</description><pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`);
      if (p === '/hook') return send(200, 'application/json', '{"ok":true}');
      if (p === '/reset') return req.socket.destroy();
      // Fails the first `fails` times for each key (?k=…&fails=2), then answers.
      if (p === '/flaky') {
        const k = u.searchParams.get('k') || 'x';
        flaky[k] = (flaky[k] || 0) + 1;
        if (flaky[k] <= Number(u.searchParams.get('fails') || 2)) return send(503, 'application/json', JSON.stringify({ error: 'busy, try later' }));
        return send(200, 'application/json', JSON.stringify({ lines: [{ item: 'Basil', qty: 3, price: 2.5 }, { item: 'Mint', qty: 2, price: 1.75 }], tries: flaky[k] }));
      }
      if (p === '/mcp') return mcp(req, res, body);
      if (p === '/mcp-broken') return send(200, 'application/json', '{"jsonrpc":"2.0","id":');
      if (p === '/mcp-500') return send(500, 'text/plain', 'boom');
      send(404, 'text/plain', 'no route');
    });
  });
  // A tiny MCP server (streamable HTTP, JSON answers): tools "add" and "fail".
  function mcp(req, res, body) {
    let m;
    try {
      m = JSON.parse(body || '{}');
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const reply = (result) => {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...result }));
    };
    if (m.method === 'initialize') return reply({ result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stand-in', version: '1' } } });
    if (m.method === 'notifications/initialized') {
      res.writeHead(202);
      return res.end();
    }
    if (m.method === 'tools/list') return reply({ result: { tools: [{ name: 'add', description: 'Adds a and b', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } } }, { name: 'fail', description: 'Always fails', inputSchema: { type: 'object' } }] } });
    if (m.method === 'tools/call') {
      if (m.params?.name === 'add') return reply({ result: { content: [{ type: 'text', text: String(Number(m.params.arguments?.a) + Number(m.params.arguments?.b)) }] } });
      if (m.params?.name === 'fail') return reply({ result: { isError: true, content: [{ type: 'text', text: 'the tool failed on purpose' }] } });
      return reply({ error: { code: -32602, message: `Unknown tool ${m.params?.name}` } });
    }
    reply({ error: { code: -32601, message: 'no such method' } });
  }
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    hits,
    close: () =>
      new Promise((r) => {
        for (const res of hung) res.destroy();
        server.closeAllConnections?.();
        server.close(() => r());
      })
  };
}

/** A stand-in Gmail: what Send email, drafts and replies would have sent (never anything real). */
export const gmail = { sent: [], drafts: [], modified: [], mode: 'ok' };

// ---------- School sample data ----------
export const school = {
  items: [
    { id: 'w1', courseCode: 'BIO 101', type: 'assignment', title: 'Lab report 3', date: '2026-12-10', due: '23:59', points: 20, done: null, links: [{ label: 'Submit', url: 'https://school.example/a' }] },
    { id: 'w2', courseCode: 'MATH 120', type: 'quiz', title: 'Quiz 4 – derivées', date: '2026-12-11', due: '10:00', points: 10, done: null, links: [] },
    { id: 'w3', courseCode: 'HIST 200', type: 'reading', title: 'Read ch. 6', date: '2026-12-12', due: null, points: null, done: null, links: [] }
  ],
  mail: [
    { id: 'm1', course: 'BIO 101', from: 'Kristin Rowan', subject: 'Lab moved to Thursday', at: '2026-12-08T10:00:00Z', read: false, body: 'Hi all, the lab is moved to Thursday at 2pm. Bring goggles.' },
    { id: 'm2', course: 'MATH 120', from: 'Dr. Ng', subject: 'Quiz 4 covers 3.1–3.4', at: '2026-12-08T11:00:00Z', read: false, body: 'Quiz 4 covers sections 3.1 to 3.4. No calculators.' }
  ]
};

// ---------- The fake main process ----------
function makeApi(dir) {
  const web = require(path.join(root, 'electron/core/connect/web.cjs'));
  const { makeOutbound } = require(path.join(root, 'electron/core/connect/outbound.cjs'));
  const net = require(path.join(root, 'electron/core/connect/net.cjs'));
  const mcpClient = require(path.join(root, 'electron/core/connect/mcpClient.cjs'));
  const credentials = {}; // name → { url, host } (secret web addresses)
  const fakeId = () => `g-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const gmailFail = () => {
    if (gmail.mode === '500') throw new Error('Gmail answered 500: backend error.');
    if (gmail.mode === '429') throw new Error('Gmail says too many requests (429). Try again later.');
    if (gmail.mode === 'auth') throw Object.assign(new Error('Connect Gmail first'), { code: 'NO_ACCOUNT' });
  };
  const outbound = makeOutbound({
    token: async () => 'fake-token',
    gmail: async (raw) => {
      gmailFail();
      const id = fakeId();
      gmail.sent.push({ id, raw: raw.toString('utf8') });
      return { id };
    },
    gmailApi: async (method, p, body, _t, raw) => {
      gmailFail();
      const id = fakeId();
      if (p === '/drafts') gmail.drafts.push({ id, raw: raw ? raw.toString('utf8') : '', body });
      else if (p === '/messages/send') gmail.sent.push({ id, raw: raw ? raw.toString('utf8') : '', body });
      else gmail.modified.push({ method, p, body });
      return p === '/drafts' ? { id, message: { id } } : { id };
    },
    address: (name) => {
      const c = credentials[name];
      if (!c) throw new Error(`There’s no saved web address called “${name}”. Add it in Settings → Connections.`);
      return c;
    },
    request: net.request,
    canModify: () => true
  });
  const writeAtomic = (p, data) => {
    const tmp = `${p}.kea-tmp`;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, p);
    return true;
  };
  const api = {
    credentials,
    /** Every call, in order (op names only), for tests that check nothing was sent. */
    log: [],
    fileExists: async (p) => fs.existsSync(p),
    readFile: async (p) => {
      if (!fs.existsSync(p)) throw new Error(`ENOENT: no such file or directory, open '${p}'`);
      return { data: new Uint8Array(fs.readFileSync(p)), path: p };
    },
    writeFile: async (p, data) => writeAtomic(p, data),
    knownFolders: async () => [{ id: 'documents', path: path.join(dir, 'Documents') }],
    testRunFolder: async () => {
      const f = path.join(dir, 'test-runs', `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`);
      fs.mkdirSync(f, { recursive: true });
      return f;
    },
    listDir: async (p) => fs.readdirSync(p, { withFileTypes: true }).map((d) => ({ name: d.name, path: path.join(p, d.name), dir: d.isDirectory() })),
    context: {
      copyIn: async (to, paths) => {
        fs.mkdirSync(to, { recursive: true });
        const names = [];
        for (const p of paths || []) {
          let name = path.basename(p);
          for (let n = 2; fs.existsSync(path.join(to, name)); n++) name = path.basename(p).replace(/(\.[^.]+)?$/, ` (${n})$1`);
          fs.copyFileSync(p, path.join(to, name));
          names.push(name);
        }
        return names;
      }
    },
    removeRecent: async () => true,
    // The trigger service: no saved events here (as on a PC where nothing has fired yet).
    pipelineTriggers: new Proxy({}, { get: (_t, k) => (k === 'onFire' || k === 'onChanged' || k === 'onFocus' ? () => () => {} : async () => null) }),
    // "My pipelines" (electron/pipelines/library.cjs, the real code) over <scratch>\Kea pipelines; other 'pipelines:biz'
    // operations (Google, places) aren't faked.
    pipelinesBiz: async (op, a = {}) => {
      const L = require(path.join(root, 'electron/pipelines/library.cjs'));
      const lib = path.join(dir, 'Kea pipelines');
      fs.mkdirSync(lib, { recursive: true });
      try {
        const value =
          op === 'library.root' ? lib : op === 'library.tree' ? L.tree(lib) : op === 'library.mkdir' ? L.mkdir(lib, a.parent, a.name) : op === 'library.move' ? L.movePipeline(lib, a.path, a.to, a.name) : op === 'library.find' ? L.find(lib, a.name) : op === 'library.rename' ? L.renameFolder(lib, a.rel, a.name) : op === 'library.remove' ? L.removeFolder(lib, a.rel) : undefined;
        if (value === undefined && !/^library\./.test(op)) return { ok: false, error: `harness: pipelines:biz ${op} isn’t faked here` };
        return { ok: true, value };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      }
    },
    teamFolders: { upload: async () => true },
    usage: { add: async () => true },
    google: { status: async () => ({ connected: true, email: 'me@example.com' }) },
    contacts: { status: async () => ({ connected: false }), search: async () => [] },
    personal: { save: async (ev) => ((api.events ||= []).push(ev), { ok: true, id: fakeId() }) },
    scholar: {
      status: async () => ({ connected: true, site: 'canvas', hasData: true }),
      items: async () => school.items,
      mailList: async () => school.mail.map(({ body, ...m }) => m),
      mailRead: async (id) => school.mail.find((m) => m.id === id) || null
    },
    assistant: {
      stop: async () => true,
      send: async (reqId, req) => {
        api.log.push('ai');
        const user = req.messages?.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n') || '';
        // (Awaited: ai.answer may be async, e.g. the office stress test's bridge to a real AI. 2026-12-09.)
        const a = await aiAnswer({ system: req.system, prompt: user, schema: req.tools?.[0]?.input_schema, feature: req.tags?.feature, model: req.model });
        if (a.hang) return new Promise((r) => api.assistant._hung.push(r));
        if (a.error) return { error: a.error };
        const content = [];
        if (a.text !== undefined && a.text !== '') content.push({ type: 'text', text: a.text });
        if (a.data && req.tools?.length && !a.noTool) content.push({ type: 'tool_use', name: 'give_result', input: a.data });
        if (a.data && (!req.tools?.length || a.noTool)) content.push({ type: 'text', text: JSON.stringify(a.data) });
        return { content, model: req.model, usage: { input_tokens: 100, output_tokens: 20 } };
      },
      _hung: []
    },
    pipelinesWeb: async (op, args = {}) => {
      api.log.push(`web:${op}`);
      // (As electron/core/connect/web.cjs's 'pipelines:web' handler answers: the value, or { error }.)
      // Nothing real is reached: only the stand-in servers on this PC.
      const urls = [args.url, ...(Array.isArray(args.urls) ? args.urls : [])].filter(Boolean).map(String);
      if (urls.some((u) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(u))) return { error: `harness: ${urls.find((u) => !/^https?:\/\/(127\.0\.0\.1|localhost)/i.test(u))} isn’t a stand-in server, so it wasn’t reached` };
      try {
        if (op === 'http') return await web.httpStep(args);
        if (op === 'fetch') return await web.fetchStep(args);
        if (op === 'mcp-tools') return await mcpClient.listTools(args);
        if (op === 'mcp-call') return await mcpClient.callTool(args);
        if (op === 'kea-web-search') return false;
        if (op === 'stop') return web.stop(args.run);
        return { error: `harness: web op ${op} not faked here` };
      } catch (e) {
        return { error: String(e?.message || e).replace(/^Error: /, ''), ...(e?.captcha ? { captcha: e.captcha } : {}) };
      }
    },
    pipelinesOutbound: async (op, args = {}) => {
      api.log.push(`out:${op}`);
      try {
        if (op === 'email') return { ok: true, value: await outbound.email(args) };
        if (op === 'post') return { ok: true, value: await outbound.post(args) };
        if (op === 'reply') return { ok: true, value: await outbound.reply(args) };
        return { ok: false, error: `Unknown operation “${op}”.` };
      } catch (e) {
        return { ok: false, error: String(e?.message || e).replace(/^Error: /, ''), ...(e?.code ? { code: e.code } : {}) };
      }
    },
    onPipelinesLocalState: () => () => {},
    settings: { set: async () => true, get: async () => ({}), all: async () => ({}) }
  };
  return new Proxy(api, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'symbol' || k === 'then') return undefined;
      // (Anything the harness doesn't fake fails loudly, so a test sees which step needs the real app.)
      return async () => {
        throw new Error(`harness: api.${String(k)} isn’t faked here`);
      };
    }
  });
}

const STUBS = {
  'src/lib/api': `export const api = new Proxy({}, { get: (_t, k) => globalThis.__keaApi[k] });`,
  'src/lib/homeBoard': `export const postFeed = (f, mode, keep) => { (globalThis.__feeds ||= []).push({ f, mode, keep }); return f; }; export const forgetFeed = () => {};`,
  // The AI step's chat: the stand-in AI answers into the real assistant store.
  'src/lib/assistant': `
    import { useAssistant, chatOf, patchChat } from '${src('src/components/assistant/assistantStore.ts')}';
    import { editorRegistry, setDirty } from '${src('src/store.ts')}';
    // (globalThis.__keaOwnPlan: steps take the owner's-plan route (hidden chats through ask), as on the owner's PC.)
    export const onKea = () => !globalThis.__keaOwnPlan; export const onOwnPlan = () => !!globalThis.__keaOwnPlan; export const capModel = (m) => m;
    const stops = new Map();
    export function stop(id) { const f = stops.get(id); if (f) f(); }
    export async function ask(chatId, text, opts = {}) {
      const a = await globalThis.__keaAsk({ prompt: text, feature: opts.feature, model: opts.model, chatId });
      if (a.hang) await new Promise((r) => stops.set(chatId, r));
      const items = [...chatOf(chatId).items];
      // (The stand-in can use the chat's tools, as the AI would: { calls: [{ name, input } | { edit: tabId }] }.)
      for (const c of a.calls || []) {
        if (c.edit) { setDirty(c.edit, true); continue; }
        const tool = (editorRegistry.get(chatId)?.ai?.tools || []).find((t) => t.name === c.name);
        const out = tool ? await tool.run(c.input || {}).catch((e) => 'Error: ' + e.message) : 'no such tool';
        items.push({ id: String(Math.random()), kind: 'tool', name: c.name, text: String(out).slice(0, 200), ok: !/^Error/.test(String(out)) });
      }
      if (a.error) items.push({ id: String(Math.random()), kind: 'error', text: a.error });
      else if (!a.hang) items.push({ id: String(Math.random()), kind: 'assistant', text: a.text ?? '' });
      patchChat(chatId, { items, usage: a.usage || { input: 100, output: 20, cached: 0 }, lastModel: 'claude-sonnet-5-5' });
    }
    export default {};`
};

let cached = null;
/** Build (once per process) and set up a scratch app. */
export async function makeApp({ dir } = {}) {
  dir ||= (process.env.KEA_AUDIT_DIR && outPath(process.env.KEA_AUDIT_DIR, 'KEA_AUDIT_DIR')) || fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-audit-'));
  fs.mkdirSync(path.join(dir, 'Documents'), { recursive: true });
  const api = makeApi(dir);
  globalThis.__keaApi = api;
  globalThis.__keaAsk = async (req) => {
    api.log.push('ai');
    return await aiAnswer(req);
  };
  if (!cached) {
    cached = await bundleWith(
      [
        `export * from '${src('packs/pipelines/lib/pure.ts')}';`,
        `import '${src('packs/pipelines/lib/nodes/index.ts')}';`,
        `export { captionNote } from '${src('packs/pipelines/lib/nodes/generate.ts')}';`,
        `export * from '${src('packs/pipelines/lib/templates.ts')}';`,
        `export * from '${src('packs/pipelines/lib/runner.ts')}';`,
        `export * from '${src('packs/pipelines/lib/params.ts')}';`,
        `export * from '${src('src/core/connect/usageLedger.ts')}';`,
        `export { useTabs, editorRegistry, useUi } from '${src('src/store.ts')}';`,
        `export { useSettings } from '${src('src/core/settings/index.ts')}';`,
        `export { setOutbound } from '${src('packs/pipelines/lib/nodes/send.ts')}';`,
        `export { setNotifier } from '${src('packs/pipelines/lib/nodes/task.ts')}';`,
        `export { appError } from '${src('packs/pipelines/lib/appSpecs.ts')}';`,
        `export * from '${src('packs/pipelines/lib/samples.ts')}';`,
        `export { refusalIn } from '${src('packs/pipelines/lib/aiPresets.ts')}';`,
        `export { fileTools } from '${src('src/lib/fileTools.ts')}';`,
        `export { namedOnPurpose } from '${src('src/lib/namedTabs.ts')}';`
      ].join('\n'),
      STUBS
    );
    // The Code step's sandbox, in Node's worker threads (as packs/pipelines/test/flow.test.mjs does).
    cached.setSandboxHost(
      (code, message, ms, onStop) =>
        new Promise((resolve, reject) => {
          const w = new Worker(code, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 64 } });
          let done = false;
          const end = (fn) => {
            if (done) return;
            done = true;
            clearTimeout(t);
            w.terminate();
            fn();
          };
          const t = setTimeout(() => end(() => reject(new Error(`The code took longer than ${Math.round(ms / 1000)} s, so it was stopped.`))), ms);
          onStop(() => end(() => reject(new Error('Stopped.'))));
          w.on('message', (m) => end(() => resolve(String(m))));
          w.on('error', (e) => end(() => reject(e)));
          w.postMessage(message);
        }),
      cached.NODE_PRELUDE
    );
  }
  const K = cached;
  // (The stand-in AI here plays the person's own Claude plan, and these runs have their limits set: the gates themselves
  // are tested in planner.test.mjs.)
  K.setRunGates({ onPlan: () => true, needLimit: false });
  const set = (values) => K.useSettings.setState((s) => ({ values: { ...s.values, ...values } }));
  set({ 'pipelines.notify': false });
  return {
    K,
    api,
    dir,
    set,
    /** A step as the editor makes it. */
    node: (id, type, config = {}, title = id) => ({ id, type, title, x: 0, y: 0, config: { ...K.defaultConfig(type), ...config } }),
    /** A pipeline from steps and [from, to, fromPort?, toPort?] links. */
    flow: (name, nodes, edges = [], extra = {}) => ({ v: 1, name, nodes, edges: edges.map(([from, to, fromPort, toPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}) })), ...extra }),
    /** Save a pipeline file under the scratch folder; returns its path. */
    save(rel, f) {
      const p = path.join(dir, rel.endsWith('.keaflow') ? rel : `${rel}.keaflow`);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, K.serializeFlow(f));
      return p;
    },
    /** The engine directly (no runner), with instant waits. */
    exec: (f, o = {}) => K.executeFlow({ flow: f, execId: `e${Math.random().toString(16).slice(2)}`, trigger: 'manual', host: { tabId: 't', folder: o.folder || path.join(dir, 'Documents'), ask: async () => ({ files: [] }), opened() {}, onStop() {}, ...(o.host || {}) }, stopped: () => false, sleep: async () => {}, ...o })
  };
}
