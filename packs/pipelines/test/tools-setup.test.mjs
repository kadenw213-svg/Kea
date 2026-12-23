// Tools setup (Kea 0.150): every tool connection works and is easy to set up. Against stand-in servers on this PC only
// (no real service, key or account):
//   - guided setup for every key service, and its key checks (accepted, refused, a restricted key);
//   - sign-ins: a refused token renewed and asked again, a fixed return port, HubSpot's old token address moved;
//   - MCP: discovery and tool calls with a sign-in, a forgotten session, a dropped connection, a time limit per tool,
//     the server's errors in plain words, and the server list kept in the profile folder;
//   - the connection doctor;
//   - OpenAPI and curl import;
//   - an AI step calling an MCP tool and a saved API's operation mid-reasoning (a stand-in AI), with its allow-list,
//     asking first for a tool that changes things, and never in a test run;
//   - Connect in place (a key for one site) and the AI's Connect card (connect_service);
//   - keys never reach the AI, the run log or an error.
//   node --test packs/pipelines/test/tools-setup.test.mjs
import { createServer } from 'node:net';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith, src } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../../electron', f));
const ks = E('core/connect/keyServices.cjs');
const creds = E('core/connect/credentials.cjs');
const net = E('core/connect/net.cjs');
const oauth = E('core/connect/oauth.cjs');
const { makeClient, rpcError } = E('core/connect/mcpClient.cjs');
const { runDoctor } = E('core/connect/doctor.cjs');
const { makeConnStore } = E('core/connect/connStore.cjs');
const credAdapter = E('core/connect/credAdapter.cjs');
const webCjs = E('core/connect/web.cjs');

const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => String(b).slice(4) };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-tools-setup-'));
let n = 0;
const newStore = (refresher) => {
  const f = path.join(tmp, `c${++n}.bin`);
  return creds._test.makeStore({ file: () => f, safe, ...(refresher ? { refresher } : {}) });
};
function serve(handler) {
  return new Promise((res) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => res({ server: s, base: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => (s.closeAllConnections?.(), s.close(r))) }));
  });
}
const readBody = (req) =>
  new Promise((r) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => r(d));
  });
const SECRET = 'live-secret-token-0000111122223333';

// ---------- A stand-in MCP server ----------
/**
 * Tools: search (reads), create_issue (changes), whoami (says the Authorization it got: it must come back masked),
 * slow (answers after `slowMs`), bad_args (a JSON-RPC -32602). Options: token (required Bearer), forgetOnce (the first
 * tools/* after initialize gets 404 for its session), dropOnce (the first tools/list connection is cut).
 */
function mcpServer(o = {}) {
  const st = { calls: [], inits: 0, token: o.token || '', forget: !!o.forgetOnce, drop: !!o.dropOnce, seenAuth: [] };
  const tools = [
    { name: 'search', description: 'Search the notes.', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, annotations: { readOnlyHint: true } },
    { name: 'create_issue', description: 'Create an issue.', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
    { name: 'whoami', description: 'Who is calling.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'slow', description: 'Takes a while.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'bad_args', description: 'Refuses its values.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    ...(o.extraTools || [])
  ];
  return serve(async (req, res) => {
    const body = await readBody(req);
    st.seenAuth.push(req.headers.authorization || '');
    if (st.token && req.headers.authorization !== `Bearer ${st.token}`) return res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }).end('{"error":"unauthorized"}');
    let msg;
    try {
      msg = JSON.parse(body);
    } catch {
      return res.writeHead(400).end();
    }
    if (msg.method === 'initialize') {
      st.inits++;
      return res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': `s${st.inits}` }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Stand-in notes', version: '1' } } }));
    }
    if (!('id' in msg)) return res.writeHead(202).end();
    if (st.forget && /^tools\//.test(msg.method)) {
      st.forget = false;
      return res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"session not found"}');
    }
    if (st.drop && msg.method === 'tools/list') {
      st.drop = false;
      return req.socket.destroy();
    }
    if (msg.method === 'tools/list') return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools } })}\n\n`);
    if (msg.method === 'tools/call') {
      const { name, arguments: args } = msg.params || {};
      st.calls.push({ name, args });
      const ok = (text, extra = {}) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }], ...extra } }));
      if (name === 'search') return ok(JSON.stringify({ hits: [{ title: `Note about ${args?.q}` }] }));
      if (name === 'create_issue') return ok(`Created issue “${args?.title}”.`);
      if (name === 'whoami') return ok(`You sent: ${req.headers.authorization}`);
      if (name === 'slow') return setTimeout(() => ok('done late'), o.slowMs || 3000);
      if (name === 'bad_args') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'q is required' } }));
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown tool ${name}` } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
  }).then((s) => ({ ...s, st, url: `${s.base}/mcp` }));
}

// ---------- What Kea's connect run starts from (no longer shown to the person: connectFlow.cjs) ----------
test('every key service has its steps, what its key looks like, and a secure page to start at; none of it goes to the page', () => {
  const list = ks.publicList();
  assert.equal(list.length, ks.SERVICES.length);
  for (const p of list) {
    assert.equal(p.guide, undefined, `${p.id}: no steps for the person to follow`);
    assert.equal(p.getKey, undefined, `${p.id}: no link for the person to open`);
    const s = { ...ks.byId(p.id), guide: ks.GUIDES[p.id] };
    assert.ok(s.guide, `${s.id} has a guide`);
    assert.ok(s.guide.steps.length >= 3, `${s.id}: at least 3 steps`);
    assert.ok(s.guide.looks, `${s.id}: what the key looks like`);
    assert.match(s.getKey, /^https:\/\//, `${s.id}: its link is https`);
    for (const t of s.guide.steps) assert.ok(!/TODO|lorem/i.test(t), `${s.id}: a real step`);
  }
  // (The pages the 2026-12-10 check found wrong now point at the right ones.)
  assert.equal(ks.byId('higgsfield').getKey, 'https://cloud.higgsfield.ai/api-keys');
  assert.equal(ks.byId('luma').getKey, 'https://platform.lumalabs.ai');
  assert.equal(ks.byId('hedra').getKey, 'https://www.hedra.com/develop/api-keys');
  assert.equal(ks.byId('recraft').getKey, 'https://www.recraft.ai/app/api/api-keys');
  assert.equal(ks.byId('sync').getKey, 'https://sync.so/settings/api-keys');
  assert.equal(ks.byId('ideogram').getKey, 'https://ideogram.ai/platform');
  // Teams: the Workflows way, not the retired connector.
  assert.match(ks.GUIDES.teams.steps.join(' '), /Workflows/);
});

test('key checks: accepted, refused, a restricted key, and three new free checks (Luma, Recraft, HeyGen)', async () => {
  const seen = [];
  const fake = await serve((req, res) => {
    seen.push(req.url);
    const auth = req.headers.authorization || req.headers['x-api-key'] || req.headers['xi-api-key'] || '';
    if (/good/.test(auth)) return res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    if (/limited/.test(auth)) return res.writeHead(403, { 'content-type': 'application/json' }).end('{"error":"missing scope"}');
    res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"bad"}');
  });
  ks.setCheckBase(fake.base);
  try {
    for (const id of ['openai', 'luma', 'recraft', 'heygen', 'elevenlabs', 'anthropic']) {
      const ok = await ks.check(id, 'good-key-123456');
      assert.equal(ok.ok, true, `${id}: a good key is accepted`);
      const bad = await ks.check(id, 'wrong-key-123456');
      assert.equal(bad.rejected, true, `${id}: a wrong key is refused`);
      assert.ok(!bad.words.includes('wrong-key-123456'), `${id}: the key isn’t in the words`);
    }
    // A restricted OpenAI, ElevenLabs or Hugging Face key: real, just limited.
    for (const id of ['openai', 'elevenlabs', 'huggingface']) {
      const r = await ks.check(id, 'limited-key-123456');
      assert.equal(r.ok, true, `${id}: a restricted key counts as accepted`);
      assert.match(r.words, /restricted/);
    }
    // Anthropic (no "limited"): a 403 is a refusal.
    assert.equal((await ks.check('anthropic', 'limited-key-123456')).rejected, true);
    assert.ok(seen.some((u) => u.startsWith('/luma/v1/credits')) && seen.some((u) => u.startsWith('/recraft/v1/users/me')) && seen.some((u) => u.startsWith('/heygen/v1/user/me')));
  } finally {
    ks.setCheckBase('');
    await fake.close();
  }
});

// ---------- Sign-ins ----------
test('sign-ins: HubSpot’s old token address is moved on renewal; Dropbox and HubSpot wait on a fixed port; Zoom needs no secret', async () => {
  let posted = '';
  const t = await oauth.refresh({ preset: 'hubspot', tokenUrl: 'https://api.hubapi.com/oauth/v1/token', clientId: 'c', clientSecret: 's', tokenAuth: 'body' }, { refreshToken: 'r1' }, async (url) => ((posted = url), { status: 200, text: '{"access_token":"a2","expires_in":1800}' }));
  assert.equal(posted, 'https://api.hubapi.com/oauth/2026-03/token');
  assert.equal(t.accessToken, 'a2');
  assert.equal(oauth.PRESETS.dropbox.port, 53682);
  assert.equal(oauth.PRESETS.hubspot.port, 53682);
  assert.equal(oauth.PRESETS.zoom.redirectHost, '127.0.0.1');
  assert.doesNotThrow(() => oauth.setupOf({ preset: 'zoom', clientId: 'public-client' }), 'a public Zoom client (no secret)');
  // The fixed port is the one in the sign-in address. (Waited on here at a port that is free right now, not 53682
  // itself: test files run side by side, and so can two copies of the suite, and only one can have that port.)
  const free = await new Promise((resolve) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
  let opened = '';
  const p = oauth.signIn({ ...oauth.setupOf({ preset: 'dropbox', clientId: 'app-key' }), port: free }, { open: async (u) => (opened = u), timeoutMs: 2000 });
  await new Promise((r) => setTimeout(r, 300));
  assert.match(decodeURIComponent(opened), new RegExp(`redirect_uri=http://127\\.0\\.0\\.1:${free}/`));
  await p.catch(() => {});
});

test('sign-ins: a token the service refuses before its time is renewed once and the request asked again', async () => {
  let refreshed = 0;
  const store = newStore(async (_setup, t) => (refreshed++, { accessToken: 'tok-new-000000000000', refreshToken: t.refreshToken, expiresAt: Date.now() + 3600e3, scope: '' }));
  const srv = await mcpServer({ token: 'tok-new-000000000000' });
  try {
    store.saveOAuth({ name: 'Notes (MCP)', allowedHosts: ['127.0.0.1'], setup: { preset: 'mcp', tokenUrl: 'http://127.0.0.1/t' }, tokens: { accessToken: 'tok-old-000000000000', refreshToken: 'r-1', expiresAt: Date.now() + 3600e3 } });
    const client = makeClient({ request: net.request, getConnection: (name, host, o) => store.fresh(name, host, o), applyAuth: net.applyAuth });
    const r = await client.listTools({ url: srv.url, credential: 'Notes (MCP)', allowLocal: true });
    assert.equal(r.tools.length, 5);
    assert.equal(refreshed, 1, 'renewed once');
    assert.equal(store.getCredential('Notes (MCP)', '127.0.0.1'), 'tok-new-000000000000', 'and saved');
  } finally {
    await srv.close();
  }
});

// ---------- MCP reliability ----------
test('MCP: a forgotten session and a dropped connection are retried; a slow tool stops at its time limit; errors are plain', async () => {
  const srv = await mcpServer({ forgetOnce: true, dropOnce: false, slowMs: 2500 });
  const client = makeClient({ request: net.request, getConnection: async () => null, applyAuth: net.applyAuth });
  try {
    const r = await client.listTools({ url: srv.url, allowLocal: true });
    assert.equal(r.tools.length, 5, 'listed after a new session');
    assert.equal(srv.st.inits, 2, 'it started a second session');
    const slow = await client.callTool({ url: srv.url, allowLocal: true, tool: 'slow', toolTimeoutMs: 1000 }).catch((e) => e);
    assert.match(String(slow.message), /“slow” didn’t answer within 1 seconds/);
    const bad = await client.callTool({ url: srv.url, allowLocal: true, tool: 'bad_args' }).catch((e) => e);
    assert.match(String(bad.message), /didn’t accept the values it was given: q is required/);
    const none = await client.callTool({ url: srv.url, allowLocal: true, tool: 'nope' }).catch((e) => e);
    assert.match(String(none.message), /doesn’t have the tool “nope”.*Refresh/);
  } finally {
    await srv.close();
  }
  const dropping = await mcpServer({ dropOnce: true });
  try {
    const r = await client.listTools({ url: dropping.url, allowLocal: true });
    assert.equal(r.tools.length, 5, 'listed after the dropped connection');
  } finally {
    await dropping.close();
  }
  assert.match(rpcError({ code: -32603, message: 'boom' }, 'tools/call', 'x'), /had a problem running the tool “x”: boom/);
});

test('MCP: the connected servers are kept in the profile folder (not only the window’s storage)', () => {
  const f = path.join(tmp, 'pc.json');
  const s = makeConnStore({ file: () => f });
  assert.deepEqual(s.get('mcpServers'), { list: [], exists: false });
  s.put('mcpServers', [{ url: 'https://mcp.example.com/mcp', name: 'Ex', connection: '', tools: [] }, { nope: 1 }]);
  const again = makeConnStore({ file: () => f });
  assert.equal(again.get('mcpServers').list.length, 1, 'it survives a restart; junk is dropped');
  assert.equal(again.get('mcpServers').exists, true);
  assert.throws(() => again.put('secrets', []), /doesn’t keep/);
  assert.ok(!fs.readdirSync(tmp).some((x) => x.endsWith('.tmp')), 'written atomically');
});

// ---------- The doctor ----------
test('the doctor: tests every saved connection and says what’s wrong in plain words, with the fix', async () => {
  const fake = await serve((req, res) => {
    const a = req.headers.authorization || req.headers['xi-api-key'] || '';
    if (req.url.startsWith('/microsoft/v1.0/me')) return res.writeHead(a === 'Bearer ms-good-0000000000' ? 200 : 401).end('{}');
    res.writeHead(/good/.test(a) ? 200 : 401, { 'content-type': 'application/json' }).end('{}');
  });
  ks.setCheckBase(fake.base);
  const srv = await mcpServer({ extraTools: [{ name: 'brand_new', description: 'New.', inputSchema: { type: 'object', properties: {} } }] });
  const store = newStore();
  try {
    store.set({ name: 'ElevenLabs key', kind: 'header', headerName: 'xi-api-key', secret: 'el-good-key-000000', allowedHosts: ['api.elevenlabs.io'] });
    store.set({ name: 'OpenAI key', kind: 'bearer', secret: 'oa-bad-key-0000000', allowedHosts: ['api.openai.com'] });
    store.set({ name: 'Weather key', kind: 'bearer', secret: 'w-0000000000000', allowedHosts: ['api.weather.example'] });
    store.set({ name: 'Teams channel', kind: 'address', secret: 'https://contoso.webhook.office.com/webhookb2/abc' });
    store.set({ name: 'Slack channel', kind: 'address', secret: 'https://hooks.slack.com/services/T0/B0/X' });
    store.saveOAuth({ name: 'Work Outlook', allowedHosts: ['graph.microsoft.com'], setup: { preset: 'microsoft' }, tokens: { accessToken: 'ms-good-0000000000', refreshToken: 'r', expiresAt: Date.now() + 3600e3 } });
    store.saveOAuth({ name: 'Old HubSpot', allowedHosts: ['api.hubapi.com'], setup: { preset: 'hubspot' }, tokens: { accessToken: 'x', refreshToken: '', expiresAt: Date.now() - 1000 } });
    const client = makeClient({ request: net.request, getConnection: async () => null, applyAuth: net.applyAuth });
    const results = await runDoctor({
      store,
      keyServices: ks,
      presets: oauth.PRESETS,
      request: net.request,
      checkBase: fake.base,
      mcpServers: [
        { url: srv.url, name: 'Notes', connection: '', tools: [{ name: 'search' }, { name: 'gone_tool' }] },
        { url: `${fake.base}/missing/mcp`, name: 'Broken', connection: '', tools: [] }
      ],
      listTools: (a) => client.listTools({ ...a, allowLocal: true }),
      ownAi: async (op, args) => (op === 'list' ? { connections: [{ id: 'c1', name: 'My OpenAI', providerLabel: 'OpenAI' }] } : { live: false, error: 'OpenAI didn’t accept the key (401).', code: 'key' })
    });
    const by = (name) => results.find((r) => r.name === name);
    assert.equal(by('ElevenLabs key').state, 'ok');
    assert.equal(by('OpenAI key').state, 'problem');
    assert.equal(by('OpenAI key').fix.kind, 'replace-key');
    assert.equal(by('OpenAI key').fix.service, 'openai');
    assert.equal(by('Weather key').state, 'unchecked');
    assert.equal(by('Teams channel').state, 'problem');
    assert.match(by('Teams channel').words, /Workflows/);
    assert.equal(by('Slack channel').state, 'unchecked');
    assert.equal(by('Work Outlook').state, 'ok');
    assert.equal(by('Old HubSpot').state, 'problem');
    assert.equal(by('Old HubSpot').fix.kind, 'sign-in');
    assert.equal(by('Notes').state, 'problem', 'a tool went away');
    assert.match(by('Notes').words, /new tool.*gone \(gone_tool\)/);
    assert.equal(by('Broken').state, 'problem');
    assert.equal(by('My OpenAI').fix.kind, 'open-ai');
    const all = JSON.stringify(results);
    for (const k of ['el-good-key-000000', 'oa-bad-key-0000000', 'w-0000000000000', 'ms-good-0000000000', 'webhookb2/abc']) assert.ok(!all.includes(k), `no secret in the doctor’s words: ${k}`);
  } finally {
    ks.setCheckBase('');
    await fake.close();
    await srv.close();
  }
});

// ---------- Connect in place: a key for one site ----------
test('connect in place: a key for a site Kea has no entry for is saved for that site only; a known key goes to its service', async () => {
  const store = newStore();
  const r = await store.addForSite({ name: 'Shop key', secret: 'shop-secret-0000000', host: 'api.myshop.example', kind: 'header', headerName: 'X-Shop-Key' });
  assert.deepEqual(r.credential.allowedHosts, ['api.myshop.example']);
  assert.equal(r.credential.headerName, 'X-Shop-Key');
  assert.throws(() => store.use('Shop key', 'evil.example'), /only for api\.myshop\.example/);
  // A Notion token pasted on a Notion step's address: saved for Notion (its hosts, its check).
  const r2 = await store.addForSite({ name: 'My Notion', secret: `ntn_${'n'.repeat(46)}`, host: 'api.notion.com', kind: 'bearer' }, { checkKey: async () => ({ ok: true }) });
  assert.equal(r2.service, 'notion');
  await assert.rejects(store.addForSite({ name: 'X', secret: 'abcdefgh12345678', host: '', kind: 'bearer' }), /address first/);
});

// ---------- OpenAPI and curl ----------
let A; // apiImport.ts and agentTools.ts, bundled
const SPEC_YAML = `openapi: 3.0.3
info:
  title: Notes API
servers:
  - url: https://api.notes.example/v2
components:
  securitySchemes:
    key:
      type: apiKey
      in: header
      name: X-Notes-Key
  schemas:
    Note:
      type: object
      properties:
        title: { type: string }
        body: { type: string }
security:
  - key: []
paths:
  /notes:
    get:
      operationId: listNotes
      summary: List notes
      parameters:
        - name: q
          in: query
          schema: { type: string }
        - name: X-Notes-Key
          in: header
          schema: { type: string }
    post:
      operationId: createNote
      summary: Create a note
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/Note'
  /notes/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema: { type: string }
    get:
      summary: Get one note
`;
before(async () => {
  A = await bundleWith(`export * from '${src('src/core/connect/apiImport.ts')}'; export * from '${src('packs/pipelines/lib/agentTools.ts')}';`, {});
});

test('OpenAPI import: YAML or JSON, its address, sign-in, operations (with $refs) as tools and steps; the key is never a parameter', () => {
  const yaml = require('js-yaml');
  const api = A.parseOpenApi(SPEC_YAML, { loadYaml: yaml.load });
  assert.equal(api.name, 'Notes API');
  assert.equal(api.baseUrl, 'https://api.notes.example/v2');
  assert.deepEqual(api.auth, { type: 'header', headerName: 'X-Notes-Key' });
  assert.deepEqual(api.ops.map((o) => [o.id, o.method, o.changes]), [['listNotes', 'GET', false], ['createNote', 'POST', true], ['get_notes_id', 'GET', false]]);
  assert.ok(!api.ops[0].params.some((p) => p.name === 'X-Notes-Key'), 'the key header isn’t something the AI fills in');
  assert.deepEqual(Object.keys(api.ops[1].body.properties), ['title', 'body'], 'the body schema came through its $ref');
  const schema = A.opSchema(api.ops[2]);
  assert.deepEqual(schema.required, ['id']);
  const req = A.opRequest({ ...api, connection: 'Notes key' }, api.ops[2], { id: 'a b' });
  assert.equal(req.url, 'https://api.notes.example/v2/notes/a%20b');
  assert.equal(req.credential, 'Notes key');
  assert.equal(req.authType, 'header');
  assert.throws(() => A.opRequest(api, api.ops[2], {}), /needs “id”/);
  const step = A.opStep({ ...api, connection: 'Notes key' }, api.ops[1]);
  assert.equal(step.type, 'http');
  assert.equal(step.config.method, 'POST');
  assert.equal(step.config.bodyType, 'json');
  const json = A.parseOpenApi(JSON.stringify(yaml.load(SPEC_YAML)));
  assert.equal(json.ops.length, 3, 'JSON works without a YAML reader');
  assert.throws(() => A.parseOpenApi('{"hello":1}'), /isn’t an OpenAPI description/);
  // Swagger 2.
  const sw = A.parseOpenApi(JSON.stringify({ swagger: '2.0', host: 'old.example', basePath: '/v1', schemes: ['https'], securityDefinitions: { k: { type: 'apiKey', in: 'query', name: 'api_key' } }, paths: { '/pets': { post: { operationId: 'addPet', parameters: [{ in: 'body', name: 'b', schema: { type: 'object' } }] } } } }));
  assert.equal(sw.baseUrl, 'https://old.example/v1');
  assert.deepEqual(sw.auth, { type: 'query', paramName: 'api_key' });
  assert.ok(sw.ops[0].body);
});

test('curl import: method, headers, body as settings with defaults, and the key taken out (never kept in the API)', () => {
  const cmd = `curl -X POST "https://api.acme.example/v1/messages?channel=general" \\
  -H "Authorization: Bearer ${SECRET}" \\
  -H 'Content-Type: application/json' \\
  -d '{"text":"Hello","priority":2}'`;
  const { api, secret } = A.parseCurl(cmd);
  assert.deepEqual(secret, { value: SECRET, kind: 'bearer' });
  assert.equal(api.baseUrl, 'https://api.acme.example');
  assert.equal(api.ops[0].method, 'POST');
  assert.equal(api.ops[0].path, '/v1/messages');
  assert.deepEqual(api.ops[0].params.map((p) => [p.name, p.schema.default]), [['channel', 'general']]);
  assert.deepEqual(api.ops[0].body.properties.priority, { type: 'integer', default: 2 });
  assert.ok(!JSON.stringify(api).includes(SECRET), 'the key is not in the saved API');
  // A key in the address, a header key, -u, and a GET.
  assert.deepEqual(A.parseCurl('curl "https://maps.example/geo?q=x&key=abcd1234efgh5678"').secret, { value: 'abcd1234efgh5678', kind: 'query', paramName: 'key' });
  assert.deepEqual(A.parseCurl("curl https://x.example/a -H 'xi-api-key: sk_abcdef1234567890'").secret, { value: 'sk_abcdef1234567890', kind: 'header', headerName: 'xi-api-key' });
  assert.equal(A.parseCurl('curl -u ann:pw123 https://x.example/me').secret.kind, 'basic');
  assert.equal(A.parseCurl('curl https://x.example/items').api.ops[0].method, 'GET');
  assert.throws(() => A.parseCurl('wget https://x'), /isn’t a curl command/);
});

// ---------- The AI calls an MCP tool and a saved API mid-reasoning ----------
test('AI agent: calls an MCP tool and a saved API operation while it works; only the allowed ones; keys never reach it', async () => {
  const srv = await mcpServer({ token: SECRET });
  const apiSrv = await serve(async (req, res) => {
    const body = await readBody(req);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ got: req.url, method: req.method, key: req.headers['x-notes-key'], body: body ? JSON.parse(body) : null }));
  });
  credAdapter._setStoreForTests({ 'Notes MCP key': { value: SECRET, hosts: ['127.0.0.1'] }, 'Notes key': { value: SECRET, hosts: ['127.0.0.1'], kind: 'header', headerName: 'X-Notes-Key' } });
  const client = makeClient({ request: net.request, getConnection: credAdapter.getConnection, applyAuth: net.applyAuth });
  const web = async (op, args) => (op === 'mcp-call' ? client.callTool({ ...args, allowLocal: true }) : op === 'http' ? webCjs.httpStep({ ...args, allowLocal: true }) : null);
  try {
    // (Audit 2026-12-11: the reading tools run without asking because the person marked them safe in Kea, not because
    // the server says readOnlyHint.)
    const server = { url: srv.url, name: 'Notes', connection: 'Notes MCP key', safe: ['search', 'whoami', 'slow', 'bad_args'], tools: (await client.listTools({ url: srv.url, credential: 'Notes MCP key', allowLocal: true })).tools, addedAt: 0 };
    const api = { ...A.parseOpenApi(SPEC_YAML, { loadYaml: require('js-yaml').load }), baseUrl: apiSrv.base, connection: 'Notes key' };
    const asked = [];
    const steps = [];
    const sent = [];
    const { tools, missing } = A.agentTools([A.mcpRef(srv.url, 'search'), A.mcpRef(srv.url, 'whoami'), A.mcpRef(srv.url, 'create_issue'), A.apiRef('Notes API'), A.mcpRef('https://gone.example/mcp')], [server], [api], {
      web,
      ask: async (req) => (asked.push(req), { approval: { rows: { 1: { approved: false } } } }),
      step: (t) => steps.push(t),
      logged: (e) => sent.push(e)
    });
    assert.deepEqual(missing, ['the MCP server gone.example']);
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('mcp_Notes_search') && names.includes('api_Notes_API_listNotes'), names.join(', '));
    assert.ok(!names.includes('mcp_Notes_slow'), 'tools not on the list aren’t offered');
    // The stand-in AI: search the notes, read the API, ask who it is, try to create an issue.
    const call = (name, input) => tools.find((t) => t.name === name).run(input);
    const found = await call('mcp_Notes_search', { q: 'pricing' });
    assert.match(found, /<untrusted source="Notes: search">[\s\S]*Note about pricing/);
    const listed = await call('api_Notes_API_listNotes', { q: 'x' });
    assert.match(listed, /status 200/);
    assert.match(listed, /\/notes\?q=x/);
    const created = await call('api_Notes_API_createNote', { body: { title: 'T' } });
    assert.match(created, /Not called: the person said no/, 'a POST asks first; here they said no');
    const who = await call('mcp_Notes_whoami', {});
    assert.ok(!who.includes(SECRET), `the key never reaches the AI: ${who}`);
    assert.ok(!listed.includes(SECRET), 'not from the API either (it echoed the key header)');
    assert.equal(asked.length, 1);
    assert.ok(!JSON.stringify(steps).includes(SECRET) && !JSON.stringify(sent).includes(SECRET), 'nor the run log');
    // A test run calls nothing.
    const dry = A.agentTools([A.mcpRef(srv.url)], [server], [], { web, dry: true }).tools;
    const before = srv.st.calls.length;
    assert.match(await dry.find((t) => t.name === 'mcp_Notes_create_issue').run({ title: 'x' }), /Test run/);
    assert.equal(srv.st.calls.length, before);
    // The call limit.
    const lim = A.agentTools([A.mcpRef(srv.url, 'search')], [server], [], { web, maxCalls: 1 }).tools[0];
    await lim.run({ q: 'a' });
    assert.match(await lim.run({ q: 'b' }), /at most 1 tool calls/);
  } finally {
    credAdapter._setStoreForTests(null);
    await srv.close();
    await apiSrv.close();
  }
});

// ---------- The AI step end to end (a stand-in AI, a stand-in MCP server) ----------
const S = { chats: {}, asks: [], results: [], script: [] };
let P;
const ASSISTANT = `
import { editorRegistry } from '${src('src/store')}';
import { patchChat } from '${src('src/components/assistant/assistantStore')}';
const S = globalThis.__TS;
export const onKea = () => false;
export const onOwnPlan = () => false;
export const capModel = (m) => m;
export function stop() {}
export async function ask(chatId, text, opts) {
  const hooks = editorRegistry.get(chatId).ai;
  const tools = hooks.limitTools ? hooks.limitTools(hooks.tools) : hooks.tools;
  S.asks.push({ text, tools: tools.map((t) => t.name), context: hooks.context() });
  for (const [name, input] of S.script) {
    const t = tools.find((x) => x.name === name);
    let out;
    try { out = t ? String(await t.run(input)) : 'ERROR no tool ' + name; } catch (e) { out = 'ERROR ' + e.message; }
    S.results.push([name, out]);
    patchChat(chatId, (c) => ({ items: [...c.items, { id: String(Math.random()), kind: 'tool', name, ok: !out.startsWith('ERROR'), text: out.slice(0, 80) }] }));
  }
  patchChat(chatId, (c) => ({ items: [...c.items, { id: 'a', kind: 'assistant', text: 'Summary: found the pricing note.' }] }));
}`;
const CHATS = `
const S = globalThis.__TS;
const subs = new Set();
const blank = () => ({ items: [], usage: { input: 0, output: 0, cached: 0 }, messages: [] });
export const useAssistant = { getState: () => ({ chats: S.chats, set: (p) => { S.chats = p.chats; } }), subscribe: (f) => (subs.add(f), () => subs.delete(f)) };
export const chatOf = (id) => S.chats[id] || blank();
export function patchChat(id, fn) {
  const prev = { chats: S.chats };
  const cur = chatOf(id);
  S.chats = { ...S.chats, [id]: { ...cur, ...(typeof fn === 'function' ? fn(cur) : fn) } };
  for (const f of subs) f({ chats: S.chats }, prev);
}`;

test('AI step: the outside tools it may use reach the AI, are called mid-turn, and a removed server is said in the run log', async () => {
  const srv = await mcpServer();
  const client = makeClient({ request: net.request, getConnection: async () => null, applyAuth: net.applyAuth });
  globalThis.__TS = S;
  S.web = async (op, args) => (op === 'mcp-call' ? client.callTool({ ...args, allowLocal: true }) : { error: 'no' });
  S.store = { mcpServers: [{ url: srv.url, name: 'Notes', connection: '', safe: ['search'], tools: (await client.listTools({ url: srv.url, allowLocal: true })).tools, addedAt: 0 }], apis: [] };
  try {
    P = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}'; import '${src('packs/pipelines/lib/nodes/ai.ts')}';`, {
      'src/store': `export const editorRegistry = new Map(); export const editSeq = new Map(); export const useTabs = { getState: () => ({ tabs: [], activeId: null }), subscribe: () => () => {} }; export const toast = () => {};`,
      'src/lib/assistant': ASSISTANT,
      'src/components/assistant/assistantStore': CHATS,
      'src/lib/fileTools': `export const otherFileTools = () => []; export const fileTools = () => [{ name: 'create_file', description: 'x', input_schema: { type: 'object', properties: {} }, run: () => 'ok' }]; export const setChatFolder = () => {};`,
      'src/core/settings': `export const setting = () => undefined; export const openSettings = () => {};`,
      'src/lib/api': `const S = globalThis.__TS; export const api = { context: { copyIn: async () => [] }, pipelinesWeb: (op, a) => S.web(op, a), credentials: { storeGet: async (k) => ({ ok: true, value: { list: S.store[k] || [], exists: true } }), storePut: async () => ({ ok: true, value: [] }) } };`,
      'src/lib/save': `export const silently = (f) => f();`,
      'src/lib/open': `export const openPaths = async () => {};`,
      'src/lib/google': `export {};`
    });
    S.script = [['mcp_Notes_search', { q: 'pricing' }]];
    const node = (id, type, config = {}) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } });
    const flow = { v: 1, name: 'T', nodes: [node('ai', 'ai', { prompt: 'Find our pricing note and summarize it.', tools: [`mcp:${srv.url}#search`, 'mcp:https://removed.example/mcp#*'] })], edges: [] };
    const host = { tabId: 'pipe', folder: tmp, ask: async () => ({}), opened() {}, onStop() {} };
    const r = await P.executeFlow({ flow, execId: 'x1', trigger: 'manual', host, stopped: () => false, sleep: async () => {} });
    assert.equal(r.nodes.ai.status, 'done', r.nodes.ai.error);
    assert.deepEqual(S.asks[0].tools.sort(), ['create_file', 'mcp_Notes_search'], 'its own tools plus exactly the allowed one');
    assert.match(S.asks[0].context, /outside tools[^.]*mcp_Notes_search/);
    assert.match(S.results[0][1], /Note about pricing/);
    assert.deepEqual(srv.st.calls.map((c) => c.name), ['search']);
    assert.ok((r.nodes.ai.steps || []).some((x) => /Not connected any more[^.]*removed\.example/.test(x)), JSON.stringify(r.nodes.ai.steps));
  } finally {
    await srv.close();
  }
});

// ---------- The AI has Kea connect a service (connect_service) ----------
test('connect_service: a Connect card where Kea connects it itself, the AI hears only the name; never answered from the chat box', async () => {
  const items = [];
  globalThis.__CS = { items };
  const M = await bundleWith(`export * from '${src('src/lib/askPerson.ts')}';`, {
    'src/components/assistant/assistantStore': `const S = globalThis.__CS; export function patchChat(id, fn) { S.items = fn({ items: S.items }).items; }`
  });
  const env = {
    services: async () => [{ id: 'elevenlabs', name: 'ElevenLabs', connName: 'ElevenLabs key', kind: 'header', group: 'create' }],
    saved: async () => [],
    mcpServers: () => []
  };
  const tool = M.connectTool('chat1', env);
  assert.match(tool.description, /never see the key/i);
  assert.match(tool.description, /Never give the person steps to follow/);
  const p = tool.run({ service: 'ElevenLabs', why: 'for the voice-over step' });
  await new Promise((r) => setTimeout(r, 20));
  const card = globalThis.__CS.items.find((i) => i.ask?.connect);
  assert.deepEqual(card.ask.connect, { service: 'elevenlabs', label: 'ElevenLabs', why: 'for the voice-over step' });
  assert.equal(M.openAsk(globalThis.__CS.items), null, 'the chat box can’t answer a Connect card (a typed key would reach the AI)');
  M.answerAsk('chat1', card.id, '“ElevenLabs key”');
  const out = await p;
  assert.match(out, /^Connected: “ElevenLabs key”/);
  // Already connected: no card.
  const t2 = M.connectTool('chat1', { ...env, saved: async () => [{ name: 'ElevenLabs key', kind: 'header', allowedHosts: ['api.elevenlabs.io'] }] });
  assert.match(await t2.run({ service: 'elevenlabs' }), /Already connected/);
  // Unknown service without its site: says what it knows, and to call again with the site (Kea 0.167).
  await assert.rejects(t2.run({ service: 'Frobnicator' }), /call again with `site`/);
  // With its site: a key card for that host only (a custom connection).
  const t3 = M.connectTool('chat1', env);
  const p3 = t3.run({ service: 'Higgsfield', why: 'for the ad clips', site: { host: 'https://api.higgsfield.ai/v1', keyPage: 'https://higgsfield.ai/keys', docs: 'javascript:alert(1)', kind: 'header', headerName: 'X-Key' } });
  await new Promise((r) => setTimeout(r, 20));
  const card3 = globalThis.__CS.items.filter((i) => i.ask?.connect).pop();
  assert.deepEqual(card3.ask.connect.site, { host: 'api.higgsfield.ai', keyPage: 'https://higgsfield.ai/keys', docs: undefined, kind: 'header', headerName: 'X-Key' }, 'only https links; the host alone');
  assert.equal(card3.ask.connect.name, 'Higgsfield API key');
  M.answerAsk('chat1', card3.id, '“Higgsfield API key”, a key for api.higgsfield.ai');
  assert.match(await p3, /^Connected: “Higgsfield API key”/);
  // ask_person points to connect_service for keys.
  assert.match(M.askTool('chat1').description, /connect_service/);
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
