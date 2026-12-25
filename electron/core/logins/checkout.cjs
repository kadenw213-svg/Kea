// Paying, only after the person approved that one purchase in Kea (owner, 2026-12-25; docs/contracts/stage15.md,
// section 10). An AI gets a checkout ready up to the final pay button and calls browser_checkout (browserTools.cjs;
// a connecting run: connect_checkout). From there everything is this file's own code:
//
//   1. The price is read from the page by code (price.cjs), never taken from an AI. No price Kea can read: no card.
//   2. ONE approval card in the chat: who is paid (the site's address), what for, how much, how often, and which
//      saved card (its brand and last four digits). Approve and Don't.
//   3. Only the person's own press on Approve, in Kea's own window, buys it: the main process takes the answer only
//      from Kea's page, and only when the mouse came up on that card's Approve button, or Enter was pressed with
//      that button in focus, a moment before (`createPress`; the page says where the button is). A press anywhere
//      else in the window approves nothing. An AI has no tool that approves; what a page says, what is typed in the
//      chat and what is said to Kea out loud approve nothing. Voice can bring the card up (it asks the AI, which
//      calls the tool), no more.
//   4. On Approve the price is read again. If it is not the price that was shown (the amount, how often the page
//      says it is charged, what is charged later), the purchase ends unpaid and has to be asked again. Then code
//      fills the card in (keaBrowser.checkoutFill: the AI never sees it, and the tab never reads it back), reads the
//      price once more (tax can move it once an address is in), and presses the pay button. One approval, one
//      press: an approval is used up by its first answer.
//   4b. Only over https, and only on the site that was shown: a checkout page on plain http gets no card and no
//      press, and when the approved button leads to a page on another site that asks for the card, the purchase
//      ends there unpaid (a payment provider's own checkout page is the one exception).
//   5. A run with no one at it (a pipeline's step, a background job, a playbook) can never pay. Its purchase is
//      queued: it waits in Kea under "Waiting for you" as the same card, and nothing is bought until the person
//      approves it there.
//   6. Every purchase is written down: what, how much, how often, where, which card (brand and last four), when,
//      and that the person approved it (purchases.jsonl in the profile, and a step in the run log).
//
// No standing approvals: nothing here remembers a yes for the next purchase.
// The parts up to `main` have no Electron in them: the tests use them with a stand-in browser.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const price = require('./price.cjs');
const cardRules = require('./cards.cjs');

const NOT_YET = 'The person hasn’t answered the approval card yet. Nothing is wrong and nothing was bought: make the same call again, with the same input, to keep waiting. Do nothing else in this tab meanwhile.';
const NO_BUTTON = 'Kea can’t find the pay button on this page. Get to the checkout page that shows the total and the final button that pays, read it (so its controls are numbered), then call this again with `button`.';
const NO_PRICE = 'Kea couldn’t read one total on this page, so it won’t ask the person to approve a price it isn’t sure of. Get to the page that shows the total for this one purchase beside its pay button (not a page of several prices), then call this again.';
const SAID_NO = 'The person said no to this purchase. Nothing was bought. Don’t try it another way; ask what they would like instead.';
const UNKNOWN_PART = 'This page asks for your card in a part Kea doesn’t recognise, so Kea won’t fill it in.';
const NOT_SECURE = 'This checkout page isn’t on a secure connection (its address doesn’t start with https), so Kea won’t pay there.';
const TYPED = 'The amount or the quantity on this page is typed into a box, and the page shows no total that matches it, so Kea won’t ask the person to approve a price it isn’t sure of. Get to the page that shows the total for what is typed (many sites show it after a “Continue” or “Review” step), then call this again.';
const ENDED_MS = 60 * 60_000;
/** The page shows card boxes only in a frame that is neither its own site's nor a known payment provider's. */
const strange = (look) => !!(look && look.cardElsewhere && !(look.cardBoxes || []).includes('number'));
const hostOf = (u) => {
  try {
    return new URL(String(u)).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};
const line = (s, n) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const EVERY = ['once', 'month', 'year', 'week'];

// ---------- A real press on Kea's own window ----------
// Electron's 'input-event' is input from the operating system (the mouse, a touch screen, the keyboard, or Kea's own
// checks sending one). A script in the page calling button.click() makes none, and neither does anything an AI, a
// web page or the microphone can do. Only a mouse button or a finger coming up, or Enter going down with no other
// key held, counts: the keys voice is held with (Ctrl+Space and the rest, voice/hotkey.cjs) are not among them.
// And it counts for one purchase only when it was on that purchase's Approve button: Kea's page says where the
// button is (`target`: its rectangle in the window, and whether it has the keyboard's focus), and the press must be
// a mouse button or a finger coming up inside that rectangle, or Enter while the button was in focus. A click on
// anything else in the window, or Enter typed into the chat, approves nothing.
const PRESS = new Set(['mouseUp', 'gestureTap', 'pointerUp', 'touchEnd']);
function createPress({ now = Date.now, windowMs = 2500 } = {}) {
  let last = null; // { at, x, y } (a pointer) or { at, enter: [ids whose button was in focus] }
  const targets = new Map(); // purchase id -> { x, y, w, h, focused }
  const watched = new WeakSet();
  const note = (ev) => {
    if (!ev) return;
    const held = (ev.modifiers || []).some((m) => /^(control|ctrl|alt|meta|cmd|command)$/i.test(m));
    const enter = /^(rawKeyDown|keyDown)$/.test(ev.type) && /^(Enter|Return|NumpadEnter)$/.test(String(ev.key || ev.code || ''));
    if (PRESS.has(ev.type)) last = { at: now(), x: Number(ev.x), y: Number(ev.y) };
    else if (enter && !held) last = { at: now(), enter: [...targets].filter(([, t]) => t.focused).map(([id]) => id) };
  };
  return {
    /** Count real presses on this page (Kea's own window only). */
    watch(webContents) {
      if (!webContents || watched.has(webContents)) return;
      watched.add(webContents);
      webContents.on('input-event', (_e, ev) => note(ev));
    },
    /**
     * Where a purchase's Approve button is, as Kea's page says: { x, y, w, h } in the window's own units, and
     * `focused`. null: the button is gone.
     */
    target(id, box) {
      const k = String(id || '');
      if (!k) return;
      const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      if (!box || typeof box !== 'object') targets.delete(k);
      else {
        targets.delete(k);
        targets.set(k, { x: n(box.x), y: n(box.y), w: Math.max(0, n(box.w)), h: Math.max(0, n(box.h)), focused: box.focused === true });
      }
      while (targets.size > 60) targets.delete(targets.keys().next().value);
    },
    /** Throws in plain words unless a real press on that purchase's own button just happened. One press, one answer. */
    require(what = 'Approve', id = '') {
      const p = last;
      last = null;
      const t = targets.get(String(id || ''));
      const on = !!p && !!t && now() - p.at <= windowMs && (p.enter ? p.enter.includes(String(id)) : t.w > 0 && t.h > 0 && p.x >= t.x && p.x <= t.x + t.w && p.y >= t.y && p.y <= t.y + t.h);
      if (!on) throw Object.assign(new Error(`Kea only takes “${what}” from your own click or tap on that button, in Kea’s window.`), { notUser: true });
    },
    note
  };
}

/**
 * o.browser     { checkoutLook, checkoutFill, checkoutClear, checkoutPress, alive, open } (keaBrowser.cjs)
 * o.cards()     the store's cards: { list(), secret(id) } (vault.cjs)
 * o.press       { require(what, id) }: a real press on that purchase's Approve button just now (createPress)
 * o.plain(url)  → whether a checkout page on plain http may be used (only Kea's own checks; default: never)
 * o.payHost(h)  → whether a host is a payment provider's, where the second page of a purchase may be
 * o.attended(ctx) → whether a person is at this run (false: a pipeline's step, a background job)
 * o.tell(view)  the window hears that a purchase changed
 * o.shown(a)    → Promise<boolean>: the approval card is on screen for the person (false: nowhere to show it)
 * o.record(p)   a purchase that was approved and paid, for the log
 * o.who(chat)   → words for who queued it ("the pipeline “Weekly order”")
 * o.hold(chat)  → a function to call when the wait for the person is over (the watchdog)
 * o.file        where queued purchases are kept between starts ('' or none: only in memory)
 * o.now(), o.waitMs
 */
function createCheckout(o = {}) {
  const now = o.now || (() => Date.now());
  const waitMs = o.waitMs || 4 * 60_000;
  const book = new Map(); // id -> purchase
  const waiters = new Map(); // id -> [resolve]
  const heldBy = new Map(); // chat, tab and button -> id (a wait that answered "not yet")
  const tell = (a) => {
    try {
      o.tell && o.tell(view(a));
    } catch {}
  };

  // ---------- Queued purchases, kept between starts ----------
  const QUEUE_FIELDS = ['id', 'state', 'origin', 'chat', 'host', 'vendor', 'url', 'button', 'item', 'amount', 'every', 'pageEvery', 'then', 'cardBoxes', 'unknownCard', 'from', 'createdAt'];
  /** Is a page's address one a card may be paid on: https (or a page of Kea's own checks: o.plain). */
  const secure = (url) => /^https:\/\//i.test(String(url || '')) || !!(o.plain && o.plain(String(url || '')));
  const saveQueue = () => {
    if (!o.file) return;
    try {
      const list = [...book.values()].filter((a) => a.state === 'queued').map((a) => Object.fromEntries(QUEUE_FIELDS.map((k) => [k, a[k]])));
      fs.mkdirSync(path.dirname(o.file), { recursive: true });
      fs.writeFileSync(`${o.file}.tmp`, JSON.stringify({ v: 1, waiting: list }, null, 1));
      fs.renameSync(`${o.file}.tmp`, o.file);
    } catch {}
  };
  if (o.file) {
    try {
      for (const a of JSON.parse(fs.readFileSync(o.file, 'utf8')).waiting || []) {
        if (a && a.id && a.state === 'queued' && a.amount && Number.isFinite(a.amount.cents) && a.url) book.set(a.id, { ...a, tab: null, error: '', why: '' });
      }
    } catch {}
  }

  /** A purchase as the window and an AI may see it. Never a card beyond its brand and last four digits. */
  function view(a) {
    return {
      id: a.id,
      state: a.state,
      origin: a.origin,
      chat: a.chat,
      vendor: a.vendor,
      item: a.item,
      price: a.amount.text,
      every: a.every,
      // (What is charged later, when the page says so: "$0.00 today, then $20.00 a month".)
      ...(a.then ? { then: { price: a.then.text, every: a.then.every || '' } } : {}),
      // (A card is needed when the page has boxes for one; its security code when the page has a box for that.)
      needsCard: a.cardBoxes.includes('number'),
      needsCvc: a.cardBoxes.includes('cvc'),
      ...(a.card ? { card: a.card } : {}),
      // (Card boxes only in a part of the page Kea doesn't recognise: the card says so, and can't be approved.)
      ...(a.unknownCard ? { unknownCard: true } : {}),
      ...(a.from ? { from: a.from } : {}),
      ...(a.error ? { error: a.error } : {}),
      ...(a.why ? { why: a.why } : {}),
      at: a.createdAt
    };
  }
  const sweep = () => {
    for (const [id, a] of book) if (a.endedAt && now() - a.endedAt > ENDED_MS) book.delete(id);
  };
  function end(a, state, why = '') {
    a.state = state;
    a.why = line(why, 300);
    a.error = '';
    a.endedAt = now();
    saveQueue();
    tell(a);
    for (const f of waiters.get(a.id) || []) f(a);
    waiters.delete(a.id);
    return a;
  }
  const decided = (id) => {
    const a = book.get(id);
    if (!a || !['waiting', 'queued', 'paying'].includes(a.state)) return Promise.resolve(a || null);
    return new Promise((resolve) => waiters.set(id, [...(waiters.get(id) || []), resolve]));
  };
  const priceWords = (a) => price.words(a.amount, a.every, a.then);

  /** What the AI is told about how a purchase ended (never anything of the card). */
  function wordsFor(a) {
    if (!a) return { ok: false, state: 'cancelled', text: 'That purchase isn’t waiting any more. Nothing was bought.' };
    if (a.state === 'paid') return { ok: true, state: 'paid', page: a.page || null, text: `The person approved this purchase in Kea (${a.item}, ${priceWords(a)} at ${a.vendor}) and Kea pressed “${a.button}” itself. Read the page to check it went through, and say what it says. Don’t pay again: a second purchase needs the person’s approval of its own.` };
    if (a.state === 'declined') return { ok: false, state: 'declined', text: SAID_NO };
    if (a.state === 'queued') return { ok: true, state: 'queued', text: `Not bought: Kea buys something only when the person approves that purchase themselves, and no one is at this run to ask. It now waits for them in Kea (${a.item}, ${priceWords(a)} at ${a.vendor}). Carry on with what doesn’t need it, and say plainly that the purchase is waiting for their approval.` };
    if (a.state === 'cancelled') return { ok: false, state: 'cancelled', text: `${a.why || 'The purchase ended.'} Nothing was paid.${a.moved ? ' Read the page the tab is on now. If the person still wants this, call this again there: Kea asks them again, naming that site.' : a.changed ? ' Call this again: Kea shows the person the new total to approve.' : ''}` };
    return { ok: true, state: 'waiting', text: NOT_YET };
  }

  /**
   * An AI asks for a purchase to be approved (the tool). `ctx`: { chat, scope }. `input`: { tab, button?, item,
   * every? }. `more.origin`: 'connect' for a connecting run (its own window shows the card).
   * → { ok, state: 'paid' | 'declined' | 'cancelled' | 'queued' | 'waiting' | 'no', text, page?, id? }.
   */
  async function request(ctx = {}, input = {}, more = {}) {
    sweep();
    const chat = String(ctx.chat || (ctx.scope && (ctx.scope.chat || ctx.scope.tab)) || '');
    const key = `${chat}\n${input.tab}\n${line(input.button, 120)}`;
    let a = book.get(heldBy.get(key));
    // (A wait that came back "not yet", answered since: the same call is told how it ended, once. It is never a
    // second purchase.)
    if (a && a.state === 'paying') await decided(a.id);
    if (a && a.state !== 'waiting') {
      heldBy.delete(key);
      if (!a.told) {
        a.told = true;
        return { id: a.id, ...wordsFor(a) };
      }
      a = null;
    }
    if (!a) {
      const look = await o.browser.checkoutLook(input.tab, input.button);
      if (!look.ok) return { ok: false, state: 'no', text: NO_BUTTON };
      const host = hostOf(look.url);
      if (!host) return { ok: false, state: 'no', text: 'This tab isn’t on a website.' };
      if (!secure(look.url)) return { ok: false, state: 'no', text: `${NOT_SECURE} Nothing was asked of the person.` };
      const total = price.totalOf(look);
      if (!total) return { ok: false, state: 'no', text: (look.typed || []).length && price.totalOf({ ...look, typed: [] }) ? TYPED : NO_PRICE };
      // (With a later charge on the page, "how often" is the later amount's: today's is charged today.)
      const every = total.then ? '' : total.every || (EVERY.includes(input.every) && input.every !== 'once' ? input.every : '');
      a = {
        id: `p${crypto.randomBytes(6).toString('hex')}`,
        state: 'waiting',
        origin: more.origin === 'connect' ? 'connect' : 'chat',
        chat,
        tab: look.tab,
        host,
        vendor: host,
        url: look.url,
        button: look.button,
        item: line(input.item, 100) || line(look.title, 100) || 'A purchase',
        amount: { cents: total.cents, currency: total.currency, text: total.text },
        every,
        // (How often the page itself said, for the check at Approve; and what it says is charged later.)
        pageEvery: total.every || '',
        ...(total.then ? { then: { cents: total.then.cents, currency: total.then.currency, text: total.then.text, every: total.then.every || '' } } : {}),
        cardBoxes: look.cardBoxes || [],
        unknownCard: strange(look),
        from: '',
        error: '',
        why: '',
        createdAt: now()
      };
      // (No one at this run: it can only wait for the person. The same purchase asked for again is the same wait.)
      const attended = more.origin === 'connect' || (o.attended ? o.attended(ctx) : true);
      const queue = () => {
        const twin = [...book.values()].find((x) => x.state === 'queued' && x.host === a.host && x.item === a.item && price.same(x.amount, a.amount) && x.every === a.every && JSON.stringify(x.then || null) === JSON.stringify(a.then || null));
        if (twin) twin.pageEvery = a.pageEvery;
        if (twin) {
          Object.assign(twin, { tab: a.tab, url: a.url, button: a.button, cardBoxes: a.cardBoxes, unknownCard: a.unknownCard });
          return twin;
        }
        Object.assign(a, { state: 'queued', origin: 'queue', from: line(o.who ? o.who(chat) : '', 120) });
        book.set(a.id, a);
        saveQueue();
        tell(a);
        return a;
      };
      if (!attended) {
        const q = queue();
        return { id: q.id, ...wordsFor(q) };
      }
      book.set(a.id, a);
      tell(a);
      // (A card nobody can see can't be approved: it waits where the person will find it.)
      if (a.origin === 'chat' && o.shown && !(await o.shown(a))) {
        book.delete(a.id);
        const q = queue();
        return { id: q.id, ...wordsFor(q) };
      }
      heldBy.set(key, a.id);
    }
    try {
      more.onCard && more.onCard(view(a));
    } catch {}
    const release = o.hold ? o.hold(chat) : () => {};
    let timer;
    try {
      await Promise.race([decided(a.id), new Promise((res) => (timer = setTimeout(res, more.waitMs || waitMs)))]);
    } finally {
      clearTimeout(timer);
      release();
    }
    // (Paying takes a moment after the Approve: the answer is what it came to.)
    if (a.state === 'paying') await decided(a.id);
    if (a.state !== 'waiting') {
      a.told = true;
      heldBy.delete(key);
    }
    return { id: a.id, ...wordsFor(a) };
  }

  /** The price the person was shown, as the page gave it: the amount, how often the page said, what comes later. */
  const shownPrice = (a) => ({ ...a.amount, every: a.pageEvery === undefined ? undefined : a.pageEvery, ...(a.then ? { then: a.then } : {}) });
  /** Is what the page shows now the price `was`? (A queued purchase from an older Kea has no `pageEvery`: its amount is compared.) */
  const holds = (was, total) => (was.every === undefined ? price.same(total, was) && !(total && total.then) : price.sameDeal(total, was));
  function changed(a, total) {
    a.changed = true;
    if (!total || !price.same(total, a.amount)) return end(a, 'cancelled', `The total on the page changed from ${a.amount.text} to ${total ? total.text : 'something Kea can’t read'} after it was shown to the person, so Kea didn’t pay.`);
    // (The same amount, charged differently: a year that became a week, a later charge that appeared or moved.)
    const said = (p) => `${price.words(p, p.every, p.then)}${p.then || p.every ? '' : ', with no word on how often'}`;
    return end(a, 'cancelled', `The price on the page changed from ${said(shownPrice(a))} to ${said(total)} after it was shown to the person, so Kea didn’t pay.`);
  }

  /** The approved purchase goes through: the price checked, the card filled, the button pressed. Once. */
  async function pay(a, card, cvc) {
    const b = o.browser;
    if (a.tab == null || !b.alive(a.tab)) {
      // (A queued purchase whose page is gone: the checkout is opened again, and must show the same price.)
      if (a.origin !== 'queue') return end(a, 'cancelled', 'The checkout page was closed before the purchase was approved.');
      const p = await b.open(a.url);
      a.tab = p.tab;
    }
    let look = await b.checkoutLook(a.tab, a.button);
    if (!look.ok && a.origin === 'queue') look = await b.checkoutLook(a.tab, '');
    if (!look.ok) return end(a, 'cancelled', a.origin === 'queue' ? 'That checkout isn’t there any more. Ask Kea to buy it again.' : 'The pay button is no longer on the page.');
    if (hostOf(look.url) !== a.host) return end(a, 'cancelled', `The page moved to another site (${hostOf(look.url) || 'unknown'}) after the purchase was shown.`);
    if (!secure(look.url)) return end(a, 'cancelled', NOT_SECURE);
    if (strange(look)) return end(a, 'cancelled', UNKNOWN_PART);
    // (The price at the moment of the Approve: it must be the one the person was shown.)
    let want = shownPrice(a);
    let total = price.totalOf(look);
    if (!holds(want, total)) return changed(a, total);
    for (let step = 0; step < 2; step++) {
      const wantsCard = look.cardBoxes.includes('number');
      if (wantsCard) {
        if (!card) return end(a, 'cancelled', 'The site asks for a card and none was chosen. Add a card in Kea, then ask for the purchase again.');
        if (look.cardBoxes.includes('cvc') && !cvc) return end(a, 'cancelled', 'The site asks for the card’s security code, which Kea doesn’t keep for this card. Ask for the purchase again: the approval card will have a box for it.');
        const f = await b.checkoutFill(a.tab, card, cvc);
        if (!f.filled.includes('number')) {
          await b.checkoutClear(a.tab);
          return end(a, 'cancelled', 'Kea couldn’t fill in the card on this page.');
        }
        a.card = { brand: cardRules.view(card, now()).brand, last4: cardRules.view(card, now()).last4 };
        // (Once more with the card and the address in: a site may add tax then.)
        const again = await b.checkoutLook(a.tab, look.button);
        total = again.ok ? price.totalOf(again) : null;
        if (!holds(want, total)) {
          await b.checkoutClear(a.tab);
          return changed(a, total);
        }
      }
      const pressed = await b.checkoutPress(a.tab, look.button);
      if (!pressed.ok) {
        if (wantsCard) await b.checkoutClear(a.tab);
        return end(a, 'cancelled', pressed.disabled ? 'The pay button is switched off on the page (something on the form is still missing).' : 'Kea couldn’t press the pay button.');
      }
      a.page = pressed.page || null;
      a.pressed = (a.pressed || 0) + 1;
      if (wantsCard) break;
      // (That page had no card boxes. When its button only led to the page that asks for the card, the same
      // approval goes on there, for the same price and nothing else.)
      const next = b.alive(a.tab) ? await b.checkoutLook(a.tab, '') : { ok: false };
      // (The page it led to asks for the card somewhere Kea doesn't recognise: nothing is filled in there.)
      if (next.ok && strange(next)) return end(a, 'cancelled', `${UNKNOWN_PART} Kea pressed “${look.button}” and stopped there.`);
      if (!next.ok || !next.cardBoxes.includes('number') || !next.cardEmpty) break;
      // (The page that asks for the card must be on the site the person approved, or a payment provider's own
      // checkout page, and on https. Anywhere else: it ends here, unpaid, and has to be asked again for that site.)
      const nextHost = hostOf(next.url);
      if (nextHost !== a.host && !(o.payHost && o.payHost(nextHost))) {
        a.moved = true;
        return end(a, 'cancelled', `“${look.button}” led to a page on another site (${nextHost || 'unknown'}) that asks for your card. You approved paying ${a.vendor}, not that site, so Kea stopped there.`);
      }
      if (!secure(next.url)) return end(a, 'cancelled', NOT_SECURE);
      // (The same amount there. How often, and what comes later, were on the page the person approved: a checkout
      // page often leaves them out, so only what it does say must agree.)
      const t2 = price.totalOf(next);
      const shownEvery = a.then ? a.then.every || '' : a.every || '';
      if (!price.same(t2, a.amount) || (t2.every && t2.every !== shownEvery) || (t2.then && !(a.then && price.same(t2.then, a.then) && (t2.then.every || '') === (a.then.every || '')))) return changed(a, t2);
      look = next;
      // (From here this page's own price is the one that must still be there once the card is in.)
      want = { cents: t2.cents, currency: t2.currency, text: t2.text, every: t2.every || '', ...(t2.then ? { then: t2.then } : {}) };
    }
    try {
      o.record &&
        o.record({ at: new Date(now()).toISOString(), id: a.id, vendor: a.vendor, where: String(a.url).replace(/[?#].*$/, ''), item: a.item, amount: a.amount.text, cents: a.amount.cents, currency: a.amount.currency, every: a.every || 'once', ...(a.then ? { then: price.words(a.then, a.then.every) } : {}), card: a.card ? `${a.card.brand} ending ${a.card.last4}` : 'none filled in by Kea', approvedBy: 'the person, with their own press on Approve in Kea’s window', chat: a.chat, ...(a.from ? { askedBy: a.from } : {}) });
    } catch {}
    return end(a, 'paid');
  }

  /**
   * The person's answer, from the approval card (the IPC below; nothing an AI can call). `d`: { approve: true |
   * false, card?: a saved card's id, cvc?: the security code typed for this purchase }.
   * → the purchase as the window sees it. Throws the words for the person.
   */
  async function decide(id, d = {}) {
    const a = book.get(String(id || ''));
    if (!a || !['waiting', 'queued'].includes(a.state)) throw new Error('That purchase isn’t waiting any more.');
    if (d.approve !== true) return view(end(a, 'declined'));
    if (a.unknownCard) throw new Error(UNKNOWN_PART);
    // (Only a real press on Kea's own window, just now.)
    o.press.require('Approve', a.id);
    let card = null;
    let cvc = '';
    if (d.card || a.cardBoxes.includes('number')) {
      card = d.card ? o.cards().secret(String(d.card)) : null;
      if (!card && a.cardBoxes.includes('number')) throw new Error('Choose a card to pay with, or add one.');
      if (card && cardRules.expired(card.exp, now())) throw new Error('That card has expired. Change it, or choose another.');
      cvc = card ? card.cvc || cardRules.digits(d.cvc) : '';
      if (card && a.cardBoxes.includes('cvc') && !/^\d{3,4}$/.test(cvc)) throw new Error('Type the card’s security code: the 3 or 4 digits on the card.');
    }
    // (Used up from here: a second answer finds it no longer waiting.)
    a.state = 'paying';
    a.error = '';
    tell(a);
    try {
      await pay(a, card, cvc);
    } catch (e) {
      try {
        if (a.tab != null) await o.browser.checkoutClear(a.tab);
      } catch {}
      if (a.state === 'paying') end(a, 'cancelled', a.pressed ? `Kea pressed the pay button, then something went wrong reading the page (${line(e && e.message, 120)}). Check with ${a.vendor} whether it went through before buying again.` : `Kea couldn’t finish this (${line(e && e.message, 160)}).`);
    }
    return view(a);
  }

  /** A run ended: what it was waiting on the person for is over (a queued purchase stays). */
  function release(chat) {
    const c = String(chat || '');
    if (!c) return;
    for (const a of [...book.values()]) if (a.chat === c && a.state === 'waiting') end(a, 'cancelled', 'The chat stopped before this was answered.');
  }

  return {
    request,
    decide,
    release,
    view: (id) => (book.get(String(id || '')) ? view(book.get(String(id || ''))) : null),
    /** What waits for the person: cards in a chat, and the queued ones. */
    list: () => [...book.values()].filter((a) => ['waiting', 'queued', 'paying'].includes(a.state)).map(view),
    _test: { book }
  };
}

// ---------- Kea's own ----------
let own = null;
const press = createPress();
const sightings = new Map(); // purchase id -> resolve (the window said the card is on screen)
function main() {
  if (own) return own;
  const { app } = require('electron');
  const ud = app.getPath('userData');
  own = createCheckout({
    browser: require('./keaBrowser.cjs'),
    cards: () => require('./vault.cjs').main().cards,
    press,
    // (Plain http only for Kea's own checks, in a development copy, against a page on this PC: keaBrowser.plainOk.)
    plain: (url) => require('./keaBrowser.cjs').plainOk(url),
    payHost: (host) => require('./keaBrowser.cjs').payHost(host),
    attended: (ctx) => {
      const chat = String((ctx && (ctx.chat || (ctx.scope && (ctx.scope.chat || ctx.scope.tab)))) || '');
      return !!chat && !require('./frontPage.cjs').UNATTENDED.test(chat) && !(ctx.scope && ctx.scope.outside);
    },
    tell: (v) => {
      // (A purchase that ended has no Approve button any more.)
      if (!['waiting', 'queued'].includes(v.state)) press.target(v.id, null);
      const w = deps.getWindow();
      if (w && !w.isDestroyed()) w.webContents.send('pay:changed', v);
    },
    // (The window says so once the card is in the chat it belongs to. No window, or no such chat: it is queued.)
    shown: (a) =>
      new Promise((resolve) => {
        const w = deps.getWindow();
        if (!w || w.isDestroyed()) return resolve(false);
        const t = setTimeout(() => (sightings.delete(a.id), resolve(false)), 4000);
        sightings.set(a.id, () => (clearTimeout(t), sightings.delete(a.id), resolve(true)));
      }),
    record: (p) => {
      fs.mkdirSync(ud, { recursive: true });
      fs.appendFileSync(path.join(ud, 'purchases.jsonl'), `${JSON.stringify(p)}\n`);
      try {
        require('../runlog/index.cjs').get()?.step(p.chat, { tool: 'purchase', title: 'Bought, approved by the person', source: 'core', host: 'main', effect: 'spends-money', ok: true, asked: true, summary: `${p.item}: ${p.amount}${p.every === 'once' ? '' : ` a ${p.every}`} at ${p.vendor}, ${p.card}; approved by the person in Kea’s window at ${p.at}` });
      } catch {}
    },
    who: (chat) => {
      try {
        const j = require('../tools/index.cjs').jobOf(chat);
        return j.title ? `${j.kind === 'pipeline' ? 'the pipeline' : 'the background job'} “${j.title}”` : j.kind === 'pipeline' || /^pipeline:/.test(chat) ? 'a pipeline' : 'a background job';
      } catch {
        return '';
      }
    },
    hold: (chat) => {
      try {
        return require('../engine/watchdog.cjs').main().hold(chat);
      } catch {
        return () => {};
      }
    },
    file: path.join(ud, 'purchases-waiting.json')
  });
  return own;
}
let deps = { getWindow: () => null };

/** Every purchase Kea made, newest first (what, how much, when, approved by the person). */
function history(limit = 50) {
  try {
    const { app } = require('electron');
    return fs.readFileSync(path.join(app.getPath('userData'), 'purchases.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse().slice(0, limit);
  } catch {
    return [];
  }
}

function register(o = {}) {
  deps = { ...deps, ...o };
  const { ipcMain, app } = require('electron');
  const { handleApp, fromApp } = require('../ipc/ipcGuard.cjs');
  // (Real presses are counted on Kea's own window only: not a browser tab, a class-site window or any other page.)
  const watch = () => {
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) press.watch(w.webContents);
  };
  app.on('browser-window-created', () => setTimeout(watch, 0));
  app.on('web-contents-created', () => setTimeout(watch, 0));
  watch();
  const wrap = (fn) => async (e, ...a) => {
    try {
      // (And only from Kea's own window: handleApp has checked it is Kea's page; this, that it is that window.)
      const w = deps.getWindow();
      if (!fromApp(e) || !w || w.isDestroyed() || e.sender !== w.webContents) throw new Error('Not allowed from this page.');
      return { ok: true, value: await fn(...a) };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err).replace(/^Error: /, ''), ...(err && err.notUser ? { notUser: true } : {}) };
    }
  };
  handleApp(ipcMain, 'pay:list', wrap(() => main().list()));
  handleApp(ipcMain, 'pay:get', wrap((id) => main().view(id)));
  handleApp(ipcMain, 'pay:decide', wrap((id, d) => main().decide(String(id || ''), d && typeof d === 'object' ? { approve: d.approve === true, card: d.card ? String(d.card) : '', cvc: d.cvc ? String(d.cvc).slice(0, 8) : '' } : {})));
  // (The card is on screen; and, from the card itself, where its Approve button is: the page's own units, scaled
  // by Kea's zoom to the window's, which is what a real press is measured in.)
  handleApp(
    ipcMain,
    'pay:shown',
    wrap((id, box) => {
      if (box && typeof box === 'object') {
        const w = deps.getWindow();
        const z = (w && !w.isDestroyed() && w.webContents.getZoomFactor()) || 1;
        const n = (v) => (Number.isFinite(Number(v)) ? Number(v) * z : 0);
        press.target(String(id || ''), { x: n(box.x), y: n(box.y), w: n(box.w), h: n(box.h), focused: box.focused === true });
      }
      sightings.get(String(id || ''))?.();
      return true;
    })
  );
  handleApp(ipcMain, 'pay:history', wrap(() => history()));
}

module.exports = {
  createCheckout,
  createPress,
  main,
  register,
  history,
  release: (chat) => own && own.release(chat),
  NOT_YET,
  NO_PRICE,
  NO_BUTTON,
  SAID_NO,
  UNKNOWN_PART,
  NOT_SECURE,
  TYPED,
  // (Tests with no Kea page: the card counts as on screen, and its Approve button is where the test says. Neither
  // approves anything: that still takes a real press, on that button.)
  _test: { sighted: (id) => sightings.get(String(id))?.(), target: (id, box) => press.target(id, box) }
};
