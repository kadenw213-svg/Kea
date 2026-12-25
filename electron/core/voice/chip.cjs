// The voice button in the windows Kea opens beside its own (Kea's browser, a class site, a Connect or sign-in window,
// the school library, Payroll): one small round button near the bottom-left corner, drawn by Kea over the page and never
// part of it, so a site can't see, move or press it. docs/contracts/stage19.md.
'use strict';

const SIZE = 48; // the view; the button inside is 34 px, the rest is room for its ring and shadow
const MARGIN = 8;
// Kea's own line runs along the bottom of a browser window (logins/browserPreload.cjs, up to about 40 px): the button
// sits above it, so neither covers the other.
const ABOVE_LINE = 40;

/** What the button says, by state. `key`: how the hold-to-talk key is named ('' when it is off). */
function titleOf(state, key) {
  const hold = key ? `, or hold ${key} and talk` : '';
  const s = state || {};
  if (s.status === 'error') return 'Voice couldn’t start. Click to open Kea and see why.';
  if (s.status === 'setup') return 'Voice needs a one-time download. Click to open Kea.';
  if (s.status === 'loading') return 'Voice is starting…';
  if (s.holding) return 'Kea is listening. Let go to send.';
  if (!s.on) return `Voice is off. Click to talk to Kea${hold}.`;
  if (s.status === 'speaking') return 'Kea is answering. Click to turn voice off.';
  return s.mode === 'type' ? 'Voice is on: Kea types what you say. Click to turn it off.' : 'Voice is on: say what Kea should do. Click to turn it off.';
}

/** The button's look: off, on (listening), hearing, working, speaking, error. */
function look(state) {
  const s = state || {};
  if (s.status === 'error') return 'error';
  if (s.status === 'loading' || s.status === 'setup') return 'loading';
  if (s.holding || s.status === 'hearing') return 'hearing';
  if (s.status === 'speaking') return 'speaking';
  return s.on ? 'on' : 'off';
}

/** The button's page, in the theme's colours. Nothing in it comes from anywhere but this file. */
function html(c) {
  const css = `
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body{display:grid;place-items:center;font:12px system-ui}
button{width:34px;height:34px;border-radius:50%;border:1px solid ${c['line-2']};background:${c.surface};color:${c['text-2']};display:grid;place-items:center;cursor:pointer;padding:0;box-shadow:0 1px 3px rgba(0,0,0,.18);transition:background .15s,color .15s,box-shadow .15s;outline:0}
button:hover{color:${c.text};border-color:${c['text-3']}}
button:focus-visible{box-shadow:0 0 0 2px ${c.accent}}
svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
body[data-look=on] button,body[data-look=hearing] button,body[data-look=speaking] button{background:${c.accent};border-color:${c.accent};color:${c['on-accent']}}
body[data-look=hearing] button{box-shadow:0 0 0 5px ${c['accent-soft']}}
body[data-look=speaking] button{animation:say 1.2s ease-in-out infinite}
body[data-look=loading] button{opacity:.6}
body[data-look=error] button{border-color:${c.bad};color:${c.bad}}
@keyframes say{50%{box-shadow:0 0 0 5px ${c['accent-soft']}}}
@media (prefers-reduced-motion:reduce){body[data-look=speaking] button{animation:none}}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Voice</title><style>${css}</style></head><body data-look="off"><button id="v" type="button" aria-label="Voice" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg></button></body></html>`;
}

/** Where the button sits in a window whose page area is w × h. */
const boundsIn = (w, h) => ({ x: MARGIN, y: Math.max(0, h - SIZE - ABOVE_LINE), width: SIZE, height: SIZE });

module.exports = { html, titleOf, look, boundsIn, SIZE, MARGIN, ABOVE_LINE };
