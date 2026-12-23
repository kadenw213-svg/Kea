// Pipelines code audit 2026-12-05, the web side (electron/pipelines/{net,web,limiter,credAdapter}.cjs and
// electron/core/connect/credentials.cjs). Each test reproduces one finding against a local test server; none reaches the internet.
//   node --test test/pipelines/audit-web.test.mjs
// - H1: a key sent in the query string never shows in the log, the items, an error, or a URL that leaves net.cjs; the
//   Connection (not the step) decides where its key goes; the YouTube step's key stays out of what it gives.
// - L2: sign-in headers typed into a step don't follow a redirect to another host, or a downgrade to http.
// - L3: "run.bat." and other program types aren't saved; a saved file gets the Mark of the Web.
// - L8: no run entries, limiter hosts or abort listeners left behind.
// - L10: a POST that gets 503 isn't sent again.
// - L11: a Connection can't be allowed for a whole public suffix (*.com, com, *.co.uk).
// - M4: rendered Fetch steps of two runs get their own windows, navigation rules and "allow local" flags.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import dns from 'node:dns';
import { getEventListeners } from 'node:events';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../electron/core/connect', f));
const net = E('net.cjs');
const { createLimiter } = E('limiter.cjs');
const cred = E('credAdapter.cjs');
const web = E('web.cjs');
const { makeStore, cleanHosts, hostAllowed } = require('../../electron/core/connect/credentials.cjs')._test;

const SECRET = 'AIzaSECRETkey-123456789';
let server;
let base;
let otherBase; // the same server under another host name ("localhost"), for cross-host redirects
const hits = [];

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push({ method: req.method, url: req.url, host: req.headers.host, auth: req.headers.authorization || '', token: req.headers['x-auth-token'] || '', key: req.headers['x-key'] || '' });
    const send = (code, type, body, headers = {}) => {
      res.writeHead(code, { 'content-type': type, ...headers });
      res.end(body);
    };
    if (u.pathname === '/json') return send(200, 'application/json', JSON.stringify({ items: [{ id: 1 }], echo: req.url }));
    if (u.pathname === '/bad') return send(400, 'application/json', JSON.stringify({ error: { message: `bad request to ${req.url}` } }));
    if (u.pathname === '/redirect') return send(302, 'text/plain', '', { location: u.searchParams.get('to') });
    if (u.pathname === '/headers') return send(200, 'application/json', JSON.stringify({ auth: req.headers.authorization || '', token: req.headers['x-auth-token'] || '', key: req.headers['x-key'] || '', query: Object.fromEntries(u.searchParams) }));
    if (u.pathname === '/busy') return send(503, 'text/plain', 'busy', { 'retry-after': '1' });
    if (u.pathname === '/dl') return send(200, 'application/octet-stream', Buffer.from('@echo off'), { 'content-disposition': `attachment; filename="${u.searchParams.get('name')}"` });
    send(404, 'text/plain', 'no');
  });
  await new Promise((r) => server.listen(0, '::', r));
  base = `http://127.0.0.1:${server.address().port}`;
  otherBase = `http://localhost:${server.address().port}`;
});
after(() => {
  cred._setStoreForTests(null);
  server.close();
});

// ---------- H1 ----------
test('H1: a query-string key never reaches the log, the items, a URL or an error', async () => {
  cred._setStoreForTests({ YouTube: { value: SECRET, hosts: ['127.0.0.1'], kind: 'query', paramName: 'key' } });
  try {
    const r = await web.httpStep({ url: `${base}/json`, authType: 'query', authParam: 'key', credential: 'YouTube', allowLocal: true, run: 'h1a' });
    assert.ok(hits.some((h) => h.url.includes(SECRET)), 'the key was sent to the server');
    const out = JSON.stringify(r);
    assert.ok(!out.includes(SECRET), `the key is in what the step gives: ${out.slice(0, 400)}`);
    assert.ok(!r.log[0].url.includes(SECRET), 'nor in the run log');
    // An error that echoes the address back.
    const e = await web.httpStep({ url: `${base}/bad`, authType: 'query', authParam: 'key', credential: 'YouTube', allowLocal: true, run: 'h1b' }).catch((x) => x);
    assert.ok(e instanceof Error);
    assert.ok(!String(e.message).includes(SECRET), `the key is in the error: ${e.message}`);
  } finally {
    cred._setStoreForTests(null);
  }
});

test('H1: the URL net.request returns is the unsigned one (no key in url or hops)', async () => {
  const signed = net.applyAuth({ method: 'GET', url: `${base}/redirect?to=${encodeURIComponent('/json')}`, headers: {}, body: null }, { type: 'query', param: 'key' }, SECRET);
  const res = await net.request(signed, { allowLocal: true });
  assert.ok(!res.url.includes(SECRET), res.url);
  assert.ok(!res.hops.join(' ').includes(SECRET), res.hops.join(' '));
});

test('H1: the Connection decides where its key goes, not the step', async () => {
  cred._setStoreForTests({ Header: { value: 'hdr-secret-9876', hosts: ['127.0.0.1'], kind: 'header', headerName: 'X-Key' } });
  try {
    // The step asks for the key in the query string; the Connection is a header key.
    hits.length = 0;
    const r = await web.httpStep({ url: `${base}/headers`, authType: 'query', authParam: 'key', credential: 'Header', allowLocal: true, run: 'h1c' });
    assert.equal(hits[0].key, 'hdr-secret-9876', 'sent as the X-Key header');
    assert.deepEqual(r.items[0].json.query, {}, 'and not in the address');
    assert.equal(r.items[0].json.key, '****9876', 'the server echoing it back is masked too');
  } finally {
    cred._setStoreForTests(null);
  }
});

test('H1: the main process masks every saved secret in text (credentials.mask through the adapter)', () => {
  cred._setStoreForTests({ YouTube: { value: SECRET, hosts: ['127.0.0.1'] } });
  try {
    assert.equal(typeof cred.mask, 'function');
    assert.ok(!cred.mask(`GET https://x/?key=${SECRET}`).includes(SECRET));
  } finally {
    cred._setStoreForTests(null);
  }
});

test('H1: the YouTube Ideas step doesn’t force the key into the address', () => {
  const src = fs.readFileSync(path.resolve(here, '../../src/lib/pipelines/nodes/web.ts'), 'utf8');
  const call = /registerRun\('ideas-youtube'[\s\S]*?web\('http', \{([^}]*)\}/.exec(src)?.[1] || '';
  assert.ok(call, 'found the YouTube request');
  assert.doesNotMatch(call, /authType: 'query'/, 'the step itself must not choose a query-string key');
});

// ---------- L2 ----------
test('L2: sign-in headers typed into a step don’t follow a redirect to another host', async () => {
  hits.length = 0;
  const to = `${otherBase}/headers`;
  const r = await web.httpStep({ url: `${base}/redirect?to=${encodeURIComponent(to)}`, headers: [{ name: 'Authorization', value: 'Bearer typed-in' }, { name: 'X-Auth-Token', value: 'typed-token' }], allowLocal: true, run: 'l2a' });
  assert.equal(r.items[0].json.auth, '', 'Authorization was dropped at the other host');
  assert.equal(r.items[0].json.token, '', 'and X-Auth-Token');
});

test('L2: a secret isn’t sent after a downgrade from https to http on the same host', () => {
  // (Decided per hop: the rule itself, since a local https server isn't available here.)
  assert.equal(typeof net.hopHeaders, 'function', 'net.cjs decides the next hop’s headers in one place');
  const h = net.hopHeaders({ authorization: 'Bearer x', 'x-api-key': 'k', accept: 'a' }, 'https://api.example.com/a', 'http://api.example.com/b', { secretHost: 'api.example.com', secretHeader: 'x-api-key' });
  assert.equal(h.authorization, undefined);
  assert.equal(h['x-api-key'], undefined);
  assert.equal(h.accept, 'a');
  const same = net.hopHeaders({ authorization: 'Bearer x' }, 'https://api.example.com/a', 'https://api.example.com/b', { secretHost: 'api.example.com' });
  assert.equal(same.authorization, 'Bearer x', 'a same-host https hop keeps it');
});

// ---------- L3 ----------
test('L3: “run.bat.” and other program types aren’t saved; saved files get the Mark of the Web', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-l3-'));
  try {
    for (const name of ['run.bat.', 'run.bat ', 'evil.url', 'x.scf', 'help.chm', 'tool.msc', 'old.pif', 'disk.iso', 'disk.vhdx', 'a.settingcontent-ms']) {
      const e = await web.httpStep({ url: `${base}/dl?name=${encodeURIComponent(name)}`, folder, allowLocal: true, run: `l3-${name}` }).catch((x) => x);
      assert.ok(e instanceof Error, `${JSON.stringify(name)} was saved: ${JSON.stringify(e?.items?.[0]?.json || e)}`);
      assert.match(e.message, /doesn’t save/);
    }
    assert.deepEqual(fs.readdirSync(folder), [], 'nothing was written');
    const ok = await web.httpStep({ url: `${base}/dl?name=report.pdf`, folder, allowLocal: true, run: 'l3-ok' });
    const file = ok.items[0].json.path;
    assert.equal(path.basename(file), 'report.pdf');
    if (process.platform === 'win32') {
      let zone = '';
      try {
        zone = fs.readFileSync(`${file}:Zone.Identifier`, 'utf8');
      } catch {}
      assert.match(zone, /ZoneId=3/, 'the Mark of the Web');
    }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// ---------- L8 ----------
test('L8: a finished step leaves no run entry, and requests leave no abort listeners', async () => {
  await web.httpStep({ url: `${base}/json`, allowLocal: true, run: 'l8a' });
  assert.equal(web._test?.runs?.has('l8a'), false, 'the run’s entry is gone');
  const ctl = new AbortController();
  for (let i = 0; i < 12; i++) await net.request({ method: 'GET', url: `${base}/json` }, { allowLocal: true, signal: ctl.signal });
  assert.equal(getEventListeners(ctl.signal, 'abort').length, 0, 'no listener per request on a long-lived signal');
});

test('L8: the rate limiter forgets hosts it hasn’t used for a while', async () => {
  let t = 0;
  const L = createLimiter({ now: () => t, sleep: async () => {} });
  await L.schedule('a.example', async () => 1, { gapMs: 1000 });
  t += 60 * 60_000;
  await L.schedule('b.example', async () => 1, { gapMs: 1000 });
  assert.equal(typeof L.hostCount, 'function');
  assert.equal(L.hostCount(), 1, 'a.example was forgotten');
});

// ---------- L10 ----------
test('L10: a POST that gets 503 is sent once; a GET is retried', async () => {
  hits.length = 0;
  const r = await web.httpStep({ method: 'POST', url: `${base}/busy`, bodyType: 'json', body: '{"order":1}', failOnError: false, allowLocal: true, run: 'l10a' });
  assert.equal(r.items[0].json._response.status, 503);
  assert.equal(hits.filter((h) => h.method === 'POST').length, 1, 'the POST went once');
  hits.length = 0;
  await web.httpStep({ method: 'GET', url: `${base}/busy`, failOnError: false, allowLocal: true, run: 'l10b', retries: 1 }).catch(() => {});
  assert.ok(hits.filter((h) => h.method === 'GET').length >= 2, 'a GET is tried again');
});

// ---------- L11 ----------
test('L11: a Connection can’t be allowed for a whole public suffix', () => {
  assert.deepEqual(cleanHosts('*.com, com, *.co.uk, co.uk, *.github.io'), []);
  assert.deepEqual(cleanHosts('*.example.com, api.shop.co.uk, 127.0.0.1, localhost'), ['*.example.com', 'api.shop.co.uk', '127.0.0.1', 'localhost']);
  assert.equal(hostAllowed('evil.com', ['*.com']), false, 'a "*.com" saved before allows nothing');
  assert.equal(hostAllowed('api.example.com', ['*.example.com']), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-l11-'));
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
  try {
    const s = makeStore({ file: () => path.join(dir, 'c.bin'), safe });
    assert.throws(() => s.set({ name: 'All', kind: 'bearer', secret: 'abcdef', allowedHosts: '*.com' }), /website/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- M4 ----------
test('M4: two rendered Fetch steps at once get their own windows, navigation rules and local-network flags', async () => {
  // A stand-in for Electron: windows whose pages are named by host; the session's request filter is kept.
  const windows = [];
  let nextId = 1;
  const sessions = {};
  const sessionOf = (part) =>
    (sessions[part] ||= {
      part,
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
      webRequest: { onBeforeRequest(fn) { this.fn = fn; } }
    });
  class FakeWin {
    constructor(o) {
      this.id = nextId++;
      this.session = o.webPreferences.session;
      this.destroyed = false;
      this.url = 'about:blank';
      const handlers = {};
      const self = this;
      this.webContents = {
        id: this.id,
        setAudioMuted() {},
        setWindowOpenHandler() {},
        on: (ev, f) => ((handlers[ev] ||= []).push(f)),
        once: (ev, f) => ((handlers[ev] ||= []).push(f)),
        removeListener: (ev, f) => (handlers[ev] = (handlers[ev] || []).filter((x) => x !== f)),
        getURL: () => self.url,
        executeJavaScript: async (js) => {
          if (/innerText\.length/.test(js)) return 300;
          // (Kea 0.137, pageGuard.cjs: the settle check, and the page's HTML read together with the CAPTCHA check.)
          if (/getElementsByTagName\("\*"\)/.test(js)) return [300, 10, 'complete'];
          const html = `<html><body><p>${new URL(self.url).hostname}</p></body></html>`;
          if (/outerHTML/.test(js)) return js.trim().startsWith('[') ? [html, false] : html;
          return false;
        },
        emit: (ev, ...a) => (handlers[ev] || []).slice().forEach((f) => f(...a)),
        handlers
      };
      windows.push(this);
    }
    loadURL(u) {
      // Another run's navigation would land here if the window were shared.
      this.url = u;
      const f = this.session.webRequest.fn;
      if (f) f({ url: 'http://192.168.1.1/', webContentsId: this.id }, (x) => (this.localCancelled = x.cancel));
      setTimeout(() => (this.webContents.emit('did-navigate', {}, u, 200), this.webContents.emit('dom-ready'), this.webContents.emit('did-stop-loading')), 30);
      return Promise.resolve();
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const fake = { session: { fromPartition: sessionOf }, BrowserWindow: FakeWin, app: { getVersion: () => 'test' } };
  const load = Module._load;
  Module._load = function (req, ...rest) {
    if (req === 'electron') return fake;
    if (req === '../logins/adblock.cjs') return { enable() {} };
    return load.call(this, req, ...rest);
  };
  const lookup = dns.promises.lookup;
  dns.promises.lookup = async (h) => (/\.example$/.test(h) ? [{ address: '93.184.216.34', family: 4 }] : lookup(h, { all: true }));
  try {
    const [a, b] = await Promise.all([
      web.fetchStep({ urls: ['https://a.example/page'], render: true, robots: false, gapMs: 0, allowLocal: true, sites: 'a.example', run: 'm4a' }),
      web.fetchStep({ urls: ['https://b.example/page'], render: true, robots: false, gapMs: 0, allowLocal: false, sites: 'b.example', run: 'm4b' })
    ]);
    assert.match(a.items[0].text, /a\.example/, `run A read its own page: ${a.items[0].text}`);
    assert.match(b.items[0].text, /b\.example/, `run B read its own page: ${b.items[0].text}`);
    assert.ok(windows.length >= 2, `one window per fetch (${windows.length})`);
    assert.ok(windows.every((w) => w.destroyed), 'closed afterwards');
    // The request filter judges each window by its own flag: B's window may not reach the home network even though A
    // allowed it.
    const wa = windows.find((w) => /a\.example/.test(w.url));
    const wb = windows.find((w) => /b\.example/.test(w.url));
    assert.equal(wa.localCancelled, false, 'A’s window (allow local on) may reach the home network');
    assert.equal(wb.localCancelled, true, 'B’s window is refused it');
    const filter = sessions['pipeline-fetch'].webRequest.fn;
    assert.equal(await new Promise((r) => filter({ url: 'http://192.168.1.1/', webContentsId: 9999 }, (x) => r(x.cancel))), true, 'an unknown window is refused too');
  } finally {
    Module._load = load;
    dns.promises.lookup = lookup;
  }
});
