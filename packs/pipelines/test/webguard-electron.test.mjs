// Kea 0.137: the web steps in real Electron windows against the local test site (fixtures/pageServer.cjs): a page that
// freezes its main thread with while(true){}, one that never finishes loading, one with an image that never finishes,
// a cookie banner and a cookie wall, and the page cache. Runs fixtures/webElectron.cjs in Electron and reads its
// results. No real sites, a throwaway data folder in the temp folder, no AI.
//   node --test packs/pipelines/test/webguard-electron.test.mjs
// Before these changes (2026-12-05, same scenarios): the frozen page, the never-finishing page and the slow image all
// hung past 60 s, a normal page on the same site waited behind the frozen one past 60 s, and Stop left the window open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const skip = !fs.existsSync(exe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;

function scenarios(names, env = {}) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env, WEBGUARD_CALL: '3', WEBGUARD_LIMIT: '60000', ...env };
    delete e.ELECTRON_RUN_AS_NODE;
    const p = spawn(exe, [path.join(here, 'fixtures', 'webElectron.cjs'), ...names], { cwd: root, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => (p.kill(), reject(new Error(`Electron didn’t finish in time.\n${out}\n${err}`))), 240_000);
    p.on('exit', () => {
      clearTimeout(t);
      const rows = out
        .split(/\r?\n/)
        .filter((l) => l.startsWith('@@ '))
        .map((l) => JSON.parse(l.slice(3)));
      const by = {};
      for (const r of rows) (by[r.scenario] ||= []).push(r);
      if (by.error) return reject(new Error(by.error[0].error));
      resolve(by);
    });
  });
}

test('in real windows: frozen pages recover by reloading or end plainly, nothing hangs, Stop closes windows, the queue moves', { skip, timeout: 300_000 }, async () => {
  // (Two Electron copies at once, each with its own test site, to keep the wait short.)
  const [a, b] = await Promise.all([scenarios(['freeze', 'freezeonce', 'queue', 'stop']), scenarios(['agentfreeze', 'slowimg', 'hang', 'sidebar'])]);
  const r = { ...a, ...b };
  const one = (k) => r[k]?.[0] || assert.fail(`no result for ${k}: ${JSON.stringify(r)}`);
  // A page frozen by while(true){}: reloaded once, frozen again, ended with a plain reason within the limits.
  assert.equal(one('freeze').hung, false);
  assert.equal(one('freeze').error, 'The page froze, even after reloading, so Kea skipped it.');
  assert.ok(one('freeze').ms < 20_000, `freeze: ${one('freeze').ms} ms`);
  assert.equal(one('freeze').windows, 0, 'its window was closed');
  // A page that froze only the first time: the reload brought it back and it was read.
  assert.equal(one('freezeonce').ok, true, JSON.stringify(one('freezeonce')));
  assert.ok(one('freezeonce').textLen > 100);
  assert.equal(one('freezeonce-visits').visits, 2, 'loaded twice: once frozen, once after the reload');
  // A normal page on the same site doesn't wait forever behind the frozen one.
  assert.equal(one('queue').secondOk, true, JSON.stringify(one('queue')));
  assert.ok(one('queue').secondMs < 25_000, `queue: ${one('queue').secondMs} ms`);
  // Stop closes the rendered read's window at once, and the step ends.
  assert.equal(one('stop').windowsBefore, 1);
  assert.equal(one('stop').windowsAfter, 0);
  assert.equal(one('stop-end').error, 'Stopped.');
  // The agent: a frozen page is closed with a plain reason, and the next page opens in a fresh window.
  assert.match(one('agentfreeze').error, /froze, even after reloading, so Kea closed it/);
  assert.equal(one('agentfreeze-next').ok, true);
  assert.equal(one('agentfreeze-end').windows, 0);
  // Pages whose loading never finishes are read once their content is there.
  assert.equal(one('slowimg').ok, true);
  assert.ok(one('slowimg').ms < 10_000, `slow image: ${one('slowimg').ms} ms`);
  assert.equal(one('hang').ok, true, JSON.stringify(one('hang')));
  assert.ok(one('hang').ms < 30_000, `never finishes: ${one('hang').ms} ms`);
  // The chat's reader in the person's own windows: a loading page at once; a frozen one gets a plain message.
  assert.equal(one('sidebar/slowimg').ok, true);
  // (Its picture never finishes: "at once" means well before the page limit, not a stopwatch a loaded machine fails.)
  assert.ok(one('sidebar/slowimg').ms < 10_000, `sidebar slow image: ${one('sidebar/slowimg').ms} ms`);
  assert.equal(one('sidebar/freeze').timeout, true);
  assert.ok(one('sidebar/freeze').ms < 10_000);
});

test('in real windows: the agent reuses pages it read (refresh reads again), cookie banners are hidden, never answered, and local addresses stay refused', { skip, timeout: 300_000 }, async () => {
  const r = await scenarios(['cache', 'cookie', 'ssrf']);
  // (Kea's local-network check and the blocker share one request filter: enabling the blocker the usual way replaced
  // Kea's check, so a pipeline page could reach the home network.)
  assert.equal(r['ssrf-old'][0].reached, 1, 'the old way: the blocker’s filter replaced Kea’s check');
  assert.equal(r.ssrf[0].reached, 0, 'now: a local address is still refused with the blocker on');
  const pages = r.agent[0].pages;
  const reads = pages.filter((p) => p.url === '/article');
  assert.equal(reads.length, 3);
  assert.equal(reads[0].fetched, 1);
  assert.equal(reads[1].fetched, 0, 'the second read came from the saved copy');
  assert.match(reads[1].cached, /saved copy/);
  // (fetched 0 and "saved copy" are the proof; the clock is only a loose guard.)
  assert.ok(reads[1].ms < 3000, `${reads[1].ms} ms`);
  assert.equal(reads[2].fetched, 1, 'refresh downloaded it again');
  const cookie = pages.find((p) => p.url === '/cookie');
  assert.ok(cookie.ok && /answer is 42/.test(cookie.text), 'the article is read');
  assert.ok(!/use cookies|Accept all cookies/.test(cookie.text), 'without the banner’s text');
  const wall = pages.find((p) => p.url === '/cookiewall');
  assert.match(wall.consent || '', /cookie or consent screen/, 'a wall that hides everything is reported, not answered');
});

test('in real windows (Kea 0.139): plain download first and the main content, before and after, facts kept', { skip, timeout: 300_000 }, async (t) => {
  const r = await scenarios(['ladder']);
  const rows = r.ladder?.[0]?.rows || assert.fail(JSON.stringify(r));
  const at = (kind, label, p) => rows.find((x) => x.kind === kind && x.label === label && x.path === p) || assert.fail(`no ${kind} ${label} ${p}`);
  // (Research stress test 2026-12-09: Read a web page no longer takes a 403 "Access denied" page as the page; it fails
  // with the site's answer in plain words. The Web agent still reads it, and the AI sees what it says.)
  for (const x of rows.filter((x) => x.kind === 'fetch' && x.path === '/forbidden')) {
    assert.equal(x.ok, false, JSON.stringify(x));
    assert.match(x.error, /answered 403/);
  }
  for (const x of rows.filter((x) => (x.kind === 'fetch' && x.path !== '/forbidden') || x.kind === 'agent')) {
    assert.equal(x.ok, true, JSON.stringify(x));
    assert.deepEqual(x.lost, [], `${x.kind} ${x.label} ${x.path}: facts lost`);
  }
  // Static pages: read without the window, faster, and shorter.
  const speed = [];
  const totals = { before: 0, after: 0 };
  for (const p of ['/news', '/docs', '/products', '/article', '/cookie']) {
    const [b, a] = [at('fetch', 'before', p), at('fetch', 'after', p)];
    assert.equal(b.rendered, true);
    assert.equal(a.rendered, false, `${p}: no window`);
    // (Speed per page is reported, not asserted: one page's 834 → 854 ms failed a full run while other suites loaded
    // the PC. "No window" is the behaviour; the totals below only catch a plain download that hangs.)
    speed.push(`${p} ${b.ms} → ${a.ms} ms`);
    totals.before += b.ms;
    totals.after += a.ms;
    assert.ok(a.chars < b.chars, `${p}: ${b.chars} → ${a.chars} characters`);
    // (The cookie page's only clutter is its banner, which the window already hid before: about the same length.)
    if (p !== '/cookie') assert.ok(at('agent', 'after', p).chars < at('agent', 'before', p).chars, `${p}: the agent's text is shorter`);
    else assert.ok(at('agent', 'after', p).chars <= at('agent', 'before', p).chars * 1.01);
  }
  t.diagnostic(`plain download vs window (ms): ${speed.join('; ')}`);
  assert.ok(totals.after < totals.before + 5000, `all static pages: ${totals.before} → ${totals.after} ms`);
  // The app page, the blocked page and the short page go to the window, and give what they gave before.
  for (const p of ['/spa', '/short']) assert.equal(at('fetch', 'after', p).rendered, true, p);
  const log = rows.find((x) => x.kind === 'agent-log' && x.label === 'after');
  // (Plus /big/1, loaded in the window for the click below.)
  assert.deepEqual(log.rendered.sort(), ['/big/1', '/forbidden', '/short', '/spa']);
  assert.ok(log.notes.some((n) => /\/spa: Opening it with its scripts: it asks for JavaScript/.test(n)));
  // A click on a page that was downloaded plainly works as before, and the page isn't counted twice.
  for (const label of ['before', 'after']) {
    const c = rows.find((x) => x.kind === 'agent-click' && x.label === label);
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.title, 'Big page 2');
    assert.equal(rows.find((x) => x.kind === 'agent-pages' && x.label === label).pages, 10, `${label}: 9 pages and a click`);
  }
  // Fields the plain download doesn't have: opened with its scripts once more.
  const css = rows.find((x) => x.kind === 'css-retry');
  assert.equal(css.ok, true, JSON.stringify(css));
  assert.equal(css.title, 'City council approves new bike lanes');
  assert.equal(css.rendered, true);
  assert.match(css.note, /didn’t have what this step reads/);
});
