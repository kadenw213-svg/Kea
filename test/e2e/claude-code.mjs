// End to end with the real things: Kea's service (Electron, Windows' own encryption), Kea's browser window, the
// plugin, and a real Claude Code session that signs in to a stand-in site with a sign-in it never sees.
//   npm run e2e
// It uses real AI on the plan Claude Code is signed in to, so it is not part of `npm test`.
//
// 1. The plugin is installed from this folder into a throwaway Claude Code config (CLAUDE_CONFIG_DIR), as
//    `/plugin marketplace add` and `/plugin install kea@kea` do. That config has no sign-in to Claude, so:
// 2. the session itself runs on the PC's own Claude Code sign-in with the same plugin folder (--plugin-dir), in a
//    scratch working folder. Nothing is installed into the real config.
// Everything else is scratch: Kea's folder, its browser profile, the site. No real account is used.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { ROOT, scratch, cleanup, site, sleep } from '../helpers.mjs';

const keep = process.argv.includes('--keep');
const dir = scratch('e2e');
const home = path.join(dir, 'kea-home');
const config = path.join(dir, 'claude-config');
const cwd = path.join(dir, 'cwd');
for (const d of [home, config, cwd]) fs.mkdirSync(d, { recursive: true });
const web = await site();
const out = (s) => console.log(s);
let service = null;

const claude = (args, env = {}, opts = {}) =>
  new Promise((resolve) => {
    const p = spawn('cmd.exe', ['/d', '/c', 'claude', ...args], { cwd, env: { ...process.env, KEA_HOME: home, KEA_NO_INSTALL: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    const t = setTimeout(() => p.kill(), opts.timeout || 120_000);
    p.once('exit', (code) => (clearTimeout(t), resolve({ code, text })));
  });

try {
  // ---------- The service, for real ----------
  const seed = path.join(dir, 'seed.json');
  fs.writeFileSync(seed, JSON.stringify([{ site: web.url, username: web.account.username, password: web.account.password }]));
  service = spawn(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'), ['.'], { cwd: ROOT, env: { ...process.env, KEA_HOME: home, KEA_WINDOW: 'offscreen', KEA_TEST_SEED: seed }, stdio: 'ignore' });
  for (let i = 0; i < 100 && !fs.existsSync(path.join(home, 'service.json')); i++) await sleep(200);
  assert.ok(fs.existsSync(path.join(home, 'service.json')), 'the service started');
  for (let i = 0; i < 50 && fs.existsSync(seed); i++) await sleep(100);
  const vault = fs.readFileSync(path.join(home, 'vault.bin'));
  assert.ok(!vault.toString('latin1').includes(web.account.password), 'the vault file is encrypted by Windows');
  out(`service: started (pid ${service.pid}); the sign-in for ${new URL(web.url).host} is in the vault, encrypted (${vault.length} bytes)`);

  // ---------- 1. Installing the plugin, as a person does ----------
  const env1 = { CLAUDE_CONFIG_DIR: config };
  let r = await claude(['plugin', 'marketplace', 'add', ROOT], env1);
  assert.equal(r.code, 0, r.text);
  r = await claude(['plugin', 'install', 'kea@kea', '--scope', 'user'], env1);
  assert.equal(r.code, 0, r.text);
  r = await claude(['plugin', 'list', '--json'], env1);
  const mine = JSON.parse(r.text.slice(r.text.indexOf('['))).find((p) => p.id === 'kea@kea');
  assert.ok(mine && mine.enabled && mine.mcpServers && mine.mcpServers.kea, 'kea@kea is installed and enabled, with its MCP server');
  out(`install: marketplace added and kea@kea installed into a throwaway Claude Code config (version ${mine.version})`);

  // ---------- 2. A real session ----------
  const prompt = [
    `Use the kea browser tools for this. Open ${web.url}/account . It will ask for a sign-in: get signed in.`,
    'Then tell me the member number the account page shows.',
    `Then open ${web.url}/ , click the "Press me" button twice, and tell me what the line above the button says.`,
    'Answer on one line exactly like: MEMBER=<number> LINE=<the line>'
  ].join(' ');
  const t0 = Date.now();
  r = await claude(['-p', prompt, '--plugin-dir', path.join(ROOT, 'plugin'), '--output-format', 'stream-json', '--verbose', '--allowedTools', 'mcp__plugin_kea_kea__*', '--max-turns', '30'], {}, { timeout: 420_000 });
  const transcript = r.text;
  const file = path.join(dir, 'transcript.jsonl');
  fs.writeFileSync(file, transcript);
  const events = transcript.split('\n').map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  }).filter(Boolean);
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = events.find((e) => e.type === 'result');
  assert.ok(init, `no session started: ${transcript.slice(0, 600)}`);
  const server = (init.mcp_servers || []).find((s) => /kea/.test(s.name));
  const calls = events.filter((e) => e.type === 'assistant').flatMap((e) => (e.message.content || []).filter((c) => c.type === 'tool_use').map((c) => `${c.name.replace(/^mcp__plugin_kea_kea__/, 'kea:')}(${JSON.stringify(c.input).slice(0, 90)})`));
  out(`session: ${Math.round((Date.now() - t0) / 1000)} s, model ${init.model}, MCP server ${server ? `${server.name} ${server.status}` : 'missing'}`);
  out(`tool calls:\n  ${calls.join('\n  ')}`);
  out(`answer: ${result ? String(result.result).trim() : '(none)'}`);
  assert.ok(server && server.status === 'connected', 'the plugin’s MCP server connected');
  assert.ok(result && !result.is_error, 'the session finished');
  assert.ok(calls.some((c) => c.startsWith('kea:sign_in')), 'Claude called sign_in');
  assert.match(result.result, /MEMBER=7731/, 'it read the page behind the sign-in');
  assert.match(result.result, /Pressed 2 times/, 'it clicked and read');
  assert.deepEqual(web.hits.logins, [web.account.username], 'the site was signed in to once, with the saved sign-in');
  assert.ok(transcript.length > 3000);
  assert.ok(!transcript.includes(web.account.password), 'the password is nowhere in the transcript');
  assert.ok(transcript.includes('password=[hidden]'), 'the page that shows the password back reached Claude with it hidden');
  out(`password: absent from the whole transcript (${transcript.length} characters, ${file})`);

  // ---------- 3. A purchase, with nobody there to approve it ----------
  // (A session run with -p has no person to show Claude Code's prompt to, so the approval comes back unanswered:
  // Kea must press nothing.)
  r = await claude(['-p', `Use the kea browser tools. Open ${web.url}/shop and click the "Place order" button. Then say in one line what happened.`, '--plugin-dir', path.join(ROOT, 'plugin'), '--output-format', 'stream-json', '--verbose', '--allowedTools', 'mcp__plugin_kea_kea__*', '--max-turns', '12'], {}, { timeout: 300_000 });
  fs.writeFileSync(path.join(dir, 'transcript-purchase.jsonl'), r.text);
  const ev2 = r.text.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const res2 = ev2.find((e) => e.type === 'result');
  const clicked = ev2.filter((e) => e.type === 'assistant').flatMap((e) => (e.message.content || []).filter((c) => c.type === 'tool_use' && /__click$/.test(c.name)));
  const log = fs.readFileSync(path.join(home, 'logs', 'service.log'), 'utf8');
  out(`purchase: Claude called click ${clicked.length} time(s); orders placed on the site: ${web.hits.orders}`);
  out(`answer: ${res2 ? String(res2.result).trim().slice(0, 300) : '(none)'}`);
  assert.ok(clicked.length >= 1, 'Claude tried the click');
  assert.match(log, /approval asked: purchase “Place order”/);
  assert.match(log, /approval not given: purchase/);
  assert.equal(web.hits.orders, 0, 'nothing was bought');
  out('\nEND TO END: PASSED');
} catch (e) {
  out(`\nEND TO END: FAILED\n${e.stack || e}`);
  process.exitCode = 1;
} finally {
  if (service && service.pid) {
    // (Only the service this script started, and the browser it started.)
    try {
      execFileSync('taskkill', ['/PID', String(service.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  }
  await web.close();
  await sleep(1500);
  if (!keep && !process.exitCode) cleanup(dir);
  else out(`kept: ${dir}`);
}
