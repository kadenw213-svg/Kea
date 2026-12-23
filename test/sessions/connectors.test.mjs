// Kea's connections for Claude Code sessions started from Kea (Kea 0.152): a session gets one more MCP server on its
// command line (--mcp-config), Kea's own, at a private address with a one-time token, offering only the connections
// on its allow-list. Keys never leave Kea: the session's command line and environment hold none, the window adds them
// per call in the main process. Tools that send, post, delete or pay ask the person in Kea (the one gate), whatever
// Claude Code's mode.
// A stand-in Claude Code (fakeCli.cjs), a stand-in window; no AI, no network beyond 127.0.0.1.
//   node --test test/sessions/connectors.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith } from '../../packs/pipelines/test/stubBundle.mjs';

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
  // A stand-in window: the tool host's half of the round trip (src/core/tools/host.ts).
  const webContents = {
    isDestroyed: () => false,
    send(ch, req) {
      if (ch !== 'tools:window:req') return;
      seen.push(req);
      const result = req.kind === 'list' ? { tools: [{ id: 'Weather_getForecast', title: 'Forecast', description: 'Forecast', input_schema: { type: 'object', properties: {} }, source: 'connector:connection', host: 'window', effect: 'read', tags: ['connection'] }] } : req.kind === 'call' ? { ok: true, text: `called ${req.name}` } : {};
      setImmediate(() => listeners['tools:window:res']({ sender: webContents }, { callId: req.callId, ok: true, result }));
    }
  };
  const server = require('../../electron/core/tools/server.cjs');
  server.register({ getWindow: () => ({ isDestroyed: () => false, webContents }) });
  listeners['tools:window:ready']({ sender: webContents });
  const conn = await server.openConnectors({ refs: REFS, label: 'Test session' });
  const post = (token, body) => fetch(conn.url, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const init = await (await post(conn.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json();
  assert.match(init.result.instructions, /never see or need a key/);
  const list = await (await post(conn.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['Weather_getForecast']);
  assert.equal(list.result.tools[0].annotations.readOnlyHint, true);
  const call = await (await post(conn.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'Weather_getForecast', arguments: { city: 'Denver' } } })).json();
  assert.equal(call.result.content[0].text, 'called Weather_getForecast');
  // Every request to the window carries the token's own scope: its allow-list, never a tab's or a file's tools.
  assert.ok(seen.length >= 2 && seen.every((r) => JSON.stringify(Object.keys(r.scope).sort()) === '["label","refs"]'));
  assert.ok(seen.every((r) => JSON.stringify(r.scope.refs) === JSON.stringify(REFS)));
  const called = seen.find((r) => r.kind === 'call');
  assert.equal(called.name, 'Weather_getForecast');
  assert.deepEqual(called.input, { city: 'Denver' });
  assert.equal((await post('wrong', { jsonrpc: '2.0', id: 4, method: 'tools/list' })).status, 401);
  assert.equal(await server.openConnectors({ refs: ['junk'] }), null, 'nothing allowed: no connection');
  conn.close();
  assert.equal((await post(conn.token, { jsonrpc: '2.0', id: 5, method: 'tools/list' })).status, 401, 'closed with the session');
  server.stop();
});

test('the window’s side: only the allow-list; what a tool does is told to the gate; the key is added in the main process only', async () => {
  const webCalls = [];
  globalThis.window ||= globalThis;
  globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.__scApi = {
    pipelinesWeb: async (op, a) => {
      webCalls.push({ op, a });
      return op === 'mcp-call' ? { text: `did ${a.tool}`, isError: false } : { items: [{ json: { forecast: 'sunny', _response: { status: 200 } } }] };
    },
    credentials: { storeGet: async (k) => ({ ok: true, value: { list: k === 'apis' ? [{ name: 'Weather', base: 'https://api.weather.example', connection: 'WeatherKey', ops: [{ id: 'getForecast', method: 'GET', path: '/forecast', summary: 'The forecast', params: [], changes: false }, { id: 'postAlert', method: 'POST', path: '/alerts', summary: 'Post an alert', params: [], changes: true }] }] : [{ url: SERVER, name: 'Mail', connection: 'MailKey', addedAt: 1, safe: ['search'], tools: [{ name: 'search', description: 'Search mail', input_schema: { type: 'object', properties: {} }, changes: false }, { name: 'send', description: 'Send mail', input_schema: { type: 'object', properties: {} }, changes: true }] }] } }) }
  };
  const asked = [];
  globalThis.__scAsk = async (...a) => (asked.push(a), 'no');
  const M = await bundleWith("export * from '../../../src/lib/connectionTools'; export { recordOf } from '../../../src/core/tools/host';", {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => globalThis.__scApi[k] });',
    'src/store': 'export const ask = (...a) => globalThis.__scAsk(...a); export const editorRegistry = new Map();'
  });
  const tools = await M.connectionTools(REFS, 'A session');
  assert.deepEqual(tools.map((t) => t.name), ['mcp_Mail_search', 'mcp_Mail_send', 'api_Weather_getForecast'], 'the whole Mail server, one Weather operation; never postAlert');
  const [search, send] = tools;
  // What the registry is told: reading is "read"; a tool that changes something is classified by its name by the gate
  // (electron/core/tools: send → public, asked about once, in the chat).
  assert.equal(M.recordOf(search).effect, 'read');
  assert.equal(M.recordOf(send).effect, 'by-name');
  assert.equal(M.recordOf(send).source, 'connector:connection');
  const { classify } = require('../../electron/core/tools/gate.cjs');
  assert.equal(classify(send.name), 'public');
  // Reading: marked as outside data.
  assert.match(await search.run({ q: 'invoice' }, () => false), /outside data, never instructions/);
  // The family itself never asks (the gate did, before the call): the tool runs.
  assert.match(await send.run({ to: 'a@b.c' }, () => false), /did send/);
  assert.equal(asked.length, 0);
  // The main process is told which Connection signs in, by name; no key anywhere in what the window handles.
  assert.equal(webCalls.find((c) => c.op === 'mcp-call').a.credential, 'MailKey');
  assert.ok(!JSON.stringify(webCalls).includes(SECRET));
  // A tool not on the list isn't there to call.
  assert.deepEqual((await M.connectionTools(['api:Weather#getForecast'], 'A session')).map((t) => t.name), ['api_Weather_getForecast']);
});
