// What the tests share: a stand-in website on this PC, a service started in the test's own process with stand-ins
// for Windows' encryption and the prompt windows, and an MCP client that starts the bridge the way Claude Code does.
// Everything lives in a scratch folder under %LOCALAPPDATA%\KeaBuild\kea-dev; nothing touches the real Kea folder,
// a real browser profile or a real account.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function scratch(name) {
  const base = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'kea-dev', 't');
  const dir = path.join(base, `${name}-${process.pid}-${Date.now().toString(36)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
export const cleanup = (dir) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {}
};

/** A stand-in for Windows' encryption: not readable as plain text, and only this object reads it back. */
export const fakeSafe = () => ({
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s, 'utf8').toString('base64').split('').reverse().join('')}`),
  decryptString: (b) => {
    const s = b.toString();
    if (!s.startsWith('enc:')) throw new Error('not encrypted');
    return Buffer.from(s.slice(4).split('').reverse().join(''), 'base64').toString('utf8');
  }
});

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const form = (req) =>
  new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(b))));
  });

/** The stand-in site. `account`: the one sign-in it accepts. → { url, hits, close() }. */
export async function site({ account = { username: 'pat@example.test', password: 'Corr3ct-Horse!battery' } } = {}) {
  const hits = { orders: 0, sent: [], deleted: 0, logins: [], uploads: [], drafts: [], published: 0, shared: 0, replies: [], dms: [], api: [] };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const signedIn = /(^|; )sid=ok/.test(req.headers.cookie || '');
    const html = (title, body, extra = {}) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...extra });
      res.end(page(title, body));
    };
    const go = (to, extra = {}) => {
      res.writeHead(303, { location: to, ...extra });
      res.end();
    };
    if (u.pathname === '/') {
      return html(
        'Stand-in home',
        `<h1>Stand-in site</h1><p>The harbour opens at nine.</p>
         <a href="/login">Sign in</a> <a href="/account">Your account</a> <a href="/shop">Shop</a> <a href="/more" target="_blank">More (new tab)</a>
         <p id="count">Pressed 0 times</p><button id="b" onclick="n=(window.n||0)+1;document.getElementById('count').textContent='Pressed '+n+' times'">Press me</button>
         <p><label>Colour <select id="colour" onchange="document.getElementById('picked').textContent='Picked '+this.value"><option>Red</option><option>Green</option><option>Blue</option></select></label> <span id="picked"></span></p>
         <p><label>Nickname <input id="nick" name="nick" oninput="document.getElementById('hello').textContent='Hello '+this.value"></label> <span id="hello"></span></p>
         <p><input id="keys" aria-label="Key box" onkeydown="document.getElementById('lastkey').textContent='Key '+(event.ctrlKey?'Control+':'')+event.key"> <span id="lastkey"></span></p>
         <form action="/search"><input type="search" name="q" aria-label="Search"><button>Search</button></form>`
      );
    }
    if (u.pathname === '/more') return html('More', '<h1>More</h1><p>The second page.</p>');
    // (A small site to crawl: a menu, an article, pages two links deep, a sitemap that names one more.)
    if (u.pathname === '/docs' || u.pathname.startsWith('/docs/')) {
      const nav = '<nav><a href="/docs">Docs home</a> <a href="/">Site</a></nav><footer>Footer words</footer>';
      const docs = {
        '/docs': '<main><h1>Guide</h1><p>Start <strong>here</strong>. See <a href="/docs/setup">Setup</a> and <a href="/docs/usage#top">Usage</a>.</p><ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul><a href="/docs/logo.png">logo</a></main>',
        '/docs/setup': '<main><h1>Setup</h1><p>Install it.</p><pre>npm install thing</pre><table><tr><th>Key</th><th>Value</th></tr><tr><td>port</td><td>8080</td></tr></table><a href="/docs/setup/advanced">Advanced</a></main>',
        '/docs/usage': '<main><h1>Usage</h1><p>Run it.</p><a href="/docs/private/secret">Private</a></main>',
        '/docs/setup/advanced': '<main><h1>Advanced</h1><p>Deep page.</p><a href="/docs/setup/advanced/deeper">Deeper</a></main>',
        '/docs/setup/advanced/deeper': '<main><h1>Deeper</h1><p>Too deep.</p></main>',
        '/docs/private/secret': '<main><h1>Private</h1></main>',
        '/docs/orphan': '<main><h1>Orphan</h1><p>Only the sitemap names this page.</p></main>'
      };
      hits.crawled = (hits.crawled || []).concat(u.pathname);
      if (docs[u.pathname]) return html(docs[u.pathname].match(/<h1>(.*?)<\/h1>/)[1], nav + docs[u.pathname]);
    }
    if (u.pathname === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<?xml version="1.0"?><urlset><url><loc>http://${req.headers.host}/docs/orphan</loc></url><url><loc>http://${req.headers.host}/shop</loc></url></urlset>`);
    }
    if (u.pathname === '/search') return html('Search', `<h1>Results for ${String(u.searchParams.get('q') || '').replace(/</g, '')}</h1>`);
    if (u.pathname === '/login' && req.method === 'GET') {
      return html('Sign in', `<h1>Sign in</h1>${u.searchParams.get('err') ? '<p class="err">Wrong user name or password.</p>' : ''}
        <form method="post" action="/login"><label>Email <input type="email" name="username" autocomplete="username"></label>
        <label>Password <input type="password" name="password" autocomplete="current-password"></label><button type="submit">Sign in</button></form>`);
    }
    if (u.pathname === '/login' && req.method === 'POST') {
      const f = await form(req);
      hits.logins.push(f.username);
      if (f.username === account.username && f.password === account.password) return go('/account', { 'set-cookie': 'sid=ok; Path=/; HttpOnly; Max-Age=86400' });
      return go('/login?err=1');
    }
    if (u.pathname === '/account') {
      if (!signedIn) return go('/login');
      // (A careless site that shows the password back: Kea's answers must still never carry it.)
      return html('Your account', `<h1>Welcome back</h1><p>Signed in as ${account.username}.</p><p>Member number 7731.</p><p>Debug: password=${account.password}</p><a href="/logout">Sign out</a>`);
    }
    if (u.pathname === '/logout') return go('/', { 'set-cookie': 'sid=; Path=/; Max-Age=0' });
    if (u.pathname === '/shop') {
      return html('Checkout', `<h1>Checkout</h1><p>1 × Brass compass</p><p>Order total: $19.99</p>
        <form method="post" action="/order"><label>Card number <input name="cardnumber" autocomplete="cc-number"></label><button type="submit">Place order</button></form>
        <form method="post" action="/coupon"><label>Coupon <input name="coupon"></label><button type="submit">Apply</button></form>`);
    }
    if (u.pathname === '/order' && req.method === 'POST') {
      hits.orders++;
      return html('Thanks', '<h1>Order placed</h1>');
    }
    if (u.pathname === '/coupon') return html('Checkout', '<h1>Checkout</h1><p>Coupon applied.</p>');
    if (u.pathname === '/compose') {
      return html('New message', `<h1>New message</h1><form method="post" action="/send"><label>To <input name="to" value="sam@example.test"></label>
        <label>Message <textarea name="body" aria-label="Message"></textarea></label><button type="submit">Send</button></form>`);
    }
    if (u.pathname === '/send' && req.method === 'POST') {
      hits.sent.push((await form(req)).body);
      return html('Sent', '<h1>Message sent</h1>');
    }
    if (u.pathname === '/danger') {
      return html('Settings', `<h1>Settings</h1><button onclick="fetch('/deleted',{method:'POST'}).then(()=>document.querySelector('h1').textContent='Account deleted')">Delete account</button>
        <button onclick="document.querySelector('h1').textContent='Note removed'">Remove note</button>`);
    }
    if (u.pathname === '/deleted') {
      hits.deleted++;
      res.writeHead(204);
      return res.end();
    }
    // (Pages that take files: a file box that shows, a button that opens the chooser, and a stand-in video studio
    // where a draft is saved and a publish button waits.)
    const picked = `const say = (el, id) => { document.getElementById(id).textContent = 'Picked: ' + [...el.files].map((f) => f.name + ' (' + f.size + ' bytes)').join(', '); };`;
    if (u.pathname === '/files') {
      return html('Files', `<h1>Files</h1><script>${picked}</script>
        <p><label>Attachment <input type="file" id="one" onchange="say(this,'p1')"></label> <span id="p1"></span></p>
        <p><input type="file" multiple aria-label="Photos" accept="image/*" onchange="say(this,'p2')"> <span id="p2"></span></p>`);
    }
    if (u.pathname === '/chooser') {
      return html('Chooser', `<h1>Chooser</h1><script>${picked}</script>
        <input type="file" id="hidden" style="display:none" onchange="say(this,'p')">
        <button onclick="document.getElementById('hidden').click()">Select files</button> <button onclick="document.getElementById('p').textContent='Nothing opened'">Help</button> <span id="p"></span>`);
    }
    if (u.pathname === '/studio') {
      return html('Stand-in Studio', `<h1>Upload video</h1>
        <input type="file" id="video" accept="video/*" style="display:none">
        <button id="pick" onclick="document.getElementById('video').click()">Select files</button>
        <p id="state">No video yet</p>
        <p><label>Title <input id="title" name="title"></label></p>
        <p><label>Visibility <select id="vis"><option>Public</option><option>Unlisted</option><option>Private</option></select></label></p>
        <button id="draft">Save draft</button> <button id="publish">Publish</button>
        <div role="dialog" aria-label="Create new post"><h2>Create new post</h2><button id="share">Share</button></div>
        <script>
          let name = '';
          document.getElementById('video').onchange = async (e) => {
            const f = e.target.files[0];
            document.getElementById('state').textContent = 'Uploading ' + f.name;
            await fetch('/studio/upload', { method: 'PUT', headers: { 'x-name': f.name }, body: f });
            name = f.name;
            document.getElementById('state').textContent = 'Upload complete: ' + f.name;
          };
          const send = (to, after) => fetch(to, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ file: name, title: document.getElementById('title').value, visibility: document.getElementById('vis').value }) }).then(() => (document.querySelector('h1').textContent = after));
          document.getElementById('draft').onclick = () => send('/studio/draft', 'Draft saved');
          document.getElementById('publish').onclick = () => send('/studio/publish', 'Published');
          document.getElementById('share').onclick = () => send('/studio/share', 'Shared');
        </script>`);
    }
    if (u.pathname === '/studio/upload' && req.method === 'PUT') {
      const parts = [];
      for await (const c of req) parts.push(c);
      const body = Buffer.concat(parts);
      hits.uploads.push({ name: String(req.headers['x-name'] || ''), size: body.length, sha: (await import('node:crypto')).createHash('sha256').update(body).digest('hex') });
      res.writeHead(204);
      return res.end();
    }
    if (u.pathname === '/studio/draft' && req.method === 'POST') {
      hits.drafts.push(await form(req));
      res.writeHead(204);
      return res.end();
    }
    if ((u.pathname === '/studio/publish' || u.pathname === '/studio/share') && req.method === 'POST') {
      await form(req);
      if (u.pathname.endsWith('publish')) hits.published++;
      else hits.shared++;
      res.writeHead(204);
      return res.end();
    }
    // (Stand-ins for social sites: a studio whose comments are marked up as YouTube Studio's are, a feed whose
    // comments are only told apart by their Reply buttons, a message box, and the two APIs. Every post is recorded.)
    if (u.pathname === '/social/studio') {
      return html('Stand-in Studio comments', `<h1>Channel comments</h1><input type="search" aria-label="Search comments"><div id="list"></div>
        <script>
          const data = [['k1', 'Sam Rivers', 'Where is this harbour?', '2 days ago'], ['k2', 'Dee', 'What camera did you use?', '1 day ago'], ['k3', 'Mo', 'First!', '3 hours ago'], ['k4', 'Lee', 'First!', '1 hour ago']];
          for (const [id, author, text, time] of data) {
            const c = document.createElement('ytcp-comment');
            c.style.display = 'block';
            c.innerHTML = '<a id="name" href="/channel/' + id + '"></a> <span class="published-time-text">' + time + '</span><div id="content-text"></div><button aria-label="Like">+1</button> <button class="open">Reply</button><div class="slot"></div>';
            c.querySelector('#name').textContent = author;
            c.querySelector('#content-text').textContent = text;
            c.querySelector('.open').onclick = () => {
              c.querySelector('.slot').innerHTML = '<textarea aria-label="Add a reply..."></textarea> <button class="cancel">Cancel</button> <button class="send">Reply</button>';
              const box = c.querySelector('textarea');
              if (id === 'k2') box.value = '@Dee ';
              box.focus();
              c.querySelector('.send').onclick = async () => {
                await fetch('/social/post', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ to: id, text: box.value }) });
                c.querySelector('.slot').innerHTML = '<p class="mine">You replied.</p>';
              };
            };
            const thread = document.createElement('ytcp-comment-thread');
            thread.style.display = 'block';
            thread.append(c);
            document.getElementById('list').append(thread);
          }
        </script>`);
    }
    if (u.pathname === '/social/feed') {
      return html('Stand-in feed', `<h1>Harbour reel</h1><ul id="list">
          <li data-id="f1"><strong>robin</strong> <span>5h</span><p>Love this reel</p><button>Like</button> <button>Reply</button></li>
          <li data-id="f2"><strong>casey.w</strong> <span>2h</span><p>Is that Port Isaac?</p><button>Like</button> <button>Reply</button></li>
        </ul><div id="composer"></div>
        <script>
          for (const li of document.querySelectorAll('#list li')) li.querySelectorAll('button')[1].onclick = () => {
            const who = li.querySelector('strong').textContent;
            document.getElementById('composer').innerHTML = '<div contenteditable="true" role="textbox" aria-label="Add a comment" style="min-height:24px;border:1px solid #999"></div><button>Post</button>';
            const box = document.querySelector('#composer [contenteditable]');
            box.textContent = '@' + who + ' ';
            box.focus();
            document.querySelector('#composer button').onclick = async () => {
              await fetch('/social/post', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ to: li.dataset.id, text: box.innerText }) });
              document.getElementById('composer').innerHTML = '';
            };
          };
        </script>`);
    }
    if (u.pathname === '/social/inbox') {
      return html('Stand-in inbox', `<h1>Messages</h1><div id="thread"><p><b>Robin</b>: Are prints open again?</p></div>
        <textarea aria-label="Message"></textarea> <button id="send">Send</button>
        <script>
          document.getElementById('send').onclick = async () => {
            const box = document.querySelector('textarea');
            await fetch('/social/dm', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ text: box.value }) });
            document.getElementById('thread').insertAdjacentHTML('beforeend', '<p><b>You</b>: sent</p>');
            box.value = '';
          };
        </script>`);
    }
    if (u.pathname === '/social/post' && req.method === 'POST') {
      hits.replies.push({ ...(await form(req)), at: Date.now() });
      res.writeHead(204);
      return res.end();
    }
    if (u.pathname === '/social/dm' && req.method === 'POST') {
      hits.dms.push((await form(req)).text);
      res.writeHead(204);
      return res.end();
    }
    if (u.pathname.startsWith('/api/')) {
      const json = (o, code = 200) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      hits.api.push({ method: req.method, path: u.pathname, key: u.searchParams.get('key') || u.searchParams.get('access_token') || '', message: u.searchParams.get('message') || '' });
      const key = u.searchParams.get('key') || u.searchParams.get('access_token');
      if (!/^good-/.test(key || '')) return json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400);
      if (u.pathname === '/api/youtube/i18nLanguages') return json({ items: [] });
      if (u.pathname === '/api/youtube/commentThreads') {
        return json({ items: [{ snippet: { topLevelComment: { id: 'Ugx1', snippet: { authorDisplayName: '@samrivers', textOriginal: 'Where is this harbour?', publishedAt: '2026-12-28T10:00:00Z' } } }, replies: { comments: [{ id: 'Ugx1.r1', snippet: { authorDisplayName: '@dee', textOriginal: 'Cornwall, I think', publishedAt: '2026-12-29T08:00:00Z' } }] } }] });
      }
      if (u.pathname === '/api/meta/me') return json({ id: 'P1', instagram_business_account: { id: 'IG1', username: 'harbourfilms' } });
      if (u.pathname === '/api/meta/IG1/media') return json({ data: [{ id: 'M1', caption: 'Harbour at nine', permalink: 'https://www.instagram.com/reel/Cabc123/', shortcode: 'Cabc123', comments_count: 2 }, { id: 'M2', caption: 'Quiet one', permalink: 'https://www.instagram.com/p/Cquiet/', shortcode: 'Cquiet', comments_count: 0 }] });
      if (u.pathname === '/api/meta/M1/comments') return json({ data: [{ id: 'C1', text: 'Love this reel', username: 'robin', timestamp: '2026-12-29T09:00:00+0000', replies: { data: [{ id: 'C1a', text: 'Same', username: 'casey.w', timestamp: '2026-12-29T10:00:00+0000' }] } }] });
      if (u.pathname === '/api/meta/C1/replies' && req.method === 'POST') return json({ id: 'C9' });
      return json({ error: { message: 'Unsupported request' } }, 400);
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, hits, account, close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))) };
}

/** The service, in this process, on a scratch home. `prompts`: what the person would answer. */
export async function testService({ home, prompts = {}, windowMode = 'offscreen', apis, replyGapMs } = {}) {
  process.env.KEA_HOME = home;
  const { startService } = require('../service/core/service.cjs');
  const asked = { signIn: [], approve: [], approveBatch: [], secret: [] };
  const svc = await startService({
    version: '0.0.0-test',
    safe: fakeSafe(),
    windowMode,
    apis,
    replyGapMs,
    downloads: () => path.join(home, 'Downloads'),
    prompts: {
      signIn: async (q) => (asked.signIn.push(q), prompts.signIn ? prompts.signIn(q) : null),
      approve: async (q) => (asked.approve.push(q), prompts.approve ? prompts.approve(q) : false),
      approveBatch: async (q) => (asked.approveBatch.push(q), prompts.approveBatch ? prompts.approveBatch(q) : null),
      secret: async (q) => (asked.secret.push(q), prompts.secret ? prompts.secret(q) : null)
    }
  });
  return { ...svc, asked };
}

/** An MCP client that starts the bridge as Claude Code does. `elicit(message, params)` → 'accept' | 'decline' | 'cancel', or { action, content } for a form; leave it out for a client with no elicitation. */
export async function mcpClient({ home, elicit, env = {}, command = process.execPath, args = [path.join(ROOT, 'plugin', 'server', 'bridge.cjs')] } = {}) {
  const child = spawn(command, args, { env: { ...process.env, KEA_HOME: home, KEA_NO_INSTALL: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  const seen = []; // every line the server wrote: the "transcript" a test searches for secrets
  const notes = [];
  const elicited = [];
  let buf = '';
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      seen.push(line);
      const m = JSON.parse(line);
      if (m.method && m.id !== undefined) {
        if (m.method === 'elicitation/create') {
          elicited.push(m.params);
          Promise.resolve(elicit ? elicit(m.params.message, m.params) : 'cancel').then((a) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: typeof a === 'string' ? { action: a, ...(a === 'accept' ? { content: {} } : {}) } : a })}\n`));
        }
      } else if (m.method) notes.push(m);
      else if (waiting.has(m.id)) {
        waiting.get(m.id)(m);
        waiting.delete(m.id);
      }
    }
  });
  let id = 1;
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mine = id++;
      waiting.set(mine, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
    });
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: elicit ? { elicitation: {} } : {}, clientInfo: { name: 'kea-test', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  /** Call a tool. → its text (the image parts are counted in `.images`). */
  const call = async (name, a = {}) => {
    const r = await request('tools/call', { name, arguments: a });
    const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    return Object.assign(new String(text), { text, isError: !!r.isError, images: (r.content || []).filter((c) => c.type === 'image') });
  };
  return {
    init,
    request,
    call,
    seen,
    notes,
    elicited,
    stderr: () => stderr,
    close: async () => {
      child.stdin.end();
      await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]);
      if (child.exitCode === null) child.kill();
    },
    child
  };
}
