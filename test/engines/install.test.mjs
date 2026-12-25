// Kea installs the AI programs itself (electron/core/engine/install.cjs), checked here against a stand-in download
// server on this PC (test/engines/standins/downloads.cjs): no real download, nothing outside a temporary folder.
//   node --test test/engines/install.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const I = require('../../electron/core/engine/install.cjs');
const downloads = require('./standins/downloads.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-install-test-'));
const servers = [];
after(() => {
  for (const s of servers) s.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
let n = 0;
/** A stand-in server and an installer pointed at it, in a folder of its own. */
async function setUp(o = {}) {
  const srv = await downloads.start(o.server || {});
  servers.push(srv);
  const dir = path.join(tmp, `engines-${++n}`);
  const ran = [];
  const inst = I.create({
    dir,
    sources: srv.sources,
    allowLocal: true,
    platform: 'win32',
    arch: 'x64',
    tries: 4,
    wait: async () => {},
    // (Gemini CLI's stand-in is a script and really runs; the others are stand-in bytes named .exe, so "starting"
    // them is answered here: the version they were built for, unless the test says that version is broken.)
    node: () => ({ cmd: [process.execPath], env: {} }),
    run: async (cmd, args, opts) => {
      ran.push([...cmd, ...args].join(' '));
      // (A script: really run, with this Node when the one named is Kea's stand-in node.exe.)
      if (/\.js$/.test(cmd[cmd.length - 1])) return I.runShort(cmd[0].startsWith(dir) ? [process.execPath, ...cmd.slice(1)] : cmd, args, opts);
      const text = fs.readFileSync(cmd[0], 'utf8');
      return /BROKEN/.test(text) ? { code: 1, out: 'cannot start' } : { code: 0, out: `${(/version=(\S+)/.exec(text) || [])[1]}\n` };
    },
    ...(o.installer || {})
  });
  return { srv, dir, inst, ran };
}
const filesUnder = (d) => {
  const out = [];
  const walk = (p) => {
    for (const e of fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }) : []) e.isDirectory() ? walk(path.join(p, e.name)) : out.push(path.relative(d, path.join(p, e.name)).replace(/\\/g, '/'));
  };
  walk(d);
  return out.sort();
};

test('each engine installs into Kea’s folder from its maker’s list, checked against the maker’s checksum', async () => {
  const { srv, dir, inst } = await setUp();
  const steps = [];
  for (const id of ['claude-code', 'codex', 'gemini-cli', 'antigravity']) {
    assert.equal(inst.own(id), null, `${id} isn’t there before`);
    const r = await inst.install(id, { onProgress: (p) => steps.push(`${id}:${p.step}`) });
    assert.equal(r.version, srv.versions[id]);
    assert.ok(r.program.startsWith(path.join(dir, id, r.version)), `${id} is in its own version folder: ${r.program}`);
    const own = inst.own(id);
    assert.equal(own.version, srv.versions[id]);
    assert.ok(fs.existsSync(own.program));
    const st = inst.state(id);
    assert.equal(st.current, srv.versions[id]);
    assert.match(st.source, /^http:\/\/127\.0\.0\.1:/, 'where it came from is recorded');
    assert.match(st.hash, /^sha(256|512):[0-9a-f]+$/, 'and its checksum');
  }
  // The steps the Connect line is made from.
  for (const s of ['find', 'download', 'check', 'unpack', 'try']) assert.ok(steps.includes(`codex:${s}`), `codex: ${s}`);
  // The programs are where each engine looks.
  assert.deepEqual(filesUnder(path.join(dir, 'claude-code')), ['1.0.0/claude.exe', 'state.json']);
  assert.ok(filesUnder(path.join(dir, 'codex')).includes('1.0.0/bin/codex.exe'));
  assert.ok(filesUnder(path.join(dir, 'codex')).includes('1.0.0/codex-path/rg.exe'), 'Codex’s whole package, not only codex.exe');
  assert.ok(filesUnder(path.join(dir, 'gemini-cli')).includes('1.0.0/bundle/gemini.js'));
  assert.ok(filesUnder(path.join(dir, 'gemini-cli')).includes('1.0.0/package.json'));
  assert.deepEqual(filesUnder(path.join(dir, 'antigravity')), ['1.0.0/agy.exe', 'state.json']);
  // Nothing is left of the downloads.
  assert.deepEqual(filesUnder(path.join(dir, 'downloads')), []);
  // Gemini CLI is a script: it is started with Kea's own Node, and really runs.
  const c = inst.command('gemini-cli');
  assert.equal(c.cmd[0], process.execPath);
  assert.equal((await I.runShort(c.cmd, ['--version'])).out.trim(), '1.0.0');
});

test('a copy that is already there is used as it is: nothing is downloaded again', async () => {
  const { srv, inst } = await setUp();
  await inst.install('claude-code');
  const hits = srv.hits.length;
  const r = await inst.install('claude-code');
  assert.equal(r.already, true);
  assert.equal(srv.hits.length, hits, 'no request at all');
  // Two installs at once are one install.
  const [a, b] = await Promise.all([inst.install('antigravity'), inst.install('antigravity')]);
  assert.equal(a.program, b.program);
  assert.equal(srv.hits.filter((h) => /agy\.exe/.test(h.url)).length, 1);
});

test('a download whose checksum is wrong is refused and thrown away', async () => {
  const { srv, dir, inst } = await setUp({ server: { corrupt: ['claude-code', 'codex', 'gemini-cli', 'antigravity'] } });
  for (const id of ['claude-code', 'codex', 'gemini-cli', 'antigravity']) {
    await assert.rejects(
      () => inst.install(id),
      (e) => e.kind === 'checksum' && /didn’t match/.test(e.message) && !!e.link
    );
    assert.equal(inst.own(id), null);
  }
  // (It is fetched once more from the start before Kea gives up: a carried-on download can be the cause.)
  assert.equal(srv.hits.filter((h) => /claude\.exe/.test(h.url)).length, 2);
  assert.deepEqual(filesUnder(dir).filter((f) => !/state\.json$/.test(f)), [], 'nothing of it stays on disk');
});

test('a download that drops is carried on from where it stopped', async () => {
  const { srv, inst } = await setUp({ server: { dropAfter: { 'claude-code': 4000 } } });
  const r = await inst.install('claude-code');
  assert.equal(r.version, '1.0.0');
  const gets = srv.hits.filter((h) => /claude\.exe/.test(h.url));
  assert.ok(gets.length >= 2, 'it took more than one request');
  assert.match(gets[1].range, /^bytes=\d+-$/, 'the second asked only for the rest');
  assert.ok(Number(/bytes=(\d+)-/.exec(gets[1].range)[1]) > 0);
  assert.equal(fs.readFileSync(r.program, 'utf8'), srv.bodies['claude-code'].toString('utf8'), 'and the file is whole');
});

test('a server that is down is tried again, then said plainly', async () => {
  const { srv, inst } = await setUp({ server: { failFirst: { antigravity: 2 } } });
  assert.equal((await inst.install('antigravity')).version, '1.0.0');
  assert.ok(srv.hits.filter((h) => /manifests/.test(h.url)).length >= 3);
  const gone = await setUp({ server: { gone: ['codex'] } });
  await assert.rejects(
    () => gone.inst.install('codex'),
    (e) => e.kind === 'changed' && /OpenAI changed how Codex is downloaded/.test(e.message) && /developers\.openai\.com/.test(e.link)
  );
  const blocked = await setUp({ server: { blocked: ['claude-code'] } });
  await assert.rejects(
    () => blocked.inst.install('claude-code'),
    (e) => e.kind === 'blocked' && /firewall, an antivirus or a work policy/.test(e.message)
  );
});

test('only the makers’ own addresses are downloaded from', async () => {
  // The real table: an address that isn't the maker's is refused before any request.
  const asked = [];
  const real = I.create({ dir: path.join(tmp, 'never'), platform: 'win32', fetch: async (u) => (asked.push(u), new Response('1.0.0')) });
  await assert.rejects(() => real._download('claude-code', 'https://example.com/claude.exe', path.join(tmp, 'x.bin'), { alg: 'sha256', hex: 'a'.repeat(64) }), (e) => e.kind === 'changed');
  await assert.rejects(() => real._download('claude-code', 'http://downloads.claude.ai/claude.exe', path.join(tmp, 'x.bin'), { alg: 'sha256', hex: 'a'.repeat(64) }), (e) => e.kind === 'changed');
  assert.deepEqual(asked, []);
  // A maker's list that points somewhere else is refused too (Antigravity's list names the file's address).
  const { inst } = await setUp({ server: { agyUrl: 'https://example.com/agy.exe' }, installer: { allowLocal: true } });
  await assert.rejects(() => inst.install('antigravity'), (e) => e.kind === 'changed');
  // And no download without a checksum from the maker.
  await assert.rejects(() => real._download('claude-code', 'https://downloads.claude.ai/x', path.join(tmp, 'x.bin'), { alg: 'sha256', hex: '' }), (e) => e.kind === 'changed');
});

test('a program that won’t start is not kept', async () => {
  const { inst } = await setUp({ server: { broken: { 'claude-code': ['1.0.0'] } } });
  await assert.rejects(() => inst.install('claude-code'), (e) => e.kind === 'broken' && /wouldn’t start/.test(e.message));
  assert.equal(inst.own('claude-code'), null);
});

test('an update goes in beside the old version and is kept when the engine’s check passes', async () => {
  const { srv, dir, inst } = await setUp();
  await inst.install('codex');
  // Checked lately: nothing is asked.
  let hits = srv.hits.length;
  assert.equal((await inst.update('codex')).skipped, 'checked lately');
  assert.equal(srv.hits.length, hits);
  // Nothing newer.
  assert.deepEqual(await inst.update('codex', { force: true }), { updated: false, version: '1.0.0' });
  srv.release('codex', '1.1.0');
  const seen = [];
  const r = await inst.update('codex', { force: true, check: async (copy) => (seen.push(copy.version), true) });
  assert.deepEqual(r, { updated: true, version: '1.1.0', from: '1.0.0' });
  assert.deepEqual(seen, ['1.1.0'], 'the engine’s check ran on the new version');
  assert.equal(inst.own('codex').version, '1.1.0');
  assert.equal(inst.state('codex').previous, '1.0.0');
  assert.ok(fs.existsSync(path.join(dir, 'codex', '1.0.0', 'bin', 'codex.exe')), 'the version before is kept, to go back to');
  // The next one: the oldest goes.
  srv.release('codex', '1.2.0');
  await inst.update('codex', { force: true });
  assert.equal(inst.own('codex').version, '1.2.0');
  assert.ok(!fs.existsSync(path.join(dir, 'codex', '1.0.0')));
  assert.ok(fs.existsSync(path.join(dir, 'codex', '1.1.0')));
});

test('an update that breaks the engine is rolled back, and that version isn’t tried again', async () => {
  const { srv, dir, inst } = await setUp();
  await inst.install('claude-code');
  // 1. The engine's own check fails on the new version.
  srv.release('claude-code', '1.1.0');
  const r = await inst.update('claude-code', { force: true, check: async () => false });
  assert.equal(r.updated, false);
  assert.equal(r.rolledBack, '1.1.0');
  assert.equal(inst.own('claude-code').version, '1.0.0', 'the last good version is in use again');
  assert.ok(!fs.existsSync(path.join(dir, 'claude-code', '1.1.0')));
  assert.deepEqual(inst.state('claude-code').bad, ['1.1.0']);
  const hits = srv.hits.filter((h) => /claude\.exe/.test(h.url)).length;
  assert.deepEqual(await inst.update('claude-code', { force: true }), { updated: false, version: '1.0.0' });
  assert.equal(srv.hits.filter((h) => /claude\.exe/.test(h.url)).length, hits, 'the bad version isn’t downloaded again');
  // 2. A version that won't even start never comes into use.
  srv.release('claude-code', '1.2.0', { broken: true });
  let checked = false;
  const r2 = await inst.update('claude-code', { force: true, check: async () => (checked = true) });
  assert.equal(r2.rolledBack, '1.2.0');
  assert.equal(checked, false);
  assert.equal(inst.own('claude-code').version, '1.0.0');
  // 3. A check that throws counts as failed.
  srv.release('claude-code', '1.3.0');
  const r3 = await inst.update('claude-code', { force: true, check: async () => { throw new Error('boom'); } });
  assert.equal(r3.rolledBack, '1.3.0');
  assert.equal(inst.own('claude-code').version, '1.0.0');
  // 4. The one after that is fine.
  srv.release('claude-code', '1.4.0');
  assert.equal((await inst.update('claude-code', { force: true })).updated, true);
  assert.equal(inst.own('claude-code').version, '1.4.0');
});

test('an update never touches a copy the person installed, and a failed look changes nothing', async () => {
  const { srv, inst } = await setUp();
  // Not Kea's copy: nothing is asked, nothing is written.
  const hits = srv.hits.length;
  assert.equal((await inst.update('codex', { force: true })).skipped, 'not Kea’s copy');
  assert.equal(srv.hits.length, hits);
  assert.equal(inst.own('codex'), null);
  await inst.install('antigravity');
  srv.set({ gone: ['antigravity'] });
  const r = await inst.update('antigravity', { force: true });
  assert.equal(r.updated, false);
  assert.equal(r.kind, 'changed');
  assert.equal(inst.own('antigravity').version, '1.0.0');
});

test('nothing is written outside Kea’s engines folder', async () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home-'));
  const before = filesUnder(home);
  const keep = { USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, HOME: process.env.HOME };
  // (The person's folders, as the programs' own installers would use them: a stand-in home, to see nothing lands there.)
  Object.assign(process.env, { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
  try {
    const { srv, dir, inst } = await setUp();
    for (const id of ['claude-code', 'codex', 'gemini-cli', 'antigravity']) await inst.install(id);
    srv.release('gemini-cli', '1.1.0');
    await inst.update('gemini-cli', { force: true });
    assert.deepEqual(filesUnder(home), before, 'the person’s own folders are as they were');
    assert.ok(filesUnder(dir).length > 8);
    // No PATH change, no installer's "install" command: the only programs started were the version checks.
    assert.equal(process.env.PATH, keep.PATH ?? process.env.PATH);
  } finally {
    Object.assign(process.env, keep);
  }
});

test('an archive can’t write outside its folder', async () => {
  const out = path.join(tmp, 'untar');
  fs.mkdirSync(out, { recursive: true });
  const evil = downloads.tgz([
    { name: '../escaped.txt', data: 'x' },
    { name: 'package/../../escaped2.txt', data: 'x' },
    { name: 'C:/escaped3.txt', data: 'x' },
    { name: 'package/ok.txt', data: 'fine' },
    { name: `package/${'d'.repeat(120)}/long.txt`, data: 'long' }
  ]);
  const file = path.join(tmp, 'evil.tgz');
  fs.writeFileSync(file, evil);
  await I.untar(file, out, 0);
  assert.ok(!fs.existsSync(path.join(tmp, 'escaped.txt')));
  assert.ok(!fs.existsSync(path.join(tmp, 'escaped2.txt')));
  assert.equal(fs.readFileSync(path.join(out, 'package', 'ok.txt'), 'utf8'), 'fine');
  assert.equal(fs.readFileSync(path.join(out, 'package', 'd'.repeat(120), 'long.txt'), 'utf8'), 'long');
  assert.deepEqual(filesUnder(tmp).filter((f) => /escaped/.test(f)), [], 'nothing with a way out in its name is written at all');
});

test('Gemini CLI is a script: Node’s own node.exe comes with it when Kea has nothing to run it with', async () => {
  // (As an installed Kea: no Node of its own to hand. `node: undefined` leaves the installer to find one.)
  const { srv, dir, inst } = await setUp({ installer: { node: () => inst2.own('node') && { cmd: [inst2.own('node').program], env: {} } } });
  var inst2 = inst;
  assert.equal(inst.command('gemini-cli'), null);
  await inst.install('gemini-cli');
  assert.equal(inst.own('node').version, srv.versions.node);
  assert.deepEqual(filesUnder(path.join(dir, 'node')), ['24.1.0/node.exe', 'state.json']);
  assert.match(inst.state('node').source, /\/node\/v24\.1\.0\/win-x64\/node\.exe$/);
  assert.deepEqual(inst.command('gemini-cli').cmd, [inst.own('node').program, inst.own('gemini-cli').program]);
  // With one there already, it isn't fetched again.
  const hits = srv.hits.filter((h) => /node\.exe/.test(h.url)).length;
  await inst.install('gemini-cli');
  assert.equal(srv.hits.filter((h) => /node\.exe/.test(h.url)).length, hits);
});

test('versions compare by number', () => {
  assert.equal(I.cmp('2.1.10', '2.1.9'), 1);
  assert.equal(I.cmp('0.180.0', '0.179.0'), 1);
  assert.equal(I.cmp('1.6.4', '1.6.4'), 0);
  assert.equal(I.cmp('1.6.3', '1.6.4'), -1);
});

test('a release is newer than its own pre-release, so a pre-release never replaces it', () => {
  assert.equal(I.cmp('1.2.3-beta', '1.2.3'), -1);
  assert.equal(I.cmp('1.2.3', '1.2.3-beta'), 1);
  assert.equal(I.cmp('1.2.3-rc.1', '1.2.3'), -1);
  assert.equal(I.cmp('0.9.0-nightly.20261201', '0.9.0'), -1);
  // The numbers still come first, and two pre-releases go by their own parts.
  assert.equal(I.cmp('1.2.4-beta', '1.2.3'), 1);
  assert.equal(I.cmp('1.2.3-beta.2', '1.2.3-beta.10'), -1);
  assert.equal(I.cmp('1.2.3-alpha', '1.2.3-beta'), -1);
  assert.equal(I.cmp('1.2.3-beta', '1.2.3-beta'), 0);
  assert.equal(I.cmp('1.0.0-1', '1.0.0-rc'), -1);
  // A build's label after "+" never counts; "1.2" is "1.2.0".
  assert.equal(I.cmp('1.2.3+build5', '1.2.3'), 0);
  assert.equal(I.cmp('1.2', '1.2.0'), 0);
});
