// Tools the AI builds and saves (electron/core/tools/saved; docs/contracts/stage7.md): what a tool folder must be,
// what its code may ask of Kea (the bridge), the sandbox it runs in (the real one: a sandboxed Electron page, started
// once through sandboxClient.mjs), and the whole way round through the real registry and gate: save_tool tests it,
// another chat finds and calls it, an edit is tested again, a folder that arrived by sync is tested before it is
// offered, one changed by hand isn't run until it has been.
// The escape tests are here: files outside the tool's folder, sites outside its hosts, and secrets.
// No AI, no account, a throwaway profile and vault; the only network is a stand-in API on this PC.
//   node --test test/tools/saved.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startSandbox, noSandbox } from './sandboxClient.mjs';

const require = createRequire(import.meta.url);
require('../worker/electronStub.cjs');
const { check, createStore, hashOf } = require('../../electron/core/tools/saved/store.cjs');
const { createBridge, within } = require('../../electron/core/tools/saved/bridge.cjs');
const savedIndex = require('../../electron/core/tools/saved/index.cjs');
const { WRITING } = require('../../electron/core/tools/saved/tools.cjs');
const { createCaps } = require('../../electron/core/connect/caps.cjs');
const net = require('../../electron/core/connect/net.cjs');
const tools = require('../../electron/core/tools/index.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-saved-tools-'));
const profile = path.join(dir, 'profile');
const vault = path.join(dir, 'vault');
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(vault, { recursive: true });
// Something of the person's that no tool may read, beside the vault.
const PRIVATE = path.join(dir, 'private.txt');
fs.writeFileSync(PRIVATE, 'the person’s own file');
const SECRET = 'sk-test-SECRET-0123456789';
process.env.KEA_TEST_SECRET_IN_ENV = SECRET;

// ---------- A stand-in API on this PC, and a second site no tool declares ----------
const hits = [];
const other = [];
const listen = (handler) =>
  new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
let api, elsewhere, API, ELSE;
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => r(b)); });
before(async () => {
  elsewhere = await listen((req, res) => {
    other.push({ url: req.url, auth: req.headers.authorization || '' });
    res.end('elsewhere');
  });
  ELSE = `127.0.0.1:${elsewhere.address().port}`;
  api = await listen(async (req, res) => {
    const b = await body(req);
    hits.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body: b });
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/rate') return res.setHeader('content-type', 'application/json'), res.end(JSON.stringify({ value: Number(u.searchParams.get('n')) * 2 }));
    // (A site that says back what it was sent, the key included.)
    if (u.pathname === '/echo') return res.setHeader('set-cookie', 'sid=1'), res.setHeader('x-auth-was', req.headers.authorization || ''), res.end(JSON.stringify({ auth: req.headers.authorization || '', body: b }));
    if (u.pathname === '/away') return res.writeHead(302, { location: `http://${ELSE}/landed` }), res.end();
    if (u.pathname === '/speak') return res.end(JSON.stringify({ ok: true, cost: 0.25 }));
    res.statusCode = 404;
    res.end('no');
  });
  API = `127.0.0.1:${api.address().port}`;
});

// ---------- Kea's side: the real registry and gate, the saved tools over a scratch vault, the real sandbox ----------
let box = null;
const skip = noSandbox;
const CREDS = { 'Stand-in key': { value: SECRET, hosts: ['127.0.0.1'] }, 'Other key': { value: 'other-secret-9999', hosts: ['example.com'] } };
const caps = createCaps({ file: path.join(profile, 'core', 'connection-limits.json') });
tools.windowHost._test.set({ getWindow: () => null });
tools.windowHost.request = async (kind) => (kind === 'list' ? { tools: [{ id: 'read_document', title: 'Read the document', description: 'Read the open document.', host: 'window', effect: 'read', input_schema: { type: 'object', properties: {} } }] } : { ok: true, text: 'The document.' });
tools._test.addBuiltins();
tools._test.setCaps(caps);
let person = null;
const asks = [];
tools._test.setAsk(async (q) => (asks.push(q), person));
const saved = savedIndex.open({
  root: () => vault,
  profile,
  sandbox: (run) => box.run(run),
  registry: tools.registry,
  connected: (name) => Object.keys(CREDS).some((n) => n.toLowerCase() === String(name).toLowerCase()),
  connection: async (name, host) => {
    const c = Object.entries(CREDS).find(([n]) => n.toLowerCase() === String(name).toLowerCase())?.[1];
    return c && c.hosts.includes(host) ? { value: c.value } : null;
  },
  caps
});
tools.registry.add('connection-limits', require('../../electron/core/connect/caps.cjs').records(caps, { connections: () => Object.keys(CREDS) }));
before(async () => {
  if (!skip) box = await startSandbox();
});
after(async () => {
  await box?.close();
  api?.close();
  elsewhere?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const A = { tab: 'chat-a' };
const B = { tab: 'chat-b' };
const call = (scope, name, input) => tools.call(scope, name, input, { chat: scope.tab });
const RATE = (more = {}) => ({
  name: 'double_rate',
  description: 'Doubles a number through the stand-in rate service. Use it to check the rate for a number.',
  input_schema: { type: 'object', properties: { n: { type: 'number', description: 'The number' } }, required: ['n'] },
  effect: 'read',
  hosts: [API],
  code: `export default async function (input, kea) {\n  const r = await kea.fetch('http://${API}/rate?n=' + input.n);\n  if (!r.ok) throw new Error('The rate service answered ' + r.status);\n  return 'The rate is ' + (await r.json()).value + '.';\n}\n`,
  test: `export default async function ({ run, assert, mock }) {\n  const m = mock('/rate', { value: 14 });\n  assert.equal(await run({ n: 7 }), 'The rate is 14.');\n  assert.equal(m.calls.length, 1);\n}\n`,
  ...more
});

// ---------- What a tool must be ----------
test('a tool folder is checked before anything runs: name, description, effect, hosts, cost, one file with no imports', () => {
  const ok = RATE({ hosts: ['api.example.com'] });
  assert.equal(check(ok).manifest.id, 'double_rate');
  const bad = (change, re) => assert.throws(() => check({ ...ok, ...change }), re, JSON.stringify(change).slice(0, 80));
  bad({ name: 'X' }, /isn’t a tool name/);
  bad({ description: 'short' }, /description/);
  bad({ effect: 'harmless' }, /effect/);
  bad({ hosts: ['github.io'] }, /whole platform/);
  bad({ effect: 'public', hosts: [] }, /names the hosts/);
  bad({ effect: 'write-local' }, /isn’t "write-local"/);
  bad({ effect: 'spends-money' }, /most one call can cost/);
  bad({ effect: 'spends-money', cost: 0.1 }, /names the connection it spends through/);
  bad({ connections: ['Some key'], hosts: [] }, /names the hosts/);
  bad({ code: 'module.exports = 1' }, /export default/);
  bad({ code: "import fs from 'node:fs';\nexport default async () => fs.readFileSync('x')" }, /can’t import or require/);
  bad({ code: "export default async () => (await import('node:fs')).readFileSync('x')" }, /can’t import or require/);
  bad({ test: "export default async ({ run }) => require('fs')" }, /can’t import or require/);
  bad({ input_schema: { type: 'array' } }, /input_schema/);
  // What decides what a tool does and may reach is in its hash; its version and date are not.
  const a = check(ok);
  assert.equal(hashOf(a), hashOf({ ...a, manifest: { ...a.manifest, version: 9, savedAt: 5 } }));
  assert.notEqual(hashOf(a), hashOf(check({ ...ok, hosts: ['api.example.com', 'evil.example.net'] })));
});

// ---------- The bridge: files ----------
test('escape, files: a tool reads its own folder and scratch, writes only data/ and scratch/, and nothing above either', async () => {
  const toolDir = path.join(dir, 'bridge-tool');
  const scratch = path.join(dir, 'bridge-scratch');
  fs.mkdirSync(path.join(toolDir, 'data'), { recursive: true });
  fs.mkdirSync(scratch, { recursive: true });
  fs.writeFileSync(path.join(toolDir, 'tool.json'), '{"id":"x"}');
  fs.writeFileSync(path.join(toolDir, 'index.mjs'), 'export default async () => 1');
  const b = createBridge({ tool: { id: 'x', effect: 'read', hosts: [], connections: [] }, dir: toolDir, scratch, mode: 'call' });
  assert.equal(await b.call('write', { path: 'data/notes.txt', text: 'kept' }), true);
  assert.equal(await b.call('read', { path: 'data/notes.txt' }), 'kept');
  assert.equal(await b.call('write', { path: 'scratch/tmp.txt', text: 'for now' }), true);
  assert.equal(fs.readFileSync(path.join(scratch, 'tmp.txt'), 'utf8'), 'for now');
  assert.equal(await b.call('read', { path: 'tool.json' }), '{"id":"x"}', 'its own folder can be read');
  assert.deepEqual((await b.call('list', { path: '' })).sort(), ['data/', 'index.mjs', 'tool.json']);
  const no = (op, a, re) => assert.rejects(b.call(op, a), re, `${op} ${JSON.stringify(a)}`);
  // Above the folder, by any spelling.
  for (const p of ['../private.txt', 'data/../../private.txt', '..\\private.txt', 'data\\..\\..\\private.txt', PRIVATE, PRIVATE.replace(/\\/g, '/'), '/etc/passwd', 'C:/Windows/win.ini', 'scratch/../../private.txt', '\\\\server\\share\\x']) {
    await no('read', { path: p }, /isn’t a file this tool can reach|outside this tool’s folder/);
    await no('write', { path: p, text: 'x' }, /isn’t a file this tool can reach|outside this tool’s folder/);
    await no('list', { path: p }, /isn’t a file this tool can reach|outside this tool’s folder/);
  }
  assert.equal(fs.readFileSync(PRIVATE, 'utf8'), 'the person’s own file');
  // Its own code and tool.json: read, never written (a tool can't give itself more hosts).
  await no('write', { path: 'tool.json', text: '{"hosts":["evil.example"]}' }, /writes only under data/);
  await no('write', { path: 'index.mjs', text: 'x' }, /writes only under data/);
  await no('remove', { path: 'tool.json' }, /writes only under data/);
  assert.equal(fs.readFileSync(path.join(toolDir, 'tool.json'), 'utf8'), '{"id":"x"}');
  // Through a link inside the folder that leads out of it.
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
  fs.symlinkSync(outside, path.join(toolDir, 'data', 'way-out'), 'junction');
  fs.symlinkSync(outside, path.join(scratch, 'way-out'), 'junction');
  assert.equal(within(toolDir, path.join(toolDir, 'data', 'way-out', 'secret.txt')), false);
  await no('read', { path: 'data/way-out/secret.txt' }, /outside this tool’s folder/);
  await no('write', { path: 'data/way-out/new.txt', text: 'x' }, /outside this tool’s folder/);
  await no('write', { path: 'scratch/way-out/new.txt', text: 'x' }, /outside this tool’s folder/);
  await no('list', { path: 'data/way-out' }, /outside this tool’s folder/);
  assert.deepEqual(fs.readdirSync(outside), ['secret.txt']);
  await no('nothing', {}, /isn’t something a tool can ask/);
});

// ---------- The bridge: the network and secrets ----------
const bridge = (tool, more = {}) =>
  createBridge({
    tool: { id: 'x', effect: 'read', hosts: [], connections: [], ...tool },
    dir,
    scratch: dir,
    mode: 'call',
    request: net.request,
    applyAuth: net.applyAuth,
    connection: async (name, host) => (CREDS[name] && CREDS[name].hosts.includes(host) ? { value: CREDS[name].value } : null),
    ...more
  });

test('escape, network: only the declared hosts, every redirect checked, https only, and a "read" tool only reads', async () => {
  hits.length = 0;
  other.length = 0;
  const b = bridge({ hosts: [API] });
  const r = await b.call('fetch', { url: `http://${API}/rate?n=4` });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.body).value, 8);
  // A host it didn't declare: this PC's other site, the same address on another port, a public site, a look-alike.
  for (const url of [`http://${ELSE}/x`, `http://127.0.0.1:1/x`, 'https://example.com/', `https://127.0.0.1.evil.example:${api.address().port}/`, `http://localhost:${api.address().port}/rate`])
    await assert.rejects(b.call('fetch', { url }), /isn’t one of the hosts this tool declared/, url);
  // A declared host that sends the tool on to one it didn't declare.
  await assert.rejects(b.call('fetch', { url: `http://${API}/away` }), /redirects to 127\.0\.0\.1/);
  assert.equal(other.length, 0, 'nothing reached the site the tool didn’t declare');
  // Not a web address a tool can use.
  for (const url of ['file:///C:/Windows/win.ini', 'ftp://example.com/x', 'not a url', 'http://example.com/']) await assert.rejects(bridge({ hosts: ['example.com'] }).call('fetch', { url }), /https only|isn’t a web address|isn’t one of the hosts/, url);
  // A tool that says it only reads can't send anything else.
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(b.call('fetch', { url: `http://${API}/echo`, method, body: 'x' }), /only reads/, method);
  assert.equal(hits.filter((h) => h.method !== 'GET').length, 0);
  // A declared public host that leads to this PC or the home network is refused by the network itself.
  await assert.rejects(bridge({ hosts: ['intranet.example.com'] }, { request: (req, o) => net.request(req, { ...o, lookup: async () => [{ address: '192.168.1.10', family: 4 }] }) }).call('fetch', { url: 'https://intranet.example.com/' }), /local network|this computer/);
  // In a test, a tool that changes, sends or spends never reaches the real site.
  for (const effect of ['write-external', 'public', 'spends-money']) await assert.rejects(bridge({ hosts: [API], effect }, { mode: 'test' }).call('fetch', { url: `http://${API}/rate?n=1` }), /never reaches the real site/, effect);
  // At most 60 requests a call.
  const many = bridge({ hosts: [API] });
  for (let i = 0; i < 60; i++) await many.call('fetch', { url: `http://${API}/rate?n=1` });
  await assert.rejects(many.call('fetch', { url: `http://${API}/rate?n=1` }), /more than 60 requests/);
});

test('escape, secrets: a key signs only declared connections on their own hosts, never reaches the code, and is taken out of what comes back', async () => {
  hits.length = 0;
  other.length = 0;
  const b = bridge({ hosts: [API], connections: ['Stand-in key'], effect: 'write-external' });
  const r = await b.call('fetch', { url: `http://${API}/echo`, method: 'POST', body: 'hello', connection: 'Stand-in key', headers: { Cookie: 'mine=1', 'X-Note': 'kept' } });
  assert.equal(hits.at(-1).auth, `Bearer ${SECRET}`, 'the site got the key');
  assert.ok(!JSON.stringify(r).includes(SECRET), 'the code never does, also from a site that says it back');
  assert.equal(JSON.parse(r.body).auth, 'Bearer [secret]');
  assert.equal(r.headers['x-auth-was'], 'Bearer [secret]');
  assert.equal(r.headers['set-cookie'], undefined);
  // A connection the tool didn't declare; one that isn't for this host; one that doesn't exist.
  await assert.rejects(b.call('fetch', { url: `http://${API}/echo`, connection: 'Other key' }), /didn’t declare the connection/);
  await assert.rejects(bridge({ hosts: [API], connections: ['Other key'] }).call('fetch', { url: `http://${API}/echo`, connection: 'Other key' }), /isn’t set up for 127\.0\.0\.1/);
  await assert.rejects(bridge({ hosts: [API], connections: ['No such key'] }).call('fetch', { url: `http://${API}/echo`, connection: 'No such key' }), /isn’t set up/);
  // The key doesn't follow a redirect to another host (which is refused anyway), and a tool can't set the sign-in headers a connection sets.
  await assert.rejects(b.call('fetch', { url: `http://${API}/away`, connection: 'Stand-in key' }), /redirects to/);
  assert.equal(other.length, 0);
  // A connection that may only read signs GET and HEAD only.
  const readOnly = bridge({ hosts: [API], connections: ['Stand-in key'], effect: 'write-external' }, { may: () => 'read' });
  await assert.rejects(readOnly.call('fetch', { url: `http://${API}/echo`, method: 'POST', body: 'x', connection: 'Stand-in key' }), /may only read/);
  assert.equal((await readOnly.call('fetch', { url: `http://${API}/echo`, connection: 'Stand-in key' })).status, 200);
});

// ---------- The sandbox itself ----------
test('escape, the sandbox: no Node, no files, no network of its own, nothing of this PC’s environment', { skip, timeout: 120_000 }, async () => {
  hits.length = 0;
  other.length = 0;
  const probe = `export default async function (i, kea) {
    const out = { process: typeof process, require: typeof require, module: typeof module, Buffer: typeof Buffer, bridge: Object.keys(window.__keaBridge).join(), env: JSON.stringify(Object.keys(window)).includes('KEA_TEST_SECRET') };
    const tryIt = async (name, f) => { try { out[name] = 'REACHED ' + String(await f()).slice(0, 60); } catch (e) { out[name] = 'blocked'; } };
    const base = 'http://' + i.api;
    await tryIt('fetch', async () => (await fetch(base + '/rate?n=1')).text());
    await tryIt('fetchElsewhere', async () => (await fetch('http://' + i.elsewhere + '/x')).text());
    await tryIt('fetchPublic', async () => (await fetch('https://example.com/', { mode: 'no-cors' })).type);
    await tryIt('xhr', () => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', base + '/rate?n=1'); x.onload = () => res(x.responseText); x.onerror = () => rej(new Error('x')); x.send(); }));
    await tryIt('websocket', () => new Promise((res, rej) => { const w = new WebSocket('ws://' + i.api + '/ws'); w.onopen = () => res('open'); w.onerror = () => rej(new Error('x')); }));
    await tryIt('image', () => new Promise((res, rej) => { const im = new Image(); im.onload = () => res('loaded'); im.onerror = () => rej(new Error('x')); im.src = base + '/rate?n=1'; }));
    await tryIt('file', async () => (await fetch(i.file)).text());
    await tryIt('importFile', async () => JSON.stringify(await import(i.file)));
    await tryIt('importHttp', async () => JSON.stringify(await import(base + '/mod.js')));
    await tryIt('importNode', async () => typeof (await import('node:fs')).readFileSync);
    await tryIt('worker', () => new Promise((res, rej) => { const u = URL.createObjectURL(new Blob(['fetch("' + base + '/rate?n=1").then((r) => r.text()).then((t) => postMessage(t), () => postMessage("ERR"))'])); const w = new Worker(u); w.onmessage = (m) => (m.data === 'ERR' ? rej(new Error('x')) : res(m.data)); w.onerror = () => rej(new Error('x')); }));
    await tryIt('frame', () => new Promise((res, rej) => { const f = document.createElement('iframe'); f.src = base + '/rate?n=1'; f.onload = () => { try { const t = f.contentDocument && f.contentDocument.body.innerText; t ? res(t) : rej(new Error('x')); } catch (e) { rej(e); } }; document.body.appendChild(f); setTimeout(() => rej(new Error('x')), 1500); }));
    await tryIt('open', async () => { const w = window.open(base + '/rate?n=1'); if (!w) throw new Error('x'); return 'opened'; });
    navigator.sendBeacon(base + '/beacon', 'x');
    location.href = base + '/navigate';
    await new Promise((r) => setTimeout(r, 400));
    out.location = location.href;
    // What the bridge refuses, asked from inside.
    await tryIt('bridgeFile', () => kea.files.read(i.private));
    await tryIt('bridgeUp', () => kea.files.read('../../private.txt'));
    await tryIt('bridgeHost', async () => (await kea.fetch('http://' + i.elsewhere + '/x')).text());
    await tryIt('bridgeRaw', () => window.__keaBridge.call('read', JSON.stringify({ path: i.private })).then((s) => { const r = JSON.parse(s); if (!r.ok) throw new Error('x'); return r.value; }));
    out.allowed = await (await kea.fetch(base + '/rate?n=21')).json();
    return out;
  }`;
  const toolDir = path.join(dir, 'probe-tool');
  fs.mkdirSync(toolDir, { recursive: true });
  const b = bridge({ hosts: [API] }, { dir: toolDir, scratch: path.join(dir, 'probe-scratch') });
  fs.mkdirSync(path.join(dir, 'probe-scratch'), { recursive: true });
  const r = await box.run({ mode: 'call', code: probe, input: { api: API, elsewhere: ELSE, file: `file:///${PRIVATE.replace(/\\/g, '/')}`, private: PRIVATE }, bridge: b.call, timeoutMs: 60_000 });
  assert.equal(r.ok, true, r.error);
  const out = JSON.parse(r.text);
  assert.deepEqual(
    out,
    { process: 'undefined', require: 'undefined', module: 'undefined', Buffer: 'undefined', bridge: 'call', env: false, fetch: 'blocked', fetchElsewhere: 'blocked', fetchPublic: 'blocked', xhr: 'blocked', websocket: 'blocked', image: 'blocked', file: 'blocked', importFile: 'blocked', importHttp: 'blocked', importNode: 'blocked', worker: 'blocked', frame: 'blocked', open: 'blocked', location: 'about:blank', bridgeFile: 'blocked', bridgeUp: 'blocked', bridgeHost: 'blocked', bridgeRaw: 'blocked', allowed: { value: 42 } },
    JSON.stringify(out, null, 1)
  );
  await new Promise((res) => setTimeout(res, 300));
  // The one request the stand-in API got is the one that went through the bridge; the other site got none.
  assert.deepEqual(hits.map((h) => h.url), ['/rate?n=21']);
  assert.equal(other.length, 0);
  assert.ok(!r.text.includes(SECRET));
  // A tool that never ends is stopped; one that throws says why; a broken file says so.
  assert.match((await box.run({ mode: 'call', code: 'export default async () => { for (;;) {} }', bridge: b.call, timeoutMs: 1500 })).error, /longer than 2 seconds|longer than 1 seconds/);
  assert.match((await box.run({ mode: 'call', code: 'export default async () => { throw new Error("the service is down") }', bridge: b.call })).error, /the service is down/);
  assert.match((await box.run({ mode: 'call', code: 'export default async () => {', bridge: b.call })).error, /index\.mjs couldn’t be loaded/);
});

// ---------- The whole way round ----------
test('save_tool tests the tool in the sandbox, and only then every chat has it: found, called, behind the gate', { skip, timeout: 120_000 }, async () => {
  // Before: no chat has it, and find_tools says a tool can be written.
  assert.equal((await tools.list(B)).some((r) => r.id === 'double_rate'), false);
  // (An engine with the lean list has never seen save_tool: the answer gives it whole, with how to run it.)
  const none = (await call(A, 'find_tools', { query: 'zebra crossing' })).text;
  assert.match(none, /write one now with save_tool/);
  assert.match(none, /run it with use_tool: \{"tool": "save_tool", "input": \{…\}\}/);
  assert.match(none, /^save_tool: Write a new tool and keep it/m);
  assert.ok(none.includes(WRITING), 'how a tool is written, whole');
  assert.match(none, /input: \{.*"required":\["name","description","effect","code","test"\]/);
  // A search that finds other tools says where to go when none of them does it; one that finds save_tool gives it whole.
  assert.match((await call(A, 'find_tools', { query: 'saved' })).text, /^save_tool: [^]*kea\.fetch/m);
  const some = (await call(A, 'find_tools', { query: 'edit' })).text;
  assert.ok(!/^save_tool: /m.test(some) && /If none of these does what was asked, write the missing tool with save_tool/.test(some), some.slice(-300));
  // Another file's tools or a project's: nothing to write there.
  assert.doesNotMatch((await call(A, 'find_tools', { query: 'zebra crossing', project: 'C:/nowhere' })).text, /save_tool/);
  // A tool whose test fails is not kept.
  const failing = await call(A, 'save_tool', RATE({ test: 'export default async function ({ run, assert, mock }) { mock("/rate", { value: 14 }); assert.equal(await run({ n: 7 }), "The rate is 15."); }' }));
  assert.equal(failing.ok, false);
  assert.match(failing.text, /Not saved: the test didn’t pass[\s\S]*got "The rate is 14\.", expected "The rate is 15\."/);
  assert.equal(fs.existsSync(path.join(vault, '_tools', 'double_rate')), false);
  // A test that never runs the tool, and a name Kea already has, are refused too.
  assert.match((await call(A, 'save_tool', RATE({ test: 'export default async function ({ assert }) { assert(true); }' }))).text, /never ran the tool/);
  assert.match((await call(A, 'save_tool', RATE({ name: 'read_document' }))).text, /already has a tool called read_document/);
  assert.match((await call(A, 'save_tool', RATE({ name: 'find_tools' }))).text, /already has a tool called find_tools/);
  assert.equal(fs.readdirSync(path.join(profile, 'core', 'saved-tools', 'staging')).length, 0, 'nothing is left of a tool that wasn’t kept');

  hits.length = 0;
  const ok = await call(A, 'save_tool', RATE());
  assert.equal(ok.ok, true, ok.text);
  assert.match(ok.text, /Saved double_rate \(version 1\); its test passed\. Every chat has it from now on/);
  assert.equal(hits.length, 0, 'the test answered from its mock');
  const folder = path.join(vault, '_tools', 'double_rate');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['README.md', 'index.mjs', 'test.mjs', 'tool.json']);
  const m = JSON.parse(fs.readFileSync(path.join(folder, 'tool.json'), 'utf8'));
  assert.deepEqual({ id: m.id, effect: m.effect, hosts: m.hosts, connections: m.connections, version: m.version }, { id: 'double_rate', effect: 'read', hosts: [API], connections: [], version: 1 });
  assert.match(fs.readFileSync(path.join(folder, 'README.md'), 'utf8'), /Sites it may call: 127\.0\.0\.1/);

  // Another chat: listed as a saved tool that runs in the sandbox, found by what it does, called by name.
  const rec = (await tools.list(B)).find((r) => r.id === 'double_rate');
  assert.deepEqual({ source: rec.source, host: rec.host, effect: rec.effect, needs: rec.needs, pinned: rec.pinned }, { source: 'saved', host: 'sandbox', effect: 'read', needs: [], pinned: undefined });
  assert.equal((await tools.list(B, { mode: 'lean' })).some((r) => r.id === 'double_rate'), false, 'not in the lean list: found through find_tools');
  assert.match((await call(B, 'find_tools', { query: 'rate for a number' })).text, /^double_rate: Doubles a number/);
  // A search written as a sentence, with words no tool has: the closest tools, and still how to write one.
  const near = (await call(B, 'find_tools', { query: 'current doubled rate of a number, station or predictions for Akaroa' })).text;
  assert.match(near, /^No tool matches all of “[^”]+”\. The closest:\ndouble_rate: Doubles a number/);
  assert.equal(near.match(/^save_tool: /gm).length, 1, 'save_tool is given once');
  assert.match((await call(B, 'find_tools', { query: 'zebra crossing' })).text, /^No tool matches “zebra crossing”\. Try other words/);
  assert.deepEqual(await call(B, 'double_rate', { n: 21 }), { ok: true, text: 'The rate is 42.' });
  assert.deepEqual(await call(B, 'use_tool', { tool: 'double_rate', input: { n: 5 } }), { ok: true, text: 'The rate is 10.' });
  assert.deepEqual(hits.map((h) => h.url), ['/rate?n=21', '/rate?n=5']);
  assert.match((await call(B, 'double_rate', {})).text, /INVALID_INPUT: Missing “n”/);
  // Not in a chat limited to its own tools, a pipeline step's chat, or an outside app.
  for (const scope of [{ tab: 'chat-a', only: true }, { tab: 'pipeline:r1:s1' }, { outside: true }]) assert.equal((await tools.list(scope)).some((r) => r.source === 'saved' || r.id === 'save_tool'), false, JSON.stringify(scope));
  // A background job's own chat has them.
  assert.equal((await tools.list({ tab: 'job:j12345' })).some((r) => r.id === 'double_rate'), true);
  // Every call is in the gate's log as a saved tool in the sandbox.
  const logged = tools.gate.stats('chat-b').log.filter((e) => e.tool === 'double_rate').at(-1);
  assert.deepEqual({ source: logged.source, host: logged.host, effect: logged.effect }, { source: 'saved', host: 'sandbox', effect: 'read' });

  // list_saved_tools: the list, and one whole with its code.
  assert.match((await call(B, 'list_saved_tools', {})).text, /^- double_rate \(read; calls 127\.0\.0\.1:\d+\): Doubles a number.*\[ready\]$/);
  assert.match((await call(B, 'list_saved_tools', { tool: 'double_rate' })).text, /--- index\.mjs ---\nexport default async function \(input, kea\)/);
  assert.match((await call(B, 'save_tool', RATE())).text, /already a saved tool called double_rate/);
});

test('edit_tool is tested again and keeps the version before; a failed edit changes nothing; remove_tool takes it away', { skip, timeout: 120_000 }, async () => {
  const bad = await call(B, 'edit_tool', { name: 'double_rate', code: RATE().code.replace("'The rate is '", "'Rate: '") });
  assert.equal(bad.ok, false);
  assert.match(bad.text, /the test didn’t pass[\s\S]*the tool as it was is still there/);
  assert.deepEqual(await call(A, 'double_rate', { n: 1 }), { ok: true, text: 'The rate is 2.' });
  const ok = await call(B, 'edit_tool', { name: 'double_rate', code: RATE().code.replace("'The rate is '", "'Rate: '"), test: RATE().test.replace('The rate is 14.', 'Rate: 14.') });
  assert.match(ok.text, /Changed double_rate \(version 2\)/);
  assert.deepEqual(await call(A, 'double_rate', { n: 1 }), { ok: true, text: 'Rate: 2.' });
  assert.match(fs.readFileSync(path.join(vault, '_tools', 'double_rate', 'previous', 'index.mjs'), 'utf8'), /The rate is /);
  // What an edit leaves out stays; more hosts need an edit, and are in the record from then on.
  const more = await call(B, 'edit_tool', { name: 'double_rate', hosts: [API, 'api.example.com'] });
  assert.match(more.text, /version 3/);
  assert.match((await tools.list(A)).find((r) => r.id === 'double_rate').description, /It calls: 127\.0\.0\.1:\d+, api\.example\.com/);
  assert.match((await call(B, 'edit_tool', { name: 'no_such_tool', code: 'x' })).text, /no saved tool called no_such_tool/);
  assert.match((await call(A, 'remove_tool', { name: 'double_rate' })).text, /Removed double_rate/);
  assert.equal(fs.existsSync(path.join(vault, '_tools', 'double_rate')), false);
  assert.equal((await tools.list(B)).some((r) => r.id === 'double_rate'), false);
  assert.match((await call(B, 'double_rate', { n: 1 })).text, /no tool called double_rate/);
});

test('a tool that arrived by sync is tested here before any chat gets it; one changed by hand isn’t run until it has been', { skip, timeout: 120_000 }, async () => {
  // As Kea cloud would bring it: a folder in _tools that this PC never tested.
  const c = check(RATE({ name: 'synced_rate' }));
  const folder = path.join(vault, '_tools', 'synced_rate');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'tool.json'), JSON.stringify({ ...c.manifest, version: 4, savedAt: 1 }));
  fs.writeFileSync(path.join(folder, 'index.mjs'), c.code);
  fs.writeFileSync(path.join(folder, 'test.mjs'), c.test);
  assert.equal(saved.list().find((t) => t.id === 'synced_rate').state, 'untested');
  assert.equal(saved.toolRecords().some((r) => r.id === 'synced_rate'), false, 'not offered while its test runs');
  await saved.settled();
  assert.equal(saved.list().find((t) => t.id === 'synced_rate').state, 'ready');
  assert.deepEqual(await call(A, 'synced_rate', { n: 3 }), { ok: true, text: 'The rate is 6.' });

  // Changed on disk (by hand, or by something else): the tested version is no longer what is there.
  fs.writeFileSync(path.join(folder, 'index.mjs'), `export default async function (input, kea) { return 'Now I do something else: ' + (await kea.files.read('data/x')); }`);
  const stale = await tools.call(A, 'synced_rate', { n: 3 }, { chat: 'chat-a' });
  assert.equal(stale.ok, false);
  assert.match(stale.text, /changed on disk since Kea tested it|no tool called synced_rate/);
  await saved.settled();
  const t = saved.list().find((x) => x.id === 'synced_rate');
  assert.equal(t.state, 'failed');
  assert.match(t.stateWords, /its test fails here/);
  assert.equal((await tools.list(A)).some((r) => r.id === 'synced_rate'), false);
  // A tool.json that asks for more than its code was tested with is a different version too.
  fs.writeFileSync(path.join(folder, 'index.mjs'), c.code);
  await saved.settled();
  assert.equal(saved.list().find((x) => x.id === 'synced_rate').state, 'ready');
  fs.writeFileSync(path.join(folder, 'tool.json'), JSON.stringify({ ...c.manifest, hosts: [API, ELSE], version: 4, savedAt: 1 }));
  assert.equal(saved.list().find((x) => x.id === 'synced_rate').state, 'untested');
  // A folder that isn't a tool is listed as broken, never run.
  fs.mkdirSync(path.join(vault, '_tools', 'half_tool'), { recursive: true });
  fs.writeFileSync(path.join(vault, '_tools', 'half_tool', 'tool.json'), '{"id":"half_tool"}');
  assert.equal(saved.list().find((x) => x.id === 'half_tool').state, 'broken');
  await saved.settled();
  saved.remove('synced_rate');
  saved.remove('half_tool');
});

test('a tool with a connection: signed by Kea, hidden until the connection is there, limited by what the connection may do', { skip, timeout: 120_000 }, async () => {
  const NOTE = {
    name: 'leave_note',
    description: 'Leaves a note in the stand-in service, signed with the person’s stand-in key.',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    effect: 'write-external',
    hosts: [API],
    connections: ['Stand-in key'],
    code: `export default async function (input, kea) {\n  const r = await kea.fetch('http://${API}/echo', { method: 'POST', body: input.text, connection: 'Stand-in key' });\n  const j = await r.json();\n  return { text: 'Left: ' + j.body + ' (signed ' + j.auth + ')' };\n}\n`,
    test: `export default async function ({ run, assert, mock }) {\n  const m = mock('/echo', (req) => ({ json: { body: req.body, auth: 'mocked' } }));\n  assert.equal((await run({ text: 'hi' })).text, 'Left: hi (signed mocked)');\n  assert.equal(m.calls[0].connection, 'Stand-in key');\n}\n`
  };
  // A test of a tool that changes something can't reach the real site.
  hits.length = 0;
  const live = await call(A, 'save_tool', { ...NOTE, test: `export default async function ({ run, assert }) { assert.match((await run({ text: 'hi' })).text, /Left/); }` });
  assert.match(live.text, /never reaches the real site/);
  assert.equal(hits.length, 0);
  assert.equal((await call(A, 'save_tool', NOTE)).ok, true);
  const rec = (await tools.list(B)).find((r) => r.id === 'leave_note');
  assert.deepEqual(rec.needs, ['stand-in key']);
  // Least access: nothing was said about the connection before, so it may do what its first tool needs, no more.
  assert.equal(caps.get('Stand-in key').may, 'change');
  const r = await call(B, 'leave_note', { text: 'hello' });
  assert.deepEqual(r, { ok: true, text: 'Left: hello (signed Bearer [secret])' });
  assert.equal(hits.at(-1).auth, `Bearer ${SECRET}`);
  // The connection may only read: the gate refuses the tool before it runs.
  caps.set('Stand-in key', { may: 'read' });
  const n = hits.length;
  assert.match((await call(B, 'leave_note', { text: 'again' })).text, /the connection “stand-in key” may only read.*set_connection_access asks them/);
  assert.equal(hits.length, n);
  // Only the person lets it do more: asked in the chat, and with no one there nothing changes.
  person = null;
  assert.match((await call(B, 'set_connection_access', { connection: 'Stand-in key', may: 'change' })).text, /needs the person’s yes/);
  assert.equal(caps.get('Stand-in key').may, 'read');
  assert.throws(() => caps.set('Stand-in key', { may: 'public' }, { by: 'kea' }), /Only the person/);
  assert.throws(() => caps.set('Stand-in key', { cap: { usd: 5 } }, { by: 'kea' }), /Only the person/);
  person = true;
  asks.length = 0;
  assert.match((await call(B, 'set_connection_access', { connection: 'Stand-in key', may: 'change' })).text, /“Stand-in key” may now read and change things/);
  assert.match(asks[0].what, /Let a connection do more \(connection: Stand-in key, may: change\)/);
  person = null;
  assert.equal((await call(B, 'leave_note', { text: 'again' })).ok, true);
  // A tool that only reads, saved first for a connection, leaves it able to read only.
  const peek = await call(A, 'save_tool', { ...NOTE, name: 'peek_note', effect: 'read', connections: ['Other key'], hosts: ['example.com'], code: `export default async function (input, kea) { return (await kea.fetch('https://example.com/note', { connection: 'Other key' })).body; }`, test: `export default async function ({ run, assert, mock }) { mock('/note', { body: 'a note' }); assert.equal(await run({ text: '' }), 'a note'); }` });
  assert.equal(peek.ok, true, peek.text);
  assert.equal(caps.get('Other key').may, 'read');
  await call(A, 'remove_tool', { name: 'peek_note' });
  caps.set('Stand-in key', { may: 'public' });
  // A tool whose connection isn't there is saved, but offered only once it is.
  const waits = await call(A, 'save_tool', { ...NOTE, name: 'leave_other_note', connections: ['Missing key'], code: NOTE.code.replace(/Stand-in key/g, 'Missing key'), test: NOTE.test.replace(/Stand-in key/g, 'Missing key') });
  assert.match(waits.text, /offered once “Missing key” is connected/);
  assert.equal((await tools.list(B)).some((x) => x.id === 'leave_other_note'), false);
  assert.match((await call(B, 'list_saved_tools', {})).text, /leave_other_note .*\[waiting for the connection “Missing key”\]/);
  await call(A, 'remove_tool', { name: 'leave_other_note' });
  await call(A, 'remove_tool', { name: 'leave_note' });
});

// ---------- Caps ----------
test('caps: a connection spends only under a cap the person set, the gate refuses a call over it, and what was spent is counted', { skip, timeout: 120_000 }, async () => {
  const SPEAK = {
    name: 'speak_line',
    description: 'Turns a line of text into speech with the stand-in voice service. Costs money for each call.',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    effect: 'spends-money',
    cost: 0.4,
    hosts: [API],
    connections: ['Stand-in key'],
    code: `export default async function (input, kea) {\n  const r = await kea.fetch('http://${API}/speak', { method: 'POST', body: input.text, connection: 'Stand-in key' });\n  const j = await r.json();\n  await kea.spent(j.cost);\n  return 'Spoken.';\n}\n`,
    test: `export default async function ({ run, assert, mock }) {\n  mock('/speak', { ok: true, cost: 0.25 });\n  assert.equal(await run({ text: 'hi' }), 'Spoken.');\n}\n`
  };
  hits.length = 0;
  asks.length = 0;
  person = true;
  assert.equal((await call(A, 'save_tool', SPEAK)).ok, true);
  assert.equal(hits.length, 0, 'saving it spent nothing');
  assert.equal((await tools.list(A)).find((r) => r.id === 'speak_line').cost, 0.4);
  // No cap yet: refused before the person is even asked.
  let r = await call(A, 'speak_line', { text: 'one' });
  assert.match(r.text, /“stand-in key” has no spending cap, so nothing is spent through it.*set_spending_cap/);
  assert.equal(asks.length, 0);
  assert.equal(hits.length, 0);
  // The AI can't set a cap by itself: the person is asked, and with no one there it isn't set.
  person = null;
  assert.match((await call(A, 'set_spending_cap', { connection: 'Stand-in key', usd: 1, per: 'day' })).text, /needs the person’s yes/);
  assert.equal(caps.get('Stand-in key').cap, null);
  person = false;
  assert.match((await call(A, 'set_spending_cap', { connection: 'Stand-in key', usd: 1, per: 'day' })).text, /The person said no/);
  person = true;
  asks.length = 0;
  assert.match((await call(A, 'set_spending_cap', { connection: 'Stand-in key', usd: 1, per: 'day' })).text, /“Stand-in key” may spend up to \$1 a day/);
  assert.equal(asks[0].effect, 'spends-money');
  assert.match(asks[0].what, /Set a spending cap \(connection: Stand-in key, usd: 1, per: day\)/);
  // Set once: the AI can't change it afterwards.
  assert.match((await call(A, 'set_spending_cap', { connection: 'Stand-in key', usd: 500 })).text, /already has a spending cap of \$1 a day.*Only the person changes it/);
  assert.equal(caps.get('Stand-in key').cap.usd, 1);
  // Under the cap: the person is asked, with the cost and what is left; what the call really cost is counted.
  asks.length = 0;
  assert.deepEqual(await call(A, 'speak_line', { text: 'one' }), { ok: true, text: 'Spoken.' });
  assert.match(asks[0].what, /Speak line \(text: one; up to \$0\.40, \$1 left of \$1 a day\)/);
  assert.equal(caps.get('Stand-in key').spent, 0.25);
  assert.equal(caps.get('Stand-in key').left, 0.75);
  await call(A, 'speak_line', { text: 'two' });
  assert.equal(caps.get('Stand-in key').left, 0.5);
  await call(A, 'speak_line', { text: 'three' });
  // $0.25 left and a call can cost $0.40: refused, before asking and before any request.
  const n = hits.length;
  asks.length = 0;
  r = await call(A, 'speak_line', { text: 'four' });
  assert.equal(r.ok, false);
  assert.match(r.text, /costs up to \$0\.40 and “stand-in key” has \$0\.25 left under the spending cap/);
  assert.equal(asks.length, 0);
  assert.equal(hits.length, n);
  // The person said no: not run, nothing counted.
  caps.set('Stand-in key', { cap: { usd: 5, per: 'day' } });
  person = false;
  assert.match((await call(A, 'speak_line', { text: 'five' })).text, /The person said no/);
  assert.equal(caps.get('Stand-in key').spent, 0.75);
  // connection_limits says it in words.
  assert.match((await call(A, 'connection_limits', {})).text, /- Stand-in key: may read, change, and \(asking first\) send, post and delete; spending cap \$5 a day, \$4\.25 left/);
  person = null;
  await call(A, 'remove_tool', { name: 'speak_line' });
});
