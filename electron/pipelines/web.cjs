// Pipelines (Kea 0.133, phase 6): the web steps' main-process side. Everything a web step reads goes through here, on
// the person's own PC, never through anyone else's:
// - HTTP / API request (net.cjs: methods, bodies, sign-ins from saved credentials, pagination, poll until);
// - Fetch page / extract: plain GET or a hidden window that runs the page's scripts, then html.cjs reads it (text,
//   links, CSS fields, a table, a feed, JSON, meta tags and JSON-LD);
// - the Web agent's browser: a hidden window in its own session, which opens only the step's allowed sites (https, or a
//   local test server when "Allow local network" is on), reads pages with the class-site reader's extract(), clicks
//   with its read-only rules (scholar/browser.cjs clickIn and NEVER: no submit, post, buy…, no typing), downloads
//   nothing, gets no permissions, and stops at a CAPTCHA;
// - robots.txt (cached a day per site) and the shared per-host rate limit (limiter.cjs) for all of them.
// Each call returns a log of what it read (address, status, size, time) for the run log.
// (Electron is loaded only when a window or IPC is needed, so tests run the HTTP and Fetch paths in plain Node.)
const electron = () => require('electron');
const fs = require('fs');
const path = require('path');
const net = require('./net.cjs');
const html = require('./html.cjs');
const { parseFeed } = require('./feeds.cjs');
const { parseRobots, robotsAllows } = require('./robots.cjs');
const { createLimiter, withBackoff } = require('./limiter.cjs');
const { parseAllowlist, siteAllowed } = require('./allowlist.cjs');
const { getConnection, mask } = require('./credAdapter.cjs');

const limiter = createLimiter();
const ROBOTS_TTL = 24 * 3600 * 1000;
const robotsCache = new Map(); // origin -> { at, groups }
const runs = new Map(); // run id -> { aborts: Set<AbortController> }
const version = () => {
  try {
    return electron().app.getVersion();
  } catch {
    return 'test';
  }
};
const ua = () => `Mozilla/5.0 (compatible; Kea/${version()}; +https://github.com/kadenw213-svg/Kea)`;
const isLocalUrl = (u) => {
  const h = net.hostOf(u);
  return /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[?::1\]?$)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
};
const runOf = (id) => {
  let r = runs.get(id);
  if (!r) runs.set(id, (r = { aborts: new Set() }));
  return r;
};
const signalFor = (id) => {
  const c = new AbortController();
  runOf(id).aborts.add(c);
  return c;
};

// ---------- robots.txt ----------
async function robotsFor(url, { allowLocal }) {
  const origin = new URL(url).origin;
  const have = robotsCache.get(origin);
  if (have && Date.now() - have.at < ROBOTS_TTL) return have;
  let entry;
  try {
    const res = await net.request({ method: 'GET', url: `${origin}/robots.txt` }, { allowLocal, timeoutMs: 10000, maxBytes: 512 * 1024, userAgent: ua() });
    // (RFC 9309: a missing robots.txt allows everything; a server error means "assume nothing is allowed" for now.)
    entry = res.status >= 500 ? { at: Date.now(), groups: [{ agents: ['*'], rules: [{ allow: false, path: '/' }], delay: null }], down: true } : res.ok ? { at: Date.now(), groups: parseRobots(res.body.toString('utf8')) } : { at: Date.now(), groups: [] };
  } catch {
    entry = { at: Date.now(), groups: [] };
  }
  robotsCache.set(origin, entry);
  return entry;
}

/**
 * Read one address politely: robots.txt (unless the step turned it off), then the site's turn in the shared queue
 * (gap: the step's, raised by Crawl-delay), with back-off on 429 and 503. `send()` does the request.
 */
async function polite(url, { run, robots = true, gapMs = 2000, allowLocal, maxPerRun = 60, retry = true }, send) {
  let delay = null;
  if (robots) {
    const r = await robotsFor(url, { allowLocal });
    const ok = robotsAllows(r.groups, url, 'Kea');
    if (!ok.allowed) {
      const e = new Error(r.down ? `${net.hostOf(url)}’s robots.txt couldn’t be read (the site answered with a server error), so Kea doesn’t read it for now.` : `${net.hostOf(url)} asks programs not to read this page (robots.txt: ${ok.rule}), so Kea skipped it.`);
      e.robots = true;
      throw e;
    }
    delay = ok.delay;
  }
  const gap = Math.max(Number(gapMs) || 0, delay ? delay * 1000 : 0);
  // (`retry: false`: a request that changes things, sent once; audit L10.)
  return limiter.schedule(net.hostOf(url), () => (retry ? withBackoff(send) : send()), { gapMs: gap, run, maxPerRun, local: allowLocal && isLocalUrl(url) });
}

// ---------- HTTP / API request ----------
const EXEC = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|dll|lnk|reg|jar|appx|msix)$/i;
// (Audit L3: only kinds of file that are documents, pictures, sound, video or data are saved; anything else, programs
// and shortcuts of every kind included, is refused. A name with no extension is kept as it is: Windows won't run it.)
const SAFE_EXT = new Set('pdf png jpg jpeg gif webp avif bmp tif tiff heic ico svg mp3 wav m4a aac ogg oga opus flac weba mp4 m4v mov webm mkv avi txt md csv tsv json xml yaml yml rtf odt ods odp doc docx xls xlsx ppt pptx epub zip 7z gz tgz tar srt vtt ics vcf'.split(' '));
const EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'video/mp4': 'mp4', 'video/webm': 'webm', 'application/zip': 'zip', 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
function saveBody(res, folder, base) {
  if (!folder) throw new Error('There’s no folder to save the downloaded file into.');
  const disp = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers['content-disposition'] || '');
  let name = (disp && decodeURIComponent(disp[1])) || decodeURIComponent(new URL(res.url).pathname.split('/').pop() || '') || base || 'download';
  // (Windows drops trailing dots and spaces: "run.bat." is saved as run.bat, so they go before the checks.)
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || 'download';
  const type = String(res.headers['content-type'] || '').split(';')[0].trim();
  if (!/\.[a-z0-9]{2,5}$/i.test(name) && EXT[type]) name += `.${EXT[type]}`;
  if (EXEC.test(name) || /application\/(x-msdownload|x-msdos-program|x-sh)/.test(type)) throw new Error(`Kea doesn’t save programs (${name}) from a pipeline.`);
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext && !SAFE_EXT.has(ext)) throw new Error(`Kea doesn’t save .${ext} files from a pipeline (only documents, pictures, sound, video and data files), so ${name} wasn’t saved.`);
  fs.mkdirSync(folder, { recursive: true });
  let target = path.join(folder, name);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(folder, name.replace(/(\.[^.]+)?$/, ` (${i})$1`));
  fs.writeFileSync(target, res.body);
  // The Mark of the Web, as a browser download has it: Windows and Office then treat the file as from the internet.
  if (process.platform === 'win32') {
    try {
      fs.writeFileSync(`${target}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${new URL(res.url).origin}/\r\n`);
    } catch {}
  }
  return target;
}

const logLine = (res, method = 'GET') => ({ method, url: res.url, status: res.status, bytes: res.body.length, ms: res.ms });

/**
 * One signed request (the credential is looked up for the request's own host, here, every time). Where the key goes
 * (a header, the query string, basic) is the Connection's own setting, not the step's (audit H1): a pipeline can't turn
 * a header key into one in the address. `secrets` collects the values used, so what the step gives can be masked.
 */
async function signedRequest(cfg, url, extra, opts, secrets) {
  const req = net.buildRequest({ ...cfg, url, ...extra });
  let auth = cfg.authType && cfg.authType !== 'none' ? { type: cfg.authType, credential: cfg.credential, header: cfg.authHeader, param: cfg.authParam } : null;
  // (A saved sign-in only goes over https, or to this computer while testing: the same rule as credentials.cjs apply().)
  if (auth && !/^https:/i.test(req.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(req.url)) throw new Error('Kea only sends a saved sign-in to a secure (https) address.');
  if (!auth) return net.request(req, opts);
  const conn = await getConnection(cfg.credential, net.hostOf(req.url));
  // (One exception: a plain bearer key may go in the header the step names, e.g. Google's X-Goog-Api-Key. Never into
  // the address unless the Connection itself is a query-string key.)
  if (conn?.kind && !(conn.kind === 'bearer' && auth.type === 'header')) auth = { ...auth, type: conn.kind, header: conn.headerName || auth.header, param: conn.paramName || auth.param };
  else if (conn?.kind === 'bearer' && auth.type === 'header') auth = { ...auth, param: undefined };
  if (conn?.value) {
    secrets?.add(conn.value);
    if (conn.kind === 'basic' && conn.value.includes(':')) secrets?.add(conn.value.slice(conn.value.indexOf(':') + 1));
  }
  return net.request(net.applyAuth(req, auth, conn?.value || null), opts);
}

/** Every secret used replaced by ****last4, in anything a step gives back (an API may echo the address it was sent). */
function scrub(value, secrets) {
  const list = [...(secrets || [])].filter((x) => x && x.length >= 4);
  if (!list.length) return value;
  const text = JSON.stringify(value);
  if (!list.some((x) => text.includes(JSON.stringify(x).slice(1, -1)))) return value;
  let out = text;
  for (const x of list) out = out.split(JSON.stringify(x).slice(1, -1)).join(JSON.stringify(`****${x.slice(-4)}`).slice(1, -1));
  return JSON.parse(out);
}

/**
 * The HTTP step: one request, or pages of them, or the same request until a condition holds. cfg: the step's settings
 * plus { run, folder }. Returns { items: [{ json, text?, files? }], log }.
 */
async function httpStep(cfg) {
  const run = String(cfg.run || 'run');
  const ctrl = signalFor(run);
  const allowLocal = !!cfg.allowLocal;
  const log = [];
  const opts = { allowLocal, timeoutMs: Math.max(1, Number(cfg.timeout) || 30) * 1000, maxBytes: Math.max(1, Number(cfg.maxMB) || 50) * 1048576, userAgent: ua(), signal: ctrl.signal };
  const secrets = new Set();
  // (Audit L10: only requests that read are sent again after a 429 or 503; a POST, PUT, PATCH or DELETE is sent once,
  // unless it carries an Idempotency-Key or the step's Advanced "Try again when the server is busy" is on.)
  const method = String(cfg.method || 'GET').toUpperCase();
  const retry = /^(GET|HEAD|OPTIONS)$/.test(method) || cfg.retryBusy === true || (Array.isArray(cfg.headers) ? cfg.headers : []).some((h) => /^idempotency-key$/i.test(String(h?.name ?? h?.key ?? '').trim()));
  const send = (url, extra = {}) =>
    polite(url, { run, robots: false, gapMs: Math.max(0, Number(cfg.gapMs) || 0), allowLocal, maxPerRun: 1000, retry }, () => signedRequest(cfg, url, extra, opts, secrets)).then((res) => {
      log.push(logLine(res, cfg.method));
      return res;
    });
  const asItems = (res, pageNo) => {
    const c = net.classify(res);
    const meta = { status: res.status, url: res.url, ...(pageNo ? { page: pageNo } : {}) };
    if (!res.ok && cfg.failOnError !== false) throw new Error(`The server answered ${res.status}${c.kind === 'json' && (c.json?.error?.message || c.json?.message || c.json?.error) ? `: ${String(c.json?.error?.message || c.json?.message || c.json?.error).slice(0, 200)}` : c.kind === 'text' ? `: ${c.text.slice(0, 160)}` : ''}.`);
    if (c.kind === 'json') {
      const at = String(cfg.itemsPath || '').trim();
      const v = at ? net.pick(c.json, at) : c.json;
      if (at && Array.isArray(v)) return { list: v.map((x) => ({ json: x && typeof x === 'object' && !Array.isArray(x) ? x : { value: x }, ...(pageNo ? {} : {}) })), body: c.json };
      return { list: [{ json: v && typeof v === 'object' && !Array.isArray(v) ? { ...v, _response: meta } : { value: v, _response: meta } }], body: c.json };
    }
    if (c.kind === 'text') return { list: [{ json: { _response: meta, contentType: c.type }, text: c.text }], body: null };
    const file = saveBody(res, cfg.folder, cfg.fileName);
    return { list: [{ json: { _response: meta, contentType: c.type, name: path.basename(file), path: file }, files: [file] }], body: null };
  };
  try {
    // (Nothing that goes back to the page, the run log or an error holds a secret used here: audit H1.)
    return scrub(await steps(), secrets);
  } catch (e) {
    const err = new Error(scrubText(String(e?.message || e), secrets));
    for (const k of ['captcha', 'robots']) if (e?.[k]) err[k] = e[k];
    if (e?.refused) err.refused = scrubText(String(e.refused), secrets);
    throw err;
  } finally {
    endRun(run, ctrl);
  }
  async function steps() {
    // Poll until: the same request again every interval until the condition holds or time runs out.
    if (cfg.poll) {
      const until = Date.now() + Math.max(1, Number(cfg.pollMax) || 300) * 1000;
      const every = Math.max(1, Number(cfg.pollEvery) || 5) * 1000;
      for (let n = 1; ; n++) {
        const res = await send(cfg.url);
        const out = asItems(res);
        const v = out.body ? net.pick(out.body, cfg.pollPath) : undefined;
        const want = String(cfg.pollEquals ?? '').trim();
        const done = cfg.pollPath ? (want ? String(v) === want : !!v) : res.ok;
        if (done) return { items: out.list, log, polls: n };
        if (Date.now() + every > until) throw new Error(`It still wasn’t done after ${Math.round((Number(cfg.pollMax) || 300) / 60) || 1} min of checking (${n} checks; last ${cfg.pollPath || 'status'} = ${JSON.stringify(v ?? res.status)}). Advanced: Give up after.`);
        await new Promise((r, j) => {
          const onAbort = () => (clearTimeout(t), j(new Error('Stopped.')));
          const t = setTimeout(() => (ctrl.signal.removeEventListener('abort', onAbort), r()), every);
          ctrl.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    }
    // Pages.
    const mode = String(cfg.paginate || 'none');
    const max = Math.max(1, Math.min(100, Number(cfg.maxPages) || 5));
    let url = cfg.url;
    let page = Number(cfg.pageStart ?? 1) || 0;
    let cursor = '';
    const items = [];
    for (let k = 0; k < (mode === 'none' ? 1 : max); k++) {
      const extra = {};
      if (mode === 'page') extra.query = [...(Array.isArray(cfg.query) ? cfg.query : []), { name: cfg.pageParam || 'page', value: String(page) }];
      if (mode === 'cursor' && cursor) extra.query = [...(Array.isArray(cfg.query) ? cfg.query : []), { name: cfg.cursorParam || 'cursor', value: cursor }];
      const res = await send(url, extra);
      const out = asItems(res, mode === 'none' ? 0 : k + 1);
      items.push(...out.list);
      if (mode === 'none') break;
      if (mode === 'page') {
        if (!out.list.length || (cfg.itemsPath && !Array.isArray(net.pick(out.body, cfg.itemsPath))) || (Array.isArray(net.pick(out.body, cfg.itemsPath)) && !net.pick(out.body, cfg.itemsPath).length)) break;
        page += 1;
      } else if (mode === 'next') {
        let next = cfg.nextPath ? net.pick(out.body, cfg.nextPath) : '';
        if (!next) next = (/<([^>]+)>\s*;\s*rel="?next"?/i.exec(res.headers.link || '') || [])[1] || '';
        if (!next) break;
        url = new URL(String(next), res.url).href;
      } else if (mode === 'cursor') {
        cursor = cfg.cursorPath ? String(net.pick(out.body, cfg.cursorPath) ?? '') : '';
        if (!cursor) break;
      }
    }
    return { items, log };
  }
}
/** A step's request finished: its abort switch goes, and the run's entry with the last one (audit L8). */
function endRun(run, ctrl) {
  const r = runs.get(run);
  if (!r) return;
  r.aborts.delete(ctrl);
  if (!r.aborts.size) runs.delete(run);
}
const scrubText = (text, secrets) => {
  let t = mask(text);
  for (const x of secrets || []) if (x && x.length >= 4) t = t.split(x).join(`****${x.slice(-4)}`);
  return t;
};

// ---------- Fetch page ----------
const preparedSessions = new WeakSet();
// "Allow local network" belongs to one window, not to its session (audit M4: two runs share the "pipeline-fetch"
// session, and one run's flag must not open the home network to the other's pages). By webContents id; a request from
// a window that isn't listed (or from no window) never reaches a local address.
const localOk = new Map();
/** A pipeline session: ad blocking, no permissions, no downloads, nothing to local addresses unless its window allows. */
function prepare(ses) {
  if (preparedSessions.has(ses)) return ses;
  preparedSessions.add(ses);
  try {
    require('../scholar/adblock.cjs').enable(ses);
  } catch {}
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((details, cb) => {
    let cancel = false;
    try {
      const u = new URL(details.url);
      if (/^(file|ftp|chrome|devtools):$/.test(u.protocol)) cancel = true;
      else if (/^https?:$/.test(u.protocol) && localOk.get(details.webContentsId) !== true) net.checkUrl(details.url, { allowLocal: false });
    } catch {
      cancel = true;
    }
    cb({ cancel });
  });
  return ses;
}
function hiddenWindow(partition, allowLocal) {
  const ses = prepare(electron().session.fromPartition(partition));
  const w = new (electron().BrowserWindow)({ show: false, width: 1280, height: 900, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, webSecurity: true } });
  const id = w.webContents.id;
  localOk.set(id, !!allowLocal);
  w.webContents.once?.('destroyed', () => localOk.delete(id));
  w.webContents.setAudioMuted(true);
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return w;
}
function closeWindow(w) {
  if (!w) return;
  try {
    localOk.delete(w.webContents.id);
  } catch {}
  try {
    if (!w.isDestroyed()) w.destroy();
  } catch {}
}
async function loadIn(w, url, timeoutMs = 45000) {
  const done = new Promise((resolve) => {
    const t = setTimeout(resolve, timeoutMs);
    w.webContents.once('did-stop-loading', () => (clearTimeout(t), resolve()));
  });
  let status = 0;
  const onNav = (_e, _url, code) => (status = code || status);
  w.webContents.on('did-navigate', onNav);
  w.loadURL(url).catch(() => {});
  await done;
  w.webContents.removeListener('did-navigate', onNav);
  // Pages that draw after loading: wait until the text stops growing (up to ~8 s; a short page, a second).
  let last = -1;
  for (let i = 0; i < 8; i++) {
    const len = await w.webContents.executeJavaScript('(document.body ? document.body.innerText.length : 0)').catch(() => 0);
    if (len === last && (len > 200 || i >= 2)) break;
    last = len;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { status, url: w.webContents.getURL() };
}

/** A page's HTML: plain GET, or rendered in the hidden window. */
async function getPage(url, cfg, log) {
  const allowLocal = !!cfg.allowLocal;
  const allowHop = cfg.allow ? (next) => siteAllowed(next, cfg.allow) : () => true;
  const opts = { allowLocal, timeoutMs: Math.max(5, Number(cfg.timeout) || 45) * 1000, maxBytes: 15 * 1048576, userAgent: ua(), allowHop };
  if (!cfg.render) {
    const res = await polite(url, { run: cfg.run, robots: cfg.robots !== false, gapMs: cfg.gapMs ?? 2000, allowLocal }, () => net.request({ method: 'GET', url, headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.5' } }, opts));
    log.push(logLine(res));
    if (!res.ok) throw new Error(`${net.hostOf(url)} answered ${res.status}${res.status === 404 ? ' (no such page)' : res.status === 403 ? ' (not allowed: the site may block programs, or need you signed in)' : ''}.`);
    return { html: res.body.toString('utf8'), url: res.url, type: String(res.headers['content-type'] || '') };
  }
  net.checkUrl(url, { allowLocal });
  await net.resolveSafe(url, { allowLocal });
  return polite(url, { run: cfg.run, robots: cfg.robots !== false, gapMs: cfg.gapMs ?? 2000, allowLocal }, async () => {
    // (One hidden window for this Fetch call only, with this step's allowed sites and local-network setting; closed
    // when the call ends. Audit M4: a shared window let one run read another run's page.)
    const part = cfg.signedIn && cfg.profile ? `persist:pipeline-${cfg.profile}` : 'pipeline-fetch';
    const holder = cfg.windowHolder || {};
    if (!holder.win || holder.win.isDestroyed()) {
      holder.win = hiddenWindow(part, allowLocal);
      guardNav(holder.win, (u) => (cfg.allow ? siteAllowed(u, cfg.allow) : true), allowLocal);
    }
    const w = holder.win;
    try {
      const t0 = Date.now();
      const r = await loadIn(w, url, opts.timeoutMs);
      const page = await w.webContents.executeJavaScript('document.documentElement ? document.documentElement.outerHTML : ""').catch(() => '');
      log.push({ method: 'GET', url: r.url, status: r.status || 200, bytes: page.length, ms: Date.now() - t0, rendered: true });
      if (await captchaIn(w)) throw captchaError(url);
      return { html: page, url: r.url || url, type: 'text/html' };
    } finally {
      if (!cfg.windowHolder) closeWindow(w);
    }
  });
}

/**
 * The Fetch step on one address. Modes: text, links, css, table, feed, json, meta. Returns items (each with source_url
 * and fetched_at) and the next page's address when "Follow next page" is set.
 */
function readPage(mode, page, cfg) {
  const at = new Date().toISOString();
  const stamp = (j) => ({ ...j, source_url: page.url, fetched_at: at });
  if (mode === 'feed') {
    const f = parseFeed(page.html, page.url);
    return f.items.slice(0, Math.max(1, Number(cfg.maxItems) || 50)).map((it) => ({ json: stamp({ ...it, feed: f.title }) }));
  }
  if (mode === 'json') {
    let j;
    try {
      j = JSON.parse(page.html);
    } catch {
      throw new Error('That address didn’t send JSON.');
    }
    const v = cfg.itemsPath ? net.pick(j, cfg.itemsPath) : j;
    return (Array.isArray(v) ? v : [v]).map((x) => ({ json: stamp(x && typeof x === 'object' && !Array.isArray(x) ? x : { value: x }) }));
  }
  const root = html.parse(page.html);
  if (mode === 'links') return html.links(root, page.url).map((l) => ({ json: stamp({ title: l.text, url: l.url }) }));
  if (mode === 'css') {
    const r = html.extract(root, page.url, { each: cfg.each, fields: cfg.selectors });
    return r.items.map((x) => ({ json: stamp({ ...x, ...(r.missing.length ? { _missing: r.missing } : {}) }) }));
  }
  if (mode === 'table') {
    const t = html.tableRows(root, page.url, cfg.tableSelector);
    if (!t.rows.length) throw new Error(`There’s no table${cfg.tableSelector ? ` matching “${cfg.tableSelector}”` : ''} on ${page.url}.`);
    return t.rows.map((row) => ({ json: stamp(row) }));
  }
  if (mode === 'meta') {
    const m = html.metadata(root, page.url);
    return [{ json: stamp({ ...m.meta, jsonld: m.jsonld }) }];
  }
  const t = html.pageText(root);
  return [{ json: stamp({ title: t.title, url: page.url }), text: t.text.slice(0, Math.max(1000, Number(cfg.maxChars) || 100000)) }];
}

async function fetchStep(cfg) {
  const urls = (Array.isArray(cfg.urls) ? cfg.urls : String(cfg.urls || '').split(/\s*\n\s*/)).map((u) => String(u || '').trim()).filter(Boolean);
  if (!urls.length) throw new Error('There’s no address to read. Type one, or link a step whose items have a url.');
  const mode = String(cfg.mode || 'text');
  const run = String(cfg.run || 'run');
  const log = [];
  const items = [];
  const errors = [];
  const allow = cfg.sites ? parseAllowlist(cfg.sites).rules : null;
  const pcfg = { ...cfg, run, render: cfg.render && !['feed', 'json'].includes(mode), allow, windowHolder: {} };
  for (const start of urls.slice(0, Math.max(1, Number(cfg.maxUrls) || 50))) {
    let url = start;
    const seen = new Set();
    for (let p = 0; p < (cfg.nextSelector ? Math.max(1, Math.min(20, Number(cfg.maxPages) || 5)) : 1); p++) {
      if (seen.has(url)) break;
      seen.add(url);
      try {
        net.checkUrl(url, { allowLocal: !!cfg.allowLocal });
        if (allow && !siteAllowed(url, allow)) throw new Error(`${net.hostOf(url)} isn’t one of this step’s allowed sites.`);
        const page = await getPage(url, pcfg, log);
        items.push(...readPage(mode, page, cfg));
        if (!cfg.nextSelector) break;
        const next = html.selectOne(html.parse(page.html), cfg.nextSelector);
        const href = next && html.absolute(next.attrs.href, page.url);
        if (!href) break;
        url = href;
      } catch (e) {
        errors.push({ url, error: String(e.message || e) });
        if (urls.length === 1 && !items.length) {
          closeWindow(pcfg.windowHolder.win);
          limiter.endRun(run);
          throw e;
        }
        break;
      }
    }
  }
  closeWindow(pcfg.windowHolder.win);
  limiter.endRun(run);
  return { items, errors, log };
}

// ---------- The Web agent's browser ----------
const agents = new Map(); // agent id -> state
class CaptchaError extends Error {}
const captchaError = (url) => {
  const e = new CaptchaError(`${net.hostOf(url)} is showing a “prove you’re human” check (a CAPTCHA). Kea doesn’t get past those, so it skipped this site.`);
  e.captcha = true;
  return e;
};
async function captchaIn(w) {
  return w.webContents
    .executeJavaScript(
      `(() => { const t = (document.title || '').toLowerCase(); const f = [...document.querySelectorAll('iframe')].map((x) => x.src || '').join(' '); return /just a moment|attention required|verify you are human|are you a robot/.test(t) || /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha/.test(f) || !!document.querySelector('#challenge-form, #cf-challenge-running, .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]'); })()`
    )
    .catch(() => false);
}
function guardNav(w, allowed, allowLocal) {
  const wc = w.webContents;
  const ok = (url) => {
    try {
      net.checkUrl(url, { allowLocal, httpsOnly: true });
    } catch {
      return url === 'about:blank';
    }
    return allowed(url);
  };
  wc.on('will-navigate', (e) => {
    const url = e?.url;
    if (url && !ok(url)) e.preventDefault();
  });
  wc.on('will-redirect', (e) => {
    if (e?.isMainFrame === false) return;
    if (e?.url && !ok(e.url)) e.preventDefault();
  });
}

function agentStart(o) {
  const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const { rules, problems } = parseAllowlist(o.sites);
  if (!rules.length) throw new Error(problems[0] || 'The Web agent needs at least one allowed site.');
  const part = o.signedIn && o.profile ? `persist:pipeline-${String(o.profile).replace(/[^\w-]/g, '_')}` : `pipeline-agent-${id}`;
  const w = hiddenWindow(part, !!o.allowLocal);
  const st = { id, w, rules, problems, allowLocal: !!o.allowLocal, maxPages: Math.max(1, Number(o.maxPages) || 15), pages: 0, run: String(o.run || id), robots: o.robots !== false, gapMs: Math.max(1000, Number(o.gapMs) || 2000), log: [], refused: [], blockedHosts: new Set() };
  guardNav(w, (u) => siteAllowed(u, rules), st.allowLocal);
  agents.set(id, st);
  return { id, problems };
}
const agentOf = (id) => {
  const st = agents.get(id);
  if (!st || st.w.isDestroyed()) throw new Error('The Web agent’s browser has closed.');
  return st;
};
const LIMIT = 40000;
async function agentRead(st, offset = 0) {
  const { extract } = require('../scholar/browser.cjs');
  const w = st.w;
  const page = await w.webContents.executeJavaScript(`(${extract.toString()})()`);
  const signIn = await w.webContents.executeJavaScript('!!document.querySelector("input[type=password]")').catch(() => false);
  const text = String(page.text || '');
  const links = offset ? undefined : [...new Map((page.links || []).filter((l) => /^https?:/.test(l.href)).map((l) => [l.href, { text: l.text, url: l.href, allowed: siteAllowed(l.href, st.rules) }])).values()].slice(0, 300);
  return {
    url: w.webContents.getURL(),
    title: page.title,
    text: text.slice(offset, offset + LIMIT),
    ...(text.length > offset + LIMIT ? { more: `The text continues: open the same address again with offset ${offset + LIMIT} (of ${text.length}).` } : {}),
    ...(links ? { links } : {}),
    ...(signIn ? { needs_sign_in: 'This page shows a sign-in form. The AI never signs in: if this site needs the person signed in, they turn on “Use my signed-in session” and sign in once in the window Kea opens.' } : {})
  };
}
async function agentOpen(id, url, offset = 0) {
  const st = agentOf(id);
  url = String(url || '').trim();
  try {
    net.checkUrl(url, { allowLocal: st.allowLocal, httpsOnly: true });
  } catch (e) {
    st.refused.push(url);
    throw e;
  }
  if (!siteAllowed(url, st.rules)) {
    st.refused.push(url);
    throw new Error(`${new URL(url).host} isn’t one of the allowed sites for this step, so it wasn’t opened. Allowed: ${st.rules.map((r) => r.host).join(', ')}.`);
  }
  if (st.blockedHosts.has(net.hostOf(url))) throw new Error(`${net.hostOf(url)} showed a CAPTCHA earlier in this run, so it’s skipped.`);
  const same = st.w.webContents.getURL() === url;
  if (!(same && offset)) {
    if (st.pages >= st.maxPages) throw new Error(`The page limit for this run (${st.maxPages}) is reached. Collect what you have and finish with web_done.`);
    await net.resolveSafe(url, { allowLocal: st.allowLocal });
    await polite(url, { run: st.run, robots: st.robots, gapMs: st.gapMs, allowLocal: st.allowLocal }, async () => {
      st.pages++;
      const t0 = Date.now();
      const r = await loadIn(st.w, url);
      st.log.push({ method: 'GET', url: r.url || url, status: r.status || 0, ms: Date.now() - t0, rendered: true });
      return { status: 200 };
    });
    if (await captchaIn(st.w)) {
      st.blockedHosts.add(net.hostOf(url));
      throw captchaError(url);
    }
    // A redirect that ended somewhere else is refused by the navigation guard; say where it stopped.
    const now = st.w.webContents.getURL();
    if (now && now !== 'about:blank' && !siteAllowed(now, st.rules)) throw new Error(`That address led to ${net.hostOf(now)}, which isn’t allowed.`);
  }
  return agentRead(st, Number(offset) || 0);
}
async function agentClick(id, label, nth = 1) {
  const st = agentOf(id);
  const { clickIn, NEVER } = require('../scholar/browser.cjs');
  const w = st.w;
  const before = w.webContents.getURL();
  if (!before || before === 'about:blank') throw new Error('Open a page with web_open first.');
  if (st.pages >= st.maxPages) throw new Error(`The page limit for this run (${st.maxPages}) is reached. Collect what you have and finish with web_done.`);
  const r = await w.webContents.executeJavaScript(`(${clickIn.toString()})(${JSON.stringify(String(label))}, ${Number(nth) || 1}, ${JSON.stringify(NEVER.source)})`).catch(() => null);
  if (!r) throw new Error('Kea couldn’t click on this page.');
  if (r.refused) throw new Error(`“${r.refused}” would send, buy, post or change something, so Kea doesn’t click it. The Web agent only reads.`);
  if (!r.clicked) throw new Error(`Nothing clickable called “${label}” here. Things that can be clicked: ${(r.options || []).slice(0, 50).join(' | ')}`);
  st.pages++;
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 2500);
    w.webContents.once('did-stop-loading', () => (clearTimeout(t), resolve()));
  });
  await new Promise((res) => setTimeout(res, 800));
  const now = w.webContents.getURL();
  st.log.push({ method: 'CLICK', url: now, label: r.clicked });
  if (now !== before && !siteAllowed(now, st.rules)) {
    w.loadURL(before).catch(() => {});
    throw new Error(`That led to ${net.hostOf(now)}, which isn’t an allowed site, so Kea went back.`);
  }
  if (await captchaIn(w)) {
    st.blockedHosts.add(net.hostOf(now));
    throw captchaError(now);
  }
  return { clicked: r.clicked, ...(await agentRead(st, 0)) };
}
function agentEnd(id) {
  const st = agents.get(id);
  if (!st) return { log: [], refused: [] };
  agents.delete(id);
  closeWindow(st.w);
  limiter.endRun(st.run);
  return { log: st.log, refused: st.refused, pages: st.pages, captcha: [...st.blockedHosts] };
}

/** A visible window on a pipeline's own session, so the person signs in once; resolves when they close it. */
function signIn({ profile, url, allowLocal }) {
  const part = `persist:pipeline-${String(profile || 'default').replace(/[^\w-]/g, '_')}`;
  net.checkUrl(url, { allowLocal: !!allowLocal, httpsOnly: true });
  const ses = prepare(electron().session.fromPartition(part));
  return new Promise((resolve) => {
    const w = new (electron().BrowserWindow)({ width: 1100, height: 820, title: 'Kea: sign in for this pipeline (close this window when you’re done)', autoHideMenuBar: true, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wcId = w.webContents.id;
    localOk.set(wcId, !!allowLocal);
    w.webContents.once?.('destroyed', () => localOk.delete(wcId));
    w.webContents.setWindowOpenHandler(({ url: u }) => {
      if (/^https:/.test(u)) w.loadURL(u).catch(() => {});
      return { action: 'deny' };
    });
    w.on('closed', () => resolve({ ok: true }));
    w.loadURL(url).catch(() => {});
  });
}

function stop(run) {
  const r = runs.get(String(run));
  if (r) for (const c of r.aborts) c.abort();
  runs.delete(String(run));
  limiter.endRun(String(run));
  for (const st of [...agents.values()]) if (st.run === String(run)) agentEnd(st.id);
  return true;
}

const plainError = (e) => ({ error: mask(String(e?.message || e)).replace(/^Error: /, ''), ...(e?.captcha ? { captcha: true } : {}), ...(e?.robots ? { robots: true } : {}), ...(e?.refused ? { refused: e.refused } : {}) });
/**
 * Kea's own checks, in a development copy only: KEA_FAKE_API="api.stripe.com=http://127.0.0.1:47202" sends a ready-made
 * app step's requests for that host to a fake server on this PC, so the screenshot harness never reaches a real service.
 */
function devApi(args) {
  const map = !electron().app.isPackaged && process.env.KEA_FAKE_API;
  if (!map || !args?.url) return args;
  for (const pair of String(map).split(',')) {
    const [h, to] = pair.split('=');
    try {
      const u = new URL(args.url);
      if (h && to && u.host === h.trim()) return { ...args, url: `${to.trim().replace(/\/$/, '')}${u.pathname}${u.search}`, allowLocal: true };
    } catch {}
  }
  return args;
}

function register() {
  const { handleApp } = require('../ipcGuard.cjs');
  handleApp(electron().ipcMain, 'pipelines:web', async (_e, op, args = {}) => {
    try {
      if (op === 'http') return await httpStep(devApi(args));
      if (op === 'fetch') return await fetchStep(args);
      if (op === 'agent-start') return agentStart(args);
      if (op === 'agent-open') return await agentOpen(args.id, args.url, args.offset);
      if (op === 'agent-click') return await agentClick(args.id, args.text, args.nth);
      if (op === 'agent-end') return agentEnd(args.id);
      if (op === 'sign-in') return await signIn(args);
      if (op === 'stop') return stop(args.run);
      if (op === 'check-sites') return parseAllowlist(args.sites);
      // (Kea's own AI passes on web search only from a Kea account server with `webSearch`, KeaC 0.27.)
      // (Kea 0.138: the "Use a tool from an MCP server" step: pipelines/mcpClient.cjs.)
      if (op === 'mcp-tools') return await require('./mcpClient.cjs').listTools(args);
      if (op === 'mcp-call') return await require('./mcpClient.cjs').callTool(args);
      if (op === 'kea-web-search') return (await require('../hubOrg.cjs').accountFeatures().catch(() => [])).includes('webSearch');
      return { error: `Unknown web operation “${op}”.` };
    } catch (e) {
      return plainError(e);
    }
  });
}

module.exports = { register, httpStep, fetchStep, readPage, polite, limiter, robotsCache, _test: { runs, localOk } };
