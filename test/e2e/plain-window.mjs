// The sign-in a site won't take from a driven browser (Google's), with a stand-in site: Kea closes its driven
// window, opens a plain one on the same profile for the person, and when they close it starts the driven window
// again with Claude's tabs where they were, signed in.
//   node test/e2e/plain-window.mjs
// A real browser window opens on the screen for a few seconds and is closed the way a person closes it. Nobody
// signs in: this checks the hand-over between the two windows, not a site's sign-in. Not part of `npm test`.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { scratch, cleanup, site, testService, mcpClient, sleep } from '../helpers.mjs';

const home = scratch('plain');
const web = await site();
const svc = await testService({ home });
const mcp = await mcpClient({ home });
try {
  let r = await mcp.call('open', { url: `${web.url}/account` });
  assert.match(r.text, /call sign_in/);
  const tab = Number(/<page tab="(\d+)"/.exec(r.text)[1]);
  const drivenPid = svc.browser.pid();
  // (What sign_in does for a site that needs the plain window.)
  const waiting = svc.browser.signInPlain(`${web.url}/login`, { maxMs: 60_000 });
  for (let i = 0; i < 50 && svc.browser.running() !== 'plain'; i++) await sleep(200);
  assert.equal(svc.browser.running(), 'plain');
  const plainPid = svc.browser.pid();
  assert.notEqual(plainPid, drivenPid, 'the driven browser was closed first');
  const cmd = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${plainPid}").CommandLine`], { encoding: 'utf8' });
  assert.doesNotMatch(cmd, /remote-debugging/, 'the plain window has no way in for a program');
  assert.match(cmd, /user-data-dir=.*kea-dev/i, 'the same profile, Kea’s own');
  r = await mcp.call('read', {});
  assert.ok(r.isError, 'Claude’s tools wait while the person signs in');
  assert.match(r.text, /open for the person to sign in/);
  // (Calling sign_in again while it is open goes on waiting, then the person closes the window.)
  await sleep(2500);
  execFileSync('taskkill', ['/PID', String(plainPid)], { stdio: 'ignore' });
  const done = await waiting;
  assert.deepEqual(done, { closed: true });
  assert.equal(svc.browser.running(), 'driven', 'the driven window is back');
  r = await mcp.call('read', { tab });
  assert.match(r.text, new RegExp(`<page tab="${tab}"`), 'Claude’s tab kept its number and its page');
  assert.match(r.text, /Sign in/);
  console.log('PLAIN WINDOW: PASSED (driven closed, plain opened with no debugging switch, closed by the person, driven back with the tab)');
} catch (e) {
  console.log(`PLAIN WINDOW: FAILED\n${e.stack || e}`);
  process.exitCode = 1;
} finally {
  await mcp.close();
  await svc.stop();
  await web.close();
  cleanup(home);
}
