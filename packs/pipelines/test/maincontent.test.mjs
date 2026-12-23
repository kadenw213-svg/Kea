// Kea 0.139: pages read for the AI and for "Read a web page" give their main content as Markdown, and a plain read is
// downloaded first (the hidden window only when the page needs its scripts). No real sites, no AI.
//   node --test packs/pipelines/test/maincontent.test.mjs
// - mainContent.cjs on the local test site's pages (fixtures/pageServer.cjs): each page's facts (a heading, a price, a
//   table cell, a link) survive, menus, footers, cookie banners, sidebars, ads and forms are gone, and the text is
//   shorter; when too little is left the whole text is used, as before;
// - needsBrowser: app shells, "enable JavaScript", blocks, bot checks and short pages go to the window;
// - "Read a web page" end to end in plain Node: a plain download (no window), the main content, "the whole page";
// - the local network stays refused on the plain path, at the first address and after a redirect, and a refused
//   redirect is never retried in the window;
// - the Web agent's 8-page token test (agentSim, a scripted AI: no credits), before (whole text) and after.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runAgent } from './agentSim.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => require(path.resolve(here, '../../../electron/core/connect', f));
const H = E('html.cjs');
const M = E('mainContent.cjs');
const web = E('web.cjs');
const { start, FACTS } = require('./fixtures/pageServer.cjs');

let site;
let B;
const pages = new Map();
before(async () => {
  site = await start();
  B = site.base;
  for (const p of ['/news', '/docs', '/products', '/spa', '/short', '/article', '/cookie', '/cookiewall', '/big/1', '/forbidden']) {
    const res = await fetch(`${B}${p}`);
    pages.set(p, { status: res.status, type: res.headers.get('content-type'), html: await res.text() });
  }
});
after(() => site.stop());

const tok = (s) => Math.ceil(String(s || '').length / 4);
const read = (p, o = {}) => M.mainContent(pages.get(p).html, `${B}${p}`, o);
const whole = (p) => H.pageText(pages.get(p).html).text;

test('main content: every fact survives on every page, and the text is shorter', (t) => {
  const rows = [];
  for (const p of ['/news', '/docs', '/products', '/article', '/cookie', '/big/1']) {
    const m = read(p);
    assert.equal(m.used, 'main', `${p}: ${m.why}`);
    for (const f of FACTS[p] || []) assert.ok(m.text.includes(f), `${p}: “${f}” is kept`);
    const agent = read(p, { links: false });
    for (const f of FACTS[p] || []) assert.ok(agent.text.includes(f), `${p} (agent): “${f}” is kept`);
    assert.ok(m.text.length < whole(p).length, `${p}: shorter`);
    rows.push(`${p}: ${tok(whole(p))} → ${tok(m.text)} tokens (agent text ${tok(agent.text)})`);
  }
  t.diagnostic(rows.join('; '));
  // The pages made mostly of menus, footers and sidebars lose about half or more.
  for (const p of ['/news', '/docs', '/products']) assert.ok(read(p).text.length < whole(p).length * 0.55, `${p}: ${read(p).text.length} of ${whole(p).length}`);
  assert.ok(read('/products', { links: false }).text.length < whole('/products').length * 0.3);
});

test('main content: menus, footers, cookie banners, sidebars, ads, related stories and forms are left out', () => {
  const news = read('/news').text;
  for (const gone of ['Footer link', 'Sections link', 'Trending story', 'Accept all cookies', 'partners use cookies', 'best mattress', 'free newsletter', 'Related headline', 'Share on Social', 'Subscribe', 'Search']) assert.ok(!news.includes(gone), `news: “${gone}” is gone`);
  const docs = read('/docs').text;
  for (const gone of ['Getting started topic', 'On this page', 'Help link']) assert.ok(!docs.includes(gone), `docs: “${gone}” is gone`);
  const shop = read('/products').text;
  for (const gone of ['Brand option', 'Add to cart', 'Capacity', 'Follow us link']) assert.ok(!shop.includes(gone), `products: “${gone}” is gone`);
});

test('main content: Markdown keeps headings, lists, quotes, code, tables and links', () => {
  const news = read('/news').text;
  assert.match(news, /^# City council approves new bike lanes$/m);
  assert.match(news, /^## What changes for drivers$/m);
  assert.match(news, /^- Speed limit drops to 25 mph near the school\.$/m);
  assert.match(news, /^> “This makes the road safer for everyone,” said council member Jo Park\.$/m);
  assert.ok(news.includes(`[full report](${B}/reports/bike-lanes)`), 'a link in the text keeps its address');
  const docs = read('/docs').text;
  assert.ok(docs.includes('```js\nconst r = await kea.request(url, {\n  timeout: 30,\n  retries: 2\n});\n```'), 'code keeps its lines');
  assert.match(docs, /^\| Name \| Type \| Default \| What it does \|$/m);
  assert.match(docs, /^\| `retries` \| number \| 2 \| Times a failed request is tried again\. \|$/m, 'a table row with its cells');
  const shop = read('/products').text;
  assert.ok(shop.includes(`[Blue Kettle](${B}/p/3)\n$24.00\n4.2 stars (114 reviews)`), 'a product card: link, price and rating together');
  // The Web agent's text has no link addresses (its links are listed separately).
  assert.ok(!read('/products', { links: false }).text.includes('](http'));
  assert.ok(read('/products', { links: false }).text.includes('Blue Kettle\n$24.00'));
});

test('main content: when too little is left, the whole text is used, as before', () => {
  // A consent wall: once the banner goes, nothing is left.
  const wall = read('/cookiewall');
  assert.equal(wall.used, 'whole');
  assert.equal(wall.text, H.readable(H.selectOne(H.parse(pages.get('/cookiewall').html), 'body')));
  // A short page with a big footer: the short text is the content, but under 300 characters against a much longer
  // page, so the whole text is given.
  const footer = `<footer>${Array.from({ length: 40 }, (_, i) => `<a href="/f/${i}">Footer link ${i}</a>`).join(' ')}</footer>`;
  const r = M.mainContent(`<html><body><nav><a href="/">Home</a></nav><main><h1>Closed</h1><p>Closed today.</p></main>${footer}</body></html>`, 'https://a.example/');
  assert.equal(r.used, 'whole');
  assert.match(r.text, /Closed today/);
  // A short page on its own is kept as it is.
  assert.equal(read('/short').used, 'main');
  assert.match(read('/short').text, /Monday, December 8/);
  // Content the page builds in shadow roots or with scripts isn't in the HTML: nothing left, the whole text.
  assert.equal(read('/spa').used, 'whole');
});

test('main content: never drops what holds the content (prices in a sidebar, a "menu" of dishes, a recipe called cookie)', () => {
  const page = (body) => `<html><body>${body}</body></html>`;
  const filler = 'Our kitchen is open every day from noon and the dishes change with the season and what the farm brings in. '.repeat(6);
  // A buy box in an aside: kept (it has the price).
  const buy = M.mainContent(page(`<main><h1>Blue kettle</h1><p>${filler}</p></main><aside class="sidebar buy-box"><p>Price: $24.99</p><p>In stock</p></aside>`), 'https://a.example/');
  assert.match(buy.text, /\$24\.99/);
  // A restaurant's menu (class "menu", few links): kept.
  const menu = M.mainContent(page(`<h1>Lunch</h1><p>${filler}</p><div class="menu"><h2>Dishes</h2><ul><li>Tomato soup</li><li>Grilled cheese</li><li>Lentil salad</li></ul></div>`), 'https://a.example/');
  assert.match(menu.text, /Grilled cheese/);
  // A recipe whose class says "cookie" (and says nothing about consent): kept.
  const recipe = M.mainContent(page(`<div class="cookie-recipe"><h1>Oat cookies</h1><p>${filler}</p><ol><li>Mix 200 g oats with butter.</li><li>Bake 12 minutes.</li></ol></div>`), 'https://a.example/');
  assert.match(recipe.text, /1\. Mix 200 g oats/);
  // The content's own wrapper named "has-sidebar": kept (it holds most of the page).
  const wrap = M.mainContent(page(`<div class="layout has-sidebar"><h1>Title</h1><p>${filler}</p></div>`), 'https://a.example/');
  assert.equal(wrap.used, 'main');
  assert.match(wrap.text, /^# Title/);
  // A price outside <main>: the whole page is read, not only <main>.
  const outside = M.mainContent(page(`<main><h1>Kettle</h1><p>${filler}</p></main><div class="buy"><p>Now $19.50</p></div>`), 'https://a.example/');
  assert.match(outside.text, /\$19\.50/);
  // Hidden in the HTML, or marked hidden by the agent's window: left out.
  const hidden = M.mainContent(page(`<h1>Shown</h1><p>${filler}</p><div style="display:none">Secret one</div><p hidden>Secret two</p><div data-kea-h>Secret three</div>`), 'https://a.example/');
  assert.ok(!/Secret/.test(hidden.text));
});

test('needsBrowser: app shells, JavaScript notes, blocks, bot checks, short pages and non-pages go to the window', () => {
  const nb = (p) => M.needsBrowser({ status: pages.get(p).status, headers: { 'content-type': pages.get(p).type } }, pages.get(p).html);
  for (const p of ['/news', '/docs', '/products', '/article', '/cookie', '/big/1']) assert.equal(nb(p), '', p);
  assert.match(nb('/spa'), /JavaScript/);
  assert.match(nb('/forbidden'), /403/);
  assert.match(nb('/short'), /little text/);
  const html = (title, body, head = '') => `<html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;
  const long = '<p>' + 'A long paragraph of real text. '.repeat(60) + '</p>';
  const ok = { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } };
  assert.equal(M.needsBrowser(ok, html('A page', long)), '');
  assert.match(M.needsBrowser(ok, html('Just a moment...', long)), /bot check/);
  assert.match(M.needsBrowser(ok, html('Shop', `${long}<div class="cf-turnstile" data-sitekey="x"></div>`)), /bot check/);
  assert.match(M.needsBrowser(ok, html('App', `<div id="__next"></div><h1>Shop</h1><p>${'x'.repeat(900)}</p>`)), /app/);
  assert.match(M.needsBrowser(ok, html('Moved', long, '<meta http-equiv="refresh" content="0; url=/new">')), /forwards/);
  assert.match(M.needsBrowser({ status: 200, headers: { 'content-type': 'application/pdf' } }, '%PDF-1.7'), /isn’t a web page/);
  assert.match(M.needsBrowser({ status: 200, headers: { 'content-type': 'text/plain' } }, 'plain text'), /isn’t a web page/);
  assert.match(M.needsBrowser({ status: 429, headers: {} }, ''), /429/);
  assert.match(M.needsBrowser({ status: 404, headers: { 'content-type': 'text/html' } }, html('Not found', long)), /404/);
});

test('Read a web page: plain download first, no window, the main content; “The whole page” as before', async () => {
  const cfg = { urls: [`${B}/news`], mode: 'text', render: true, robots: false, gapMs: 0, allowLocal: true, cacheMinutes: 0 };
  const r = await web.fetchStep({ ...cfg, run: 'mc-1' });
  assert.equal(r.items.length, 1);
  assert.ok(!r.log.some((l) => l.rendered), 'no window');
  for (const f of FACTS['/news']) assert.ok(r.items[0].text.includes(f), f);
  assert.ok(!r.items[0].text.includes('Footer link'));
  assert.equal(r.items[0].json.title, 'City council approves new bike lanes | The Valley Times');
  const w = await web.fetchStep({ ...cfg, content: 'whole', render: false, run: 'mc-2' });
  assert.equal(w.items[0].text, whole('/news'), 'the whole page: the text as before');
  // Fields and tables read from the plain download when it has them.
  const css = await web.fetchStep({ ...cfg, urls: [`${B}/products`], mode: 'css', each: '.product-card', selectors: [{ field: 'name', selector: 'h3' }, { field: 'price', selector: '.price' }], run: 'mc-3' });
  assert.equal(css.items.length, 12);
  assert.deepEqual([css.items[2].json.name, css.items[2].json.price], ['Blue Kettle', '$24.00']);
  assert.ok(!css.log.some((l) => l.rendered || l.method === 'NOTE'));
  const table = await web.fetchStep({ ...cfg, urls: [`${B}/docs`], mode: 'table', run: 'mc-4' });
  assert.equal(table.items[1].json.Default, '2');
});

test('the local network stays refused on the plain path: the first address and after a redirect, never retried in the window', async () => {
  // Without "Allow local network", the test server itself is refused before anything is sent.
  site.visits.clear();
  await assert.rejects(web.fetchStep({ urls: [`${B}/news`], mode: 'text', render: true, robots: false, gapMs: 0, run: 'mc-l1' }), /local network/);
  assert.equal(site.visits.size, 0, 'nothing was sent');
  // A public site (a stand-in name for the test server: its lookup gives a public address and the connection is routed
  // to the test server) that redirects to the home network or to this computer: refused at that hop, never contacted,
  // and the window isn't tried instead (a refusal is final).
  const port = new URL(B).port;
  const lookup = dns.promises.lookup;
  const req = http.request;
  dns.promises.lookup = async (h, o) => (h === 'public.example' ? [{ address: '93.184.216.34', family: 4 }] : h === 'lan.example' ? [{ address: '10.0.0.5', family: 4 }] : lookup(h, o));
  http.request = function (opts, cb) {
    if (opts && opts.hostname === 'public.example') opts = { ...opts, hostname: '127.0.0.1', port, lookup: undefined };
    return req.call(http, opts, cb);
  };
  try {
    for (const [to, why] of [['/to-lan', /192\.168\.1\.20 is on this computer or the local network/], ['/to-loop', /127\.0\.0\.1 is on this computer or the local network/]]) {
      site.visits.clear();
      const e = await web.fetchStep({ urls: [`http://public.example:${port}${to}`], mode: 'text', render: true, robots: false, gapMs: 0, run: `mc-l-${to}` }).then(
        () => null,
        (x) => x
      );
      assert.ok(e, `${to} was refused`);
      assert.match(e.message, why);
      assert.equal(site.visits.get(to), 1, 'the public page was read');
      assert.equal(site.visits.get('/secret') || 0, 0, 'the local address was never contacted');
    }
  } finally {
    dns.promises.lookup = lookup;
    http.request = req;
  }
});

test('the Web agent’s 8-page token test: before (whole text) and after (main content), with a scripted AI', async (t) => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ code: `BP-${i + 1}-${101 + i}`, source_url: `${B}/big/${i + 1}` }));
  const script = () => [...Array.from({ length: 8 }, (_, i) => [['web_open', { url: `${B}/big/${i + 1}` }]]), [['web_collect', { rows }]], [['web_done', { summary: 'Done.' }]]];
  const was = await runAgent({ base: B, script: script(), config: { content: 'whole' } });
  const now = await runAgent({ base: B, script: script() });
  for (const r of [was, now]) {
    assert.equal(r.result.status, 'done', r.result.error);
    assert.ok(!(r.result.steps || []).some((s) => /Left out a row/.test(s)), 'every row checks out against the page');
  }
  t.diagnostic(`8 big pages: sent ${was.totals.sent} → ${now.totals.sent} tokens, billed-equivalent ${was.totals.billed} → ${now.totals.billed}, largest request ${was.totals.largest} → ${now.totals.largest}`);
  // (These pages are almost all content and each part is cut at 40,000 characters either way, so the run costs the
  // same, within a few tokens of Markdown marks: "# " and blank lines.)
  assert.ok(now.totals.sent <= was.totals.sent * 1.001, `not more: ${was.totals.sent} → ${now.totals.sent}`);
  assert.ok(now.totals.largest < 20000);
  // The news, docs and product pages: the AI's first page read, before and after.
  const one = async (p, content) => (await runAgent({ base: B, script: [[['web_open', { url: `${B}${p}` }]], [['web_done', { summary: 'ok' }]]], config: { content, startUrls: `${B}${p}`, collectMode: 'summary' } })).requests[1].write;
  const out = [];
  for (const p of ['/news', '/docs', '/products', '/article']) {
    const [a, b] = [await one(p, 'whole'), await one(p, 'main')];
    out.push(`${p} ${a} → ${b}`);
    assert.ok(b < a, `${p}: ${a} → ${b}`);
  }
  t.diagnostic(`first page sent to the AI (tokens, page + links): ${out.join('; ')}`);
});

test('a page that starts and then stops sending fails the plain download in about 2 s, so the window gets it', async () => {
  const net = E('net.cjs');
  const t0 = Date.now();
  await assert.rejects(net.request({ method: 'GET', url: `${B}/hang` }, { allowLocal: true, idleMs: 500, timeoutMs: 20000 }), /stopped sending for 1 s/);
  // (The idle limit is 1 s; the whole-request limit is 20 s. Loose: 3 × the idle limit + 5 s, well under 20 s.)
  assert.ok(Date.now() - t0 < 1000 * 3 + 5000, `${Date.now() - t0} ms`);
  // A page that keeps loading things after it arrived (its HTML is complete) is fine.
  const ok = await net.request({ method: 'GET', url: `${B}/longpoll` }, { allowLocal: true, idleMs: 500 });
  assert.equal(ok.status, 200);
});
