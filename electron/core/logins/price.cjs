// The price of a purchase, read from the checkout page by code (docs/contracts/stage15.md, section 10). What the
// person approves is this amount, never one an AI named: the page's text goes in, and one amount comes out or none.
// Kea reads it when the approval card is made, again at the moment the person approves, and again after the card is
// filled in; a price that differs from the one they were shown ends the purchase unpaid (checkout.cjs).
//
// Which amount on the page is the price, in this order:
//   1. the amount in the pay button's own name ("Pay $20.00");
//   2. the amount on a line that says what is paid now ("Due today", "Total due today", "Pay today"), then on a line
//      that says the total ("Total", "Order total", "Amount due"); a subtotal is never the price. The amount is on
//      the label's own line, or on the next line when both are above the pay button. The pay button's own words
//      ("Pay now") are never a label, and nothing below the button lends a label its amount. Two such lines that
//      name different amounts, or one that names two, are no price;
//   3. the one amount beside the pay button (a plan's own box on a prices page: "Pro, $20 a month, [Subscribe]");
//   4. the page's only amount.
// Otherwise there is no price, and Kea doesn't ask the person to approve one it couldn't read.
//
// Two more things can make the amount on the page not the amount that is charged, and each is read too:
//   - what is charged later ("Due today $0.00, then $20.00 a month after your trial"): the later amount is part of
//     the price (`then`), and the person is shown both. Later amounts Kea can't tell apart are no price;
//   - an amount or a quantity typed into a box of the pay button's own form (`typed`): the page's text doesn't show
//     what is in a box, so the price must be the typed amount itself, or a total the page works out and labels.
// Pure: no Electron, no page.
'use strict';

const SYMBOLS = { $: 'USD', 'US$': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'A$': 'AUD', 'AU$': 'AUD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const CODES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'MXN', 'BRL', 'INR'];
const NUM = '\\d{1,3}(?:[,.\\s\\u00a0]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';
const MONEY = new RegExp(`(US\\$|CA\\$|C\\$|AU\\$|A\\$|[$€£¥])\\s?(${NUM})(?:\\s?(${CODES.join('|')})\\b)?|\\b(${NUM})\\s?(${CODES.join('|')}|[€£])(?![A-Za-z])`, 'g');

/** "1,234.50" or "1.234,50" or "20" → cents. */
function cents(raw) {
  let s = String(raw).replace(/[\s\u00a0]/g, '');
  const m = /[.,](\d{1,2})$/.exec(s);
  let frac = '';
  if (m) {
    frac = m[1];
    s = s.slice(0, m.index);
  }
  const whole = s.replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole)) return NaN;
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

/** Every amount of money in a piece of text, in the order it is written. → [{ cents, currency, at }] */
function amounts(text) {
  const out = [];
  const t = String(text ?? '');
  MONEY.lastIndex = 0;
  for (let m; (m = MONEY.exec(t)); ) {
    const raw = m[2] || m[4];
    const c = cents(raw);
    if (!Number.isFinite(c)) continue;
    const sign = m[1] || m[5] || '';
    out.push({ cents: c, currency: m[3] || SYMBOLS[sign] || sign || 'USD', at: m.index });
  }
  return out;
}

const SIGN = { USD: '$', CAD: 'CA$', AUD: 'A$', EUR: '€', GBP: '£', JPY: '¥' };
/** An amount as Kea shows it: "$20.00", "€9.99", "120.00 SEK". */
const show = (a) => (SIGN[a.currency] ? `${SIGN[a.currency]}${(a.cents / 100).toFixed(2)}` : `${(a.cents / 100).toFixed(2)} ${a.currency}`);
const same = (a, b) => !!a && !!b && a.cents === b.cents && a.currency === b.currency;
/** The different amounts in a piece of text. */
const distinct = (text) => {
  const seen = new Map();
  for (const a of amounts(text)) if (!seen.has(`${a.cents}${a.currency}`)) seen.set(`${a.cents}${a.currency}`, a);
  return [...seen.values()];
};

const NOW = /\b(total due today|due today|due now|pay today|pay now|today[’']?s (total|charge|payment)|charged today|amount due today)\b/i;
const TOTAL = /\b(order total|grand total|amount due|total due|total to pay|total|you pay|you[’']?ll pay)\b/i;
const NOT_TOTAL = /\b(sub-?\s?total|total (savings|saved|discount)|total before)\b/i;
// A line about what is charged after today: "then $20.00/month", "$20 a month after your 7-day trial", "renews at".
const LATER = /\b(then|after (your|the|that|this) [^.]{0,24}(trial|period|offer|promotion|month|year|week)|after \d+ (day|week|month|year)s?|afterwards?|thereafter|renews? (at|for)|renewing at|once (your|the) (trial|offer|promotion))\b/i;
const RECURS = /\b(renew|trial)/i;

const BILLING = /\b(billed|billing|charged|renews?|recurring|subscription)\b/i;
/** How often it is charged, from words beside the amount. → 'month' | 'year' | 'week' | ''. */
function everyOf(text) {
  const t = String(text ?? '');
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(month|mo)\b|\bmonthly\b|\bbilled monthly\b/i.test(t)) return 'month';
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(year|yr)\b|\byearly\b|\bannual(ly)?\b/i.test(t)) return 'year';
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(week|wk)\b|\bweekly\b/i.test(t)) return 'week';
  return '';
}
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** What is typed in a box, as cents: "500", "12.50", "$1,200". NaN when it isn't a number. */
function typedCents(value) {
  const v = String(value ?? '').trim().replace(/^[^\d]+/, '').replace(/[^\d.,\s\u00a0]+$/, '');
  return v ? cents(v) : NaN;
}
/**
 * Does something typed into the pay button's form make `total` not the amount that would be charged?
 * `typed`: [{ kind: 'amount' | 'quantity', value }], the filled boxes of that form (keaBrowser PAGE.checkout).
 * An amount: the price must be that amount. A quantity other than 1: the price must be a total the page labels (or
 * the pay button's own amount), not a lone price beside the button.
 */
function typedClash(typed, total) {
  for (const box of Array.isArray(typed) ? typed : []) {
    if (!box || String(box.value ?? '').trim() === '') continue;
    if (box.kind === 'amount') {
      const c = typedCents(box.value);
      if (Number.isFinite(c) && c === 0) continue;
      if (!total || !Number.isFinite(c) || c !== total.cents) return true;
    } else if (box.kind === 'quantity') {
      const n = Number(String(box.value).trim());
      if (n === 1) continue;
      if (!total || !['button', 'due', 'total'].includes(total.from)) return true;
    }
  }
  return false;
}

/**
 * The price on a checkout page. `page`: { text (the page's text), button (the pay button's name), buttonText (the
 * words on the button, when its name is something else), near (the text of the box the pay button is in, when it
 * has one), typed (what is typed in the boxes of the button's form: `typedClash`) }.
 * → { cents, currency, text ("$20.00"), every ('' | 'month' | 'year' | 'week'), from ('button' | 'due' | 'total' |
 * 'near' | 'only'), then? ({ cents, currency, text, every }: what is charged later) } or null when no one amount is
 * the price.
 */
function totalOf(page = {}) {
  const lines = String(page.text ?? '').split(/\n/).map((l) => l.trim());
  // (The button's own line or lines in the page's text. The first is where the button is, as far as the text says.)
  const names = [...new Set([flat(page.button), flat(page.buttonText)].filter(Boolean))];
  const isButton = (l) => names.includes(flat(l));
  const buttonAt = lines.findIndex(isButton);
  // (How often: from the words beside the amount; else from the page's priced lines, when they all say the same;
  // else from what the page says about billing, "billed monthly", when it says one thing.)
  const pageEvery = () => {
    // (Priced lines below the pay button, "You save $5.00 with annual billing", say nothing about this purchase.)
    const above = lines.filter((l, k) => buttonAt < 0 || k < buttonAt);
    const kinds = new Set(above.filter((l) => distinct(l).length).map(everyOf).filter(Boolean));
    if (kinds.size) return kinds.size === 1 ? [...kinds][0] : '';
    const said = new Set(above.filter((l) => BILLING.test(l)).map(everyOf).filter(Boolean));
    return said.size === 1 ? [...said][0] : '';
  };
  const made = (a, from, words) => ({ cents: a.cents, currency: a.currency, text: show(a), every: everyOf(words) || pageEvery(), from });
  /**
   * The amount a kind of label names. → a price, null (no such label names an amount) or false (they don't agree,
   * or one names two amounts: not a price Kea can read).
   */
  const labelled = (re, from) => {
    let found = null;
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i]) || NOT_TOTAL.test(lines[i]) || isButton(lines[i])) continue;
      let here = distinct(lines[i]);
      let words = lines[i];
      if (!here.length) {
        // (The amount on the next line with words, only when that line is above the pay button: what comes below
        // the button, a saving, a footer, is never a label's amount.)
        const at = lines.findIndex((l, k) => k > i && l);
        const next = at > i && buttonAt > at ? lines[at] : '';
        if (!next || TOTAL.test(next) || NOW.test(next) || LATER.test(next)) continue;
        here = distinct(next);
        words = `${lines[i]} ${next}`;
        if (!here.length) continue;
      }
      // ("Total $25.00 (was $30.00)" is not a price Kea can read.)
      if (here.length > 1) return false;
      // (A line about what is charged later is not today's total: `later` reads it.)
      if (LATER.test(lines[i]) && !NOW.test(lines[i])) continue;
      if (found && !same(found, here[0])) return false;
      found = found || made(here[0], from, words);
    }
    return found;
  };
  const pick = () => {
    const inButton = distinct(page.button);
    if (inButton.length === 1) return made(inButton[0], 'button', `${page.button}`);
    const due = labelled(NOW, 'due');
    if (due !== null) return due || null;
    const total = labelled(TOTAL, 'total');
    if (total !== null) return total || null;
    const near = distinct(page.near);
    if (near.length === 1) return made(near[0], 'near', String(page.near));
    const all = distinct(page.text);
    if (all.length === 1) {
      const line = lines.find((l) => distinct(l).length) || '';
      return made(all[0], 'only', line);
    }
    return null;
  };
  const price = pick();
  if (!price) return null;
  // ---------- What is charged later ----------
  // A line that says so ("then", "after your trial", "renews at") and names another amount. When nothing is due
  // today, any other amount on the page that is charged each month, year or week counts too: a free trial's price.
  const later = new Map();
  for (const l of lines) {
    if (isButton(l) || !((LATER.test(l) && (everyOf(l) || RECURS.test(l))) || (price.cents === 0 && everyOf(l)))) continue;
    for (const a of distinct(l)) if (!same(a, price)) later.set(`${a.cents}${a.currency}${everyOf(l)}`, { cents: a.cents, currency: a.currency, text: show(a), every: everyOf(l) });
  }
  if (later.size > 1) return null;
  if (later.size === 1) {
    const then = [...later.values()][0];
    // ("How often" belongs to the later amount: today's is charged today.)
    Object.assign(price, { every: '', then: { ...then, every: then.every || price.every } });
  }
  if (typedClash(page.typed, price)) return null;
  return price;
}

/** The same price: the amount, how often the page says it is charged, and what is charged later. */
const sameDeal = (a, b) => !!a && !!b && same(a, b) && (a.every || '') === (b.every || '') && (a.then || b.then ? !!a.then && !!b.then && same(a.then, b.then) && (a.then.every || '') === (b.then.every || '') : true);

const often = (every) => (every === 'month' ? ' a month' : every === 'year' ? ' a year' : every === 'week' ? ' a week' : '');
/** "$20.00 a month", "$20.00", "$0.00 today, then $20.00 a month". */
const words = (price, every, then) => (then ? `${price.text} today, then ${then.text}${often(then.every)}` : `${price.text}${often(every)}`);

module.exports = { totalOf, amounts, distinct, same, sameDeal, typedClash, show, words, everyOf, cents };
