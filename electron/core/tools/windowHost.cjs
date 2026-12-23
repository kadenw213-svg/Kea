// The main process's half of the tools that run in the window: the open editors' tools and the families that need
// the chat or a tab (src/core/tools/host.ts is the window's half). One round trip per request, matched by a call id:
//   main → window  'tools:window:req'  { callId, kind, scope, ... }
//   window → main  'tools:window:res'  { callId, ok, result?, error? }
// With no window open, one is opened hidden (a tool an unattended run calls still has its editor).
// (docs/contracts/stage2.md, sections 5 and 7.)
'use strict';
const crypto = require('crypto');

const LIST_MS = 60_000;
// A tool call can legitimately take a while (a batch of edits with artwork, an export starting, a class lookup).
const CALL_MS = 5 * 60_000;
// ...and one that waits for the person (a question in the chat, a sign-in card) much longer.
const PERSON_MS = 26 * 60_000;
const READY_MS = 45_000;

let deps = { getWindow: () => null, wakeWindow: null };
const pending = new Map(); // callId -> { resolve, reject, timer, sender }
const ready = new WeakSet(); // webContents whose page has started its tool host
const waiters = new Set();

const usable = (w) => !!w && !w.isDestroyed() && ready.has(w.webContents);

/** The window to ask, waiting for its page to be ready; opened hidden when there is none. */
async function theWindow() {
  let w = deps.getWindow();
  if (usable(w)) return w;
  if ((!w || w.isDestroyed()) && deps.wakeWindow) deps.wakeWindow();
  const end = Date.now() + READY_MS;
  while (Date.now() < end) {
    w = deps.getWindow();
    if (usable(w)) return w;
    await new Promise((r) => {
      const t = setTimeout(done, 250);
      function done() {
        clearTimeout(t);
        waiters.delete(done);
        r();
      }
      waiters.add(done);
    });
  }
  throw new Error('Kea has no open window to act on.');
}

/** Ask the window: kind 'list' | 'call' | 'resources' | 'resource' | 'tabs'. Resolves with its answer. */
async function request(kind, payload = {}, { waitsForPerson = false } = {}) {
  const win = await theWindow();
  return new Promise((resolve, reject) => {
    const callId = payload.callId || crypto.randomUUID();
    const ms = kind === 'call' ? (waitsForPerson ? PERSON_MS : CALL_MS) : LIST_MS;
    const timer = setTimeout(() => {
      pending.delete(callId);
      reject(new Error(kind === 'call' ? 'Kea is still working on that and didn’t answer in time. It may have partly run: check the file (describe/read it) before trying again.' : 'Kea didn’t answer in time (is a file open?).'));
    }, ms);
    pending.set(callId, { resolve, reject, timer, sender: win.webContents });
    win.webContents.send('tools:window:req', { ...payload, callId, kind });
  });
}

/** Tell the window to stop a call it is running. */
function stop(callId) {
  const p = pending.get(callId);
  if (p && !p.sender.isDestroyed()) p.sender.send('tools:window:stop', { callId });
}

function register(ipcMain, o) {
  deps = { ...deps, ...o };
  // (One listener for every answer, matched by call id and by the page that was asked.)
  ipcMain.on('tools:window:res', (e, msg) => {
    const p = pending.get(msg && msg.callId);
    if (!p || e.sender !== p.sender) return;
    pending.delete(msg.callId);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || 'The editor reported an error.'));
  });
  ipcMain.on('tools:window:ready', (e) => {
    const w = deps.getWindow();
    // (Only Kea's own window: a class-site page can't make itself the tool host.)
    if (!w || w.isDestroyed() || e.sender !== w.webContents) return;
    ready.add(e.sender);
    for (const f of [...waiters]) f();
  });
}

/** Everything waiting is told the server stopped (Kea is closing). */
function failAll(why) {
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(why));
  }
  pending.clear();
}

module.exports = { register, request, stop, failAll, isReady: () => usable(deps.getWindow()), _test: { pending, markReady: (wc) => ready.add(wc), set: (o) => (deps = { ...deps, ...o }) } };
