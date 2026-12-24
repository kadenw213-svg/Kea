// The sandbox a saved tool runs in (docs/contracts/stage7.md, section 2): a hidden page in Chromium's own sandbox.
//
// What the code in it has:
//   - plain JavaScript and the web's own objects (URL, TextEncoder, crypto.subtle, JSON…);
//   - `kea`, built in the page by HARNESS below, whose every call is one message to the main process
//     (sandboxPreload.cjs → saved/bridge.cjs), which answers only what the tool declared.
// What it doesn't have:
//   - Node, Electron, the file system, other programs: the page is a sandboxed renderer with no Node in it;
//   - the network: every request the page itself makes is cancelled, its session goes through a proxy that isn't
//     there, and WebRTC may not leave that proxy. A tool reaches a site only through kea.fetch, checked by the bridge;
//   - anything of the person's: the session is in memory only, with no cookies, storage or permissions, and no
//     secret is ever sent into the page (the bridge signs requests in the main process).
// One page per run, closed when the run ends or its time is up.
'use strict';
const path = require('path');

const PARTITION = 'kea-saved-tools'; // (no "persist:": in memory only)
const BLANK = 'about:blank';
let ses = null;
const runs = new Map(); // webContents id -> { bridge }
let handling = false;

function session() {
  if (ses) return ses;
  const { session: S } = require('electron');
  ses = S.fromPartition(PARTITION, { cache: false });
  // Nothing the page asks for itself goes anywhere.
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: true }));
  ses.setProxy({ proxyRules: 'http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9', proxyBypassRules: '<-loopback>' }).catch(() => {});
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  return ses;
}

function handle() {
  if (handling) return;
  handling = true;
  const { ipcMain } = require('electron');
  ipcMain.handle('savedTools:bridge', async (e, op, json) => {
    const run = runs.get(e.sender.id);
    // (Only a sandbox page's own top frame, while its run is on.)
    if (!run || (e.senderFrame && e.senderFrame.parent)) return JSON.stringify({ ok: false, error: 'No tool is running here.' });
    try {
      const args = JSON.parse(String(json || '{}'));
      return JSON.stringify({ ok: true, value: (await run.bridge(String(op), args && typeof args === 'object' ? args : {})) ?? null });
    } catch (err) {
      return JSON.stringify({ ok: false, error: String((err && err.message) || err).slice(0, 2000) });
    }
  });
}

// What runs in the page. CODE, TEST and INPUT arrive as JSON text; the answer leaves as JSON text.
const HARNESS = `(async (CODE, TEST, INPUT, MODE) => {
  const B = window.__keaBridge;
  const call = async (op, args) => {
    const r = JSON.parse(await B.call(op, JSON.stringify(args === undefined ? {} : args)));
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const mocks = [];
  const answer = (r) => {
    const body = r.body == null ? '' : String(r.body);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, url: r.url || '', headers: r.headers || {}, body, text: async () => body, json: async () => JSON.parse(body) };
  };
  const kea = {
    async fetch(url, init) {
      init = init || {};
      url = String(url);
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body == null ? null : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
      for (const m of mocks) {
        if (typeof m.match === 'string' ? url.includes(m.match) : m.match.test(url)) {
          m.calls.push({ url, method, headers: init.headers || {}, body, connection: init.connection || '' });
          const a = typeof m.answer === 'function' ? await m.answer({ url, method, headers: init.headers || {}, body }) : m.answer;
          const b = a && typeof a === 'object' && ('status' in a || 'body' in a || 'json' in a) ? a : { json: a };
          return answer({ status: b.status || 200, url, headers: b.headers || {}, body: b.json !== undefined ? JSON.stringify(b.json) : b.body });
        }
      }
      return answer(await call('fetch', { url, method, headers: init.headers || {}, body, connection: init.connection || '', as: init.as || 'text' }));
    },
    files: {
      read: (p) => call('read', { path: String(p) }),
      write: (p, text) => call('write', { path: String(p), text: String(text) }),
      list: (p) => call('list', { path: String(p || '') }),
      remove: (p) => call('remove', { path: String(p) })
    },
    spent: (usd) => call('spent', { usd: Number(usd) }),
    log: (...a) => call('log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {})
  };
  const load = async (src, what) => {
    const u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    let m;
    try {
      m = await import(u);
    } catch (e) {
      throw new Error(what + ' couldn’t be loaded: ' + String((e && e.message) || e));
    } finally {
      URL.revokeObjectURL(u);
    }
    if (typeof m.default !== 'function') throw new Error(what + ' must have “export default async function”.');
    return m.default;
  };
  const shape = (v) => {
    if (typeof v === 'string') return { text: v };
    if (v && typeof v === 'object' && typeof v.text === 'string' && Object.keys(v).every((k) => k === 'text' || k === 'ok')) return { text: v.text, ...(v.ok === false ? { ok: false } : {}) };
    return { text: v === undefined ? 'Done.' : JSON.stringify(v) };
  };
  const tool = await load(CODE, 'index.mjs');
  let ran = 0;
  const run = async (input) => (ran++, tool(input === undefined ? {} : input, kea));
  if (MODE === 'test') {
    const test = await load(TEST, 'test.mjs');
    const assert = (ok, message) => {
      if (!ok) throw new Error('The test failed: ' + (message || 'an assert was false'));
    };
    assert.equal = (a, b, message) => assert(JSON.stringify(a) === JSON.stringify(b), (message ? message + ': ' : '') + 'got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b));
    assert.match = (text, re, message) => assert(re.test(String(text)), (message ? message + ': ' : '') + JSON.stringify(String(text).slice(0, 200)) + ' doesn’t match ' + re);
    const mock = (match, answer) => {
      const m = { match, answer, calls: [] };
      mocks.push(m);
      return m;
    };
    await test({ run, assert, mock, kea });
    if (!ran) throw new Error('The test never ran the tool: call run(input) in it and check what comes back.');
    return { ok: true, ran };
  }
  return { ok: true, ...shape(await run(INPUT)) };
})`;

/**
 * Run a tool's code (or its test) in a sandbox page. Never throws.
 *   o.code      index.mjs, as text
 *   o.test      test.mjs, as text (with mode "test")
 *   o.input     the call's input
 *   o.mode      "call" (default) | "test"
 *   o.bridge    async (op, args) => value: what the page may ask of the main process (saved/bridge.cjs)
 *   o.timeoutMs how long it may take (60 s)
 * → { ok: true, text } | { ok: true, ran } (a test) | { ok: false, error }
 */
async function run(o) {
  const { BrowserWindow } = require('electron');
  handle();
  let win = null;
  let timer = null;
  try {
    win = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      webPreferences: { session: session(), preload: path.join(__dirname, 'sandboxPreload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webgl: false, backgroundThrottling: false, devTools: false, spellcheck: false }
    });
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-attach-webview', (e) => e.preventDefault());
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    wc.setAudioMuted(true);
    runs.set(wc.id, { bridge: o.bridge });
    await wc.loadURL(BLANK);
    const js = `${HARNESS}(${JSON.stringify(String(o.code || ''))}, ${JSON.stringify(String(o.test || ''))}, ${JSON.stringify(o.input === undefined ? {} : o.input)}, ${JSON.stringify(o.mode === 'test' ? 'test' : 'call')}).then((r) => JSON.stringify(r), (e) => JSON.stringify({ ok: false, error: String((e && e.message) || e) }))`;
    const ms = Math.max(1000, Math.min(10 * 60_000, Number(o.timeoutMs) || 60_000));
    const out = await Promise.race([
      wc.executeJavaScript(js, true),
      new Promise((res) => (timer = setTimeout(() => res(JSON.stringify({ ok: false, error: `It took longer than ${Math.round(ms / 1000)} seconds and was stopped.` })), ms))),
      new Promise((res) => wc.once('render-process-gone', (_e, d) => res(JSON.stringify({ ok: false, error: `The tool’s page stopped (${d && d.reason}).` }))))
    ]);
    const r = JSON.parse(String(out));
    if (!r || r.ok !== true) return { ok: false, error: String((r && r.error) || 'The tool gave no answer.').slice(0, 4000) };
    return r;
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 4000) };
  } finally {
    clearTimeout(timer);
    if (win) {
      runs.delete(win.webContents.id);
      try {
        win.destroy();
      } catch {}
    }
  }
}

module.exports = { run, PARTITION };
