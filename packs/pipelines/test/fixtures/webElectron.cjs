// Runs in Electron (not plain Node): the web steps against the local test site (pageServer.cjs), in real hidden
// windows, and prints one JSON line per scenario ("@@ {...}"). Used by packs/pipelines/test/webguard-electron.test.mjs and
// to record before/after numbers:
//   node_modules\electron\dist\electron.exe test\pipelines\fixtures\webElectron.cjs [scenario …]
// Scenarios: freeze, freezeonce, queue, stop, hang, slowimg, longpoll, ticker, scroll, agent, cookie, cache, all;
// ladder (Kea 0.139: before/after main content and plain download first; not part of "all").
// A throwaway userData folder in the temp folder; ad blocking is stubbed (its lists come from the internet).
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-webguard-'));
app.setPath('userData', userData);
app.commandLine.appendSwitch('disable-gpu');
const repo = path.resolve(__dirname, '../../../..');
const load = Module._load;
// (The real full lists come from the internet; a few rules of the same kinds stand in: EasyList Cookie's element
// hiding for OneTrust and Cookie Consent banners, and blocking a consent script's host.)
const STAND_IN_LIST = ['###onetrust-consent-sdk', '###onetrust-banner-sdk', '##.cc-window', '||cdn.cookielaw.example^', '||ads.example^'].join('\n');
let standIn = null;
const blocker = () => (standIn ||= require('@ghostery/adblocker-electron').ElectronBlocker.parse(STAND_IN_LIST, { loadCosmeticFilters: true, loadNetworkFilters: true }));
const noBlock = () => !!process.env.WEBGUARD_NO_ADBLOCK;
Module._load = function (req, parent, ...rest) {
  if (/logins[\\/]adblock\.cjs$/.test(req) || req === '../logins/adblock.cjs') return { enable() {}, pipelineOn: () => !noBlock(), pipelineBlocker: async () => (noBlock() ? null : blocker()) };
  return load.call(this, req, parent, ...rest);
};
const out = (o) => process.stdout.write(`@@ ${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A promise, or "still waiting" after `ms` (the scenario's own outer limit, so a hang is recorded, not waited out). */
const within = (p, ms) => Promise.race([p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e?.message || e) })), sleep(ms).then(() => ({ ok: false, hung: true }))]);
const openWindows = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const site = await require('./pageServer.cjs').start();
  const B = site.base;
  const web = require(path.join(repo, 'electron/core/connect/web.cjs'));
  const A = web._agent || web._test?.agent;
  const want = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.cjs'));
  const all = !want.length || want.includes('all');
  const on = (s) => all || want.includes(s);
  const LIMIT = Number(process.env.WEBGUARD_LIMIT || 90000);
  // (WEBGUARD_CALL: the time limit for each check inside a page, in seconds; the tests use a shorter one.)
  const callSeconds = Number(process.env.WEBGUARD_CALL) || undefined;
  // (The window's own checks: "Read a web page" always opens the window here (plainFirst off), as before 0.139; the
  // ladder scenario compares both.)
  const fetchCfg = (url, run, extra = {}) => ({ urls: [url], render: true, plainFirst: false, robots: false, gapMs: 0, allowLocal: true, run, callSeconds, ...extra });
  const timed = async (name, p, extra = {}) => {
    const t0 = Date.now();
    const r = await within(p, LIMIT);
    out({ scenario: name, ms: Date.now() - t0, ok: r.ok, hung: !!r.hung, error: r.e, textLen: r.v?.items?.[0]?.text?.length, errors: r.v?.errors, windows: openWindows(), ...extra });
    return r;
  };
  try {
    if (want.includes('probe')) {
      // How Electron itself behaves: does a call into a page wait for loading to finish, and does a frozen page come back
      // with reload() alone, or only after its renderer is ended?
      const mk = () => new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
      const domReady = (w) => new Promise((r) => w.webContents.once('dom-ready', r));
      let w = mk();
      let d = domReady(w);
      w.loadURL(`${B}/slowimg`).catch(() => {});
      await d;
      let t0 = Date.now();
      const a = await within(w.webContents.executeJavaScript('1'), 5000);
      const aMs = Date.now() - t0;
      t0 = Date.now();
      const b = await within(w.webContents.mainFrame.executeJavaScript('1'), 5000);
      out({ scenario: 'probe-slowimg', wcExec: { ...a, ms: aMs }, frameExec: { ...b, ms: Date.now() - t0 }, loading: w.webContents.isLoadingMainFrame() });
      w.destroy();
      w = mk();
      d = domReady(w);
      w.loadURL(`${B}/freeze?after=500`).catch(() => {});
      await d;
      await sleep(1500);
      t0 = Date.now();
      const f = await within(w.webContents.mainFrame.executeJavaScript('1'), 3000);
      out({ scenario: 'probe-frozen', exec: { ...f, ms: Date.now() - t0 } });
      // reload() alone
      t0 = Date.now();
      w.webContents.reload();
      const r1 = await within(domReady(w), 8000);
      out({ scenario: 'probe-reload-only', ...r1, ms: Date.now() - t0 });
      // end the renderer, then load again
      const gone = new Promise((r) => w.webContents.once('render-process-gone', (_e, det) => r(det.reason)));
      w.webContents.forcefullyCrashRenderer();
      const reason = await within(gone, 5000);
      t0 = Date.now();
      d = domReady(w);
      w.loadURL(`${B}/article`).catch((e) => out({ scenario: 'probe-loadurl-error', e: String(e) }));
      const r2 = await within(d, 10000);
      const txt = await within(w.webContents.mainFrame.executeJavaScript('document.title'), 3000);
      out({ scenario: 'probe-crash-then-load', reason, ...r2, ms: Date.now() - t0, title: txt.v });
      w.destroy();
    }
    if (on('freeze')) await timed('freeze', web.fetchStep(fetchCfg(`${B}/freeze`, 'f1')));
    if (on('freezeonce')) await timed('freezeonce', web.fetchStep(fetchCfg(`${B}/freeze-once`, 'f2')), {});
    if (on('freezeonce')) out({ scenario: 'freezeonce-visits', visits: site.visits.get('/freeze-once') || 0 });
    if (on('queue')) {
      // A frozen rendered read, then a plain read of a normal page on the same host 1 s later.
      const frozen = within(web.fetchStep(fetchCfg(`${B}/freeze`, 'q1')), LIMIT);
      await sleep(1000);
      const t0 = Date.now();
      const r = await within(web.fetchStep(fetchCfg(`${B}/article`, 'q2', { render: false })), LIMIT);
      out({ scenario: 'queue', secondMs: Date.now() - t0, secondOk: r.ok, secondHung: !!r.hung, error: r.e });
      const f = await frozen;
      out({ scenario: 'queue-frozen', ok: f.ok, hung: !!f.hung, error: f.e });
    }
    if (on('stop')) {
      const p = within(web.fetchStep(fetchCfg(`${B}/freeze`, 's1')), LIMIT);
      await sleep(3000);
      const before = openWindows();
      web.stop?.('s1') ?? web._test?.stop?.('s1');
      await sleep(500);
      out({ scenario: 'stop', windowsBefore: before, windowsAfter: openWindows() });
      const r = await p;
      out({ scenario: 'stop-end', ok: r.ok, hung: !!r.hung, error: r.e });
    }
    if (A && want.includes('agentfreeze')) {
      // The agent opens a frozen page (it's reloaded once, then closed with a plain reason), then a normal page in a fresh
      // window.
      const s = A.agentStart({ sites: '127.0.0.1', maxPages: 30, allowLocal: true, robots: false, gapMs: 1000, run: 'agf', callSeconds });
      let t0 = Date.now();
      const f = await within(A.agentOpen(s.id, `${B}/freeze`, 0), LIMIT);
      out({ scenario: 'agentfreeze', ms: Date.now() - t0, ok: f.ok, hung: !!f.hung, error: f.e, visits: site.visits.get('/freeze') || 0 });
      t0 = Date.now();
      const n = await within(A.agentOpen(s.id, `${B}/article`, 0), LIMIT);
      out({ scenario: 'agentfreeze-next', ms: Date.now() - t0, ok: n.ok, error: n.e, title: n.v?.title });
      A.agentEnd(s.id);
      out({ scenario: 'agentfreeze-end', windows: openWindows() });
    }
    if (want.includes('sidebar')) {
      // The chat's reader in the person's own windows (keaBrowser.cjs, `adopt`): a still-loading page is read at once;
      // a frozen one gets a plain message within its time limit, and is never loaded again.
      const KB = require(path.join(repo, 'electron/core/logins/keaBrowser.cjs'));
      for (const p of ['/slowimg', '/freeze']) {
        const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
        const ready = new Promise((r) => w.webContents.once('dom-ready', r));
        w.loadURL(`${B}${p}`).catch(() => {});
        await ready;
        await sleep(800);
        const t0 = Date.now();
        const r = await within(KB.read(KB.adopt(w, 'class site')), LIMIT);
        out({ scenario: `sidebar${p}`, ms: Date.now() - t0, ok: r.ok, hung: !!r.hung, timeout: /isn’t answering/.test(String(r.e)), title: r.v?.title });
        w.destroy();
      }
    }
    if (want.includes('ssrf')) {
      // A pipeline window that may not reach the home network: a picture on a local address must be refused, with the
      // blocker on (Kea's address check and the blocker share one request filter).
      const { session } = require('electron');
      const ses = web._test.prepare(session.fromPartition('pipeline-ssrf-test'));
      await sleep(300); // (the blocker loads)
      // (Waits for what happened, not a fixed time: on a loaded machine a hidden window can take seconds to make its
      // first request. The page has finished, picture included (loaded or refused), once did-finish-load comes.)
      const finished = (win) =>
        new Promise((r) => {
          const t = setTimeout(r, 15000);
          const done = () => (clearTimeout(t), setTimeout(r, 200));
          win.webContents.once('did-finish-load', done);
          win.webContents.once('did-fail-load', done);
        });
      const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true } });
      const wDone = finished(w);
      w.loadURL(`data:text/html,<img src="${B}/pixel-new">`).catch(() => {});
      await wDone;
      out({ scenario: 'ssrf', reached: site.visits.get('/pixel-new') || 0 });
      w.destroy();
      // The old way, for comparison: Kea's check set first, then the blocker enabled on the session the usual way.
      const old = session.fromPartition('pipeline-ssrf-old');
      old.webRequest.onBeforeRequest((d, cb) => cb({ cancel: /127\.0\.0\.1/.test(d.url) }));
      blocker().enableBlockingInSession(old);
      const w2 = new BrowserWindow({ show: false, webPreferences: { session: old, sandbox: true } });
      const w2Done = finished(w2);
      w2.loadURL(`data:text/html,<img src="${B}/pixel-old">`).catch(() => {});
      await w2Done;
      for (let end = Date.now() + 5000; !site.visits.get('/pixel-old') && Date.now() < end; ) await sleep(100);
      out({ scenario: 'ssrf-old', reached: site.visits.get('/pixel-old') || 0 });
      w2.destroy();
    }
    if (want.includes('ladder')) {
      // Kea 0.139, before and after on the same pages: "Read a web page" (text) as before (always the window, the whole
      // text) and now (plain download first, the main content), and the Web agent's reads the same two ways. Per page:
      // time, characters given on, whether the window was used, and which of the page's facts are missing.
      const { FACTS } = require('./pageServer.cjs');
      const paths = ['/news', '/docs', '/products', '/spa', '/forbidden', '/short', '/article', '/cookie', '/big/1'];
      const rows = [];
      const lost = (p, text) => (FACTS[p] || []).filter((f) => !String(text || '').includes(f));
      const ways = [
        ['before', { plainFirst: false, content: 'whole' }],
        ['after', { plainFirst: true, content: 'main' }]
      ];
      for (const p of paths)
        for (const [label, extra] of ways) {
          const t0 = Date.now();
          const r = await within(web.fetchStep(fetchCfg(`${B}${p}`, `ld-${label}-${p}`, { mode: 'text', cacheMinutes: 0, ...extra })), LIMIT);
          const text = r.v?.items?.[0]?.text || '';
          rows.push({ kind: 'fetch', label, path: p, ms: Date.now() - t0, ok: r.ok, error: r.e, chars: text.length, rendered: (r.v?.log || []).some((l) => l.rendered), lost: lost(p, text) });
        }
      for (const [label, extra] of ways) {
        const s = A.agentStart({ sites: '127.0.0.1', maxPages: 40, allowLocal: true, robots: false, gapMs: 1000, run: `lda-${label}`, callSeconds, cacheMinutes: 0, ...extra });
        for (const p of paths) {
          const t0 = Date.now();
          const r = await within(A.agentOpen(s.id, `${B}${p}`, 0), LIMIT);
          const text = r.v?.text || '';
          rows.push({ kind: 'agent', label, path: p, ms: Date.now() - t0, ok: r.ok, error: r.e, chars: text.length, links: (r.v?.links || []).length, more: !!r.v?.more, lost: lost(p, text), consent: !!r.v?.consent_wall });
        }
        // A click on the last page read (a plain download "after"): it's loaded in the window first, then clicked.
        const t0 = Date.now();
        const c = await within(A.agentClick(s.id, 'Part 2'), LIMIT);
        rows.push({ kind: 'agent-click', label, ms: Date.now() - t0, ok: c.ok, error: c.e, title: c.v?.title });
        const end = A.agentEnd(s.id);
        rows.push({ kind: 'agent-pages', label, pages: end.pages });
        rows.push({ kind: 'agent-log', label, rendered: end.log.filter((l) => l.rendered).map((l) => l.url.replace(B, '')), notes: end.log.filter((l) => l.method === 'NOTE').map((l) => `${l.url.replace(B, '')}: ${l.note}`) });
      }
      // A field the plain download doesn't have: the page is opened with its scripts once more (the field stays empty).
      const css = await within(web.fetchStep(fetchCfg(`${B}/news`, 'ld-css', { mode: 'css', plainFirst: true, cacheMinutes: 0, selectors: [{ field: 'title', selector: 'h1' }, { field: 'drawn', selector: '.drawn-later' }] })), LIMIT);
      rows.push({ kind: 'css-retry', ok: css.ok, error: css.e, title: css.v?.items?.[0]?.json?.title, rendered: (css.v?.log || []).some((l) => l.rendered), note: (css.v?.log || []).find((l) => l.method === 'NOTE')?.note });
      out({ scenario: 'ladder', rows });
    }
    if (on('hang')) await timed('hang', web.fetchStep(fetchCfg(`${B}/hang`, 'h1')));
    if (on('slowimg')) await timed('slowimg', web.fetchStep(fetchCfg(`${B}/slowimg`, 'h2')));
    if (on('longpoll')) await timed('longpoll', web.fetchStep(fetchCfg(`${B}/longpoll`, 'h3')));
    if (on('ticker')) await timed('ticker', web.fetchStep(fetchCfg(`${B}/ticker`, 'h4')));
    if (on('scroll')) await timed('scroll', web.fetchStep(fetchCfg(`${B}/scroll`, 'h5')));
    if (A && (on('agent') || on('cookie') || on('cache'))) {
      const s = A.agentStart({ sites: '127.0.0.1', maxPages: 30, allowLocal: true, robots: false, gapMs: 1000, run: 'ag', callSeconds });
      const pages = [];
      const opens = on('agent') ? [...Array.from({ length: 8 }, (_, i) => `${B}/big/${i + 1}`), `${B}/article`] : [];
      if (on('cookie')) opens.push(`${B}/cookie`, `${B}/cookiewall`);
      for (const u of opens) {
        const t0 = Date.now();
        const r = await within(A.agentOpen(s.id, u, 0), LIMIT);
        pages.push({ url: u, ms: Date.now() - t0, ok: r.ok, error: r.e, page: r.v });
      }
      if (on('cache')) {
        for (const [u, extra] of [[`${B}/article`, {}], [`${B}/article`, {}], [`${B}/article`, { refresh: true }]]) {
          const t0 = Date.now();
          const before = site.visits.get('/article') || 0;
          const r = await within(A.agentOpen(s.id, u, 0, extra), LIMIT);
          pages.push({ url: u, ms: Date.now() - t0, ok: r.ok, error: r.e, page: r.v, fetched: (site.visits.get('/article') || 0) - before, refresh: !!extra.refresh });
        }
      }
      A.agentEnd(s.id);
      out({ scenario: 'agent', pages: pages.map((p) => ({ url: p.url.replace(B, ''), ms: p.ms, ok: p.ok, error: p.error, title: p.page?.title, text: p.page?.text, links: p.page?.links, more: p.page?.more, cached: p.page?.cached, consent: p.page?.consent_wall, fetched: p.fetched, refresh: p.refresh })) });
    }
  } catch (e) {
    out({ scenario: 'error', error: String(e?.stack || e) });
  }
  await site.stop().catch(() => {});
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  try {
    fs.rmSync(userData, { recursive: true, force: true });
  } catch {}
  app.exit(0);
});
