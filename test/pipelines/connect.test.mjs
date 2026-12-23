// Connections, the quick way (Kea 0.143): paste any key and Kea knows the service, checks it with a free call and saves
// it under the name the steps look for; and an MCP server connected by its address alone, signing in through the
// server's own sign-in (discovery, app registration, PKCE) when it asks. Everything runs against stand-in servers on
// this PC: no real service, no real key.
//   node --test test/pipelines/connect.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../electron', f));
const ks = E('core/connect/keyServices.cjs');
const creds = E('core/connect/credentials.cjs');
const net = E('core/connect/net.cjs');
const oauth = E('core/connect/oauth.cjs');
const mcpAuth = E('core/connect/mcpAuth.cjs');
const { makeClient } = E('core/connect/mcpClient.cjs');

const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => String(b).slice(4) };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-connect-'));
let n = 0;
const newStore = () => {
  const f = path.join(tmp, `c${++n}.bin`);
  return creds._test.makeStore({ file: () => f, safe });
};
function serve(handler) {
  return new Promise((res) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => res({ server: s, base: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => (s.closeAllConnections?.(), s.close(r))) }));
  });
}
const body = (req) => new Promise((r) => {
  let d = '';
  req.on('data', (c) => (d += c));
  req.on('end', () => r(d));
});

// Made-up keys in each service's shape (none of them real).
const K = {
  anthropic: `sk-ant-api03-${'a1B2'.repeat(20)}`,
  openaiProj: `sk-proj-${'Ab12_-'.repeat(8)}`,
  openaiOld: `sk-${'A'.repeat(20)}T3BlbkFJ${'b'.repeat(20)}`,
  stability: `sk-${'Q9'.repeat(24)}`,
  deepseek: `sk-${'0123456789abcdef'.repeat(2)}`,
  openrouter: `sk-or-v1-${'f'.repeat(64)}`,
  gemini: `AIza${'x'.repeat(35)}`,
  replicate: `r8_${'Z'.repeat(37)}`,
  elevenlabs: `sk_${'ab12'.repeat(12)}`,
  fal: '01234567-89ab-cdef-0123-456789abcdef:0123456789abcdef0123456789abcdef',
  runway: `key_${'9f'.repeat(32)}`,
  github: `ghp_${'q'.repeat(36)}`,
  stripe: `sk_test_${'4'.repeat(30)}`,
  notion: `ntn_${'n'.repeat(46)}`,
  airtable: `patAbCdEfGhIjKlMn.${'e'.repeat(64)}`,
  groq: `gsk_${'g'.repeat(52)}`,
  xai: `xai-${'x'.repeat(80)}`,
  hf: `hf_${'h'.repeat(34)}`,
  slack: 'https://hooks.slack.com/services/T000/B000/XXXXXXXX',
  discord: 'https://discord.com/api/webhooks/123/abc-def'
};

test('pasted keys are recognized by their shape; ambiguous ones list the candidates', () => {
  const one = (t) => {
    const r = ks.recognize(t);
    return r.candidates.length === 1 && r.candidates[0].sure ? r.candidates[0].id : r.candidates.map((c) => c.id).join('|') || r.kind;
  };
  assert.equal(one(K.anthropic), 'anthropic');
  assert.equal(one(K.openaiProj), 'openai');
  assert.equal(one(K.openaiOld), 'openai|stability', 'the older 51-character OpenAI shape also fits Stability AI');
  assert.equal(one(K.stability), 'stability');
  assert.equal(one(K.deepseek), 'deepseek');
  assert.equal(one(K.openrouter), 'openrouter');
  assert.equal(one(K.gemini), 'gemini');
  assert.equal(one(K.replicate), 'replicate');
  assert.equal(one(K.elevenlabs), 'elevenlabs');
  assert.equal(one(K.fal), 'fal');
  assert.equal(one(K.runway), 'runway');
  assert.equal(one(K.github), 'github');
  assert.equal(one(K.stripe), 'stripe');
  assert.equal(one(K.notion), 'notion');
  assert.equal(one(K.airtable), 'airtable');
  assert.equal(one(K.groq), 'groq');
  assert.equal(one(K.xai), 'xai');
  assert.equal(one(K.hf), 'huggingface');
  assert.equal(ks.recognize(K.slack).kind, 'address');
  assert.equal(one(K.slack), 'slack');
  assert.equal(one(K.discord), 'discord');
  // An id:secret pair with no known shape: the services that take one.
  assert.deepEqual(ks.recognize('hfkeyid123:abcdefabcdefabcdefabcd').candidates.map((c) => c.id).sort(), ['fal', 'hedra', 'higgsfield']); // (Kea 0.150: Hedra's keys are id:secret too)
  // An MCP server's address, and things that aren't keys.
  assert.equal(ks.recognize('https://mcp.notion.com/mcp').kind, 'mcp');
  assert.equal(ks.recognize('https://example.com/tools/sse').kind, 'mcp');
  assert.equal(ks.recognize('hello world this is text').kind, 'unknown');
  assert.equal(ks.recognize('short').kind, 'unknown');
  assert.deepEqual(ks.recognize(`zz${'k'.repeat(30)}`), { kind: 'key', candidates: [] });
});

test('the Generate providers’ default connection names and hosts match the quick-add table', async () => {
  const S = await import('esbuild').then((esb) =>
    esb.build({ stdin: { contents: "export { PROVIDERS, connectionOf } from './genSpecs';", resolveDir: path.resolve(here, '../../src/lib/pipelines'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' })
  );
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', S.outputFiles[0].text)(mod, mod.exports, require);
  const { PROVIDERS, connectionOf } = mod.exports;
  for (const p of PROVIDERS) {
    // (Your own service, Kea 0.152: its site and key are the person's own, not in the table.)
    if (p.id === 'local' || p.id === 'custom') continue;
    const s = ks.byId(p.id);
    assert.ok(s, `${p.id} is in the quick-add table`);
    assert.equal(s.connName, connectionOf({ provider: p.id }), `${p.id}: the name the step looks for`);
    for (const h of p.host.split(/,\s*/)) assert.ok(s.hosts.includes(h), `${p.id}: ${h} is allowed`);
  }
});

test('quick add: checks the key with the service’s free call, saves it under the step’s name, never stores a refused key', async () => {
  const seen = [];
  const fake = await serve(async (req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization || req.headers['xi-api-key'] || req.headers['x-api-key'] || '', ver: req.headers['anthropic-version'] || '' });
    const ok = (req.url.startsWith('/elevenlabs/v1/models') && req.headers['xi-api-key'] === K.elevenlabs) || (req.url.startsWith('/anthropic/v1/models') && req.headers['x-api-key'] === K.anthropic) || (req.url.startsWith('/replicate/') && req.headers.authorization === `Bearer ${K.replicate}`);
    if (req.url.startsWith('/higgsfield/requests/')) return res.writeHead(req.headers.authorization === 'Key hfid0001:sec2abcdefabcdefabcd' ? 404 : 401, { 'content-type': 'application/json' }).end('{"detail":"x"}');
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(ok ? '{"data":[]}' : '{"error":"bad key"}');
  });
  ks.setCheckBase(fake.base);
  try {
    const store = newStore();
    const r = await store.quickAdd({ secret: K.elevenlabs });
    assert.equal(r.service, 'elevenlabs');
    assert.equal(r.checked, true);
    assert.equal(r.credential.name, 'ElevenLabs key');
    assert.deepEqual(r.credential.allowedHosts, ['api.elevenlabs.io']);
    assert.equal(r.credential.kind, 'header');
    assert.ok(!JSON.stringify(r).includes(K.elevenlabs), 'the key never comes back');
    assert.equal(store.getCredential('ElevenLabs key', 'api.elevenlabs.io'), K.elevenlabs);
    assert.equal(seen[0].auth, K.elevenlabs);

    // Anthropic: x-api-key with the version header.
    const a = await store.quickAdd({ secret: K.anthropic });
    assert.equal(a.credential.name, 'Anthropic key');
    assert.equal(seen.at(-1).ver, '2023-06-01');

    // A refused key: nothing saved, plain words.
    await assert.rejects(store.quickAdd({ secret: K.replicate.replace('Z', 'Y') }), /didn’t accept this key/);
    assert.ok(!store.list().some((c) => c.name === 'Replicate key'));
    // The same service again with a new key replaces the old one (one "Replicate key").
    await store.quickAdd({ secret: K.replicate });
    await store.quickAdd({ secret: K.replicate });
    assert.equal(store.list().filter((c) => c.name === 'Replicate key').length, 1);

    // Higgsfield: picked by the person (an id:secret pair), checked with an unknown request (404 = key accepted).
    await assert.rejects(store.quickAdd({ secret: 'hfid0001:sec2abcdefabcdefabcd' }), (e) => Array.isArray(e.pick) && e.pick.includes('higgsfield'));
    const h = await store.quickAdd({ secret: 'hfid0001:sec2abcdefabcdefabcd', service: 'higgsfield' });
    assert.equal(h.credential.name, 'Higgsfield key');
    assert.equal(h.checked, true);
    await assert.rejects(store.quickAdd({ secret: 'hfid0001:wrongwrongwrongwrong', service: 'higgsfield', name: 'Other HF' }), /didn’t accept/);

    // A service with no free check is saved, and says so.
    const f = await store.quickAdd({ secret: K.fal });
    assert.equal(f.checked, false);
    assert.match(f.note, /without checking/);
    assert.equal(f.credential.name, 'fal.ai key');

    // A chat webhook: a secret web address, never "tested" (that would post), with a free name each time.
    const s1 = await store.quickAdd({ secret: K.slack });
    const s2 = await store.quickAdd({ secret: `${K.slack}2` });
    assert.deepEqual([s1.credential.name, s2.credential.name, s1.credential.kind], ['Slack channel', 'Slack channel 2', 'address']);
    assert.ok(!seen.some((x) => /slack/.test(x.url)));

    // An MCP address is sent to the MCP connect instead.
    await assert.rejects(store.quickAdd({ secret: 'https://mcp.notion.com/mcp' }), (e) => e.mcp === true);
  } finally {
    ks.setCheckBase('');
    await fake.close();
  }
});

/** A stand-in MCP server that needs a sign-in through its own OAuth (discovery, registration, PKCE, token). */
async function oauthMcp() {
  const st = { registered: [], tokenBodies: [], authorizeQs: [], mcpAuth: [] };
  const TOKEN = 'mcp-access-1';
  const fake = await serve(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (code, v, h = {}) => res.writeHead(code, { 'content-type': 'application/json', ...h }).end(JSON.stringify(v));
    if (u.pathname === '/mcp') {
      st.mcpAuth.push(req.headers.authorization || '');
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${fake.base}/.well-known/oauth-protected-resource/mcp"` });
      const msg = JSON.parse(await body(req));
      if (!msg.id) return res.writeHead(202).end();
      if (msg.method === 'initialize') return json(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'Stand-in CRM', version: '1' }, capabilities: { tools: {} } } });
      if (msg.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'find_leads', description: 'Find leads', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } }] } });
    }
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${fake.base}/mcp`, authorization_servers: [`${fake.base}/auth`], scopes_supported: ['leads.read'] });
    if (u.pathname === '/.well-known/oauth-authorization-server/auth') return json(200, { issuer: `${fake.base}/auth`, authorization_endpoint: `${fake.base}/auth/authorize`, token_endpoint: `${fake.base}/auth/token`, registration_endpoint: `${fake.base}/auth/register`, code_challenge_methods_supported: ['S256'] });
    if (u.pathname === '/auth/register') {
      const b = JSON.parse(await body(req));
      st.registered.push(b);
      return json(201, { client_id: 'kea-client-1', redirect_uris: b.redirect_uris });
    }
    if (u.pathname === '/auth/authorize') {
      st.authorizeQs.push(Object.fromEntries(u.searchParams));
      const back = new URL(u.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'code-xyz');
      back.searchParams.set('state', u.searchParams.get('state'));
      return res.writeHead(302, { location: back.href }).end();
    }
    if (u.pathname === '/auth/token') {
      const b = Object.fromEntries(new URLSearchParams(await body(req)));
      st.tokenBodies.push(b);
      return json(200, { access_token: TOKEN, refresh_token: 'mcp-refresh-1', expires_in: 3600, token_type: 'Bearer' });
    }
    res.writeHead(404).end();
  });
  return { ...fake, st };
}

test('MCP: a server that asks for a sign-in is connected from its address alone (discover, register, PKCE, saved for its host)', async () => {
  const fake = await oauthMcp();
  try {
    const store = newStore();
    const client = makeClient({ request: net.request, applyAuth: net.applyAuth, getConnection: (name, host) => store.fresh(name, host) });
    const deps = { listTools: client.listTools, auth: mcpAuth.makeAuth({ request: net.request }), signIn: (setup, o) => oauth.signIn(setup, { ...o, open: (u) => fetch(u, { redirect: 'follow' }).then((r) => r.text()) }), store };
    const r = await mcpAuth.connect({ url: `${fake.base}/mcp`, name: 'CRM', allowLocal: true }, deps);
    assert.equal(r.server.name, 'Stand-in CRM');
    // (Audit 2026-12-11: the server's readOnlyHint is kept as its claim; Kea decides whether it asks, in the window.)
    assert.deepEqual(r.tools.map((t) => [t.name, t.changes, t.readOnlyHint]), [['find_leads', true, true]]);
    assert.equal(r.connection, 'CRM (MCP)');
    assert.equal(r.signedIn, true);
    // Registered as a public app for exactly the loopback address it then used.
    const reg = fake.st.registered[0];
    assert.equal(reg.token_endpoint_auth_method, 'none');
    assert.match(reg.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const q = fake.st.authorizeQs[0];
    assert.equal(q.client_id, 'kea-client-1');
    assert.equal(q.redirect_uri, reg.redirect_uris[0]);
    assert.equal(q.code_challenge_method, 'S256');
    assert.equal(q.resource, `${fake.base}/mcp`);
    assert.equal(q.scope, 'leads.read');
    assert.ok(fake.st.tokenBodies[0].code_verifier && fake.st.tokenBodies[0].resource === `${fake.base}/mcp`);
    // Saved as a sign-in for the server's host only; the tokens never come back to the page.
    const c = store.list().find((x) => x.name === 'CRM (MCP)');
    assert.equal(c.kind, 'oauth');
    assert.deepEqual(c.allowedHosts, ['127.0.0.1']);
    assert.equal(c.oauth.preset, 'mcp');
    assert.ok(!JSON.stringify(store.list()).includes('mcp-access-1'));
    // Connecting again uses the saved sign-in: no new registration or browser.
    const again = await mcpAuth.connect({ url: `${fake.base}/mcp`, allowLocal: true }, deps);
    assert.equal(again.connection, 'CRM (MCP)');
    assert.equal(fake.st.registered.length, 1);
  } finally {
    await fake.close();
  }
});

test('MCP: an open server connects with no sign-in; a key-only server says to paste its key, and a pasted key is saved for its host', async () => {
  const fake = await serve(async (req, res) => {
    const json = (code, v) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    const keyed = req.url.startsWith('/keyed');
    if (keyed && req.headers.authorization !== 'Bearer zap-key-123456') return json(401, { error: 'no' });
    if (req.method !== 'POST') return res.writeHead(404).end();
    const msg = JSON.parse(await body(req));
    if (!msg.id) return res.writeHead(202).end();
    if (msg.method === 'initialize') return json(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: keyed ? 'Keyed' : 'Open docs' } } });
    return json(200, { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'search_docs', description: 'Search', inputSchema: { type: 'object' } }] } });
  });
  try {
    const store = newStore();
    const client = makeClient({ request: net.request, applyAuth: net.applyAuth, getConnection: (name, host) => store.fresh(name, host) });
    const deps = { listTools: client.listTools, auth: mcpAuth.makeAuth({ request: net.request }), signIn: () => assert.fail('no sign-in for these'), store };
    const open = await mcpAuth.connect({ url: `${fake.base}/open`, allowLocal: true }, deps);
    assert.deepEqual([open.server.name, open.connection, open.tools[0].name], ['Open docs', '', 'search_docs']);
    await assert.rejects(mcpAuth.connect({ url: `${fake.base}/keyed`, allowLocal: true }, deps), (e) => e.needsKey === true && /API key/.test(e.message));
    await assert.rejects(mcpAuth.connect({ url: `${fake.base}/keyed`, allowLocal: true, key: 'wrong-key-000000', name: 'Zap' }, deps), /didn’t accept that key/);
    const k = await mcpAuth.connect({ url: `${fake.base}/keyed`, allowLocal: true, key: 'zap-key-123456', name: 'Zap' }, deps);
    assert.equal(k.connection, 'Zap MCP key');
    assert.deepEqual(store.list().find((c) => c.name === 'Zap MCP key').allowedHosts, ['127.0.0.1']);
  } finally {
    await fake.close();
  }
});

test('MCP sign-in discovery helpers and the well-known servers list', () => {
  assert.equal(mcpAuth.metadataFromHeader('Bearer resource_metadata="https://a.example/.well-known/oauth-protected-resource", error="x"'), 'https://a.example/.well-known/oauth-protected-resource');
  assert.deepEqual(mcpAuth.wellKnown('https://a.example/tenant1', 'oauth-authorization-server'), ['https://a.example/.well-known/oauth-authorization-server/tenant1', 'https://a.example/.well-known/oauth-authorization-server']);
  for (const s of mcpAuth.KNOWN_SERVERS) {
    assert.match(s.url, /^https:\/\//);
    assert.ok(['oauth', 'key', 'none'].includes(s.auth));
    assert.ok(ks.looksLikeMcp(s.url) || /githubcopilot|mcp\.stripe/.test(s.url), `${s.name} looks like an MCP address`);
  }
});
