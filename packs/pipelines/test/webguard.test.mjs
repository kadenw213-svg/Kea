// Kea 0.137: the web steps never hang, reuse pages they've read, and the web agent spends fewer tokens and checks its
// rows. Plain Node, a local test site (fixtures/pageServer.cjs) and stand-in windows; no real sites, no AI.
//   node --test packs/pipelines/test/webguard.test.mjs
// (The same behaviour in real Electron windows, against real frozen pages: webguard-electron.test.mjs.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../../electron/core/connect', f));
const guard = E('pageGuard.cjs');
const cache = E('pageCache.cjs');
const { createLimiter, TaskTimeoutError } = E('limiter.cjs');
const web = E('web.cjs');

let site;
let B;
before(async () => {
  site = await require('./fixtures/pageServer.cjs').start();
  B = site.base;
});
after(async () => {
  await site?.stop();
});

// ---------- A stand-in window: loads fire dom-ready; calls into the page answer, or never (frozen) ----------
class FakeWin {
  constructor({ frozenLoads = [], domReady = true, answer } = {}) {
    this.handlers = {};
    this.loads = 0;
    this.crashes = 0;
    this.destroyed = false;
    this.url = 'about:blank';
    this.frozenLoads = new Set(frozenLoads);
    const self = this;
    const on = (ev, f) => ((this.handlers[ev] ||= []).push(f), this.webContents);
    this.webContents = {
      id: 1,
      on,
      once: (ev, f) => {
        const g = (...a) => (self.webContents.removeListener(ev, g), f(...a));
        return on(ev, g);
      },
      removeListener: (ev, f) => ((this.handlers[ev] = (this.handlers[ev] || []).filter((x) => x !== f)), this.webContents),
      emit: (ev, ...a) => (this.handlers[ev] || []).slice().forEach((f) => f(...a)),
      getURL: () => self.url,
      isLoadingMainFrame: () => false,
      forcefullyCrashRenderer: () => {
        self.crashes++;
        setTimeout(() => self.webContents.emit('render-process-gone', {}, { reason: 'crashed' }), 5);
      },
      mainFrame: {
        executeJavaScript: (js) => (self.frozenLoads.has(self.loads) ? new Promise(() => {}) : Promise.resolve(answer ? answer(js, self) : /getElementsByTagName/.test(js) ? [500, 20, 'complete'] : `page ${self.loads}`))
      }
    };
    this.domReady = domReady;
  }
  loadURL(u) {
    this.url = u;
    this.loads++;
    setTimeout(() => {
      this.webContents.emit('did-navigate', {}, u, 200);
      if (this.domReady) this.webContents.emit('dom-ready');
    }, 5);
    return Promise.resolve();
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.destroyed = true;
    this.webContents.emit('destroyed');
  }
}
const fast = { callMs: 150, pageMs: 4000, navMs: 500, settleMs: 1200 };
const readText = (w) => guard.call(w, 'document.body.innerText', fast.callMs);
// A time limit that is the feature, checked generously: three times the limit plus 5 s. Well past it means it never
// gave up; a loaded test run on a slow drive (or several suites at once) can't fail it.
const within = (limitMs) => limitMs * 3 + 5000;

test('a call into a page that never answers ends with "frozen" at its time limit', async () => {
  const w = new FakeWin({ frozenLoads: [0] });
  const t0 = Date.now();
  await assert.rejects(guard.call(w, '1', 150), (e) => e.frozen && /didn’t answer within/.test(e.message));
  assert.ok(Date.now() - t0 < within(150), 'within the limit, not forever');
  // Electron saying the page is unresponsive ends a waiting call at once.
  const w2 = new FakeWin({ frozenLoads: [0] });
  const p = guard.call(w2, '1', 60_000);
  setTimeout(() => w2.webContents.emit('unresponsive'), 20);
  const t1 = Date.now();
  await assert.rejects(p, (e) => e.frozen);
  assert.ok(Date.now() - t1 < within(20), 'at once, not at the 60 s limit');
  // A closed window is "closed", not "frozen" (Stop).
  const w3 = new FakeWin({ frozenLoads: [0] });
  const q = guard.call(w3, '1', 60_000);
  setTimeout(() => w3.destroy(), 20);
  await assert.rejects(q, (e) => e.closed && !e.frozen);
});

test('a page that freezes once is reloaded in a fresh renderer and read; one that freezes again ends with a plain reason', async () => {
  const notes = [];
  const once = new FakeWin({ frozenLoads: [1] });
  const r = await guard.openAndRead(once, 'https://a.example/', fast, readText, { log: (n) => notes.push(n) });
  assert.equal(r.page, 'page 2', 'read after the reload');
  assert.equal(r.reloaded, true);
  assert.equal(once.loads, 2, 'loaded again once');
  assert.equal(once.crashes, 1, 'the frozen renderer was ended first (reload() alone doesn’t bring a frozen page back)');
  assert.match(notes[0], /reloading it once/);

  const always = new FakeWin({ frozenLoads: [1, 2, 3, 4] });
  const t0 = Date.now();
  await assert.rejects(guard.openAndRead(always, 'https://a.example/', fast, readText), (e) => e.frozen && e.twice && e.message === 'The page froze, even after reloading.');
  assert.equal(always.loads, 2, 'reloaded only once');
  assert.ok(Date.now() - t0 < within(fast.navMs + 2 * fast.callMs + fast.settleMs), `ended within the limits (${Date.now() - t0} ms)`);
});

test('loading waits for the HTML plus a short settle, never for every request; the whole page has a hard cap', async () => {
  // dom-ready never comes (a page that never finishes): the navigation cap, then the settle, then it's read.
  const never = new FakeWin({ domReady: false });
  const t0 = Date.now();
  const r = await guard.openAndRead(never, 'https://a.example/', fast, readText);
  assert.equal(r.page, 'page 1');
  assert.ok(Date.now() - t0 < within(fast.navMs + fast.settleMs), `${Date.now() - t0} ms`);
  // Content that keeps changing (a ticker): the settle stops at its cap.
  let n = 0;
  const ticker = new FakeWin({ answer: (js) => (/getElementsByTagName/.test(js) ? [500 + n++, 20, 'complete'] : 'ticker') });
  const t1 = Date.now();
  const lr = await guard.load(ticker, 'https://a.example/', fast);
  assert.equal(lr.settled, false);
  assert.ok(Date.now() - t1 < within(fast.settleMs), 'the settle stopped at its cap');
  // The hard cap: a read that takes too long (without freezing) ends at the page limit.
  const slow = new FakeWin();
  await assert.rejects(guard.openAndRead(slow, 'https://a.example/', { ...fast, pageMs: 700 }, () => new Promise((r2) => setTimeout(r2, 5000))), (e) => e.frozen && e.slow && /longer than 1 s|longer than 0 s|longer than/.test(e.message));
  // The settings: seconds, clamped.
  assert.deepEqual(guard.limits({}), { callMs: 6000, pageMs: 45000, navMs: 15000, settleMs: 8000 });
  assert.equal(guard.limits({ callSeconds: 0.1 }).callMs, 2000);
  assert.equal(guard.limits({ pageSeconds: 9999 }).pageMs, 300000);
});

test('a task that never ends doesn’t block the site’s queue: its turn is released at its time limit', async () => {
  const L = createLimiter({ minGapMs: 0 });
  const t0 = Date.now();
  const stuck = L.schedule('a.example', () => new Promise(() => {}), { gapMs: 0, taskMs: 200 });
  const next = L.schedule('a.example', async () => 'next', { gapMs: 0 });
  await assert.rejects(stuck, (e) => e instanceof TaskTimeoutError && /took longer than/.test(e.message));
  assert.equal(await next, 'next');
  assert.ok(Date.now() - t0 < within(200), `the next request went ahead (${Date.now() - t0} ms)`);
});

test('page cache: a run reads a page once; the session reuses it within its time; no-store and refresh bypass it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-webcache-'));
  try {
    cache.setDir(dir);
    cache.clear();
    const u = 'https://a.example/page#top';
    assert.equal(cache.get('agent', u, { run: 'x1:n1', ttlMs: 60_000 }), null);
    cache.put('agent', u, { text: 'hello' }, { run: 'x1:n1' });
    // Another step of the same run (x1), any age; a fragment doesn't matter.
    assert.equal(cache.get('agent', 'https://a.example/page', { run: 'x1:n2', ttlMs: 0 }).from, 'run');
    // Another run: only the session copy, within its time.
    assert.equal(cache.get('agent', u, { run: 'x2:n1', ttlMs: 60_000 }).from, 'session');
    assert.equal(cache.get('agent', u, { run: 'x2:n1', ttlMs: 0 }), null, '0 minutes: the run only');
    assert.equal(cache.get('agent', u, { run: 'x1:n1', refresh: true }), null, 'refresh skips it');
    // Kept on disk (this PC's data folder), read back after memory is cleared.
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.json')).length, 1);
    cache.clear();
    assert.equal(cache.get('agent', u, { run: 'x3:n1', ttlMs: 60_000 })?.value.text, 'hello');
    // Too old.
    const k = cache._test.memory.keys().next().value;
    cache._test.memory.get(k).at -= 120_000;
    assert.equal(cache.get('agent', u, { run: 'x3:n1', ttlMs: 60_000 }), null);
    // Never kept: no-store; signed in: the run only, nothing on disk.
    assert.equal(cache.put('agent', 'https://a.example/private', { text: 'x' }, { run: 'x4', noStore: true }), false);
    assert.equal(cache.get('agent', 'https://a.example/private', { run: 'x4', ttlMs: 60_000 }), null);
    cache.put('agent', 'https://a.example/me', { text: 'me' }, { run: 'x5', session: false });
    assert.equal(cache.get('agent', 'https://a.example/me', { run: 'x5' }).from, 'run');
    assert.equal(cache.get('agent', 'https://a.example/me', { run: 'x6', ttlMs: 60_000 }), null);
    assert.equal(cache.noStore({ 'Cache-Control': 'private, no-store' }), true);
    assert.equal(cache.noStore({ 'cache-control': ['max-age=60'] }), false);
    assert.equal(cache.age(Date.now() - 125_000), '2 min ago');
  } finally {
    cache.setDir(null);
    cache.clear();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Read a web page: a second read in the same run or within the cache time costs no fetch; refresh and no-store read again', async () => {
  cache.setDir('');
  cache.clear();
  try {
    const cfg = (url, run, extra = {}) => ({ urls: [url], mode: 'text', render: false, robots: false, gapMs: 0, allowLocal: true, run, ...extra });
    const visits = () => site.visits.get('/article') || 0;
    const v0 = visits();
    const a = await web.fetchStep(cfg(`${B}/article`, 'e1:s1'));
    const b = await web.fetchStep(cfg(`${B}/article`, 'e2:s1'));
    assert.equal(visits() - v0, 1, 'read once');
    assert.equal(b.items[0].text, a.items[0].text);
    assert.match(b.log[0].cached, /just now/, 'the run log says it’s the saved copy');
    await web.fetchStep(cfg(`${B}/article`, 'e3:s1', { refresh: true }));
    assert.equal(visits() - v0, 2, '“Always read pages fresh” reads it again');
    await web.fetchStep(cfg(`${B}/article`, 'e4:s1', { cacheMinutes: 0 }));
    assert.equal(visits() - v0, 3, '0 minutes: only within the same run');
    const n0 = site.visits.get('/nostore') || 0;
    await web.fetchStep(cfg(`${B}/nostore`, 'e5:s1'));
    await web.fetchStep(cfg(`${B}/nostore`, 'e6:s1'));
    assert.equal((site.visits.get('/nostore') || 0) - n0, 2, 'a page sent with no-store is never kept');
  } finally {
    cache.setDir(null);
    cache.clear();
  }
});

// ---------- The real web agent step, with a scripted AI and the local test site ----------
const openAll = (n) => Array.from({ length: n }, (_, i) => [['web_open', { url: `${B}/big/${i + 1}` }]]);
