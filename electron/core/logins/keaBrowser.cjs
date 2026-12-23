// The Kea browser (Kea 0.185): the AI opens the sites a task needs and works in them, in hidden tabs, signed in as the
// person. The owner (2026-12-20): "if I ask it to go do something it should be able to start an agentic window and log
// in automatically with passwords you give it".
// - One signed-in profile (`persist:kea-browser`): sign in to a site once and every task, chat and pipeline uses it.
// - Tabs are hidden windows, at most MAX_TABS. Reading and clicking happen out of sight; `show` brings a tab up for the
//   person (a sign-in Kea can't finish, a "prove you're human" check, a two-step code) and `waitForPerson` waits until
//   they're through (or they close it), then it hides again.
// - Saved sign-ins (the password vault, vault.cjs): a sign-in the person types in one of these windows is kept once it
//   has worked (browserPreload.cjs), and so is the password Kea makes for an account it opens for them. Kea fills them
//   into that site's sign-in boxes itself, only on that site; the AI never sees the password, and no box the page
//   shows ever gets read back. Password boxes are never filled by the AI's own typing.
// - Handing over (handOver): for what only the person can do (a code, a "prove you're human" check, a consent click,
//   a first sign-in) the window comes up with that one thing outlined and Kea's line at the bottom saying what it is;
//   Kea watches for it to be done and carries on.
// - Nothing on a local network or this PC, no downloads, no camera or other permissions. Pop-ups open as new tabs.
// - Sending, posting, paying, deleting or submitting is the window's decision to ask about (src/lib/browserTools.ts asks
//   the person in the chat first); `risky()` here says which clicks those are.
// The window asks over 'keaBrowser:op'. The page scripts are pure strings, tested in test/browser/keaBrowser.test.mjs.
'use strict';

const PART = 'persist:kea-browser';
const MAX_TABS = 6;
// (Screenshot runs test against a site on this PC; real use never reaches local addresses.)
const allowLocal = () => process.env.KEA_BROWSER_ALLOW_LOCAL === '1';
const TEXT_MAX = 12000;
const CONTROLS_MAX = 120;

// ---------- The page scripts (run in the page's main frame) ----------
const VIS = `const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };`;
const NAME = `const name = (e) => (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || (e.type !== 'password' ? e.value : '') || e.title || e.placeholder || e.name || e.id || '').replace(/\\s+/g, ' ').trim().slice(0, 80);`;
const CONTROLS = `[...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],summary,[contenteditable=true]')].filter(vis)`;
const PAGE = {
  /** The page as the AI sees it: its text and its numbered controls (the numbers click and type), and what stops it. */
  read: (offset = 0) => `(() => {
    ${VIS} ${NAME}
    const els = ${CONTROLS}.slice(0, ${CONTROLS_MAX});
    window.__keaEls = els;
    const controls = els.map((e, i) => {
      const tag = e.tagName.toLowerCase();
      const kind = tag === 'input' ? 'input:' + (e.type || 'text') : tag === 'a' ? 'link' : tag === 'select' ? 'choice' : tag === 'textarea' ? 'textbox' : e.isContentEditable ? 'textbox' : 'button';
      const extra = tag === 'select' ? ' [' + [...e.options].slice(0, 12).map((o) => o.text.trim()).join(' | ') + ']' : (e.type === 'checkbox' || e.type === 'radio') ? (e.checked ? ' [checked]' : ' [not checked]') : (tag === 'input' || tag === 'textarea') && e.type !== 'password' && e.value ? ' = "' + String(e.value).slice(0, 60) + '"' : '';
      return { n: i + 1, kind, name: name(e) + extra };
    }).filter((c) => c.name || c.kind.startsWith('input'));
    const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n');
    const userBox = [...document.querySelectorAll('input[autocomplete=username], input[type=email], input[name=identifier], input[name*=login i]')].some(vis);
    const pw = [...document.querySelectorAll('input[type=password]')].some(vis) || (userBox && /sign.?in|log.?in|login/i.test((document.title || '') + ' ' + [...document.querySelectorAll('h1,h2,button')].map((e) => e.innerText).join(' ')));
    const code = [...document.querySelectorAll('input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i], input[name*=code i][inputmode=numeric]')].some(vis);
    const f = [...document.querySelectorAll('iframe')].map((x) => x.src || '').join(' ');
    const t = (document.title || '').toLowerCase();
    const captcha = /just a moment|attention required|verify you are human|are you a robot/.test(t) || /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha/.test(f) || !!document.querySelector('#challenge-form, .g-recaptcha, .h-captcha, .cf-turnstile');
    return { start: ${Number(offset) || 0}, url: location.href, title: document.title, text: text.slice(${Number(offset) || 0}, ${Number(offset) || 0} + ${TEXT_MAX}), more: Math.max(0, text.length - ${Number(offset) || 0} - ${TEXT_MAX}), controls, signIn: pw, code, captcha };
  })()`,
  /** The control numbered n in the last read, or one whose name matches the text. */
  find: (target) => `
    ${VIS} ${NAME}
    const want = ${JSON.stringify(target)};
    let el = null;
    if (typeof want === 'number') el = (window.__keaEls || [])[want - 1] || null;
    else {
      const w = String(want).toLowerCase().trim();
      const all = ${CONTROLS};
      el = all.find((e) => name(e).toLowerCase() === w) || all.find((e) => name(e).toLowerCase().includes(w)) || null;
    }
    if (el && !document.contains(el)) el = null;`,
  /** What a control is, before acting on it (the window asks first for the risky ones). */
  describe: (target) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    const form = el.form || el.closest('form');
    const search = el.type === 'search' || !!(form && form.getAttribute('role') === 'search') || /search|query|^q$/i.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' '));
    return { ok: true, name: name(el), tag: el.tagName.toLowerCase(), type: el.type || '', search, submits: !!(form && (el.type === 'submit' || (el.tagName === 'BUTTON' && (!el.type || el.type === 'submit')))) };
  })()`,
  click: (target) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' });
    if (el.tagName === 'SELECT') { el.focus(); return { ok: true, name: name(el), note: 'select' }; }
    el.click();
    return { ok: true, name: name(el) };
  })()`,
  /** Type into a box (never a password or file box); for a choice list, pick the option with that text. */
  type: (target, value, enter) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    if (el.type === 'password' || el.type === 'file') return { ok: false, refused: true };
    el.scrollIntoView({ block: 'center' }); el.focus();
    const v = ${JSON.stringify(String(value))};
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find((o) => o.text.trim().toLowerCase() === v.toLowerCase()) || [...el.options].find((o) => o.text.toLowerCase().includes(v.toLowerCase()));
      if (!o) return { ok: false, options: [...el.options].map((o) => o.text.trim()).slice(0, 20) };
      el.value = o.value;
    } else if (el.isContentEditable) {
      el.textContent = v;
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    }
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    if (${enter ? 'true' : 'false'}) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      const form = el.form || el.closest('form');
      if (form) { if (form.requestSubmit) form.requestSubmit(); else form.submit(); }
    }
    return { ok: true, name: name(el) };
  })()`,
  /**
   * A saved sign-in filled in by Kea (the values never come back): the user name box and the password box that are
   * showing, then the page's own Next or Sign in button. Returns which it filled, so a two-page sign-in goes on.
   */
  signIn: (user, pass) => `(() => {
    ${VIS}
    const set = (el, v) => { el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const inputs = [...document.querySelectorAll('input')].filter(vis);
    const pw = inputs.find((e) => e.type === 'password');
    const userBox = inputs.find((e) => /^(email|text|tel)$/.test(e.type || 'text') && /user|email|login|account|identifier|phone|name/i.test([e.autocomplete, e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ')));
    let filled = [];
    if (userBox && !userBox.value) { set(userBox, ${JSON.stringify(String(user))}); filled.push('user'); }
    else if (userBox) filled.push('user-already');
    if (pw) { set(pw, ${JSON.stringify(String(pass))}); filled.push('password'); }
    if (!filled.length) return { ok: false };
    const form = (pw || userBox).form || (pw || userBox).closest('form');
    const btns = [...(form || document).querySelectorAll('button, input[type=submit], [role=button]')].filter(vis);
    const words = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || '').toLowerCase();
    const btn = btns.find((e) => /^(sign in|log in|login|next|continue|submit)$/.test(words(e).trim())) || btns.find((e) => /sign in|log in|next|continue/.test(words(e))) || btns.find((e) => e.type === 'submit');
    if (btn) btn.click(); else if (form && form.requestSubmit) form.requestSubmit();
    return { ok: true, filled, pressed: !!btn };
  })()`,
  /**
   * A new account's boxes filled in by Kea (the password never comes back): the email or user name box when it is
   * empty, and every password box showing (the password and its "again"). The page's own button is left to press.
   */
  signUp: (user, pass) => `(() => {
    ${VIS}
    const set = (el, v) => { el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const inputs = [...document.querySelectorAll('input')].filter(vis);
    const pws = inputs.filter((e) => e.type === 'password');
    if (!pws.length) return { ok: false };
    const userBox = inputs.find((e) => e.type === 'email') || inputs.find((e) => /^(text|tel)$/.test(e.type || 'text') && /user|email|login|account|identifier/i.test([e.autocomplete, e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ')));
    const filled = [];
    if (userBox && !userBox.value) { set(userBox, ${JSON.stringify(String(user))}); filled.push('user'); }
    for (const p of pws) set(p, ${JSON.stringify(String(pass))});
    filled.push(pws.length > 1 ? 'password twice' : 'password');
    return { ok: true, filled, user: userBox ? String(userBox.value).slice(0, 200) : '' };
  })()`,
  /**
   * Outline the one thing the person has to do, and bring it into view. `what`: 'code' (a code box), 'captcha' (a
   * "prove you're human" check), 'signin' (the sign-in boxes), 'consent' (the Allow button), a control's number or
   * name, or '' to take the outline away. → { ok, found }.
   */
  highlight: (what) => `(() => {
    for (const e of document.querySelectorAll('[data-kea-outline]')) { e.style.removeProperty('outline'); e.style.removeProperty('outline-offset'); e.style.removeProperty('box-shadow'); e.removeAttribute('data-kea-outline'); }
    const what = ${JSON.stringify(what === undefined || what === null ? '' : what)};
    if (what === '') return { ok: true, found: false };
    ${VIS} ${NAME}
    const first = (sel) => [...document.querySelectorAll(sel)].filter(vis)[0] || null;
    let el = null;
    if (what === 'code') el = first('input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i], input[name*=code i], input[id*=code i]');
    else if (what === 'captcha') el = first('#challenge-form, .g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*=recaptcha], iframe[src*=hcaptcha], iframe[src*=turnstile], iframe[src*=arkoselabs], [data-captcha], [class*=captcha i], [id*=captcha i]');
    else if (what === 'signin') { const pw = first('input[type=password]') || first('input[type=email], input[autocomplete=username]'); el = pw ? (pw.form || pw.closest('form') || pw) : null; }
    else if (what === 'consent') el = ${CONTROLS}.find((e) => /^(allow|authorize|authorise|accept|grant|approve|continue|yes)\\b/i.test(name(e))) || null;
    else {
      const want = /^\\d+$/.test(String(what)) ? Number(what) : String(what);
      if (typeof want === 'number') el = (window.__keaEls || [])[want - 1] || null;
      else { const w = want.toLowerCase().trim(); const all = ${CONTROLS}; el = all.find((e) => name(e).toLowerCase() === w) || all.find((e) => name(e).toLowerCase().includes(w)) || null; }
      if (el && !document.contains(el)) el = null;
    }
    if (!el) return { ok: true, found: false };
    el.setAttribute('data-kea-outline', '1');
    el.style.setProperty('outline', '3px solid #1f5fd0', 'important');
    el.style.setProperty('outline-offset', '3px', 'important');
    el.style.setProperty('box-shadow', '0 0 0 7px rgba(31,95,208,0.25)', 'important');
    el.scrollIntoView({ block: 'center' });
    if (el.focus && /^(INPUT|TEXTAREA)$/.test(el.tagName)) el.focus();
    return { ok: true, found: true, name: name(el) };
  })()`,
  /** Whether the outlined thing is still there. */
  outlined: () => `!!document.querySelector('[data-kea-outline]')`
};

/** Clicks the window asks the person about first: anything that sends, posts, pays, buys, deletes or submits. */
const RISKY = /\b(send|post|publish|share|tweet|reply|submit|pay|buy|purchase|order|checkout|check out|place order|subscribe|donate|transfer|withdraw|confirm|delete|remove|cancel (my|your|the) (account|subscription|order)|close account|sign up|register|apply|book|reserve|accept|agree)\b/i;
function risky(d) {
  if (!d) return false;
  return !!d.submits || RISKY.test(String(d.name || ''));
}

/** The site a saved sign-in is for, from an address or a host: "accounts.example.com" → "example.com" style match. */
function siteOf(urlOrHost) {
  let h = String(urlOrHost || '').trim().toLowerCase();
  try {
    if (/^https?:\/\//.test(h)) h = new URL(h).hostname;
  } catch {}
  return h.replace(/^www\./, '').replace(/:\d+$/, '').replace(/\/.*$/, '');
}
/** Does a saved sign-in for `site` belong on `host`? The same host, or a subdomain of it. */
function siteMatches(site, host) {
  const s = siteOf(site);
  const h = siteOf(host);
  return !!s && (h === s || h.endsWith(`.${s}`));
}

// ---------- Electron side ----------
// The addresses on this PC a page may come back to: a sign-in's return address ("http://127.0.0.1:<port>/"), while
// Kea waits on it (core/connect/connectFlow.cjs). Nothing else on this PC or the local network is ever reachable.
const backOk = new Set();
/** Let pages reach one return address on this PC until the function it gives back is called. */
function allowBack(prefix) {
  const p = String(prefix || '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(p)) return () => {};
  backOk.add(p);
  return () => backOk.delete(p);
}
const tabs = new Map(); // id -> { win, id, made }
let nextId = 1;
let prepared = false;

function session() {
  const { session: S } = require('electron');
  const ses = S.fromPartition(PART);
  if (prepared) return ses;
  prepared = true;
  const net = require('../connect/net.cjs');
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  // (Nothing on this PC or the local network; only web pages.)
  ses.webRequest.onBeforeRequest((d, cb) => {
    try {
      const u = new URL(d.url);
      if (/^(file|ftp|chrome|devtools):$/.test(u.protocol)) return cb({ cancel: true });
      // (A sign-in Kea started comes back to this PC, to the one address Kea is waiting on: allowBack.)
      if (/^https?:$/.test(u.protocol) && ![...backOk].some((b) => d.url.startsWith(b))) net.checkUrl(d.url, { allowLocal: allowLocal() });
    } catch {
      return cb({ cancel: true });
    }
    cb({ cancel: false });
  });
  // (A Chrome-like user agent: some sign-in pages refuse anything that says Electron.)
  try {
    ses.setUserAgent(ses.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*Kea\/\S+/, ''));
  } catch {}
  // (Kea's own script in every page of this browser: a sign-in the person types, and Kea's line: browserPreload.cjs.)
  try {
    ses.registerPreloadScript({ type: 'frame', id: 'kea-browser', filePath: require('path').join(__dirname, 'browserPreload.cjs') });
  } catch {}
  const { ipcMain } = require('electron');
  const tabFor = (e) => [...tabs.values()].find((t) => !t.win.isDestroyed() && t.win.webContents === e.sender && e.senderFrame && e.senderFrame === e.sender.mainFrame) || null;
  ipcMain.on('keaBrowser:seen', (e, m) => {
    const t = tabFor(e);
    if (t && m && typeof m === 'object') noteSeen(t, m);
  });
  ipcMain.on('keaBrowser:answer', (e, id) => {
    const t = tabFor(e);
    if (t && t.strip && t.strip.choice && String(id) === String(t.strip.choice.id)) t.answered = String(id);
  });
  return ses;
}

// ---------- A sign-in the person typed in a window ----------
// The page's script sends what was in the boxes when the form went off ('keaBrowser:seen': the user name on one page
// and the password on the next, for a two-page sign-in). It is kept in the vault once the tab has moved on to a page
// that isn't a sign-in page any more (so a wrong password is never kept). What Kea filled in itself is not sent back
// to the vault (`filling`).
function noteSeen(t, m) {
  if (t.filling) return;
  let host = '';
  try {
    host = new URL(t.win.webContents.getURL()).hostname;
  } catch {}
  if (!host) return;
  const username = String(m.username || '').trim().slice(0, 200);
  const password = String(m.password || '').slice(0, 500);
  t.seen = { host, username: username || (t.seen && t.seen.host === host ? t.seen.username : ''), password: password || (t.seen && t.seen.host === host ? t.seen.password : ''), at: Date.now() };
}
async function keepSeen(t) {
  const s = t.seen;
  if (!s || !s.username || !s.password || Date.now() - s.at > 5 * 60_000) return;
  try {
    const r = await call(t, PAGE.read(0));
    if (r.signIn) return; // (still asking: the password was wrong, or there is more to type)
    t.seen = null;
    const saved = logins().save(siteOf(s.host), s.username, s.password);
    for (const f of [...keptListeners]) f({ tab: t.id, ...saved });
  } catch {}
}
const keptListeners = new Set();
/** Hear when a sign-in the person typed was kept: f({ tab, site, username }). → a function that stops listening. */
const onKept = (f) => (keptListeners.add(f), () => keptListeners.delete(f));

function makeTab() {
  const { BrowserWindow } = require('electron');
  if (tabs.size >= MAX_TABS) {
    // (The tab used longest ago makes room.)
    const old = [...tabs.values()].sort((a, b) => a.used - b.used)[0];
    close(old.id);
  }
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, title: 'Kea browser', autoHideMenuBar: true, webPreferences: { session: session(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setAudioMuted(true);
  const id = nextId++;
  const t = { id, win, used: Date.now(), strip: null, seen: null, filling: false, answered: '' };
  tabs.set(id, t);
  // (Every new page: Kea's line again, and a sign-in the person just typed is kept if it worked.)
  win.webContents.on('dom-ready', () => {
    if (t.strip) sendStrip(t);
    if (t.seen) setTimeout(() => keepSeen(t), 1200);
  });
  win.webContents.on('did-navigate-in-page', () => t.seen && setTimeout(() => keepSeen(t), 1200));
  // (A link that opens a new window opens a new tab instead.)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) setImmediate(() => open(url).catch(() => {}));
    return { action: 'deny' };
  });
  // (Closing a shown tab hides it: the person is done there. The AI closes tabs with `close`.)
  win.on('close', (e) => {
    if (!t.closing) {
      e.preventDefault();
      win.hide();
      t.personDone = true;
    }
  });
  require('../connect/pageGuard.cjs').watch(win);
  return t;
}
const lim = () => require('../connect/pageGuard.cjs').limits({ callSeconds: 10, pageSeconds: 30 });
const tabOf = (id) => {
  const t = tabs.get(Number(id)) || (id === undefined || id === null || id === '' ? [...tabs.values()].sort((a, b) => b.used - a.used)[0] : null);
  if (!t || t.win.isDestroyed()) throw new Error(id ? `There’s no tab ${id}. Use browser_tabs to see the open ones.` : 'No tab is open. Open a page with browser_open first.');
  t.used = Date.now();
  return t;
};
const call = (t, js) => require('../connect/pageGuard.cjs').call(t.win, js, 10_000);
/** A control by its number from the last read ("12" or 12), or by its name. */
const targetOf = (x) => (typeof x === 'number' || /^\s*\d+\s*$/.test(String(x)) ? Number(x) : String(x || '').trim().slice(0, 120));

async function settle(t) {
  const g = require('../connect/pageGuard.cjs');
  try {
    await g.settle(t.win, lim(), Date.now(), 2500);
  } catch {}
}
async function read(id, offset = 0) {
  const t = tabOf(id);
  const r = await call(t, PAGE.read(offset));
  return { tab: t.id, ...r, saved: !!(r.signIn && loginFor(r.url)) };
}
async function open(url, id) {
  const net = require('../connect/net.cjs');
  let u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  if (/^http:\/\//i.test(u) && !allowLocal()) u = u.replace(/^http:/i, 'https:');
  net.checkUrl(u, { allowLocal: allowLocal() });
  const t = id ? tabOf(id) : makeTab();
  await require('../connect/pageGuard.cjs').load(t.win, u, lim());
  await settle(t);
  return read(t.id);
}
async function click(id, target, { approved = false } = {}) {
  const t = tabOf(id);
  target = targetOf(target);
  const d = await call(t, PAGE.describe(target));
  if (!d.ok) return { error: `Nothing on the page matches “${target}”. Read the page again (browser_read) to see its numbered controls.` };
  if (risky(d) && !approved) return { ask: { what: `click “${d.name || target}”`, where: t.win.webContents.getURL() } };
  const r = await call(t, PAGE.click(target));
  await settle(t);
  return { clicked: r.name, page: await read(t.id) };
}
async function type(id, target, text, { enter = false, approved = false } = {}) {
  const t = tabOf(id);
  target = targetOf(target);
  const d = await call(t, PAGE.describe(target));
  if (!d.ok) return { error: `No box on the page matches “${target}”. Read the page again to see its numbered controls.` };
  if (d.type === 'password') return { error: 'Kea never types into a password box for the AI. Use browser_sign_in: Kea fills in the saved password itself.' };
  if (enter && !d.search && !approved) return { ask: { what: `type into “${d.name || target}” and press Enter (it may send the form)`, where: t.win.webContents.getURL() } };
  const r = await call(t, PAGE.type(target, String(text ?? '').slice(0, 5000), enter));
  if (!r.ok) return { error: r.refused ? 'Kea never fills in password or file boxes for the AI.' : r.options ? `No choice like that. The choices are: ${r.options.join(' | ')}` : 'That box couldn’t be filled in.' };
  if (enter) await settle(t);
  return { filled: r.name, ...(enter ? { page: await read(t.id) } : {}) };
}

// ---------- Saved sign-ins ----------
const logins = () => require('./vault.cjs').main();
function loginFor(url) {
  try {
    const host = new URL(url).hostname;
    return logins().list().find((l) => siteMatches(l.site, host)) || null;
  } catch {
    return null;
  }
}
/** Sign in with the saved user name and password for the tab's site (two-page sign-ins too). */
async function signIn(id) {
  const t = tabOf(id);
  const url = t.win.webContents.getURL();
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  })();
  const saved = logins().secretFor(host);
  if (!saved) return { needsLogin: siteOf(host) };
  let filledAny = false;
  t.filling = true;
  try {
    for (let step = 0; step < 3; step++) {
      const r = await call(t, PAGE.signIn(saved.username, saved.password)).catch(() => ({ ok: false }));
      if (!r.ok) break;
      filledAny = true;
      await new Promise((res) => setTimeout(res, 1500));
      await settle(t);
      if (r.filled.includes('password')) break;
    }
  } finally {
    t.filling = false;
  }
  const page = await read(t.id);
  if (!filledAny) return { error: 'Kea couldn’t find the sign-in boxes on this page. Open the site’s sign-in page first (its Sign in or Log in link).', page };
  // (Still a password box, a code or a check: the person takes it from here.)
  return { signedIn: !page.signIn && !page.code && !page.captcha, page };
}

/**
 * Open a new account's boxes on the sign-up page a tab shows: the email (or user name) and a password Kea makes,
 * kept in the vault at once as an account Kea opened. The page's own button is left for the caller to press.
 * → { filled: [...], username } or { error }. The password goes to the page and the vault, and nowhere else.
 */
async function signUp(id, email) {
  const t = tabOf(id);
  const host = (() => {
    try {
      return new URL(t.win.webContents.getURL()).hostname;
    } catch {
      return '';
    }
  })();
  const user = String(email || '').trim();
  if (!user) return { error: 'There’s no email to open the account with.' };
  if (!logins().available()) return { error: 'Windows can’t protect saved passwords on this PC right now, so Kea won’t make an account it couldn’t sign in to again.' };
  const password = logins().generate();
  t.filling = true;
  let r;
  try {
    r = await call(t, PAGE.signUp(user, password)).catch(() => ({ ok: false }));
  } finally {
    // (The page's button is pressed next, by Kea: what goes off with it is Kea's own filling too.)
    setTimeout(() => (t.filling = false), 8000);
  }
  if (!r.ok) return { error: 'Kea couldn’t find a password box on this page. Open the site’s sign-up page first (its Sign up or Create account link).' };
  const saved = logins().save(siteOf(host), r.user || user, password, { made: true });
  return { filled: r.filled, username: saved.username, site: saved.site };
}

// ---------- Kea's line in a window, and handing over ----------
const testing = () => {
  try {
    return !require('electron').app.isPackaged && allowLocal();
  } catch {
    return false;
  }
};
function sendStrip(t) {
  try {
    if (!t.win.isDestroyed()) t.win.webContents.send('keaBrowser:strip', t.strip ? { ...t.strip, ...(testing() ? { trust: 'test' } : {}) } : null);
  } catch {}
}
/** Kea's line at the bottom of a tab: { text } (what Kea is doing), or { need, choice? } (what the person does). null: none. */
function setStrip(id, strip) {
  const t = tabOf(id);
  t.strip = strip && (strip.text || strip.need) ? { text: String(strip.text || '').slice(0, 160), need: String(strip.need || '').slice(0, 160), ...(strip.choice ? { choice: { id: String(strip.choice.id), label: String(strip.choice.label).slice(0, 60) } } : {}) } : null;
  sendStrip(t);
  const words = t.strip ? (t.strip.need ? `Kea needs you: ${t.strip.need}` : t.strip.text) : '';
  if (!t.win.isDestroyed()) t.win.setTitle(words ? `Kea: ${words}`.replace(/^Kea: Kea needs you/, 'Kea needs you') : 'Kea browser');
}
/**
 * Hand a tab to the person for one thing, and wait until it is done.
 *   what    'signin' | 'code' | 'captcha' | 'consent' | a control's number or name | 'page' (anything on this page)
 *   need    the words for Kea's line ("type the code from your email")
 *   choice  { id, label }: one button on Kea's line (e.g. "Make me an account")
 *   back    the line to go back to after ({ text })
 * → { page, done, choice?, closed? }: `choice` when the button was pressed, `closed` when the person shut the window.
 */
async function handOver(id, { what = 'page', need = '', choice = null, back = null, maxMs = 10 * 60_000, isStopped, keepOpen = false } = {}) {
  const t = tabOf(id);
  const wasShown = t.win.isVisible();
  t.personDone = false;
  t.answered = '';
  const startUrl = t.win.webContents.getURL();
  const mark = async () => (await call(t, PAGE.highlight(what === 'page' ? '' : what)).catch(() => ({ found: false }))).found;
  let outlined = await mark();
  setStrip(id, { need: need || 'this page needs you', ...(choice ? { choice } : {}) });
  t.win.show();
  t.win.focus();
  const t0 = Date.now();
  let out = { done: false };
  let loops = 0;
  while (Date.now() - t0 < maxMs && !t.win.isDestroyed()) {
    if (t.personDone) {
      out = { done: false, closed: true };
      break;
    }
    if (t.answered) {
      out = { done: true, choice: t.answered };
      break;
    }
    if (isStopped && isStopped()) break;
    await new Promise((res) => setTimeout(res, 700));
    loops++;
    const r = await call(t, PAGE.read(0)).catch(() => null);
    if (!r) continue;
    const moved = r.url !== startUrl;
    const still = what === 'signin' ? r.signIn : what === 'code' ? r.code : what === 'captcha' ? r.captcha : !moved && (outlined ? await call(t, PAGE.outlined()).catch(() => true) : true);
    if (!still && loops > 1) {
      out = { done: true };
      break;
    }
    // (A new page that still needs the same thing: outline it again there.)
    if (moved && still && !(await call(t, PAGE.outlined()).catch(() => true))) outlined = await mark();
  }
  if (!t.win.isDestroyed()) {
    await call(t, PAGE.highlight('')).catch(() => {});
    setStrip(id, back);
    if (!wasShown && !keepOpen) t.win.hide();
    await settle(t);
  }
  t.answered = '';
  return { ...out, page: t.win.isDestroyed() ? null : await read(t.id).catch(() => null) };
}

/** Bring a tab up for the person, with why in its title. */
function show(id, why = '') {
  const t = tabOf(id);
  t.personDone = false;
  t.win.setTitle(why ? `Kea needs you: ${String(why).slice(0, 120)}` : 'Kea browser');
  t.win.show();
  t.win.focus();
  return { shown: t.id };
}
/** Wait until the person is through: the sign-in, code or check is gone, or they closed the tab. Then hide it. */
async function waitForPerson(id, { maxMs = 10 * 60_000, isStopped } = {}) {
  const t = tabOf(id);
  const t0 = Date.now();
  let first = true;
  while (Date.now() - t0 < maxMs && !t.win.isDestroyed()) {
    if (t.personDone) break;
    await new Promise((res) => setTimeout(res, 2000));
    if (isStopped && isStopped()) break;
    const r = await call(t, PAGE.read(0)).catch(() => null);
    if (r && !r.signIn && !r.code && !r.captcha && !first) break;
    first = false;
  }
  if (!t.win.isDestroyed()) t.win.hide();
  return read(t.id);
}
function list() {
  return [...tabs.values()].filter((t) => !t.win.isDestroyed()).map((t) => ({ tab: t.id, url: t.win.webContents.getURL(), title: t.win.webContents.getTitle(), showing: t.win.isVisible() }));
}
function close(id) {
  const t = tabs.get(Number(id));
  if (!t) return false;
  tabs.delete(t.id);
  t.closing = true;
  try {
    if (!t.win.isDestroyed()) t.win.destroy();
  } catch {}
  return true;
}
/** Sign out of every site in the Kea browser (Settings): its cookies and storage go. */
async function signOutAll() {
  for (const id of [...tabs.keys()]) close(id);
  await session().clearStorageData();
  return true;
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const waits = new Map();
  handleApp(ipcMain, 'keaBrowser:op', async (_e, op, a = {}) => {
    try {
      a = a || {};
      switch (op) {
        case 'open':
          return { ok: true, value: await open(a.url, a.tab) };
        case 'read':
          return { ok: true, value: await read(a.tab, a.offset) };
        case 'click':
          return { ok: true, value: await click(a.tab, a.target, { approved: a.approved === true }) };
        case 'type':
          return { ok: true, value: await type(a.tab, a.target, a.text, { enter: !!a.enter, approved: a.approved === true }) };
        case 'signIn':
          return { ok: true, value: await signIn(a.tab) };
        case 'show':
          return { ok: true, value: show(a.tab, a.why) };
        case 'wait': {
          const key = String(a.waitId || '');
          const stop = { stopped: false };
          if (key) waits.set(key, stop);
          try {
            return { ok: true, value: await waitForPerson(a.tab, { isStopped: () => stop.stopped }) };
          } finally {
            waits.delete(key);
          }
        }
        case 'stopWait':
          if (waits.get(String(a.waitId))) waits.get(String(a.waitId)).stopped = true;
          return { ok: true, value: true };
        case 'tabs':
          return { ok: true, value: list() };
        case 'close':
          return { ok: true, value: close(a.tab) };
        case 'logins':
          return { ok: true, value: logins().list() };
        // (A site with no saved sign-in: the window comes up at its sign-in boxes; what the person types is kept.)
        case 'handOver': {
          const key = String(a.waitId || '');
          const stop = { stopped: false };
          if (key) waits.set(key, stop);
          try {
            const r = await handOver(a.tab, { what: ['signin', 'code', 'captcha'].includes(a.what) ? a.what : 'page', need: String(a.need || ''), isStopped: () => stop.stopped });
            return { ok: true, value: r.page || (await read(a.tab)) };
          } finally {
            waits.delete(key);
          }
        }
        case 'removeLogin':
          return { ok: true, value: logins().remove(a.site, a.username) };
        case 'signOutAll':
          return { ok: true, value: await signOutAll() };
        default:
          throw new Error(`Unknown Kea browser operation “${op}”.`);
      }
    } catch (e) {
      return { ok: false, error: String(e?.message || e).replace(/^Error: /, '') };
    }
  });
}

/** Outline one thing in a tab ('code', 'captcha', 'signin', 'consent', a control; '' takes it away). → whether it was found. */
const outline = (id, what) => call(tabOf(id), PAGE.highlight(what)).then((r) => !!(r && r.found), () => false);
/** A tab's window (the connect flow's own checks and screenshots; null when it is gone). */
const windowOf = (id) => {
  const t = tabs.get(Number(id));
  return t && !t.win.isDestroyed() ? t.win : null;
};
/** Whether the person shut a tab's window (it hides; the tab stays until it is closed). */
const shutByPerson = (id) => !!(tabs.get(Number(id)) || {}).personDone;

module.exports = { register, PAGE, risky, siteOf, siteMatches, MAX_TABS, PART, open, read, click, type, signIn, signUp, show, handOver, setStrip, close, list, loginFor, windowOf, shutByPerson, onKept, logins, allowBack, outline };
