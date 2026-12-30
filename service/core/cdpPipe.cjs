// The DevTools connection to Kea's browser window (chrome.cjs), over a pipe.
// - A pipe, not a port: Chrome started with --remote-debugging-pipe reads commands on its handle 3 and answers on its
//   handle 4, each message JSON ended by a zero byte. Only Kea's service holds the other ends. A port on 127.0.0.1
//   could be used by any program on the PC to drive a browser that is signed in as the person.
// - Only the methods on ALLOWED are ever sent: nothing that reads cookies or the profile, nothing that changes what
//   a site is told about the browser (no user agent, no emulation, no script added to pages before they load).
// Pure Node: `connect(child)` takes a child process spawned with stdio [.., .., .., 'pipe', 'pipe'].
'use strict';

const ALLOWED = new Set([
  'Browser.getVersion',
  'Browser.close',
  'Browser.getWindowForTarget',
  'Browser.setWindowBounds',
  'Browser.getWindowBounds',
  'Browser.setDownloadBehavior',
  'Target.setDiscoverTargets',
  'Target.getTargets',
  'Target.getTargetInfo',
  'Target.createTarget',
  'Target.attachToTarget',
  'Target.closeTarget',
  'Target.activateTarget',
  'Page.enable',
  'Page.navigate',
  'Page.bringToFront',
  'Network.enable',
  'Runtime.evaluate',
  'Page.captureScreenshot',
  'Page.getLayoutMetrics',
  'Page.reload',
  'Page.getNavigationHistory',
  'Page.navigateToHistoryEntry',
  'Page.handleJavaScriptDialog',
  'Input.dispatchKeyEvent',
  'Input.insertText',
  'Input.dispatchMouseEvent',
  // (Giving a page files the person's AI chose, upload.cjs: the page's file box, and the chooser a button opens.)
  'DOM.setFileInputFiles',
  'Page.setInterceptFileChooserDialog'
]);

/**
 * → { send(method, params?, sessionId?, ms?), on(event, fn) → off, closed(), end() }.
 * `on('*', fn)` hears every event as fn(method, params, sessionId). A call with no answer in `ms` rejects.
 */
function connect(child) {
  const out = child.stdio[3];
  const inp = child.stdio[4];
  let nextId = 1;
  let dead = '';
  const waiting = new Map();
  const listeners = new Map();
  const fail = (why) => {
    if (dead) return;
    dead = why;
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error(why));
    }
    waiting.clear();
    for (const f of listeners.get('close') || []) f(why);
  };
  let buf = [];
  inp.on('data', (chunk) => {
    let from = 0;
    for (let i = chunk.indexOf(0); i !== -1; i = chunk.indexOf(0, from)) {
      buf.push(chunk.subarray(from, i));
      const text = Buffer.concat(buf).toString('utf8');
      buf = [];
      from = i + 1;
      let m = null;
      try {
        m = JSON.parse(text);
      } catch {}
      if (!m) continue;
      if (m.id && waiting.has(m.id)) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.error) w.reject(Object.assign(new Error(String(m.error.message || 'The browser refused the call.')), { cdp: m.error }));
        else w.resolve(m.result || {});
      } else if (m.method) {
        for (const f of [...(listeners.get(m.method) || [])]) {
          try {
            f(m.params || {}, m.sessionId || '');
          } catch {}
        }
        for (const f of [...(listeners.get('*') || [])]) {
          try {
            f(m.method, m.params || {}, m.sessionId || '');
          } catch {}
        }
      }
    }
    if (from < chunk.length) buf.push(chunk.subarray(from));
  });
  inp.on('close', () => fail('The browser window was closed.'));
  inp.on('error', () => fail('The browser window was closed.'));
  out.on('error', () => fail('The browser window was closed.'));
  child.on('exit', () => fail('The browser window was closed.'));

  function send(method, params = {}, sessionId = '', ms = 30_000) {
    if (!ALLOWED.has(method)) return Promise.reject(new Error(`Kea doesn’t use ${method} on its browser window.`));
    if (dead) return Promise.reject(new Error(dead));
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(Object.assign(new Error(`The browser didn’t answer within ${Math.round(ms / 1000)} s.`), { timeout: true }));
      }, ms);
      waiting.set(id, { resolve, reject, timer });
      try {
        out.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
      } catch (e) {
        waiting.delete(id);
        clearTimeout(timer);
        reject(e);
      }
    });
  }
  function on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event).delete(fn);
  }
  return { send, on, closed: () => dead, end: () => fail('The browser window was closed.') };
}

module.exports = { connect, ALLOWED };
