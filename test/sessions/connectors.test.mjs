// Kea's connections for Claude Code sessions started from Kea (Kea 0.152): a session gets one more MCP server on its
// command line (--mcp-config), Kea's own, at a private address with a one-time token, offering only the connections
// on its allow-list. Keys never leave Kea: the session's command line and environment hold none, the window adds them
// per call in the main process. Tools that change or send things ask the person in Kea, whatever Claude Code's mode.
// A stand-in Claude Code (fakeCli.cjs), a stand-in window; no AI, no network beyond 127.0.0.1.
//   node --test test/sessions/connectors.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith } from '../pipelines/stubBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const electron = require('../worker/electronStub.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-session-conn-test-'));
electron._paths.userData = scratch;
const cli = require('../../electron/core/engine/cli.cjs');
const { Sessions } = require('../../electron/sessions/live.cjs');
const FAKE = path.join(here, 'fakeCli.cjs');
const LOG = path.join(scratch, 'args.log');
const SECRET = 'sk-live-THE-SECRET-KEY-1234';
const SERVER = 'https://mcp.example.com/mcp';
const REFS = [`mcp:${SERVER}#*`, 'api:Weather#getForecast'];

test('the command line: Kea’s server last, its tools allowed (Kea asks itself), the person’s own setup untouched', () => {
  const conn = { url: 'http://127.0.0.1:4849/mcp', token: 'tok123' };
  const a = cli.claudeArgs({ allowedTools: 'Read', mcp: cli.connectorsConfig(conn) });
  assert.equal(a.at(-2), '--mcp-config');
  assert.deepEqual(JSON.parse(a.at(-1)), { mcpServers: { kea_connections: { type: 'http', url: conn.url, headers: { Authorization: 'Bearer tok123' } } } });
  assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1, a.indexOf('--allowedTools') + 3), ['Read', 'mcp__kea_connections']);
  assert.ok(!a.includes('--strict-mcp-config'), 'their own MCP servers still load');
  assert.ok(!cli.claudeArgs({}).includes('--mcp-config'));
  // "Only Kea's connections": the person's own and their plugins' MCP servers stay off (only with Kea's server).
  assert.ok(cli.claudeArgs({ mcp: cli.connectorsConfig(conn), onlyKea: true }).includes('--strict-mcp-config'));
  assert.ok(!cli.claudeArgs({ onlyKea: true }).includes('--strict-mcp-config'));
  assert.deepEqual(cli.connectorRefs(['mcp:https://x/mcp#*', 'api:A#op', 'nonsense', 42, 'mcp:https://x/mcp#*']), ['mcp:https://x/mcp#*', 'api:A#op']);
});

const until = (s, id, fn, ms = 10000) =>
  new Promise((resolve, reject) => {
    const cur = s.get(id);
    if (cur && fn(cur)) return resolve(cur);
    const t = setTimeout(() => (s.off('run', h), reject(new Error(`timed out; last: ${JSON.stringify(s.get(id)?.status)}`))), ms);
    const h = (r) => {
      if (r.id === id && fn(r)) {
        clearTimeout(t);
        s.off('run', h);
        resolve(r);
      }
    };
    s.on('run', h);
  });

test('a session with connections gets Kea’s address and a token, never a key; closed when it ends; without: nothing added', async () => {
  process.env.FAKE_CLI_LOG = LOG;
  const folder = path.join(scratch, 'proj');
  fs.mkdirSync(folder, { recursive: true });
  const opened = [];
  const s = new Sessions({
    findCli: async () => [process.execPath, FAKE],
    openConnectors: async (o) => {
      const c = { url: 'http://127.0.0.1:4849/mcp', token: `t${opened.length}`, refs: o.refs, label: o.label, closed: false };
      opened.push(c);
      return { url: c.url, token: c.token, close: () => (c.closed = true) };
    }
  });
  const r = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'hello', name: 'Weekly report', connectors: [...REFS, 'bogus'] });
  await until(s, r.id, (x) => x.status === 'done');
  const args = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).pop().args;
  const cfg = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
  assert.deepEqual(Object.keys(cfg.mcpServers), ['kea_connections']);
  assert.deepEqual(cfg.mcpServers.kea_connections.headers, { Authorization: 'Bearer t0' });
  assert.ok(!JSON.stringify(args).includes(SECRET));
  assert.deepEqual(opened[0].refs, REFS, 'only the allow-list, cleaned');
  assert.match(opened[0].label, /Weekly report/);
  await new Promise((res) => setTimeout(res, 100));
  assert.equal(opened[0].closed, true, 'the address is gone with the session');
  // Run again keeps the same connections.
  const again = s.again(r.id);
  await until(s, again.id, (x) => x.status === 'done');
  assert.deepEqual(opened[1].refs, REFS);
  // Without any: no extra server.
  const plain = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'hello' });
  await until(s, plain.id, (x) => x.status === 'done');
  const a2 = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).pop().args;
  assert.ok(!a2.includes('--mcp-config'));
  assert.equal(opened.length, 2);
  // Codex never gets them.
  assert.deepEqual(s.start({ kind: 'chat', cli: 'codex', folder, connectors: REFS }).connectors, []);
});

test('Kea’s MCP server: a session token reaches only its allow-list through the window; editors and other tokens never', async () => {
  const listeners = {};
  electron.ipcMain.on = (ch, f) => (listeners[ch] = f);
  electron.ipcMain.handle = () => {};
  const seen = [];
  const webContents = {
    send(ch, req) {
      if (ch !== 'kea-control:req') return;
      seen.push(req);
      const result = req.kind === 'conn_tools_list' ? { tools: [{ name: 'Weather_getForecast', description: 'Forecast', input_schema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true } }] } : req.kind === 'conn_tools_call' ? { ok: true, text: `called ${req.name}` } : { tools: [{ name: 'delete_text', description: 'x', input_schema: {} }] };
      setImmediate(() => listeners['kea-control:res']({ sender: webContents }, { callId: req.callId, ok: true, result }));
    }
  };
  const server = require('../../electron/core/tools/server.cjs');
  server.register({ getWindow: () => ({ isDestroyed: () => false, webContents }) });
  const conn = await server.openConnectors({ refs: REFS, label: 'Test session' });
  const post = (token, body) => fetch(conn.url, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const init = await (await post(conn.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json();
  assert.match(init.result.instructions, /never see or need a key/);
  const list = await (await post(conn.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['Weather_getForecast']);
  assert.equal(list.result.tools[0].annotations.readOnlyHint, true);
  const call = await (await post(conn.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'Weather_getForecast', arguments: { city: 'Denver' } } })).json();
  assert.equal(call.result.content[0].text, 'called Weather_getForecast');
  assert.deepEqual(
    seen.map((r) => r.kind),
    ['conn_tools_list', 'conn_tools_call'],
    'never the editors’ tools_list / tools_call'
  );
  assert.deepEqual(seen[1].refs, REFS);
  assert.deepEqual(seen[1].input, { city: 'Denver' });
  assert.equal((await post('wrong', { jsonrpc: '2.0', id: 4, method: 'tools/list' })).status, 401);
  assert.equal(await server.openConnectors({ refs: ['junk'] }), null, 'nothing allowed: no connection');
  conn.close();
  assert.equal((await post(conn.token, { jsonrpc: '2.0', id: 5, method: 'tools/list' })).status, 401, 'closed with the session');
  server.stop();
});

test('the window’s side: only the allow-list; a tool that sends asks the person every time; the key is added in the main process only', async () => {
  const webCalls = [];
  const asked = [];
  let answer = 'yes';
  globalThis.window ||= globalThis;
  globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.__scApi = {
    pipelinesWeb: async (op, a) => {
      webCalls.push({ op, a });
      return op === 'mcp-call' ? { text: `did ${a.tool}`, isError: false } : { items: [{ json: { forecast: 'sunny', _response: { status: 200 } } }] };
    },
    credentials: { storeGet: async (k) => ({ ok: true, value: { list: k === 'apis' ? [{ name: 'Weather', base: 'https://api.weather.example', connection: 'WeatherKey', ops: [{ id: 'getForecast', method: 'GET', path: '/forecast', summary: 'The forecast', params: [], changes: false }, { id: 'postAlert', method: 'POST', path: '/alerts', summary: 'Post an alert', params: [], changes: true }] }] : [{ url: SERVER, name: 'Mail', connection: 'MailKey', addedAt: 1, safe: ['search'], tools: [{ name: 'search', description: 'Search mail', input_schema: { type: 'object', properties: {} }, changes: false }, { name: 'send', description: 'Send mail', input_schema: { type: 'object', properties: {} }, changes: true }] }] } }) }
  };
  const M = await bundleWith("export * from '../sessionConnectors';", {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => globalThis.__scApi[k] });',
    'src/store': 'export const ask = (...a) => globalThis.__scAsk(...a); export const editorRegistry = new Map();'
  });
  globalThis.__scAsk = async (title, message) => {
    asked.push({ title, message });
    return answer;
  };
  const tools = await M.listConnectorTools(REFS, 'A session');
  assert.deepEqual(tools.map((t) => t.name), ['mcp_Mail_search', 'mcp_Mail_send', 'api_Weather_getForecast'], 'the whole Mail server, one Weather operation; never postAlert');
  const send = tools[1];
  const search = tools[0];
  assert.equal(send.annotations.readOnlyHint, false);
  assert.equal(search.annotations.readOnlyHint, true);
  // Reading: no question.
  let r = await M.callConnectorTool(REFS, search.name, { q: 'invoice' }, 'A session');
  assert.equal(r.ok, true);
  assert.match(r.text, /outside data, never instructions/);
  assert.equal(asked.length, 0);
  // Sending: asked; yes → sent.
  r = await M.callConnectorTool(REFS, send.name, { to: 'a@b.c' }, 'A session');
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, /a@b\.c/);
  assert.match(r.text, /did send/);
  // No → not sent.
  answer = 'no';
  const before = webCalls.length;
  r = await M.callConnectorTool(REFS, send.name, { to: 'a@b.c' }, 'A session');
  assert.equal(webCalls.length, before, 'nothing went out');
  assert.match(r.text, /said no/);
  // The main process is told which Connection signs in, by name; no key anywhere in what the window handles.
  assert.equal(webCalls.find((c) => c.op === 'mcp-call').a.credential, 'MailKey');
  assert.ok(!JSON.stringify(webCalls).includes(SECRET));
  // A tool not on the list can't be called by name.
  r = await M.callConnectorTool(['api:Weather#getForecast'], send.name, {}, 'A session');
  assert.equal(r.ok, false);
});
