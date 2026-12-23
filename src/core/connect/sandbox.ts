// Pipelines: the Code step's sandbox (Kea 0.133). The person's (or the AI's) JavaScript runs in its own throwaway
// worker, never in Kea's window:
//
// - Where: a dedicated Web Worker made from a blob, one per run of the step. A worker is a separate JavaScript world
//   (its own globals, no DOM, no `window`, no access to Kea's state or the page), inside the renderer process that
//   Electron already runs with Chromium's sandbox on and Node switched off (no `require`, no `process`). The page's
//   Content-Security-Policy also applies to it (no network beyond Kea's own origin, no eval).
// - Locked down further: before the code is even defined, the worker's bootstrap deletes every global that isn't
//   plain JavaScript (fetch, XMLHttpRequest, WebSocket, importScripts, indexedDB, caches, postMessage, self,
//   setTimeout…) from the global object and its prototypes, and disables the Function constructors. What's left is
//   JSON, Math, Date, RegExp, Map/Set, Intl and the like. The channel back to Kea is kept only inside the bootstrap's
//   closure, out of the code's reach.
// - Time limit: the worker is terminated when the step's time runs out (an endless loop can't hang Kea), and on
//   Stop. Memory: a runaway worker dies on its own without taking Kea with it.
// - Why not the main process (node:vm)? vm isn't a security boundary and the main process has full access to the PC;
//   the worker sits inside the renderer's OS-level sandbox. Why not new Function in the page? Same world as Kea's state
//   (and the CSP forbids it). The code is part of the worker's own script, so no eval is needed.
//
// The same bootstrap runs in Node's worker_threads for the tests (which is the harsher check: Node workers do have
// require and process, and the tests prove the code can't reach them).

/** Globals the code keeps: plain JavaScript only. */
const ALLOW = [
  'Object', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol', 'Date', 'Promise', 'RegExp',
  'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'globalThis', 'JSON', 'Math', 'Intl',
  'ArrayBuffer', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'Uint8ClampedArray',
  'BigUint64Array', 'BigInt64Array', 'DataView', 'Map', 'BigInt', 'Set', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect', 'decodeURI', 'decodeURIComponent',
  'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'isFinite', 'isNaN', 'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'atob', 'btoa',
  '__keaRun'
];

/** The bootstrap (plain JS, inside one function so nothing it holds is a global). `ch` is made by the prelude. */
const CORE = `
  var userFn = null;
  globalThis.__keaRun = function (fn) { if (!userFn && typeof fn === 'function') userFn = fn; try { delete globalThis.__keaRun; } catch (e) {} };
  var J = JSON, A = Array, O = Object, S = String;
  var logs = [];
  var con = O.freeze({
    log: function () { if (logs.length < 200) logs.push(A.prototype.map.call(arguments, show).join(' ').slice(0, 2000)); },
    warn: function () { con.log.apply(null, arguments); },
    error: function () { con.log.apply(null, arguments); }
  });
  function show(v) { if (typeof v === 'string') return v; try { return J.stringify(v); } catch (e) { return S(v); } }
  function toItem(x) {
    if (x && typeof x === 'object' && !A.isArray(x) && x.json && typeof x.json === 'object' && !A.isArray(x.json)) {
      var it = { json: x.json };
      if (A.isArray(x.files)) it.files = x.files.filter(function (f) { return typeof f === 'string'; });
      if (typeof x.text === 'string') it.text = x.text;
      return it;
    }
    if (x && typeof x === 'object' && !A.isArray(x)) return { json: x };
    return { json: { value: x } };
  }
  function toItems(r) { if (r === undefined || r === null) return []; return (A.isArray(r) ? r : [r]).filter(function (x) { return x !== undefined; }).map(toItem); }
  ch.on(function (raw) {
    var msg;
    try { msg = J.parse(raw); } catch (e) { return; }
    (async function () {
      if (!userFn) throw new Error('The code didn’t load.');
      var items = msg.items;
      var input = O.freeze({ all: function () { return items; }, first: function () { return items[0]; }, last: function () { return items[items.length - 1]; } });
      var out = [];
      if (msg.each) {
        for (var i = 0; i < items.length; i++) {
          var r = await userFn(items, input, items[i], items[i].json, items[i].text, i, msg.node, con);
          if (r === undefined) out.push(items[i]); else out.push.apply(out, toItems(r));
        }
      } else {
        var r2 = await userFn(items, input, items[0], items[0] ? items[0].json : {}, items[0] ? items[0].text : '', 0, msg.node, con);
        if (r2 === undefined) throw new Error('The code didn’t return anything. End it with “return items;” (or the list of items to pass on).');
        out = toItems(r2);
      }
      return out;
    })().then(function (out) {
      var text;
      try { text = J.stringify({ ok: true, items: out, logs: logs }); } catch (e) { text = J.stringify({ ok: false, error: 'What the code returned can’t be passed on (' + e.message + ').', logs: logs }); }
      ch.post(text);
    }, function (e) {
      ch.post(J.stringify({ ok: false, error: (e && e.message) ? (e.name && e.name !== 'Error' ? e.name + ': ' : '') + e.message : S(e), logs: logs }));
    });
  });
  // Lock down: only plain JavaScript is left on the global object and its prototypes.
  var keep = new Set(${JSON.stringify(ALLOW)});
  var g = globalThis, chain = [];
  while (g && g !== O.prototype) { chain.push(g); g = O.getPrototypeOf(g); }
  chain.forEach(function (o) {
    Reflect.ownKeys(o).forEach(function (k) {
      if (typeof k === 'string' && keep.has(k)) return;
      try { delete o[k]; } catch (e) {}
      try { if (O.prototype.hasOwnProperty.call(o, k)) O.defineProperty(o, k, { value: undefined, writable: false, configurable: false }); } catch (e) {}
    });
  });
  [function () {}, async function () {}, function* () {}, async function* () {}].forEach(function (f) {
    try { O.defineProperty(O.getPrototypeOf(f), 'constructor', { value: undefined, writable: false, configurable: false }); } catch (e) {}
  });
`;

/** How the bootstrap talks to its host: a browser worker, or (tests) a Node worker thread. */
export const BROWSER_PRELUDE = `var ch = (function () { var pm = self.postMessage.bind(self); var add = self.addEventListener.bind(self); return { post: function (m) { pm(m); }, on: function (f) { add('message', function (e) { f(e.data); }); } }; })();`;
export const NODE_PRELUDE = `var ch = (function () { var p = require('worker_threads').parentPort; return { post: function (m) { p.postMessage(m); }, on: function (f) { p.on('message', f); } }; })();`;

/** The worker's whole script: the bootstrap, then the code as one async function. */
export function sandboxScript(prelude: string, code: string): { src: string; codeLine: number } {
  const head = `(function () {\n${prelude}\n${CORE}\n})();\n__keaRun(async function (items, $input, item, $json, $text, $index, $node, console) {\n"use strict";\n`;
  return { src: `${head}${code}\n});\n`, codeLine: head.split('\n').length };
}

export interface SandboxResult {
  items: any[];
  logs: string[];
}
/** Runs a worker script with one message; resolves with the worker's one reply (a JSON string). */
export type SandboxHost = (src: string, message: string, ms: number, onStop: (fn: () => void) => void) => Promise<string>;

/** The app's host: a blob Web Worker, terminated at the time limit or on Stop. */
const browserHost: SandboxHost = (src, message, ms, onStop) =>
  new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    let done = false;
    const end = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      w.terminate();
      URL.revokeObjectURL(url);
      fn();
    };
    const timer = setTimeout(() => end(() => reject(new Error(`The code took longer than ${Math.round(ms / 1000)} s, so it was stopped. Look for a loop that never ends, or raise “Time limit” under Advanced.`))), ms);
    onStop(() => end(() => reject(new Error('Stopped.'))));
    w.onmessage = (e) => end(() => resolve(String(e.data)));
    w.onerror = (e) => {
      e.preventDefault?.();
      end(() => reject(Object.assign(new Error(String(e.message || 'The code has a mistake.').replace(/^Uncaught /, '')), { line: e.lineno })));
    };
    w.postMessage(message);
  });

let host: SandboxHost = browserHost;
let prelude = BROWSER_PRELUDE;
/** Tests run the same bootstrap in Node's worker threads. */
export function setSandboxHost(h: SandboxHost, p: string) {
  host = h;
  prelude = p;
}

/**
 * Where a mistake is, in the person's own lines: " (line 3)". The worker reports a line of its whole script; the code
 * starts at `codeLine`. A syntax mistake the parser only notices at the wrapper's closing line (something left open:
 * a bracket, a brace, a quote) points at the code's last line and says so; one before the code (never the person's)
 * points at line 1.
 */
export function whereInCode(line: any, codeLine: number, code: string): string {
  if (typeof line !== 'number' || !(line > 0)) return '';
  const lines = String(code).split('\n');
  const n = line - codeLine + 1;
  if (n > lines.length) {
    let last = lines.length;
    while (last > 1 && !lines[last - 1].trim()) last--;
    return ` (line ${last}, the end of your code: a bracket, brace or quote may not be closed)`;
  }
  return ` (line ${Math.max(1, n)})`;
}

/**
 * Run code with items. `each`: once per item (its return value replaces that item; nothing returned keeps it).
 * Otherwise once with all (it must return the items to pass on). Throws, in plain words, with the line of a mistake.
 */
export async function runSandboxed(code: string, items: any[], opts: { each?: boolean; ms?: number; node?: Record<string, any>; onStop?: (fn: () => void) => void } = {}): Promise<SandboxResult> {
  const { src, codeLine } = sandboxScript(prelude, code);
  const ms = Math.max(200, opts.ms ?? 10_000);
  let raw: string;
  try {
    raw = await host(src, JSON.stringify({ items, each: !!opts.each, node: opts.node || {} }), ms, opts.onStop || (() => {}));
  } catch (e: any) {
    throw new Error(`${String(e?.message || e).replace(/^Error: /, '')}${whereInCode(e?.line, codeLine, code)}`);
  }
  const r = JSON.parse(raw);
  if (!r.ok) throw Object.assign(new Error(r.error), { logs: r.logs });
  return { items: r.items, logs: r.logs || [] };
}
