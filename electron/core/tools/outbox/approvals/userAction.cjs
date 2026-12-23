// Real clicks and key presses on Kea's own window (2026-12-11, phone approvals and the post queue): the proof that an
// approval came from a person and not from a pipeline, the AI or a script in the page.
//
// Electron's 'input-event' fires for input that comes from the operating system (the mouse, the keyboard, a touch
// screen, or the test harness's sendInputEvent). A script in the page calling button.click() or dispatchEvent() makes no
// such event. So the main process keeps the time of the last real "press" (mouse button up, a tap, Enter or Space
// released) and an approval is taken only when one happened a moment before it arrived.
//
// This is one of two locks: the other is that nothing a pipeline, the AI's tools or a Claude session can call has an
// approve function at all (electron/core/tools/builtin/social/index.cjs and electron/core/tools/outbox/approvals/index.cjs list what they offer).
'use strict';

/** How long after a real press an approval may arrive (ms): enough for the page to send it, too short for an AI turn. */
const WINDOW_MS = 2500;
const PRESS = new Set(['mouseUp', 'gestureTap', 'pointerUp', 'touchEnd']);
const KEYS = new Set(['Enter', 'Return', 'Space', ' ']);

function createTracker({ now = Date.now, windowMs = WINDOW_MS } = {}) {
  let last = 0;
  const watched = new WeakSet();
  return {
    /** Count real presses on this window's page. */
    watch(webContents) {
      if (!webContents || watched.has(webContents)) return;
      watched.add(webContents);
      webContents.on('input-event', (_e, ev) => {
        if (!ev) return;
        if (PRESS.has(ev.type) || (ev.type === 'keyUp' && KEYS.has(ev.key || ev.code || ''))) last = now();
      });
    },
    /** A real press within the window, just now. */
    recent(ms = windowMs) {
      return !!last && now() - last <= ms;
    },
    /** Throws in plain words unless a real press just happened. */
    require(what = 'approve') {
      if (!this.recent()) throw Object.assign(new Error(`Kea only takes “${what}” from a click or tap on its own button.`), { notUser: true });
      // (One press, one decision: a second call riding on the same click is refused.)
      last = 0;
    },
    /** Tests: a press now. */
    _press() {
      last = now();
    }
  };
}

const tracker = createTracker();
module.exports = { createTracker, tracker, WINDOW_MS };
