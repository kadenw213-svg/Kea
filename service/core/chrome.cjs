// Kea's browser window: the Chrome on this PC (Edge when there is no Chrome), started by the service on a profile
// folder of Kea's own and driven over a DevTools pipe (cdpPipe.cjs).
// - Never the person's own browser profile, never their cookies: the folder is Kea's (`profileDir`). What the person
//   signs in to here stays signed in here.
// - No disguise. The user agent and navigator.webdriver are whatever the browser reports. Never --enable-automation,
//   --user-agent, --headless, --disable-blink-features, --disable-web-security, --no-sandbox, --load-extension
//   (test/noDisguise.test.mjs).
// - Where the window sits: behind the other windows while Claude works, so it never covers what the person is doing;
//   in front only when the person has something to do in it (a human check, a sign-in they type themselves).
// - Two ways of starting it, never at once (a browser keeps one process per profile folder):
//     driven   with the DevTools pipe: Claude's tabs.
//     plain    no pipe and no switch that lets a program drive it: the person signs in to a site that turns away a
//              driven browser (Google does), then closes it. Kea has no connection to that window.
'use strict';
const path = require('path');
const fs = require('fs');
const cdp = require('./cdpPipe.cjs');

const START_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent('<title>Kea</title><body style="font:16px/1.5 system-ui;margin:56px;color:#2b2a27;background:#faf8f3"><h2 style="font-weight:600">Kea</h2><p>This is Kea’s browser window. Claude works in it for you.<br>What you sign in to here stays separate from your own browser.</p></body>')}`;
const ON_SCREEN = { left: 140, top: 90, width: 1180, height: 860 };
const OFF_SCREEN = { left: -20000, top: -20000 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p.then(() => true), sleep(ms).then(() => false)]);
const exitedOf = (child) => new Promise((res) => (child.exitCode !== null && child.exitCode !== undefined ? res() : child.once('exit', () => res())));

/** A program's path from the registry's App Paths ('' when it isn't there). */
function appPath(exe) {
  for (const hive of ['HKCU', 'HKLM']) {
    try {
      const out = require('child_process').execFileSync('reg', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`, '/ve'], { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = /REG_SZ\s+(.+?)\s*$/m.exec(out);
      if (m) return m[1].replace(/^"|"$/g, '');
    } catch {}
  }
  return '';
}
/** The browser Kea starts: Chrome when it is installed, else Edge. → { exe, name } or null. */
function find({ env = process.env, exists = (f) => fs.existsSync(f), reg = appPath } = {}) {
  if (env.KEA_BROWSER_EXE) return { exe: env.KEA_BROWSER_EXE, name: /edge/i.test(env.KEA_BROWSER_EXE) ? 'Edge' : 'Chrome' };
  const dirs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  const first = (list) => list.find((f) => f && exists(f)) || '';
  const chrome = first([reg('chrome.exe'), ...dirs.map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))]);
  if (chrome) return { exe: chrome, name: 'Chrome' };
  const edge = first([reg('msedge.exe'), ...dirs.map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))]);
  return edge ? { exe: edge, name: 'Edge' } : null;
}

/** The switches Kea starts the browser with (pure; the tests read them). `driven`: with the DevTools pipe. */
function switches({ dir, driven, url = '', at = ON_SCREEN }) {
  return [
    `--user-data-dir=${dir}`,
    '--no-first-run',
    '--no-default-browser-check',
    // (No process left behind when the last window closes: that is how Kea knows the person is done.)
    '--disable-background-mode',
    `--window-position=${at.left},${at.top}`,
    `--window-size=${ON_SCREEN.width},${ON_SCREEN.height}`,
    ...(driven
      ? [
          '--remote-debugging-pipe',
          // (A browser slows and pauses pages in a window that is covered; these keep the pages Claude works in
          // running. They change how fast a background page runs, not what a site is told about the browser.)
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
          START_PAGE
        ]
      : [url])
  ];
}

// Sites that turn a driven browser's sign-in away: the person signs in there in the plain window.
const GOOGLE_SIGN_IN = /^https:\/\/accounts\.google\.com\/(v\d+\/)?(signin|ServiceLogin|InteractiveLogin|AccountChooser|AddSession)\b/i;
const needsPlain = (url) => GOOGLE_SIGN_IN.test(String(url || '')) && !/\/signin\/oauth\b/i.test(String(url || ''));

const NO_BROWSER = 'Kea found no Chrome or Edge on this PC to work in.';

/**
 * deps: { home() → the folder the profiles go in, spawn?, find?, place?(args) → runs service/win/place.ps1,
 *         windowMode?: 'behind' | 'offscreen', downloads?() → folder, log? }
 */
function makeBrowser(deps) {
  const spawn = deps.spawn || ((exe, args, opts) => require('child_process').spawn(exe, args, opts));
  const findBrowser = deps.find || (() => find());
  const log = deps.log || (() => {});
  const mode = () => deps.windowMode || 'behind';
  const place = async (...args) => {
    if (mode() !== 'behind' || !deps.place) return '';
    try {
      return await deps.place(args);
    } catch (e) {
      log(`place: ${e.message}`);
      return '';
    }
  };

  let run = null; // { mode: 'driven' | 'plain', child, c, name, exited }
  let starting = null;
  const tabs = new Map(); // id → tab
  const attaching = new Map(); // targetId → Promise<tab>
  let nextId = 1;
  let front = false;
  let lastUsed = 0;

  const profileDir = (name) => path.join(deps.home(), name);

  function onEvent(method, params, sessionId) {
    if (method === 'Target.targetCreated') {
      const info = params.targetInfo || {};
      // (A page a link opened, or one the person opened in Kea's window: it is a tab like the others.)
      if (info.type === 'page' && run && run.mode === 'driven') attach(info.targetId).catch(() => {});
      return;
    }
    if (method === 'Target.targetDestroyed' || method === 'Target.targetInfoChanged') {
      const id = method === 'Target.targetDestroyed' ? params.targetId : (params.targetInfo || {}).targetId;
      const t = [...tabs.values()].find((x) => x.targetId === id);
      if (!t) return;
      if (method === 'Target.targetDestroyed') {
        if (!t.keep) tabs.delete(t.id);
        return;
      }
      t.title = String(params.targetInfo.title || '');
      if (params.targetInfo.url) t.url = String(params.targetInfo.url);
      return;
    }
    const t = sessionId && [...tabs.values()].find((x) => x.sessionId === sessionId);
    if (!t) return;
    if (method === 'Page.frameNavigated' && params.frame && !params.frame.parentId) {
      t.mainFrame = params.frame.id;
      t.url = String(params.frame.url || '');
    } else if (method === 'Page.navigatedWithinDocument' && (!t.mainFrame || params.frameId === t.mainFrame)) {
      t.url = String(params.url || t.url);
    } else if (method === 'Page.frameStartedLoading' && (!t.mainFrame || params.frameId === t.mainFrame)) t.loading = true;
    else if (method === 'Page.frameStoppedLoading' && (!t.mainFrame || params.frameId === t.mainFrame)) t.loading = false;
    else if (method === 'Page.fileChooserOpened') {
      // (Only while upload.cjs is waiting for it: Kea answers the chooser with the files.)
      if (t.chooser) t.chooser(params);
    } else if (method === 'Page.javascriptDialogOpening') {
      // (A box the page put up stops every script in it. Kea presses OK and tells Claude what it said.)
      t.notes.push(`The page showed a box: “${String(params.message || '').slice(0, 300)}”. Kea pressed OK.`);
      run.c.send('Page.handleJavaScriptDialog', { accept: true }, t.sessionId).catch(() => {});
    }
  }

  function attach(targetId) {
    if (attaching.has(targetId)) return attaching.get(targetId);
    const r = run;
    const p = (async () => {
      const { sessionId } = await r.c.send('Target.attachToTarget', { targetId, flatten: true });
      const t = { id: nextId++, targetId, sessionId, url: '', title: '', loading: false, mainFrame: '', notes: [], secrets: [], keep: false };
      tabs.set(t.id, t);
      await r.c.send('Page.enable', {}, sessionId);
      try {
        const { targetInfo } = await r.c.send('Target.getTargetInfo', { targetId });
        t.url = String(targetInfo.url || '');
        t.title = String(targetInfo.title || '');
      } catch {}
      return t;
    })();
    attaching.set(targetId, p);
    p.catch(() => attaching.delete(targetId));
    return p;
  }

  /** Start the browser for working in (or the one already running). Throws plain words when it can't. */
  function start() {
    if (run && run.mode === 'driven' && !run.c.closed()) return Promise.resolve(run);
    if (run && run.mode === 'plain') return Promise.reject(Object.assign(new Error('Kea’s browser window is open for the person to sign in. Kea carries on once they close that window.'), { signingIn: true }));
    if (!starting) starting = startNow().finally(() => (starting = null));
    return starting;
  }
  async function startNow() {
    const b = findBrowser();
    if (!b) throw Object.assign(new Error(NO_BROWSER), { noBrowser: true });
    const dir = profileDir(b.name);
    // (A new profile is named Kea, so the window's profile button says whose it is.)
    if (!fs.existsSync(path.join(dir, 'Default'))) {
      fs.mkdirSync(path.join(dir, 'Default'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify({ profile: { name: 'Kea' } }));
    }
    // (It starts off the screen, so starting it never takes the keyboard from what the person is typing in; then it
    // is put behind the other windows.)
    const child = spawn(b.exe, switches({ dir, driven: true, at: OFF_SCREEN }), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: false });
    const c = cdp.connect(child);
    const mine = { mode: 'driven', child, c, name: b.name, exited: exitedOf(child) };
    child.on('error', () => c.end());
    try {
      await c.send('Browser.getVersion', {}, '', deps.startMs || 20_000);
      run = mine;
      tabs.clear();
      attaching.clear();
      c.on('*', onEvent);
      await c.send('Target.setDiscoverTargets', { discover: true });
      const downloads = deps.downloads && deps.downloads();
      if (downloads) {
        fs.mkdirSync(downloads, { recursive: true });
        await c.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }).catch(() => {});
      }
      const { targetInfos } = await c.send('Target.getTargets');
      for (const t of (targetInfos || []).filter((x) => x.type === 'page')) await attach(t.targetId);
    } catch (e) {
      if (run === mine) run = null;
      try {
        child.kill();
      } catch {}
      throw Object.assign(new Error(`Kea couldn’t start its ${b.name} window${e && e.timeout ? ' (it didn’t answer)' : ''}. If a Kea ${b.name} window is still open from before, close it and try again; on a work or school PC, the administrator may not allow a program to drive the browser.`), { noBrowser: true });
    }
    c.on('close', () => {
      if (run === mine) run = null;
      for (const t of [...tabs.values()]) if (!t.keep) tabs.delete(t.id);
      front = false;
    });
    front = false;
    await place('-ProcId', String(child.pid), '-Left', String(ON_SCREEN.left), '-Top', String(ON_SCREEN.top));
    log(`browser started: ${b.name} pid ${child.pid}`);
    return run;
  }

  async function stop() {
    const r = run;
    if (!r) return;
    if (r.mode === 'plain') {
      try {
        require('child_process').execFile('taskkill', ['/PID', String(r.child.pid)], { windowsHide: true }, () => {});
      } catch {}
    } else {
      await r.c.send('Browser.close', {}, '', 5000).catch(() => {});
    }
    if (!(await within(r.exited, 6000))) {
      try {
        r.child.kill();
      } catch {}
      await within(r.exited, 3000);
    }
    if (r.mode === 'driven') r.c.end();
    if (run === r) run = null;
  }

  const send = (t, method, params = {}, ms) => {
    if (!run || run.mode !== 'driven' || run.c.closed()) return Promise.reject(new Error('Kea’s browser window was closed.'));
    if (!tabs.has(t.id)) return Promise.reject(new Error('That tab was closed.'));
    lastUsed = Date.now();
    return run.c.send(method, params, /^(Browser|Target)\./.test(method) ? '' : t.sessionId, ms);
  };
  /** Run a page script in a tab and hand back its value. */
  async function evaluate(t, js, ms = 30_000) {
    const out = await send(t, 'Runtime.evaluate', { expression: String(js), returnByValue: true, awaitPromise: true, userGesture: true }, ms);
    if (out.exceptionDetails) throw new Error(String((out.exceptionDetails.exception && out.exceptionDetails.exception.description) || out.exceptionDetails.text || 'The page’s script failed.').slice(0, 600));
    return out.result ? out.result.value : undefined;
  }
  /** Wait until the tab's page has loaded and gone quiet, or `capMs` has passed. */
  async function settle(t, capMs = 12_000) {
    const t0 = Date.now();
    await sleep(250);
    while (Date.now() - t0 < capMs) {
      if (!tabs.has(t.id)) return;
      let ready = '';
      try {
        ready = await evaluate(t, 'document.readyState', 4000);
      } catch {}
      if (!t.loading && ready === 'complete') return;
      await sleep(200);
    }
  }

  /** A new tab (or the start page nobody has used yet). */
  async function newTab() {
    const r = await start();
    const spare = [...tabs.values()].find((t) => t.url.startsWith('data:text/html;charset=utf-8,%3Ctitle%3EKea') && !t.used);
    if (spare) {
      spare.used = true;
      return spare;
    }
    const { targetId } = await r.c.send('Target.createTarget', { url: 'about:blank', background: !front });
    const t = await attach(targetId);
    t.used = true;
    return t;
  }
  async function navigate(t, url) {
    t.loading = true;
    const n = await send(t, 'Page.navigate', { url: String(url) });
    if (n && n.errorText && n.errorText !== 'net::ERR_ABORTED') {
      t.loading = false;
      throw new Error(`The page didn’t load (${n.errorText}).`);
    }
    await settle(t);
  }
  async function closeTab(t) {
    await send(t, 'Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    tabs.delete(t.id);
  }

  /**
   * Make this tab the one showing in Kea's window, with the window left where it is (behind, unless it is in front
   * for the person). A tab that isn't showing opens no file chooser.
   */
  async function showTab(t) {
    const r = await start();
    if ((await evaluate(t, 'document.visibilityState', 4000).catch(() => '')) !== 'hidden') return;
    await r.c.send('Target.activateTarget', { targetId: t.targetId }).catch(() => {});
    if (!front) await place('-ProcId', String(r.child.pid), '-Left', String(ON_SCREEN.left), '-Top', String(ON_SCREEN.top), '-Leave');
  }
  /** In front of the person, on this tab. */
  async function forward(t) {
    const r = await start();
    front = true;
    if (t && tabs.has(t.id)) {
      await r.c.send('Target.activateTarget', { targetId: t.targetId }).catch(() => {});
      await r.c.send('Page.bringToFront', {}, t.sessionId).catch(() => {});
    }
    await place('-ProcId', String(r.child.pid), '-Left', String(ON_SCREEN.left), '-Top', String(ON_SCREEN.top), '-Forward');
  }
  /** Behind the other windows again, where Claude goes on working in it. */
  async function behind() {
    if (!run || run.mode !== 'driven' || !front) return;
    front = false;
    await place('-ProcId', String(run.child.pid), '-Left', String(ON_SCREEN.left), '-Top', String(ON_SCREEN.top), '-Leave');
  }

  /**
   * The person signs in at `url` in a plain window of the same profile, which no program drives, and closes it. The
   * driven browser is closed first and started again after, with Claude's tabs loaded again (the sign-in is in the
   * profile's cookies). → { closed: true } once they closed it, { waiting: true } when `maxMs` passed first (call
   * again to go on waiting), { error } when there is no browser.
   */
  async function signInPlain(url, { maxMs = 240_000 } = {}) {
    if (!run || run.mode !== 'plain') {
      const b = findBrowser();
      if (!b) return { error: NO_BROWSER };
      for (const t of tabs.values()) t.keep = true;
      await stop();
      const dir = profileDir(b.name);
      fs.mkdirSync(dir, { recursive: true });
      const child = spawn(b.exe, switches({ dir, driven: false, url: String(url) }), { stdio: 'ignore', windowsHide: false });
      const mine = { mode: 'plain', child, name: b.name, exited: exitedOf(child) };
      child.on('error', () => {});
      run = mine;
      mine.exited.then(() => run === mine && (run = null));
      log(`plain window for the person: pid ${child.pid}`);
    }
    const r = run;
    if (!(await within(r.exited, maxMs))) return { waiting: true };
    await revive();
    return { closed: true };
  }
  /** After the plain window: the driven browser again, and each tab Claude had loaded again where it was. */
  async function revive() {
    const kept = [...tabs.values()].filter((t) => t.keep);
    for (const t of kept) tabs.delete(t.id);
    if (!kept.length) return;
    try {
      await start();
    } catch {
      return;
    }
    for (const old of kept) {
      try {
        const t = await newTab();
        // (The tab keeps its number: Claude goes on with the tab it had.)
        tabs.delete(t.id);
        t.id = old.id;
        t.secrets = old.secrets;
        tabs.set(t.id, t);
        if (/^https?:/i.test(old.url)) await navigate(t, old.url).catch(() => {});
      } catch {}
    }
  }

  /** Forget every sign-in in Kea's browser window: its profile folders are deleted. */
  async function forget() {
    await stop();
    tabs.clear();
    try {
      fs.rmSync(deps.home(), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    } catch {}
  }

  return {
    start,
    stop,
    newTab,
    navigate,
    closeTab,
    evaluate,
    settle,
    send,
    forward,
    showTab,
    behind,
    signInPlain,
    forget,
    tabs: () => [...tabs.values()].filter((t) => !t.keep || true),
    tab: (id) => tabs.get(Number(id)) || null,
    running: () => (run ? run.mode : ''),
    name: () => (run ? run.name : ''),
    pid: () => (run ? run.child.pid : 0),
    isFront: () => front,
    lastUsed: () => lastUsed
  };
}

module.exports = { makeBrowser, find, switches, needsPlain, START_PAGE, NO_BROWSER, ON_SCREEN };
