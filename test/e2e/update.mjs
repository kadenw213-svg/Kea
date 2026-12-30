// An update with nobody clicking anything, for real: an installed Kea service finds a newer release on a stand-in
// release server, downloads it, checks it, installs it quietly once Claude has left Kea alone, and starts itself
// again; the MCP server that was connected all along reaches the new version on its next call.
//   node test/e2e/update.mjs            (builds the two installers itself; KEA_UPDATE_E2E_FAST=1 skips the part
//                                        that waits out the five quiet minutes after a tool call)
// It installs the real "Kea Connector" program for this Windows user and uninstalls it at the end. Its data folder,
// its browser profile and its Claude Code config are scratch folders; it is not set to start with Windows.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { ROOT, scratch, cleanup, mcpClient, sleep } from '../helpers.mjs';

const OLD = '0.0.1';
const NEW = '0.0.2';
const programs = path.join(process.env.LOCALAPPDATA, 'Programs');
const installed = () => ['kea-connector', 'Kea Connector'].map((d) => path.join(programs, d)).find((d) => fs.existsSync(path.join(d, 'Kea Connector.exe'))) || '';
const realHome = path.join(process.env.LOCALAPPDATA, 'KeaConnector');
const t0 = Date.now();
const out = (s) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s] ${s}`);

assert.equal(installed(), '', 'Kea Connector is already installed on this PC: this test only runs where it isn’t');
const realBefore = fs.existsSync(realHome);

const dir = scratch('update-e2e');
const home = path.join(dir, 'kea-home');
const config = path.join(dir, 'claude-config');
fs.mkdirSync(config, { recursive: true });
const build = (version) => {
  const to = path.join(dir, `build-${version}`);
  out(`building ${version}`);
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'dist.cjs')], { cwd: ROOT, env: { ...process.env, KEA_VERSION: version, KEA_BUILD_DIR: to }, stdio: ['ignore', 'ignore', 'inherit'] });
  return to;
};
const oldBuild = build(OLD);
const newBuild = build(NEW);

// The stand-in release: nothing newer at first, then the new version.
let live = false;
const asked = [];
const releases = http.createServer((req, res) => {
  asked.push(req.url);
  const f = path.join(live ? newBuild : oldBuild, path.basename(req.url));
  if (!/^\/(kea-update\.json|Kea-Setup\.exe)$/.test(req.url) || !fs.existsSync(f)) {
    res.writeHead(404);
    return res.end();
  }
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => releases.listen(0, '127.0.0.1', r));
const env = { KEA_HOME: home, KEA_RELEASE_URL: `http://127.0.0.1:${releases.address().port}`, KEA_NO_INSTALL: '1', KEA_NO_AUTOSTART: '1', KEA_WINDOW: 'offscreen', CLAUDE_CONFIG_DIR: config, KEA_MARKETPLACE: ROOT };
const running = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8'));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const logText = () => {
  try {
    return fs.readFileSync(path.join(home, 'logs', 'service.log'), 'utf8');
  } catch {
    return '';
  }
};
const until = async (what, f, ms) => {
  const s = Date.now();
  while (Date.now() - s < ms) {
    const v = await f();
    if (v) return v;
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}\n--- service.log ---\n${logText()}`);
};
const startInstalled = () => {
  const e = { ...process.env, ...env };
  delete e.ELECTRON_RUN_AS_NODE;
  spawn(path.join(installed(), 'Kea Connector.exe'), ['--hidden'], { detached: true, stdio: 'ignore', env: e }).unref();
};
const pids = new Set();
let mcp = null;

try {
  // ---------- The old version, installed and running ----------
  await new Promise((resolve, reject) => spawn(path.join(oldBuild, 'Kea-Setup.exe'), ['/S'], { stdio: 'ignore' }).once('exit', (c) => (c ? reject(new Error(`installer ended with ${c}`)) : resolve())));
  assert.ok(installed(), 'the old version is installed');
  startInstalled();
  const first = await until('the service to start', () => running(), 60_000);
  pids.add(first.pid);
  assert.equal(first.version, OLD);
  out(`installed and started ${first.version} (pid ${first.pid}) from ${installed()}`);
  mcp = await mcpClient({ home, env, command: 'cmd', args: ['/d', '/c', path.join(ROOT, 'plugin', 'server', 'kea.cmd').replace(/\\/g, '/')] });
  let r = await mcp.call('vault_list');
  assert.match(r.text, /no saved sign-ins/, r.text);
  out('Claude Code’s side is connected and made a tool call');

  // ---------- A newer release appears ----------
  // (The service looked once, 30 s after starting, and found nothing newer. The next look would be in three hours;
  // the test starts the service again to get the look that follows a start.)
  await until('the first look', () => asked.includes('/kea-update.json'), 90_000);
  assert.ok(!asked.includes('/Kea-Setup.exe'), 'the same version is not downloaded');
  live = true;
  out(`release ${NEW} is out`);
  if (process.env.KEA_UPDATE_E2E_FAST !== '1') {
    // Restarted, the service has no record of the earlier tool call, so one more is made: the update must wait.
    execFileSync('taskkill', ['/PID', String(first.pid), '/T', '/F'], { stdio: 'ignore' });
    await until('the old service to end', () => !alive(first.pid), 20_000);
    fs.rmSync(path.join(home, 'service.json'), { force: true });
    startInstalled();
    const again = await until('the service to start again', () => running(), 60_000);
    pids.add(again.pid);
    r = await mcp.call('vault_list');
    assert.match(r.text, /no saved sign-ins/, r.text);
    const used = Date.now();
    out(`a tool call was just made (pid ${again.pid}): the update has to wait for five quiet minutes`);
    await until('the download', () => /update 0\.0\.2 downloaded/.test(logText()), 120_000);
    out('downloaded and checked; not installed while Claude was using Kea a moment ago');
    await sleep(60_000);
    assert.ok(!/installing update/.test(logText()), 'not installed within the quiet time');
    assert.equal(running().version, OLD);
    const done = await until('the new version to be running', () => (running() && running().version === NEW ? running() : null), 8 * 60_000);
    pids.add(done.pid);
    const waited = Math.round((Date.now() - used) / 1000);
    out(`${NEW} is running (pid ${done.pid}), ${waited} s after the last tool call`);
    assert.ok(waited >= 300, `it waited the five quiet minutes (${waited} s)`);
  } else {
    execFileSync('taskkill', ['/PID', String(first.pid), '/T', '/F'], { stdio: 'ignore' });
    await until('the old service to end', () => !alive(first.pid), 20_000);
    fs.rmSync(path.join(home, 'service.json'), { force: true });
    startInstalled();
    const again = await until('the service to start again', () => running(), 60_000);
    pids.add(again.pid);
    const done = await until('the new version to be running', () => (running() && running().version === NEW ? running() : null), 4 * 60_000);
    pids.add(done.pid);
    out(`${NEW} is running (pid ${done.pid})`);
  }

  // ---------- What happened ----------
  const log = logText();
  assert.match(log, /update 0\.0\.2 downloaded/);
  assert.match(log, /installing update 0\.0\.2/);
  assert.match(log, /service 0\.0\.2 listening/);
  assert.ok(!asked.some((u) => /latest/.test(u)), `only kea-update.json and the installer were asked for: ${[...new Set(asked)].join(' ')}`);
  assert.ok(!fs.existsSync(path.join(home, 'updating.json')), 'the “updating” note is gone once the service is back');
  const exeVersion = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${path.join(installed(), 'Kea Connector.exe')}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim();
  assert.match(exeVersion, /^0\.0\.2/, `the program on disk is the new one (${exeVersion})`);
  // The same MCP server process, never restarted: its next call reaches the new service.
  r = await mcp.call('vault_list');
  assert.match(r.text, /no saved sign-ins/, r.text);
  const status = await mcp.request('tools/list');
  assert.ok(status.tools.find((x) => x.name === 'upload'));
  out('the MCP server that was connected before the update answered a tool call from the new version');
  assert.equal(fs.existsSync(realHome), realBefore, 'the real Kea folder was not touched');
  out('\nUPDATE: PASSED');
  console.log(`--- service.log ---\n${log}`);
} catch (e) {
  out(`\nUPDATE: FAILED\n${e.stack || e}`);
  process.exitCode = 1;
} finally {
  if (mcp) await mcp.close();
  const now = running();
  if (now) pids.add(now.pid);
  for (const pid of pids) {
    if (!alive(pid)) continue;
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  }
  await sleep(1500);
  const where = installed();
  if (where) {
    const un = path.join(where, 'Uninstall Kea Connector.exe');
    if (fs.existsSync(un)) {
      await new Promise((r) => spawn(un, ['/S'], { stdio: 'ignore' }).once('exit', r));
      for (let i = 0; i < 40 && fs.existsSync(path.join(where, 'Kea Connector.exe')); i++) await sleep(500);
    }
    // (The uninstaller's last step, removing itself, ends a moment after it does.)
    for (let i = 0; i < 20 && fs.existsSync(where); i++) {
      try {
        fs.rmdirSync(where);
      } catch {
        await sleep(500);
      }
    }
    cleanup(path.join(process.env.LOCALAPPDATA, 'kea-connector-updater'));
    out(installed() ? `NOT REMOVED: ${where}` : 'uninstalled Kea Connector again');
  }
  releases.closeAllConnections();
  releases.close();
  if (!process.exitCode) cleanup(dir);
  else out(`kept: ${dir}`);
}
