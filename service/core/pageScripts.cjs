// The scripts Kea runs inside a page of its browser window. Each is a string of JavaScript that runs in the page and
// hands back plain data (Runtime.evaluate, by value). They use the page's own DOM, so they work on any site.
// - `read` numbers the page's controls; `find` takes a number from the last read, or a name.
// - `signIn` types a saved sign-in: the values go into the page and never come back.
// - No script here reads a password box's value.
'use strict';

const TEXT_MAX = 12000;
const CONTROLS_MAX = 120;
const LINKS_MAX = 150;
const THIN_TEXT = 400;
const FULL_MAX = 2_000_000;

const VIS = `const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };`;
const NAME = `const name = (e) => (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || (e.type !== 'password' ? e.value : '') || e.title || e.placeholder || e.name || e.id || '').replace(/\\s+/g, ' ').trim().slice(0, 80);`;
// (`.monaco-editor[role=code]`: a code editor on a page, Monaco, which the Apps Script editor is built on. It is one
// control, whatever it takes typing with inside.)
const CONTROLS = `[...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],summary,[contenteditable=true],.monaco-editor[role=code]')].filter(vis).filter((e) => e.matches('.monaco-editor[role=code]') || !e.closest('.monaco-editor'))`;
// A “prove you’re human” check, and whether it is what the page is (`wall`: the content is behind it) or a box on a
// page that reads normally (a sign-up form's). A check that isn't showing stops nothing and is not one: the badge a
// site keeps in a corner, a frame with no size, a check that only runs when a form is sent. (2026-12-28: an ordinary
// forum page was called a check for the hidden frame it carries.) Needs `vis` and the page's `text`.
const CHECK = `
    const checkFrame = (x) => /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha|captcha-delivery\\.com|px-captcha/.test(x.src || '') && !/[?&]size=invisible/.test(x.src || '');
    const shows = (e) => { if (!vis(e) || e.closest('.grecaptcha-badge')) return false; const r = e.getBoundingClientRect(); return r.width >= 100 && r.height >= 40; };
    const checkBox = [...document.querySelectorAll('iframe')].some((x) => checkFrame(x) && shows(x)) || [...document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, #px-captcha')].some((e) => !/^(BUTTON|INPUT)$/.test(e.tagName) && e.getAttribute('data-size') !== 'invisible' && shows(e));
    const wall = /just a moment|attention required|verify you are human|are you a robot/.test((document.title || '').toLowerCase()) || !!document.querySelector('#challenge-form') || (checkBox && text.trim().length < 600);
    const captcha = wall || checkBox;`;
const PAGE = {
  /** The page as the AI sees it: its text and its numbered controls (the numbers click and type), and what stops it. */
  read: (offset = 0) => `(() => {
    ${VIS} ${NAME}
    const els = ${CONTROLS}.slice(0, ${CONTROLS_MAX});
    window.__keaEls = els;
    const controls = els.map((e, i) => {
      const tag = e.tagName.toLowerCase();
      const kind = e.matches('.monaco-editor[role=code]') ? 'code editor' : tag === 'input' ? 'input:' + (e.type || 'text') : tag === 'a' ? 'link' : tag === 'select' ? 'choice' : tag === 'textarea' ? 'textbox' : e.isContentEditable ? 'textbox' : 'button';
      const extra = tag === 'select' ? ' [' + [...e.options].slice(0, 12).map((o) => o.text.trim()).join(' | ') + ']' : (e.type === 'checkbox' || e.type === 'radio') ? (e.checked ? ' [checked]' : ' [not checked]') : (tag === 'input' || tag === 'textarea') && e.type !== 'password' && e.value ? ' = "' + String(e.value).slice(0, 60) + '"' : '';
      if (kind === 'code editor') { const box = e.querySelector('[aria-label]'); return { n: i + 1, kind, name: 'Code editor' + (box ? ': ' + box.getAttribute('aria-label').slice(0, 60) : '') + ' (type the whole file into it)' }; }
      return { n: i + 1, kind, name: name(e) + extra };
    }).filter((c) => c.name || c.kind.startsWith('input'));
    const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n');
    const userBox = [...document.querySelectorAll('input[autocomplete=username], input[type=email], input[name=identifier], input[name*=login i]')].some(vis);
    const pw = [...document.querySelectorAll('input[type=password]')].some(vis) || (userBox && /sign.?in|log.?in|login/i.test((document.title || '') + ' ' + [...document.querySelectorAll('h1,h2,button')].map((e) => e.innerText).join(' ')));
    const code = [...document.querySelectorAll('input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i], input[name*=code i][inputmode=numeric]')].some(vis);
    ${CHECK}
    return { start: ${Number(offset) || 0}, url: location.href, title: document.title, text: text.slice(${Number(offset) || 0}, ${Number(offset) || 0} + ${TEXT_MAX}), more: Math.max(0, text.length - ${Number(offset) || 0} - ${TEXT_MAX}), total: text.length, kind: document.contentType || '', drawing: text.trim().length < ${THIN_TEXT} && document.getElementsByTagName('*').length > 150, controls, signIn: pw, code, captcha, wall };
  })()`,
  /** All of the page's text, as a read gives it (what a scroll or a click added is found by comparing two of these). */
  text: () => `(() => (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, ${FULL_MAX}))()`,
  /**
   * The page's links with their addresses: every link that is showing, open shadow roots included, one line per
   * address (the longest name it has on the page). `match`: only links whose name or address has these words in it.
   * → { url, title, links: [{ name, href }], total }.
   */
  links: (match = '') => `(() => {
    ${VIS}
    const want = ${JSON.stringify(String(match || '').toLowerCase().trim())};
    const all = [];
    const walk = (root, depth) => {
      for (const a of root.querySelectorAll('a[href]')) all.push(a);
      if (depth < 4) for (const e of root.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot, depth + 1);
    };
    walk(document, 0);
    const by = new Map();
    for (const a of all) {
      const href = String(a.href || '');
      if (!/^https?:/i.test(href) || !vis(a)) continue;
      const img = a.querySelector('img[alt]');
      const name = (a.innerText || a.getAttribute('aria-label') || a.title || (img && img.alt) || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
      if (want && !href.toLowerCase().includes(want) && !name.toLowerCase().includes(want)) continue;
      const had = by.get(href);
      if (!had) by.set(href, { name, href });
      else if (name.length > had.name.length) had.name = name;
    }
    const links = [...by.values()];
    return { url: location.href, title: document.title, links: links.slice(0, ${LINKS_MAX}), total: links.length };
  })()`,
  /**
   * Scroll to the end of what the page has loaded, so a page that loads more as it is scrolled loads more: the page
   * itself, or the part of it that scrolls (a feed in a box of its own). → { ok, moved, height }.
   */
  scrollDown: () => `(() => {
    ${VIS}
    const page = document.scrollingElement || document.documentElement;
    const room = (e) => e.scrollHeight - e.clientHeight;
    let box = page;
    if (room(page) < 40) {
      const boxes = [...document.querySelectorAll('main, section, div, ul, [role=feed], [role=main]')].filter((e) => room(e) > 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && vis(e));
      boxes.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
      if (boxes[0]) box = boxes[0];
    }
    const from = box.scrollTop;
    box.scrollTo(0, box.scrollHeight);
    // (A page that waits for the wheel or a scroll event before it loads more hears one.)
    (box === page ? window : box).dispatchEvent(new Event('scroll', { bubbles: true }));
    return { ok: true, moved: box.scrollTop - from > 2, height: box.scrollHeight };
  })()`,
  /** The page's own text file, for a page that is one (a feed, an XML file): what the site sent, not the viewer's drawing of it. */
  source: () => `fetch(location.href, { credentials: 'include' }).then((r) => r.text()).then((s) => s.slice(0, 3000000))`,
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
  /** What a control is, before acting on it (`acts()` reads it: a click that pays, or deletes something big). */
  describe: (target) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    const form = el.form || el.closest('form');
    const search = el.type === 'search' || !!(form && form.getAttribute('role') === 'search') || /search|query|^q$/i.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' '));
    // (The button Enter in this box would press: the form's own.)
    const sends = form ? form.querySelector('button[type=submit], input[type=submit], button:not([type])') : null;
    // (Whether its form is the one the card goes into: card boxes of its own, or a frame, where a payment provider keeps them.)
    const cardForm = !!(form && form.querySelector('input[autocomplete^=cc-], input[name*=card i], input[id*=card i], iframe'));
    return { ok: true, cardForm, editor: !!el.closest('.monaco-editor'), role: el.getAttribute('role') || '', sends: sends ? name(sends) : '', name: name(el), tag: el.tagName.toLowerCase(), href: el.tagName === 'A' && /^https?:/i.test(el.href || '') && !el.closest('form') ? el.href : '', type: el.type || '', search, inForm: !!form, get: !!(form && String(form.getAttribute('method') || 'get').toLowerCase() === 'get'), submits: !!(form && (el.type === 'submit' || (el.tagName === 'BUTTON' && (!el.type || el.type === 'submit')))) };
  })()`,
  /**
   * Click a control. `press`: with the mouse going down and up on it first, as a person's click does. Google's
   * editors open their menus on those, not on the click alone (checked on a Google Sheet, 2026-12-29); used in Kea's
   * Chrome window, where Google's pages are.
   */
  click: (target, press = false) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' });
    if (el.tagName === 'SELECT') { el.focus(); return { ok: true, name: name(el), note: 'select' }; }
    if (${press ? 'true' : 'false'}) {
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 };
      for (const k of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new (k.startsWith('pointer') ? PointerEvent : MouseEvent)(k, o));
    }
    // (A box that takes typing gets the keyboard, as it does when a person clicks it.)
    if (el.matches('input, textarea, select, [contenteditable=true], [tabindex]')) el.focus();
    el.click();
    return { ok: true, name: name(el) };
  })()`,
  /**
   * Type into a box (never a password or file box); for a choice list, pick the option with that text. A code
   * editor's box (Monaco, which the Apps Script editor is built on) takes the text as the whole file: through the
   * editor's own edit when the page offers it, so Ctrl+Z takes it back, else as typing over everything selected.
   */
  type: (target, value, enter) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    if (el.type === 'password' || el.type === 'file') return { ok: false, refused: true };
    el.scrollIntoView({ block: 'center' }); el.focus();
    const v = ${JSON.stringify(String(value))};
    const mon = el.closest('.monaco-editor');
    if (mon) {
      let done = false;
      try {
        const eds = window.monaco && monaco.editor && monaco.editor.getEditors ? monaco.editor.getEditors() : [];
        const ed = eds.find((e) => { const n = e.getDomNode && e.getDomNode(); return !!n && (n === mon || n.contains(mon) || mon.contains(n)); });
        if (ed && ed.getModel()) { ed.pushUndoStop(); ed.executeEdits('kea', [{ range: ed.getModel().getFullModelRange(), text: v }]); ed.pushUndoStop(); done = true; }
      } catch {}
      if (!done) { const box = mon.querySelector('.native-edit-context, textarea'); if (box) box.focus(); document.execCommand('selectAll', false); done = document.execCommand('insertText', false, v); }
      return done ? { ok: true, name: 'the code editor', editor: true } : { ok: false };
    }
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
    else if (what === 'captcha') el = first('#challenge-form, .g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*=recaptcha], iframe[src*=hcaptcha], iframe[src*=turnstile], iframe[src*=arkoselabs], iframe[src*=captcha-delivery], [data-captcha], [class*=captcha i], [id*=captcha i]');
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

const VIS_SRC = VIS;
const NAME_SRC = NAME;
// What a control is, for approvals.cjs: its name, what kind of thing it is, the form and dialog it sits in, and
// what the page around it says about paying. `pick` is JavaScript that leaves the control in `el`.
const DESCRIBE = (pick) => `(() => { ${pick}
    if (!el) return { ok: false };
    const form = el.form || el.closest('form');
    const sig = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-placeholder'), el.getAttribute('aria-placeholder')].join(' ');
    const search = el.type === 'search' || !!(form && form.getAttribute('role') === 'search') || !!el.closest('[role=search]') || /search|query|^q$/i.test(sig);
    const sends = form ? form.querySelector('button[type=submit], input[type=submit], button:not([type])') : null;
    const box = el.closest('[role=dialog], [role=alertdialog], dialog');
    const text = (document.body ? document.body.innerText : '').slice(0, 30000);
    const cards = [...document.querySelectorAll('input[autocomplete^=cc-], input[name*=card i], input[id*=card i], iframe[src*="js.stripe.com"], iframe[src*="braintreegateway"], iframe[src*="adyen"]')].some(vis);
    const tag = el.tagName.toLowerCase();
    const takesText = tag === 'textarea' || el.isContentEditable || (tag === 'input' && !/^(submit|button|image|checkbox|radio|file|range|color)$/.test(el.type || 'text'));
    return {
      ok: true, name: name(el), tag, type: el.type || '', role: el.getAttribute('role') || '',
      href: tag === 'a' && /^https?:/i.test(el.href || '') && !el.closest('form') ? el.href : '',
      search, inForm: !!form, get: !!(form && String(form.getAttribute('method') || 'get').toLowerCase() === 'get'),
      submits: !!(form && (el.type === 'submit' || (tag === 'button' && (!el.type || el.type === 'submit')))),
      sends: sends ? name(sends) : '', takesText, sig: sig.slice(0, 200), password: el.type === 'password',
      dialog: box ? (box.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 500) : '',
      editor: !!el.closest('.monaco-editor'), cards, text, host: location.host, url: location.href, title: document.title
    };
  })()`;
// What a send button would send, for social.cjs (a draft the person approved in a batch goes through without a
// second question): the text in the box the control is, or the box beside it, and the words around that box.
const COMPOSED = (pick) => `(() => { ${pick}
    if (!el) return { ok: false };
    const boxes = (root) => [...root.querySelectorAll('textarea, input[type=text], input:not([type]), [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=textbox]')].filter(vis);
    const val = (b) => (typeof b.value === 'string' && /^(TEXTAREA|INPUT)$/.test(b.tagName) ? b.value : b.innerText || '');
    const up1 = (e) => e.parentElement || (e.getRootNode() && e.getRootNode().host) || null;
    let box = el.matches('textarea, input[type=text], input:not([type]), [role=textbox]') || el.isContentEditable ? el : null;
    let scope = el;
    for (let up = el, i = 0; !box && up && i < 8; up = up1(up), i++) { const b = boxes(up).filter((x) => val(x).trim()); if (b.length) { box = b[b.length - 1]; scope = up; } }
    if (!box) return { ok: true, text: '', around: '', url: location.href };
    let around = box.closest('[role=dialog], dialog');
    if (!around) { around = scope; for (let i = 0; i < 4 && around.parentElement && around.parentElement !== document.body && (around.parentElement.innerText || '').length < 4000; i++) around = around.parentElement; }
    return { ok: true, text: val(box), around: (around.innerText || '').slice(0, 6000), url: location.href };
  })()`;
const PICK_FOCUS = `${VIS_SRC} ${NAME_SRC} let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; if (el === document.body || el === document.documentElement) el = null;`;
const PICK_AT = (x, y) => `${VIS_SRC} ${NAME_SRC} let el = document.elementFromPoint(${Number(x) || 0}, ${Number(y) || 0}); if (el) el = el.closest('a[href],button,input,select,textarea,[role=button],[role=link],[role=menuitem],[role=tab],summary,[contenteditable=true]') || el;`;
/** The control numbered n in the last read, or the one with that name. */
PAGE.describe = (target) => DESCRIBE(PAGE.find(target));
/** The control that has the keyboard (where Enter would go). */
PAGE.describeFocus = () => DESCRIBE(PICK_FOCUS);
/** The control at a point of the page as it is showing (a click by its place in a screenshot). */
PAGE.describeAt = (x, y) => DESCRIBE(PICK_AT(x, y));
PAGE.composed = (target) => COMPOSED(PAGE.find(target));
PAGE.composedFocus = () => COMPOSED(PICK_FOCUS);
PAGE.composedAt = (x, y) => COMPOSED(PICK_AT(x, y));
/** Where a control is in the window, for a real mouse click on it. */
PAGE.place = (target) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { ok: true, name: name(el), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), select: el.tagName === 'SELECT' };
  })()`;
/** Put the keyboard in a control (typing with real keys goes there). */
PAGE.focus = (target) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    if (el.type === 'password') return { ok: false, refused: true };
    el.scrollIntoView({ block: 'center' }); el.focus();
    return { ok: true, name: name(el) };
  })()`;
/** Pick an option of a choice list by its text. */
PAGE.select = (target, option) => `(() => { ${PAGE.find(target)}
    if (!el) return { ok: false };
    if (el.tagName !== 'SELECT') return { ok: false, notList: true, name: name(el) };
    const v = ${JSON.stringify(String(option))}.toLowerCase().trim();
    const o = [...el.options].find((o) => o.text.trim().toLowerCase() === v || o.value.toLowerCase() === v) || [...el.options].find((o) => o.text.toLowerCase().includes(v));
    if (!o) return { ok: false, options: [...el.options].map((o) => o.text.trim()).slice(0, 40) };
    el.value = o.value;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, name: name(el), picked: o.text.trim() };
  })()`;
/** What stands between Kea and the page: a sign-in form, a code box, a human check. Never what is typed in them. */
PAGE.state = () => `(() => { ${VIS_SRC}
    const text = (document.body ? document.body.innerText : '');
    const userBox = [...document.querySelectorAll('input[autocomplete=username], input[type=email], input[name=identifier], input[name*=login i], input[name*=user i]')].some(vis);
    const password = [...document.querySelectorAll('input[type=password]')].some(vis);
    const signIn = password || (userBox && /sign.?in|log.?in|login/i.test((document.title || '') + ' ' + [...document.querySelectorAll('h1,h2,button')].map((e) => e.innerText).join(' ')));
    const code = [...document.querySelectorAll('input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i], input[name*=code i][inputmode=numeric]')].some(vis);
    ${CHECK}
    const refused = /this browser or app may not be secure|couldn.t sign you in|browser (is )?not supported|unsupported browser/i.test(text.slice(0, 4000));
    return { url: location.href, title: document.title, signIn, password, code, captcha, wall, refused, ready: document.readyState };
  })()`;
/** Empty the password boxes that are showing (a sign-in the site turned down leaves nothing behind to read). */
PAGE.clearPasswords = () => `(() => { for (const el of document.querySelectorAll('input[type=password]')) { try { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); } catch {} } return true; })()`;
/** Lines of the page's text that have these words, with the line before and after each. */
PAGE.matches = (words) => `(() => {
    const want = ${JSON.stringify(String(words || '').toLowerCase().trim())};
    const lines = (document.body ? document.body.innerText : '').split('\\n').map((l) => l.trim()).filter(Boolean);
    const hits = [];
    for (let i = 0; i < lines.length && hits.length < 40; i++) if (lines[i].toLowerCase().includes(want)) hits.push(lines.slice(Math.max(0, i - 1), i + 2).join(' / ').slice(0, 400));
    return { url: location.href, title: document.title, hits, lines: lines.length };
  })()`;

module.exports = { PAGE, TEXT_MAX };
