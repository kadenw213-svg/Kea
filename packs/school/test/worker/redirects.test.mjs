// A scan's fetch checks every redirect before following it: the refused address is never contacted (by then the session's
// cookies and the query string would already have reached it). What a scan may follow: an address it may read, a class
// site's file server, the same site. And Kea's own Hub: moving to another Hub's address signs out here first.
// Run: node --test packs/school/test/worker/redirects.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-redirects-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { fetchHops, publicHttps, privateAddress } = require('../../../../electron/core/logins/hopFetch.cjs');
// (Every name looks up to a public address unless a test says otherwise: no real DNS in these tests.)
const PUBLIC = { lookup: async () => [{ address: '93.184.216.34', family: 4 }] };
const browser = require('../../main/browser.cjs');
const mcp = require('../../main/mcp.cjs');

/** A stand-in for Electron's net.request: `site[url]` is a redirect's target, or a final answer. */
function fakeNet(site) {
  const contacted = [];
  const net = {
    request: ({ url }) => {
      const req = new EventEmitter();
      let cur = url;
      const go = () => {
        contacted.push(cur);
        const a = site[cur];
        if (typeof a === 'string') {
          const next = a;
          let followed = false;
          req.followRedirect = () => {
            followed = true;
            cur = next;
            setImmediate(go);
          };
          req.emit('redirect', 302, 'GET', next, {});
          if (!followed) req.emit('error', new Error('Redirect was cancelled'));
          return;
        }
        const res = new EventEmitter();
        res.statusCode = a?.status ?? 200;
        res.headers = a?.headers ?? { 'content-type': 'text/plain' };
        req.emit('response', res);
        setImmediate(() => {
          res.emit('data', Buffer.from(a?.body ?? 'ok'));
          res.emit('end');
        });
      };
      req.end = () => setImmediate(go);
      return req;
    }
  };
  return { net, contacted };
}

test('https on a public host is the rule when a caller has none of its own', () => {
  for (const ok of ['https://d2l.school.edu/x', 'https://inst-fs.inscloudgate.net/f']) assert.equal(publicHttps(ok), true, ok);
  for (const bad of ['http://d2l.school.edu/', 'file:///C:/x', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/latest', 'https://10.0.0.5/', 'https://intranet/', 'https://printer.local/', 'nonsense']) assert.equal(publicHttps(bad), false, bad);
});

test('a refused redirect is never contacted, and says where it was going', async () => {
  const { net, contacted } = fakeNet({ 'https://a.school.edu/x': 'https://evil.example/?q=secret' });
  await assert.rejects(fetchHops(net, {}, 'https://a.school.edu/x', (n) => n.includes('school.edu'), PUBLIC), (e) => e.refusedHop === 'https://evil.example/?q=secret');
  assert.deepEqual(contacted, ['https://a.school.edu/x']);
});

test('each hop is checked, not just the first, and the answer has the final address', async () => {
  const site = { 'https://a.school.edu/1': 'https://b.school.edu/2', 'https://b.school.edu/2': 'https://c.school.edu/3', 'https://c.school.edu/3': { body: 'done', headers: { 'content-type': 'text/plain', 'set-cookie': ['a=1', 'b=2'] } } };
  const { net } = fakeNet(site);
  const seen = [];
  const res = await fetchHops(net, {}, 'https://a.school.edu/1', (n, from) => (seen.push([n, from]), true), PUBLIC);
  assert.deepEqual(seen, [['https://b.school.edu/2', 'https://a.school.edu/1'], ['https://c.school.edu/3', 'https://b.school.edu/2']]);
  assert.equal(res.url, 'https://c.school.edu/3');
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(await res.text(), 'done');
  assert.equal(res.headers.get('content-type'), 'text/plain');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'done');

  const second = fakeNet({ 'https://a.school.edu/1': 'https://b.school.edu/2', 'https://b.school.edu/2': 'https://evil.example/' });
  await assert.rejects(fetchHops(second.net, {}, 'https://a.school.edu/1', (n) => n.includes('school.edu'), PUBLIC), /doesn’t read/);
  assert.ok(!second.contacted.includes('https://evil.example/'));
});

test('the first address is checked too, whatever rule the caller passes: never this computer or the home network', async () => {
  for (const bad of ['https://127.0.0.1/', 'https://localhost/x', 'https://10.0.0.5/', 'http://a.school.edu/', 'file:///C:/x']) {
    const { net, contacted } = fakeNet({});
    await assert.rejects(fetchHops(net, {}, bad, () => true, PUBLIC), (e) => e.refusedHop === bad, bad);
    assert.deepEqual(contacted, [], bad);
  }
});

test('a redirect loop ends', async () => {
  const { net } = fakeNet({ 'https://a.school.edu/1': 'https://a.school.edu/2', 'https://a.school.edu/2': 'https://a.school.edu/1' });
  await assert.rejects(fetchHops(net, {}, 'https://a.school.edu/1', undefined, PUBLIC), /too many/);
});

test('private, loopback, link-local, carrier-grade NAT and unique local addresses are told apart from public ones', () => {
  for (const bad of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1%12', 'ff02::1', '::ffff:127.0.0.1', '::ffff:a00:1', '64:ff9b::c0a8:101', 'not an address'])
    assert.equal(privateAddress(bad), true, bad);
  for (const ok of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::6810:84e5', '::ffff:93.184.216.34']) assert.equal(privateAddress(ok), false, ok);
});

test('a public name that resolves to this computer or the home network is refused before it is contacted, first address or redirect', async () => {
  const dns = { 'a.school.edu': ['93.184.216.34'], '127.0.0.1.nip.io': ['127.0.0.1'], 'mixed.example': ['93.184.216.34', '10.0.0.5'], 'v6.example': ['fd00::5'], 'cgnat.example': ['100.70.1.2'] };
  const asked = [];
  const lookup = async (host, opts) => {
    asked.push([host, opts]);
    if (!dns[host]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
    return dns[host].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  // The first address.
  for (const bad of ['https://127.0.0.1.nip.io/x', 'https://mixed.example/', 'https://v6.example/', 'https://cgnat.example/', 'https://nowhere.example/']) {
    const { net, contacted } = fakeNet({});
    await assert.rejects(fetchHops(net, {}, bad, () => true, { lookup }), (e) => e.refusedHop === bad, bad);
    assert.deepEqual(contacted, [], bad);
  }
  assert.ok(asked.every(([, o]) => o.all === true), 'every address the name has is looked at');
  // A redirect there, even one the caller's rule allows.
  const { net, contacted } = fakeNet({ 'https://a.school.edu/x': 'https://127.0.0.1.nip.io/steal?c=1' });
  await assert.rejects(fetchHops(net, {}, 'https://a.school.edu/x', () => true, { lookup }), (e) => e.refusedHop === 'https://127.0.0.1.nip.io/steal?c=1');
  assert.deepEqual(contacted, ['https://a.school.edu/x']);
  // A public one goes ahead, redirects included.
  const ok = fakeNet({ 'https://a.school.edu/1': 'https://a.school.edu/2', 'https://a.school.edu/2': { body: 'fine' } });
  assert.equal(await (await fetchHops(ok.net, {}, 'https://a.school.edu/1', () => true, { lookup })).text(), 'fine');
  // The student's own class site may be on the school's network.
  const campus = fakeNet({ 'https://d2l.campus.edu/x': { body: 'on campus' } });
  const local = async () => [{ address: '10.20.30.40', family: 4 }];
  await assert.rejects(fetchHops(campus.net, {}, 'https://d2l.campus.edu/x', () => true, { lookup: local }));
  assert.equal(await (await fetchHops(campus.net, {}, 'https://d2l.campus.edu/x', () => true, { lookup: local, trusted: (h) => h === 'd2l.campus.edu' })).text(), 'on campus');
});

test('what a scan’s own fetch may be redirected to', () => {
  const schoolInfo = browser.schoolInfo;
  browser.schoolInfo = () => ({ home: 'https://d2l.school.edu/d2l/home', host: 'd2l.school.edu' });
  try {
    const hop = (next, from = 'https://d2l.school.edu/x') => mcp.allowedHop(next, from);
    // The class site, its school, known platforms; Canvas's file servers; the same site ("www.", a trailing slash).
    for (const ok of ['https://d2l.school.edu/y', 'https://cdn.school.edu/y', 'https://www.aleks.com/', 'https://inst-fs-iad-prod.inscloudgate.net/files/1', 'https://x.canvas-user-content.com/1', 'https://instructure-uploads.s3.amazonaws.com/f']) assert.equal(hop(ok), true, ok);
    assert.equal(hop('https://www.article.example/a', 'https://article.example/a'), true);
    // Never anywhere else, however it's spelled, and not back to this computer.
    for (const bad of ['https://evil.example/?q=secret', 'https://evil.example/d2l.school.edu', 'https://d2l.school.edu.evil.example/', 'http://d2l.school.edu/y', 'https://127.0.0.1/', 'https://localhost:4860/', 'file:///C:/Windows/win.ini', 'https://evil.s3.amazonaws.com/f', 'https://evil.inscloudgate.net.evil.example/']) assert.equal(hop(bad), false, bad);
  } finally {
    browser.schoolInfo = schoolInfo;
  }
});

test('moving to another Hub’s address: only once a Hub answers there, asked first, and it ends the sign-in here; only Kea’s own page may do it', async () => {
  const handlers = {};
  electron.ipcMain.handle = (name, fn) => (handlers[name] = fn);
  // (No network and no background work: what register() starts on timers never runs here. A Hub "answers" its health
  // check at one, two and the usual address; nothing answers at dead.example.)
  const asked = [];
  const realFetch = electron.net.fetch;
  electron.net.fetch = async (url, opts) => {
    asked.push({ url: String(url), auth: opts?.headers?.authorization || '' });
    if (/^(https:\/\/(one|two)\.example|https:\/\/kadensdesktop\.tailc64e1d\.ts\.net)\/v1\/health$/.test(String(url))) return { ok: true, status: 200, json: async () => ({ ok: true, service: 'kea-hub' }) };
    throw new Error('offline');
  };
  const timers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
  globalThis.setTimeout = globalThis.setInterval = () => ({ unref() {} });
  const realTimers = () => Object.assign(globalThis, timers);
  try {
    const hub = require('../../../../electron/core/account/hub.cjs');
    hub.register();
    realTimers();
    assert.ok(handlers['hub:setUrl'], 'hub:setUrl registered');
    const appPage = { senderFrame: { url: 'app://kea/index.html', parent: null } };
    const token = path.join(dir, 'hub-session.bin');
    const cache = path.join(dir, 'hub-account.json');
    const signIn = () => {
      fs.writeFileSync(token, 'token-1');
      fs.writeFileSync(cache, JSON.stringify({ email: 'a@b.c' }));
    };
    await handlers['hub:setUrl'](appPage, { url: 'https://one.example' });
    signIn();

    // The same address, or just another spelling of it: still signed in.
    assert.equal((await handlers['hub:setUrl'](appPage, { url: 'https://one.example/' })).ok, true);
    assert.ok(fs.existsSync(token));

    // Any other page, a frame in Kea's page: refused, nothing moves.
    for (const e of [{ senderFrame: { url: 'https://evil.example/', parent: null } }, { senderFrame: { url: 'app://kea/index.html', parent: {} } }, {}])
      assert.throws(() => handlers['hub:setUrl'](e, { url: 'https://evil.example' }), /Not allowed/);
    assert.ok(fs.existsSync(token));

    // Nothing answers there: refused, still on the old Hub and signed in.
    const dead = await handlers['hub:setUrl'](appPage, { url: 'https://dead.example' });
    assert.equal(dead.ok, false);
    assert.equal(dead.data?.notAnswering, true);
    assert.ok(fs.existsSync(token));

    // A different Hub that answers: first asked (409, nothing changes), then with confirm the token and the cached
    // account (and the work calendar copy) go before anything can reach it.
    const work = path.join(dir, 'work-calendar.json');
    fs.writeFileSync(work, JSON.stringify({ events: [{ id: 'shift:1' }] }));
    const first = await handlers['hub:setUrl'](appPage, { url: 'https://two.example' });
    assert.equal(first.ok, false);
    assert.equal(first.status, 409);
    assert.equal(first.data?.switchSignsOut, true);
    assert.ok(fs.existsSync(token));
    assert.equal((await handlers['hub:setUrl'](appPage, { url: 'https://two.example', confirm: true })).ok, true);
    assert.ok(!fs.existsSync(token));
    assert.ok(!fs.existsSync(cache));
    assert.ok(!fs.existsSync(work));
    assert.deepEqual(asked.filter((a) => a.url.startsWith('https://two.example') && a.auth), []);

    // Back to the address Kea came with counts too.
    signIn();
    assert.equal((await handlers['hub:setUrl'](appPage, { url: '' })).status, 409);
    assert.equal((await handlers['hub:setUrl'](appPage, { url: '', confirm: true })).ok, true);
    assert.ok(!fs.existsSync(token));
  } finally {
    realTimers();
    electron.net.fetch = realFetch;
  }
});
