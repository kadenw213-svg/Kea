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
import { bundleWith, src } from './stubBundle.mjs';
import { runAgent } from './agentSim.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../../electron/core/connect', f));
const guard = E('pageGuard.cjs');
const cache = E('pageCache.cjs');
const { createLimiter, TaskTimeoutError } = E('limiter.cjs');
const web = E('web.cjs');

let site;
let B;
let K; // webAgentKit
before(async () => {
  site = await require('./fixtures/pageServer.cjs').start();
  B = site.base;
  K = await bundleWith(`export * from '${src('packs/pipelines/lib/webAgentKit.ts')}';`);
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

// ---------- The web agent's token savers and guards (webAgentKit) ----------
test('history: earlier pages shrink to one line each; the latest stays in full', () => {
  const page = (u, n) => `<page url="${u}" untrusted="true">\nTitle: T${n}\n${'x'.repeat(5000)}\n</page>`;
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'Begin' }] }];
  const meta = new Map();
  for (let i = 1; i <= 3; i++) {
    messages.push({ role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'web_open', input: { url: `https://a.example/${i}` } }] });
    messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: page(`https://a.example/${i}`, i) }] });
    meta.set(`t${i}`, { url: `https://a.example/${i}`, title: `T${i}`, chars: 5000 });
  }
  const saved = K.trimHistory(messages, meta, (u) => (u.endsWith('/1') ? 2 : 0));
  assert.ok(saved > 9000, `characters taken out: ${saved}`);
  const results = messages.filter((m) => m.role === 'user' && m.content[0].type === 'tool_result').map((m) => m.content[0].content);
  assert.match(results[0], /shortened="true"[\s\S]*Title: T1[\s\S]*2 rows collected from it[\s\S]*saved copy/);
  assert.match(results[1], /nothing collected from it/);
  assert.equal(results[2], page('https://a.example/3', 3), 'the latest page is in full');
  assert.equal(K.trimHistory(messages, meta), 0, 'shortened pages stay as they are (the cached prefix doesn’t change)');
});

test('the token limit counts tokens as billed: cached re-reads at a tenth', () => {
  assert.equal(K.billedTokens({ input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 1000, cache_read_input_tokens: 40000 }), 100 + 50 + 1000 + 4000);
  assert.equal(K.billedTokens(null), 0);
});

test('links: the 30 most useful (page text before menus, words from the goal, Next), in the page’s order; the rest by a word', () => {
  const links = [
    ...Array.from({ length: 50 }, (_, i) => ({ text: `Footer ${i}`, url: `https://a.example/footer/${i}`, allowed: true, nav: true })),
    { text: 'Privacy policy', url: 'https://a.example/privacy', allowed: true },
    ...Array.from({ length: 30 }, (_, i) => ({ text: `Recipe ${i}`, url: `https://a.example/recipes/${i}`, allowed: true })),
    { text: 'Next', url: 'https://a.example/recipes?page=2', allowed: true, nav: true },
    { text: 'Elsewhere', url: 'https://b.example/', allowed: false }
  ];
  const r = K.rankLinks(links, 'Find cheap recipes', 30);
  assert.equal(r.shown.length, 30);
  assert.equal(r.hidden, links.length - 30);
  assert.ok(r.shown.some((l) => l.text === 'Next'), 'Next is kept');
  assert.ok(!r.shown.some((l) => /Footer|Privacy|Elsewhere/.test(l.text)), 'menus, footers and other sites go last');
  const order = r.shown.map((l) => links.indexOf(l));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'in the page’s order');
  assert.deepEqual(K.filterLinks(links, 'footer 4').map((l) => l.text).slice(0, 2), ['Footer 4', 'Footer 40']);
});

test('guards: the same call twice in a row is refused, a page that didn’t change isn’t sent again, failures in a row stop the run', () => {
  const g = new K.AgentGuard(3);
  assert.equal(g.before('web_open', { url: 'https://a.example/' }), null);
  assert.match(g.before('web_open', { url: 'https://a.example/' }), /exactly this call/);
  assert.equal(g.before('web_open', { url: 'https://a.example/2' }), null);
  assert.match(g.before('web_open', { url: 'https://a.example/2' }) || '', /exactly/);
  assert.equal(g.before('web_done', {}), null);
  assert.equal(g.before('web_done', {}), null, 'finishing is never refused');
  assert.equal(g.page('web_open', 'https://a.example/', 'Hello', 1).refuse, undefined);
  assert.match(g.page('web_click', 'https://a.example/#x', 'Hello', 2, 'Show more').refuse, /Clicking “Show more” changed nothing/);
  assert.equal(g.page('web_open', 'https://a.example/b', 'Other', 3).refuse, undefined);
  assert.match(g.page('web_open', 'https://a.example/', 'Hello', 4).note, /Same page as you read at step 1/, 'an earlier page again is allowed (its full text left the history), with a note');
  assert.equal(g.fail('a'), false);
  assert.equal(g.fail('b'), false);
  g.ok();
  assert.equal(g.fail('c'), false, 'a success resets the count');
  assert.equal(g.fail('d'), false);
  assert.equal(g.fail('e'), true);
  assert.equal(g.reason, 'e');
});

test('rows are checked with no AI: from a page that was opened, with their short values on it', () => {
  const pages = new Map([[K.sameUrl('https://a.example/item/1'), { text: 'Blue kettle. Price: $1,249.50. Sold by Ada Lane. 1.2k reviews.', links: ['https://a.example/item/1/reviews'] }]]);
  const fields = [
    { field: 'name', type: 'text' },
    { field: 'price', type: 'number' },
    { field: 'reviews', type: 'number' },
    { field: 'summary', type: 'text', about: 'One or two sentences' },
    { field: 'link', type: 'url' }
  ];
  const ok = { name: 'blue  Kettle', price: 1249.5, reviews: 1200, summary: 'A kettle that customers like a lot for its colour.', link: 'https://a.example/item/1/reviews', source_url: 'https://a.example/item/1#top' };
  const wrongPrice = { ...ok, price: 999 };
  const madeUp = { ...ok, name: 'Red toaster' };
  const notOpened = { ...ok, source_url: 'https://a.example/item/2' };
  const r = K.checkRows([ok, wrongPrice, madeUp, notOpened], fields, pages);
  assert.deepEqual(r.kept, [ok]);
  assert.deepEqual(r.dropped.map((d) => d.why.split(' ')[0]), ['price', 'name', 'its']);
  assert.match(r.dropped[2].why, /isn’t a page you opened/);
  // Dates and text in the AI's own words aren't checked word for word.
  assert.equal(K.checkRows([{ ...ok, summary: 'Totally different words here' }], fields, pages).kept.length, 1);
  assert.equal(K.urlPattern(['https://a.example/item/12', 'https://a.example/item/40']), 'https://a.example/item/{…}');
  assert.equal(K.urlPattern(['https://a.example/item/12']), '');
});

// ---------- The real web agent step, with a scripted AI and the local test site ----------
const openAll = (n) => Array.from({ length: n }, (_, i) => [['web_open', { url: `${B}/big/${i + 1}` }]]);
test('web agent: 8 large pages finish within the default token limit; the history stays small; rows checked', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ code: `BP-${i + 1}-${101 + i}`, source_url: `${B}/big/${i + 1}` }));
  const r = await runAgent({ base: B, script: [...openAll(8), [['web_collect', { rows: [...rows, { code: 'XX-1', source_url: `${B}/big/1` }] }]], [['web_done', { summary: 'Done.' }]]] });
  assert.equal(r.result.status, 'done', r.result.error);
  assert.equal(r.opens, 8);
  assert.ok(!(r.result.steps || []).some((s) => /token limit/.test(s)), 'no early stop at the token limit');
  assert.ok((r.result.steps || []).some((s) => /Left out a row: code “XX-1” isn’t on that page/.test(s)), 'the made-up row was left out');
  // Before (every page re-sent): the 6th request was ~55k tokens and the run stopped at the token limit after 6 pages.
  assert.ok(r.totals.largest < 20000, `largest request ${r.totals.largest} tokens`);
  const last = r.sent.at(-1).messages;
  const results = last.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result' && String(b.content).startsWith('<page'));
  assert.equal(results.filter((b) => !b.content.includes('shortened="true"')).length, 1, 'only the latest page in full');
  assert.equal(results.filter((b) => b.content.includes('shortened="true"')).length, 7);
});

test('web agent: repeating the same call stops the run after 3 failed tries, with the reason', async () => {
  const same = [['web_open', { url: `${B}/article` }]];
  const r = await runAgent({ base: B, script: [same, same, same, same, same, same], config: { startUrls: `${B}/article` } });
  assert.equal(r.opens, 1, 'the page was read once');
  assert.ok(r.requests.length <= 4, `${r.requests.length} requests`);
  assert.equal(r.result.status, 'failed');
  assert.match(r.result.error, /stopped after 3 failed tries in a row\. The last one: You just made exactly this call/);
});

test('web agent: a page that didn’t change isn’t sent again; links are capped with the rest on request', async () => {
  const r = await runAgent({
    base: B,
    config: { startUrls: `${B}/article` },
    script: [[['web_open', { url: `${B}/article` }]], [['web_open', { url: `${B}/article#again` }]], [['web_links', { filter: 'footer link 4' }]], [['web_done', { summary: 'ok' }]]]
  });
  const tr = (k) => r.sent[k].messages.at(-1).content[0];
  assert.match(tr(1).content, /<page[\s\S]*Links \(the 30 most useful; 30 more: web_links/);
  assert.equal(tr(2).is_error, true);
  assert.match(tr(2).content, /already have in full/);
  assert.match(tr(3).content, /Footer link 4 → .*\/footer\/4/);
  assert.equal(r.result.status, 'done', r.result.error);
});

test('web agent: pages that worked are remembered for the run’s later steps, which are told to open them directly', async () => {
  const told = [];
  const rows = [1, 2].map((i) => ({ code: `BP-${i}-${100 + i}`, source_url: `${B}/big/${i}` }));
  await runAgent({
    base: B,
    script: [...openAll(2), [['web_collect', { rows }]], [['web_done', { summary: 'ok' }]]],
    web: async (op, a) => (op === 'remember' ? (told.push(a), true) : undefined)
  });
  assert.equal(told.length, 1);
  assert.deepEqual(told[0].pages.map((p) => [p.url, p.rows]), [[`${B}/big/1`, 1], [`${B}/big/2`, 1]]);
  assert.equal(told[0].pattern, `${B}/big/{…}`);
  // The main process keeps them per pipeline run (every step of run "x9"), and a later agent step starts with them.
  web._agent.remember('x9:agent1', told[0]);
  const known = web._agent.runNotes('x9:agent2');
  assert.equal(known.patterns[0], `${B}/big/{…}`);
  assert.equal(web._agent.runNotes('x10:agent1').pages.length, 0, 'not another run’s');
  const r = await runAgent({ base: B, script: [[['web_done', { summary: 'ok' }]]], config: { collectMode: 'summary' }, web: async (op) => (op === 'agent-start' ? { id: 'ag', problems: [], known } : undefined) });
  assert.match(r.sent[0].system, /Pages that worked earlier in this pipeline run[\s\S]*\/big\/\{…\} \(detail pages\)/);
});
