// Kea's AI can work in the other windows Kea opens (the school library, the class site): read the page the person is
// looking at and answer from it, click a button and fill in a box. Reading, typing and ordinary clicks just happen.
// These are the person's own windows, with their own work in them (a quiz, a hand-in, a message half written), so a
// click that hands something in, sends or deletes there is still the person's to say yes to, in the chat
// (core/tools/gate.cjs), unlike the Kea browser's own tabs, where Kea acts on what was asked. Kea never pays.
// The tools (window_read, window_click, window_type) are registry records: core/tools/builtin/window.cjs.

// (Kea 0.137: a call into the page never hangs. It runs in the page's main frame, so it doesn't wait for a slow image or
// request to finish loading, and has a time limit; a page that doesn't answer gets a plain message. The student's own
// window is never reloaded for them: it may hold work they haven't saved.)
const CALL_MS = 8000;
class PageTimeout extends Error {
  constructor() {
    super('The page didn’t answer in time.');
  }
}
function inPage(win, js, gesture = false) {
  let t;
  const frame = win.webContents.mainFrame;
  const run = frame && typeof frame.executeJavaScript === 'function' ? frame.executeJavaScript(js, gesture) : win.webContents.executeJavaScript(js, gesture);
  return Promise.race([run, new Promise((_, j) => (t = setTimeout(() => j(new PageTimeout()), CALL_MS)))]).finally(() => clearTimeout(t));
}
const FROZEN = 'The page isn’t answering (it may be frozen, or busy with a script). Ask the student to reload it (F5) or wait a moment, then try again.';

/** Windows the sidebar may work in: [{ win, label }], the last one the student used last. */
const tracked = [];
function track(win, label) {
  if (!win || win.isDestroyed() || tracked.some((t) => t.win === win)) return;
  tracked.push({ win, label });
  const bump = () => {
    const i = tracked.findIndex((t) => t.win === win);
    if (i >= 0) tracked.push(...tracked.splice(i, 1));
  };
  win.on('focus', bump);
  win.on('closed', () => {
    const i = tracked.findIndex((t) => t.win === win);
    if (i >= 0) tracked.splice(i, 1);
  });
}
/** The window to work in: the one used last that is still open and showing. */
function target() {
  for (let i = tracked.length - 1; i >= 0; i--) if (!tracked[i].win.isDestroyed() && tracked[i].win.isVisible()) return tracked[i];
  return null;
}

const NONE = 'No Kea window is open to work in. Ask the student to open the school library (the Library button on the assignment bar) or a class-site page first.';

// Runs in the page. Matching is by what a person sees: visible text, aria-label, title, placeholder or name.
const PAGE = {
  read: `(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.title || e.placeholder || e.name || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    const controls = [...document.querySelectorAll('a[href],button,input,select,textarea,[role=button]')].filter(vis).slice(0, 150)
      .map((e) => ({ kind: e.tagName.toLowerCase() + (e.type && e.tagName === 'INPUT' ? ':' + e.type : ''), name: name(e) })).filter((c) => c.name);
    return { title: document.title, url: location.href, text: (document.body.innerText || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 40000), controls };
  })()`,
  find: (text) => `(() => {
    const want = ${JSON.stringify(String(text).toLowerCase())};
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.title || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const all = [...document.querySelectorAll('a[href],button,input[type=button],input[type=submit],[role=button],summary')].filter(vis);
    const el = all.find((e) => name(e) === want) || all.find((e) => name(e).includes(want));
    if (!el) return { ok: false };
    const tag = el.tagName.toLowerCase();
    return { ok: true, name: name(el), submits: !!el.form && (el.type === 'submit' || (tag === 'button' && !el.getAttribute('type'))) };
  })()`,
  click: (text) => `(() => {
    const want = ${JSON.stringify(String(text).toLowerCase())};
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.title || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const all = [...document.querySelectorAll('a[href],button,input[type=button],input[type=submit],[role=button],summary')].filter(vis);
    const el = all.find((e) => name(e) === want) || all.find((e) => name(e).includes(want));
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' }); el.click();
    return { ok: true, name: name(el) };
  })()`,
  type: (label, value) => `(() => {
    const want = ${JSON.stringify(String(label).toLowerCase())};
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const labels = (e) => [e.getAttribute('aria-label'), e.placeholder, e.name, e.id, e.title, (e.labels && e.labels[0] && e.labels[0].innerText)].filter(Boolean).map((s) => s.replace(/\\s+/g, ' ').trim().toLowerCase());
    const all = [...document.querySelectorAll('input:not([type=hidden]):not([type=password]):not([type=file]),textarea')].filter(vis);
    const el = all.find((e) => labels(e).includes(want)) || all.find((e) => labels(e).some((l) => l.includes(want)));
    if (!el) return { ok: false };
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, name: labels(el)[0] || 'a box' };
  })()`
};

/** The page in the window the person used last: { label, title, url, text, controls } or { error }. */
async function read() {
  const t = target();
  if (!t) return { error: NONE };
  try {
    const page = await inPage(t.win, PAGE.read, true);
    return { label: t.label, ...page };
  } catch (e) {
    return { error: e instanceof PageTimeout ? FROZEN : 'Kea couldn’t read that page. Ask the student to wait for it to finish loading.' };
  }
}

// A click in the person's own window that hands in, sends or deletes: asked first.
const HANDS_IN = /\b(send|post|publish|share|reply|submit|hand in|turn in|finish (attempt|quiz|test)|confirm|delete|remove|withdraw|drop|enrol+|register|apply|book|reserve|accept|agree)\b/i;
/**
 * Click a button or link by its visible name. `approve({ what, where })`: asked first for a click that hands in,
 * sends, deletes or submits a form; resolves false for no. A click that pays is refused.
 */
async function click(text, approve) {
  const t = target();
  if (!t) return { error: NONE };
  const what = String(text || '').trim().slice(0, 80);
  if (!what) return { error: 'Say what to click.' };
  const found = await inPage(t.win, PAGE.find(what), true).catch((e) => ({ ok: false, frozen: e instanceof PageTimeout }));
  if (found.frozen) return { error: FROZEN };
  if (!found.ok) return { error: `Nothing on the page is called “${what}”. Read the page again to see its buttons and links.` };
  const kb = require('./keaBrowser.cjs');
  if (kb.acts(found) === 'pay') return { error: kb.NEVER_PAYS };
  if (found.submits || HANDS_IN.test(String(found.name || '')) || kb.acts(found) === 'big-delete') {
    const yes = approve ? await approve({ what: `click “${found.name || what}”`, where: t.win.webContents.getURL() }) : false;
    if (!yes) return { error: 'The person said no. Don’t try that again; ask what they would like instead.' };
  }
  const r = await inPage(t.win, PAGE.click(what), true).catch((e) => ({ ok: false, frozen: e instanceof PageTimeout }));
  if (r.frozen) return { error: FROZEN };
  return r.ok ? { ok: true, clicked: r.name } : { error: `Nothing on the page is called “${what}”. Read the page again to see its buttons and links.` };
}

/** Fill in a text box by its label or placeholder. It never presses Enter or submits. */
async function type(label, value) {
  const t = target();
  if (!t) return { error: NONE };
  const where = String(label || '').trim().slice(0, 80);
  const text = String(value ?? '').slice(0, 2000);
  if (!where) return { error: 'Say which box to fill in.' };
  const r = await inPage(t.win, PAGE.type(where, text), true).catch((e) => ({ ok: false, frozen: e instanceof PageTimeout }));
  if (r.frozen) return { error: FROZEN };
  return r.ok ? { ok: true, filledIn: r.name } : { error: `No box on the page is called “${where}”. Read the page again to see its boxes. (Password and file boxes are never filled in.)` };
}

module.exports = { track, target, read, click, type, _test: { PAGE, inPage, PageTimeout } };
