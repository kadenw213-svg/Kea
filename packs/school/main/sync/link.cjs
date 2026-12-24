// Linking a class site is a Connect (the rebuild's Stage 9): the same run every Connect button and the AI's
// connect_service start (core/connect/connectFlow.cjs), with School's class site as the thing connected.
//   - the address is saved (https only), the class-site window opens on it, and Kea signs in from its password vault
//     when the sign-in is saved there; the person does only what only they can: their school password the first
//     time, a code, a check. Kea never makes a school account and never guesses a password.
//   - once signed in, the class sync reads the classes (sync/live.cjs).
// School's own setup screen signs in through the same browser.signIn, so both ways end in the same place.
'use strict';
const profiles = require('../profiles.cjs');

const deps = {
  browser: () => require('../browser.cjs'),
  live: () => require('./live.cjs')
};

const NAMES = /\b(class|school|course|college|university)[ -]?(site|website|portal|login|account)\b|\bd2l\b|brightspace|\bcanvas\b|\bmoodle\b|\bblackboard\b|\blms\b/i;
/** Whether a Connect request is for a class site. */
function matches(input = {}) {
  if (input.oauth || input.mcpUrl || input.id) return false;
  if (input.connector === 'class-site') return true;
  return NAMES.test(`${input.service || ''} ${input.label || ''}`);
}
/** The https address a request names: its own field, the site's host, or one written in the words. */
function addressIn(input = {}) {
  const tries = [input.address, input.url, input.site && typeof input.site === 'object' ? input.site.home || input.site.host : input.site, (String(input.service || '').match(/https:\/\/[^\s"'<>]+/) || [])[0]];
  for (const t of tries) {
    let s = String(t || '').trim();
    if (!s) continue;
    if (!/^[a-z]+:\/\//i.test(s) && /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(s)) s = `https://${s}`;
    if (/^https:\/\/[^/\s]+/i.test(s)) return s.replace(/[.,;)]+$/, '');
  }
  return '';
}
const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
};

/** Link (or sign in again to) the class site. → { ok, connection, words } or { ok: false, error } */
async function connect(input = {}, run = {}) {
  const site = typeof input.profile === 'string' && profiles.exists(input.profile) ? input.profile : profiles.home();
  return profiles.within(site, async () => {
    const browser = deps.browser();
    const address = addressIn(input);
    let info = browser.schoolInfo();
    if (address && info.home && hostOf(address) !== hostOf(info.home)) return { ok: false, error: `Kea is linked to ${info.host} already. To add ${hostOf(address)} as another class site, use Add a class site in School’s setup.` };
    if (address && !info.home) info = browser.setHome(address, input.platform);
    if (!info.home) return { ok: false, error: 'Give your class site’s address (the page you sign in to for your classes; it starts with https://) and Kea links it.' };
    const st = await browser.status().catch(() => null);
    if (st?.signedIn) {
      deps.live().syncNow({ only: site }).catch(() => null);
      return { ok: true, connection: 'Class site', words: `Your class site (${info.host}) is linked and signed in.` };
    }
    run.line?.(`Opening ${info.host}`);
    run.emit?.({ type: 'waiting', text: info.remembers ? `Signing in to ${info.host} with your saved sign-in. If it asks for a code or a check, that part is yours.` : `Sign in to ${info.host} in the window Kea opened. Kea keeps the sign-in in its password vault and signs in by itself from then on.` });
    const r = await browser.signIn(input.remember !== false);
    if (!r.signedIn) return { ok: false, error: `The sign-in to ${info.host} wasn’t finished. Connect it again when you’re ready.` };
    deps.live().syncNow({ only: site }).catch(() => null);
    return { ok: true, connection: 'Class site', words: `Your class site (${info.host}) is linked. Kea is reading your classes.` };
  });
}

/** For Connections: whether a class site is saved and signed in. */
async function status() {
  const st = await profiles.within(profiles.home(), () => deps.browser().status()).catch(() => null);
  return { connected: !!st?.signedIn, setUp: !!st?.setUp, site: st?.home ? hostOf(st.home) : '' };
}

module.exports = { matches, connect, status, addressIn, _test: { deps } };
