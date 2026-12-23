// A local test site for the web steps' "never hang" and token checks (packs/pipelines/test/webguard*.test.mjs and
// scripts/web-repro.cjs). Never a real site. Pages:
//   /article          a normal article with a nav bar, a footer and 60 links
//   /freeze?after=ms  draws its text, then freezes its main thread with while(true){} after `after` ms (default 0:
//                     right after load); /freeze-once freezes only on the first visit (a reload recovers it)
//   /hang             HTML that starts but never finishes (the response is held open)
//   /slowimg          a complete page with an image that never finishes loading (so "stopped loading" never comes)
//   /longpoll         a complete page that asks the server for news forever (a request always open)
//   /ticker           a page whose text changes every 100 ms forever (the DOM never settles)
//   /scroll           an infinite-scroll list (more items each time it's scrolled to the bottom)
//   /cookie           an article behind a cookie banner (OneTrust-style ids); /cookiewall: the banner hides everything
//   /big/N            one of 8 pages of about 40,000 characters each, linking to the others
//   /nostore          a page sent with Cache-Control: no-store
//   /robots.txt       allows everything
// Kea 0.139 (main content and plain download first; facts each must keep are in FACTS):
//   /news             a news article with a site header and menu, a cookie banner, a trending sidebar, an ad, related
//                     stories, a newsletter form and a big footer
//   /docs             a docs page: a sidebar of links, an "on this page" box, a code sample and a table of options
//   /products         a product list: filters, 12 product cards with prices, pagination
//   /spa              an app page whose content only its script draws (an empty #root and "enable JavaScript")
//   /forbidden        answers 403 (a page that blocks programs)
//   /short            a very short page
//   /to-lan, /to-loop redirect to a home-network address (192.168.1.20) and to this computer (/secret)
'use strict';
const http = require('http');

const words = 'the river valley school library opens early on weekdays and closes late during exam weeks for every student who needs a quiet place to read'.split(' ');
const filler = (n, seed = 1) => {
  let out = '';
  let i = seed;
  while (out.length < n) {
    out += words[i % words.length] + (i % 17 === 0 ? '. ' : ' ');
    i = (i * 7 + 3) % 9973;
  }
  return out.slice(0, n);
};
const page = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
const nav = () => `<nav>${['Home', 'News', 'Sports', 'Weather', 'Opinion', 'About', 'Contact', 'Jobs', 'Subscribe', 'Sign in'].map((x) => `<a href="/${x.toLowerCase()}">${x}</a>`).join(' ')}</nav>`;
const footer = () => `<footer>${Array.from({ length: 50 }, (_, i) => `<a href="/footer/${i}">Footer link ${i}</a>`).join(' ')}<p>Copyright 2026 Test News. All rights reserved.</p></footer>`;

function article() {
  return page(
    'Library hours change for exams',
    `${nav()}<main><article><h1>Library hours change for exams</h1><p class="price">Price: $12.50</p><p>Published 2026-12-01 by Ada Lane.</p><p>${filler(3000)}</p><p>The library opens at 7:00 am from December 8.</p></article></main>${footer()}`
  );
}

const siteHeader = () => `<header class="site-header"><a href="/" class="logo">The Valley Times</a>${nav()}<form class="search" action="/search"><input name="q" placeholder="Search"><button>Go</button></form></header>`;
const banner = () => `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" style="position:fixed;bottom:0"><p>We and our 842 partners use cookies and similar technologies to store and access information on your device, for personalised ads and content, ad and content measurement, audience research and services development.</p><button>Accept all cookies</button><button>Reject all</button><button>Manage preferences</button></div></div>`;
const bigFooter = () => `<footer class="site-footer"><div class="footer-cols">${['Sections', 'Company', 'Help', 'Follow us'].map((h, k) => `<div><h4>${h}</h4><ul>${Array.from({ length: 10 }, (_, i) => `<li><a href="/f/${k}/${i}">${h} link ${i + 1}</a></li>`).join('')}</ul></div>`).join('')}</div><p>The Valley Times, 12 Main Street, Riverton. Copyright 2026. All rights reserved.</p></footer>`;

function news() {
  const trending = `<aside class="sidebar"><h3>Trending</h3><ol>${Array.from({ length: 10 }, (_, i) => `<li><a href="/story/${i + 10}">Trending story number ${i + 1} about the valley and its people</a></li>`).join('')}</ol><div class="ad-slot"><a href="https://ads.example/click"><img src="/ad.png" alt="Advertisement">Buy the best mattress today, 50% off</a></div></aside>`;
  const related = `<section class="related-stories"><h2>Related stories</h2>${Array.from({ length: 6 }, (_, i) => `<div class="teaser"><a href="/story/${i + 30}"><h3>Related headline ${i + 1}</h3></a><p>${filler(120, i + 3)}</p></div>`).join('')}</section>`;
  const signup = `<div class="newsletter"><h3>Get the morning briefing</h3><p>Sign up for our free newsletter.</p><form action="/subscribe"><input type="email" placeholder="Email"><button>Sign up</button></form></div>`;
  const body = `<p class="byline">By Mara Quinn · December 3, 2026</p><p>The city council voted 7 to 2 on Tuesday to approve new protected bike lanes on River Road. The plan costs $4.2 million and work starts in March.</p><p>${filler(900, 5)}</p><h2>What changes for drivers</h2><p>${filler(700, 6)}</p><ul><li>Parking moves to the east side of River Road.</li><li>Speed limit drops to 25 mph near the school.</li></ul><p>Read the <a href="/reports/bike-lanes">full report</a> from the transport office.</p><blockquote>“This makes the road safer for everyone,” said council member Jo Park.</blockquote><p>${filler(600, 7)}</p>`;
  return page('City council approves new bike lanes | The Valley Times', `${banner()}${siteHeader()}<div class="layout has-sidebar"><main><article><h1>City council approves new bike lanes</h1>${body}<div class="share-buttons"><a href="https://social.example/share">Share on Social</a><a href="mailto:?subject=x">Email</a></div></article>${related}${signup}</main>${trending}</div>${bigFooter()}`);
}

function docs() {
  const side = `<nav class="docs-sidebar" aria-label="Docs">${['Getting started', 'Install', 'Configuration', 'Requests', 'Request options', 'Responses', 'Errors', 'Retries', 'Caching', 'Auth'].map((g, k) => `<h4>${g}</h4><ul>${Array.from({ length: 4 }, (_, i) => `<li><a href="/docs/${k}/${i}">${g} topic ${i + 1}</a></li>`).join('')}</ul>`).join('')}</nav>`;
  const toc = `<aside class="toc"><h4>On this page</h4><ul><li><a href="#usage">Usage</a></li><li><a href="#options">Options</a></li><li><a href="#notes">Notes</a></li></ul></aside>`;
  const table = `<table><thead><tr><th>Name</th><th>Type</th><th>Default</th><th>What it does</th></tr></thead><tbody><tr><td><code>timeout</code></td><td>number</td><td>30</td><td>Seconds before the request is stopped.</td></tr><tr><td><code>retries</code></td><td>number</td><td>2</td><td>Times a failed request is tried again.</td></tr><tr><td><code>maxBytes</code></td><td>number</td><td>10485760</td><td>The largest answer read.</td></tr></tbody></table>`;
  const main = `<main class="docs-content"><h1>Request options</h1><p>Every request takes an options object. ${filler(500, 11)}</p><h2 id="usage">Usage</h2><pre><code class="language-js">const r = await kea.request(url, {\n  timeout: 30,\n  retries: 2\n});</code></pre><h2 id="options">Options</h2>${table}<h2 id="notes">Notes</h2><p>${filler(600, 12)}</p><p>See also <a href="/docs/5/0">Responses</a>.</p></main>`;
  return page('Request options · Kea HTTP docs', `${siteHeader()}<div class="docs-layout">${side}${main}${toc}</div>${bigFooter()}`);
}

const PRODUCTS = ['Steel Kettle', 'Glass Kettle', 'Blue Kettle', 'Travel Kettle', 'Smart Kettle', 'Mini Kettle', 'Stove Kettle', 'Tea Kettle', 'Retro Kettle', 'Black Kettle', 'White Kettle', 'Copper Kettle'];
function products() {
  const filters = `<aside class="filters"><h3>Filter</h3>${['Brand', 'Colour', 'Capacity'].map((f) => `<fieldset><legend>${f}</legend>${Array.from({ length: 5 }, (_, i) => `<label><input type="checkbox"> ${f} option ${i + 1} (${10 + i})</label>`).join('')}</fieldset>`).join('')}</aside>`;
  const cards = PRODUCTS.map((n, i) => `<div class="product-card"><a href="/p/${i + 1}"><img src="/img/${i + 1}.jpg" alt="${n}"><h3>${n}</h3></a><div class="price">$${(19 + i * 2.5).toFixed(2)}</div><div class="rating">4.${i % 10} stars (${100 + i * 7} reviews)</div><button>Add to cart</button></div>`).join('');
  const pager = `<nav class="pagination"><a href="/products?page=1">1</a><a href="/products?page=2">2</a><a href="/products?page=3">3</a><a href="/products?page=2" rel="next">Next</a></nav>`;
  return page('Kettles · Valley Shop', `${banner()}${siteHeader()}<div class="shop">${filters}<main><h1>Kettles</h1><p>12 results</p><div class="grid">${cards}</div>${pager}</main></div>${bigFooter()}`);
}

function spa() {
  const draw = `<h1>Order status</h1><p>Order total: $57.10</p><p>Arrives Tuesday, December 9.</p><p>${filler(1200, 21)}</p>`;
  return page('Your order', `<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript><script>document.getElementById('root').innerHTML = ${JSON.stringify(draw)};</script>`);
}

/** The facts each page must keep, for the before/after checks (a heading, a price, a table cell, a link's text). */
const FACTS = {
  '/news': ['City council approves new bike lanes', '$4.2 million', 'full report', 'Jo Park', 'Speed limit drops to 25 mph'],
  '/docs': ['Request options', 'kea.request', 'retries', '10485760', 'Times a failed request is tried again'],
  '/products': ['Kettles', 'Blue Kettle', '$24.00', 'Copper Kettle', '$46.50'],
  '/spa': ['Order status', '$57.10'],
  '/short': ['Pool closed', 'Monday, December 8'],
  '/article': ['Library hours change for exams', '$12.50', '7:00 am'],
  '/cookie': ['The answer is 42']
};

function big(n) {
  const links = Array.from({ length: 8 }, (_, i) => `<a href="/big/${i + 1}">Part ${i + 1}</a>`).join(' ');
  return page(`Big page ${n}`, `${nav()}<main><h1>Big page ${n}</h1><p>Item code BP-${n}-${100 + n}.</p><p>${filler(40000, n)}</p><p>${links}</p></main>${footer()}`);
}

function start(port = 0) {
  const visits = new Map();
  const open = new Set(); // responses held open (closed on stop)
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const n = (visits.get(u.pathname) || 0) + 1;
    visits.set(u.pathname, n);
    const send = (code, body, type = 'text/html; charset=utf-8', headers = {}) => {
      res.writeHead(code, { 'content-type': type, ...headers });
      res.end(body);
    };
    const p = u.pathname;
    if (p === '/robots.txt') return send(200, 'User-agent: *\nAllow: /\n', 'text/plain');
    if (p === '/article' || p === '/') return send(200, article());
    if (p === '/nostore') return send(200, article(), undefined, { 'cache-control': 'no-store' });
    if (p === '/freeze' || p === '/freeze-once') {
      const after = Number(u.searchParams.get('after') || 0);
      const freeze = p === '/freeze' || n === 1;
      const script = freeze ? `<script>${after ? `setTimeout(() => { while (true) {} }, ${after});` : `addEventListener('DOMContentLoaded', () => { setTimeout(() => { while (true) {} }, 0); });`}</script>` : '';
      return send(200, page('Frozen page', `<h1>Frozen page</h1><p>Visit ${n}. ${filler(600)}</p>${script}`));
    }
    if (p === '/hang') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.write(`<!doctype html><html><head><title>Never finishes</title></head><body><h1>Never finishes</h1><p>${filler(800)}</p>`);
      open.add(res);
      return;
    }
    if (p === '/never.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.write(Buffer.from([137, 80, 78, 71]));
      open.add(res);
      return;
    }
    if (p === '/slowimg') return send(200, page('Slow image', `<h1>Slow image</h1><p>${filler(1500)}</p><img src="/never.png" width="10" height="10">`));
    if (p === '/poll') {
      open.add(res);
      return;
    }
    if (p === '/longpoll') return send(200, page('Long poll', `<h1>Long poll</h1><p>${filler(1500)}</p><script>(function poll(){ fetch('/poll').then(poll, () => setTimeout(poll, 500)); })();</script>`));
    if (p === '/ticker') return send(200, page('Ticker', `<h1>Ticker</h1><p>${filler(1200)}</p><p id="t">0</p><script>let k = 0; setInterval(() => { document.getElementById('t').textContent = 'tick ' + (++k) + ' ' + 'x'.repeat(k % 50); }, 100);</script>`));
    if (p === '/scroll')
      return send(
        200,
        page(
          'Endless list',
          `<h1>Endless list</h1><ul id="l"></ul><script>let k = 0; const add = () => { for (let i = 0; i < 20; i++) { const li = document.createElement('li'); li.textContent = 'Item ' + (++k) + ': ' + ${JSON.stringify(filler(120))}; li.style.height = '40px'; document.getElementById('l').appendChild(li); } }; add(); addEventListener('scroll', () => { if (innerHeight + scrollY >= document.body.scrollHeight - 50) add(); });</script>`
        )
      );
    if (p === '/cookie' || p === '/cookiewall') {
      const wall = p === '/cookiewall';
      const banner = `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" class="otFlat" style="position:fixed;bottom:0;left:0;right:0;background:#fff;z-index:9999"><p id="onetrust-policy-text">We and our 842 partners use cookies and similar technologies to store and access information on your device, for personalised ads and content, ad and content measurement, audience research and services development. ${filler(900)}</p><button id="onetrust-accept-btn-handler">Accept all cookies</button><button id="onetrust-reject-all-handler">Reject all</button><button id="onetrust-pc-btn-handler">Manage preferences</button></div></div>`;
      const content = wall ? `<main style="display:none">${filler(2000)}</main>` : `<main><article><h1>Cookie page article</h1><p>${filler(2500)}</p><p>The answer is 42.</p></article></main>`;
      return send(200, page(wall ? 'Consent required' : 'Cookie page', `${banner}${content}`));
    }
    if (p === '/news') return send(200, news());
    if (p === '/docs') return send(200, docs());
    if (p === '/products') return send(200, products());
    if (p === '/spa') return send(200, spa());
    if (p === '/forbidden') return send(403, page('Access denied', '<h1>Access denied</h1><p>You don’t have permission to view this page.</p>'));
    if (p === '/short') return send(200, page('Pool closed', '<h1>Pool closed</h1><p>The pool is closed on Monday, December 8 for cleaning.</p>'));
    if (p === '/to-lan') return send(302, '', 'text/plain', { location: 'http://192.168.1.20/admin' });
    if (p === '/to-loop') return send(302, '', 'text/plain', { location: `http://127.0.0.1:${server.address().port}/secret` });
    if (p === '/secret') return send(200, page('Secret', '<p>Private: only for this computer.</p>'));
    const m = /^\/big\/(\d+)$/.exec(p);
    if (m) return send(200, big(Number(m[1])));
    send(404, page('Not found', '<p>No such page.</p>'));
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({
        base,
        server,
        visits,
        stop: () =>
          new Promise((r) => {
            for (const x of open) x.destroy?.() ?? x.socket?.destroy();
            server.closeAllConnections?.();
            server.close(() => r());
          })
      });
    });
  });
}

module.exports = { start, filler, FACTS };
