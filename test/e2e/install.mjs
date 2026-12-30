// First use with nothing installed, for real: the plugin's MCP server downloads Kea-Setup.exe from a stand-in
// release, checks it, installs it quietly, starts the service and answers a tool call. Then the same on a PC with no
// Node, where the installed program runs the MCP server. Then Kea is removed again.
//   npm run dist && node test/e2e/install.mjs
// It installs the real "Kea Connector" program for this Windows user and uninstalls it at the end. Its data folder,
// its browser profile and its Claude Code config are scratch folders; it is not set to start with Windows.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { ROOT, scratch, cleanup, site, mcpClient, sleep } from '../helpers.mjs';

const build = process.env.KEA_BUILD_DIR || path.join(process.env.LOCALAPPDATA, 'KeaBuild', 'kea');
const programs = path.join(process.env.LOCALAPPDATA, 'Programs');
const installed = () => ['kea-connector', 'Kea Connector'].map((d) => path.join(programs, d)).find((d) => fs.existsSync(path.join(d, 'Kea Connector.exe'))) || '';
const realHome = path.join(process.env.LOCALAPPDATA, 'KeaConnector');
const out = (s) => console.log(s);

assert.ok(fs.existsSync(path.join(build, 'Kea-Setup.exe')), 'build the installer first: npm run dist');
assert.equal(installed(), '', 'Kea Connector is already installed on this PC: this test only runs where it isn’t');
const realBefore = fs.existsSync(realHome);

const dir = scratch('install');
const home = path.join(dir, 'kea-home');
const config = path.join(dir, 'claude-config');
fs.mkdirSync(config, { recursive: true });
const asked = [];
const releases = http.createServer((req, res) => {
  asked.push(req.url);
  const f = path.join(build, path.basename(req.url));
  if (!/^\/(kea-update\.json|Kea-Setup\.exe)$/.test(req.url) || !fs.existsSync(f)) {
    res.writeHead(404);
    return res.end();
  }
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => releases.listen(0, '127.0.0.1', r));
const web = await site();
const env = { KEA_HOME: home, KEA_RELEASE_URL: `http://127.0.0.1:${releases.address().port}`, KEA_NO_INSTALL: '', KEA_NO_AUTOSTART: '1', KEA_WINDOW: 'offscreen', CLAUDE_CONFIG_DIR: config, KEA_MARKETPLACE: ROOT };
const launcher = { command: 'cmd', args: ['/d', '/c', path.join(ROOT, 'plugin', 'server', 'kea.cmd').replace(/\\/g, '/')] };
const servicePid = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8')).pid;
  } catch {
    return 0;
  }
};
const stopService = async () => {
  const pid = servicePid();
  if (!pid) return;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {}
  await sleep(1500);
};

try {
  // ---------- With Node: the launcher runs the bridge, which installs and starts the service ----------
  const t0 = Date.now();
  let mcp = await mcpClient({ home, env, ...launcher });
  assert.match(mcp.init.instructions, /sign_in/, 'the tools and instructions are there before the service is');
  let r = await mcp.call('vault_list');
  out(`first call answered ${Math.round((Date.now() - t0) / 1000)} s after starting with nothing installed: ${r.text.split('\n')[0]}`);
  assert.match(r.text, /no saved sign-ins/, r.text);
  const where = installed();
  assert.ok(where, 'Kea Connector is installed');
  out(`installed to ${where}`);
  assert.deepEqual([...new Set(asked)].sort(), ['/Kea-Setup.exe', '/kea-update.json'], 'only the installer and kea-update.json were asked for (never latest.yml)');
  const inst = JSON.parse(fs.readFileSync(path.join(home, 'install.json'), 'utf8'));
  assert.equal(inst.exe, path.join(where, 'Kea Connector.exe'));
  r = await mcp.call('open', { url: web.url });
  assert.match(r.text, /The harbour opens at nine/, 'the installed service drives its browser window');
  // (The installed service put the plugin into Claude Code: here, the throwaway config.)
  let state = null;
  for (let i = 0; i < 120 && !(state && (state.plugin || state.mcp)); i++) {
    await sleep(500);
    try {
      state = JSON.parse(fs.readFileSync(path.join(home, 'claude-code.json'), 'utf8'));
    } catch {}
  }
  const plugins = execFileSync('cmd.exe', ['/d', '/c', 'claude', 'plugin', 'list', '--json'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.ok(state && state.plugin && /"kea@kea"/.test(plugins), `the installer’s way ends with the plugin installed: ${JSON.stringify(state)}`);
  out('the installed service added the kea plugin to Claude Code (throwaway config)');
  assert.equal(fs.existsSync(realHome), realBefore, 'the real Kea folder was not touched');
  await mcp.close();

  // ---------- The service stopped: the next session starts the installed one ----------
  await stopService();
  mcp = await mcpClient({ home, env, ...launcher });
  r = await mcp.call('vault_list');
  assert.match(r.text, /no saved sign-ins/);
  out('service stopped, next session: the bridge started the installed service again');
  await mcp.close();

  // ---------- A PC with no Node: the installed program runs the MCP server ----------
  const noNode = (process.env.PATH || process.env.Path).split(path.delimiter).filter((d) => !fs.existsSync(path.join(d, 'node.exe'))).join(path.delimiter);
  mcp = await mcpClient({ home, env: { ...env, PATH: noNode, Path: noNode }, ...launcher });
  r = await mcp.call('vault_list');
  assert.match(r.text, /no saved sign-ins/);
  const procs = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${mcp.child.pid}").Name`], { encoding: 'utf8' });
  assert.match(procs, /Kea Connector\.exe/, `the MCP server runs on Kea’s own program: ${procs}`);
  out('with no Node on the PATH: the MCP server ran on Kea’s own program');
  await mcp.close();
  out('\nINSTALL: PASSED');
} catch (e) {
  out(`\nINSTALL: FAILED\n${e.stack || e}`);
  process.exitCode = 1;
} finally {
  await stopService();
  const where = installed();
  if (where) {
    // (Remove what this test installed.)
    const un = path.join(where, 'Uninstall Kea Connector.exe');
    if (fs.existsSync(un)) {
      await new Promise((r) => spawn(un, ['/S'], { stdio: 'ignore' }).once('exit', r));
      for (let i = 0; i < 40 && fs.existsSync(path.join(where, 'Kea Connector.exe')); i++) await sleep(500);
    }
    // (What the uninstaller leaves: its empty folder, and the copy of itself the installer keeps for updates.)
    try {
      fs.rmdirSync(where);
    } catch {}
    cleanup(path.join(process.env.LOCALAPPDATA, 'kea-connector-updater'));
    out(installed() ? `NOT REMOVED: ${where}` : 'uninstalled Kea Connector again');
  }
  releases.closeAllConnections();
  releases.close();
  await web.close();
  if (!process.exitCode) cleanup(dir);
  else out(`kept: ${dir}`);
}
