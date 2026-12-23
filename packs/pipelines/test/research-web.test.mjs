// Research and scraping stress test (2026-12-09): problems the stand-in sites (research/mockSites.cjs) showed in the web
// steps, each reproduced here first (these failed on the unchanged code) and kept. Plain Node, no AI, no real sites.
//   node --test packs/pipelines/test/research-web.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const web = require(path.join(root, 'electron/core/connect/web.cjs'));
const sitesMod = require(path.join(here, 'research/mockSites.cjs'));
let sites;
before(async () => {
  sites = await sitesMod.start({ ports: 'any' });
});
after(async () => {
  await sites?.close();
});
let n = 0;
const run = () => `rw${++n}-${Date.now()}`;
const fetchCfg = (urls, extra = {}) => ({ urls, mode: 'text', render: true, gapMs: 0, allowLocal: true, run: run(), ...extra });
const hits = (site, p) => sites.log.filter((e) => e.site === site && e.path === p);

/** A one-off server: `routes` maps a path to (req, res, count) for the count-th request to it. */
async function server(routes) {
  const count = {};
  const log = [];
  const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    count[u.pathname] = (count[u.pathname] || 0) + 1;
    log.push({ path: u.pathname, search: u.search, t: Date.now() });
    const f = routes[u.pathname];
    if (!f) return res.writeHead(404, { 'content-type': 'text/plain' }), res.end('no');
    f(req, res, count[u.pathname], u);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${s.address().port}`, log, close: () => new Promise((r) => (s.closeAllConnections?.(), s.close(r))) };
}
const html = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}${'<p>Enough text to read this page without its scripts, about the products and the shop and its history.</p>'.repeat(12)}</main></body></html>`;

// R1: with its default settings ("Run the page's scripts" and "Try a plain download first" on), Read a web page took a
// 404 page as the page: the run said done and the next steps got "Not found…" as content. The page was also asked for
// a second time at once, in the hidden window.
test('R1: a page that answers 404 fails plainly with the default settings, and is asked for once', async () => {
  const url = sites.url('shop', '/p/sku-999');
  await assert.rejects(web.fetchStep(fetchCfg([url])), /answered 404 \(no such page\)/);
  assert.equal(hits('shop', '/p/sku-999').length, 1, 'asked for once');
  // (One bad address among several: the others are read, the bad one is an error, not an item.)
  const r = await web.fetchStep(fetchCfg([url, sites.url('shop', '/p/sku-003')]));
  assert.equal(r.items.length, 1);
  assert.match(r.items[0].json.title, /Crème Brûlée Torch/);
  assert.match(r.errors[0].error, /404/);
});

// R2: a site answering 429 with Retry-After got the same page again at once in the hidden window (its "Too many
// requests" answer then became the page's text). Now the plain download waits as the site asks and tries again.
test('R2: 429 with Retry-After: Kea waits as asked, then reads the page; it never takes the 429 answer as the page', async () => {
  const s = await server({ '/robots.txt': (q, res) => (res.writeHead(404), res.end()), '/busy': (q, res, k) => (k === 1 ? (res.writeHead(429, { 'content-type': 'text/html', 'retry-after': '1' }), res.end('<h1>Too many requests</h1>')) : (res.writeHead(200, { 'content-type': 'text/html' }), res.end(html('Busy page', '<p class="v">Value 42</p>')))) });
  try {
    const r = await web.fetchStep(fetchCfg([`${s.base}/busy`]));
    assert.match(r.items[0].text, /Value 42/);
    const busy = s.log.filter((e) => e.path === '/busy');
    assert.equal(busy.length, 2);
    assert.ok(busy[1].t - busy[0].t >= 950, `waited ${busy[1].t - busy[0].t} ms after Retry-After: 1`);
  } finally {
    await s.close();
  }
  // Always busy: a plain error after the tries, never the 429 text as the page.
  const s2 = await server({ '/robots.txt': (q, res) => (res.writeHead(404), res.end()), '/busy': (q, res) => (res.writeHead(429, { 'content-type': 'text/html', 'retry-after': '1' }), res.end('<h1>Too many requests</h1>')) });
  try {
    await assert.rejects(web.fetchStep(fetchCfg([`${s2.base}/busy`])), /429/);
  } finally {
    await s2.close();
  }
});

// R3: a Retry-After longer than Kea will wait (over a minute) was cut to 60 s and the site asked again too early. Now
// Kea doesn't ask again before the time the site gave: it stops with the time in plain words.
test('R3: a Retry-After over a minute is never cut short: Kea stops and says when to try again', async () => {
  const s = await server({ '/api': (q, res) => (res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '600' }), res.end('{"error":"slow down"}')) });
  try {
    const t0 = Date.now();
    await assert.rejects(web.httpStep({ url: `${s.base}/api`, method: 'GET', allowLocal: true, run: run() }), /429[\s\S]*(10 min|600)/);
    assert.ok(Date.now() - t0 < 5000, 'didn’t wait a minute and ask again');
    assert.equal(s.log.filter((e) => e.path === '/api').length, 1);
  } finally {
    await s.close();
  }
});

// R4: a members page that sends Kea to the site's sign-in form gave the sign-in page as the "member prices". Now the
// step says the page needs signing in, in plain words, and never fills in or sends the form.
test('R4: a sign-in wall stops the step with plain words; the form is never sent', async () => {
  for (const render of [false, true]) {
    await assert.rejects(web.fetchStep(fetchCfg([sites.url('members', '/members/prices')], { render })), (e) => /sign in/i.test(e.message) && /Use my signed-in session/.test(e.message));
  }
  assert.equal(sites.log.filter((e) => e.site === 'members' && e.method === 'POST').length, 0);
});

// R5: JSON or plain text read as "readable text" with the page's scripts on was downloaded, then opened again in the
// hidden window ("it isn’t a web page"): two requests in a few milliseconds for one address.
test('R5: JSON and plain text are read from the download, not opened again with scripts', async () => {
  const s = await server({ '/robots.txt': (q, res) => (res.writeHead(404), res.end()), '/data.json': (q, res) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end('{"items":[{"id":1,"name":"Ann"}]}')), '/notes.txt': (q, res) => (res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }), res.end('Plain notes: café 42')) });
  try {
    const r = await web.fetchStep(fetchCfg([`${s.base}/data.json`, `${s.base}/notes.txt`]));
    assert.equal(r.items.length, 2, JSON.stringify(r.errors));
    assert.match(r.items[0].text, /"name":\s*"Ann"/);
    assert.match(r.items[1].text, /café 42/);
    assert.equal(s.log.filter((e) => e.path !== '/robots.txt').length, 2);
  } finally {
    await s.close();
  }
});

// R6: a page in windows-1252 (an older site) came out as "Caf� menu".
test('R6: a page’s own character set is used (windows-1252, latin1)', async () => {
  const r = await web.fetchStep(fetchCfg([sites.url('messy', '/latin1')], { render: false }));
  assert.equal(r.items[0].json.title, 'Café menu');
  assert.match(r.items[0].text, /Crème brûlée € 4,50/);
});

// R7: limits that silently dropped data: "Follow next page" stopped at 5 pages with more to go, the step read only the
// first 50 addresses that came in, and HTTP pages stopped at "At most this many pages", all with no word.
test('R7: page and address limits say what they left out', async () => {
  const pages = {};
  for (let i = 1; i <= 8; i++) pages[`/list/${i}`] = (q, res) => (res.writeHead(200, { 'content-type': 'text/html' }), res.end(html(`List ${i}`, `<ul><li class="row">Row ${i}</li></ul>${i < 8 ? `<a class="next" href="/list/${i + 1}">Next</a>` : ''}`)));
  const s = await server({ '/robots.txt': (q, res) => (res.writeHead(404), res.end()), ...pages, '/api': (q, res, k, u) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify({ items: [{ page: Number(u.searchParams.get('page')) }] }))) });
  try {
    const r = await web.fetchStep(fetchCfg([`${s.base}/list/1`], { mode: 'css', each: 'li.row', selectors: [{ field: 'row', selector: ':scope' }], nextSelector: 'a.next', render: false }));
    assert.equal(r.items.length, 5);
    assert.ok(r.log.some((l) => l.method === 'NOTE' && /stopped after 5 pages/i.test(l.note) && /At most this many pages/.test(l.note)), JSON.stringify(r.log.filter((l) => l.method === 'NOTE')));
    const urls = Array.from({ length: 55 }, (_, i) => `${s.base}/list/${(i % 8) + 1}?n=${i}`);
    const r2 = await web.fetchStep(fetchCfg(urls, { mode: 'links', render: false, cacheMinutes: 0 }));
    assert.ok(r2.log.some((l) => l.method === 'NOTE' && /first 50 of 55 addresses/.test(l.note)), 'says 5 addresses were left out');
    const h = await web.httpStep({ url: `${s.base}/api`, method: 'GET', paginate: 'page', itemsPath: 'items', maxPages: 3, allowLocal: true, run: run() });
    assert.equal(h.items.length, 3);
    assert.ok(h.log.some((l) => l.method === 'NOTE' && /stopped after 3 pages/i.test(l.note)), JSON.stringify(h.log));
  } finally {
    await s.close();
  }
});
