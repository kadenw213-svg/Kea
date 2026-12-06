// A local test site for the web steps' "never hang" and token checks (test/pipelines/webguard*.test.mjs and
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

module.exports = { start, filler };
