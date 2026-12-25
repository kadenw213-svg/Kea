// The price of a purchase, read from the checkout page by code (docs/contracts/stage15.md, section 10). What the
// person approves is this amount, never one an AI named: the page's text goes in, and one amount comes out or none.
// Kea reads it when the approval card is made, again at the moment the person approves, and again after the card is
// filled in; an amount that differs from the one they were shown ends the purchase unpaid (checkout.cjs).
//
// Which amount on the page is the price, in this order:
//   1. the amount in the pay button's own name ("Pay $20.00");
//   2. the amount on a line that says what is paid now ("Due today", "Total due today", "Pay today"), then on a line
//      that says the total ("Total", "Order total", "Amount due"); a subtotal is never the price;
//   3. the one amount beside the pay button (a plan's own box on a prices page: "Pro, $20 a month, [Subscribe]");
//   4. the page's only amount.
// Otherwise there is no price, and Kea doesn't ask the person to approve one it couldn't read.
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

const BILLING = /\b(billed|billing|charged|renews?|recurring|subscription)\b/i;
/** How often it is charged, from words beside the amount. → 'month' | 'year' | 'week' | ''. */
function everyOf(text) {
  const t = String(text ?? '');
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(month|mo)\b|\bmonthly\b|\bbilled monthly\b/i.test(t)) return 'month';
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(year|yr)\b|\byearly\b|\bannual(ly)?\b/i.test(t)) return 'year';
  if (/(\/|\bper\b|\ba\b|\beach\b|\bevery\b)\s?(week|wk)\b|\bweekly\b/i.test(t)) return 'week';
  return '';
}

/**
 * The price on a checkout page. `page`: { text (the page's text), button (the pay button's name), near (the text
 * of the box the pay button is in, when it has one) }.
 * → { cents, currency, text ("$20.00"), every ('' | 'month' | 'year' | 'week'), from ('button' | 'due' | 'total' |
 * 'near' | 'only') } or null when no one amount is the price.
 */
function totalOf(page = {}) {
  const lines = String(page.text ?? '').split(/\n/).map((l) => l.trim());
  // (How often: from the words beside the amount; else from the page's priced lines, when they all say the same;
  // else from what the page says about billing, "billed monthly", when it says one thing.)
  const pageEvery = () => {
    const kinds = new Set(lines.filter((l) => distinct(l).length).map(everyOf).filter(Boolean));
    if (kinds.size) return kinds.size === 1 ? [...kinds][0] : '';
    const said = new Set(lines.filter((l) => BILLING.test(l)).map(everyOf).filter(Boolean));
    return said.size === 1 ? [...said][0] : '';
  };
  const made = (a, from, words) => ({ cents: a.cents, currency: a.currency, text: show(a), every: everyOf(words) || pageEvery(), from });
  const inButton = distinct(page.button);
  if (inButton.length === 1) return made(inButton[0], 'button', `${page.button}`);
  /** The last line a label is on, with the amount on it or on the next line that has words. */
  const labelled = (re) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!re.test(lines[i]) || NOT_TOTAL.test(lines[i])) continue;
      let here = distinct(lines[i]);
      let words = lines[i];
      if (!here.length) {
        const next = lines.slice(i + 1).find((l) => l);
        here = next && !TOTAL.test(next) && !NOW.test(next) ? distinct(next) : [];
        words = `${lines[i]} ${next || ''}`;
      }
      // (One amount, or several that are the same. "Total $25.00 (was $30.00)" is not a price Kea can read.)
      if (here.length === 1) return made(here[0], '', words);
    }
    return null;
  };
  const due = labelled(NOW);
  if (due) return { ...due, from: 'due' };
  const total = labelled(TOTAL);
  if (total) return { ...total, from: 'total' };
  const near = distinct(page.near);
  if (near.length === 1) return made(near[0], 'near', String(page.near));
  const all = distinct(page.text);
  if (all.length === 1) {
    const line = lines.find((l) => distinct(l).length) || '';
    return made(all[0], 'only', line);
  }
  return null;
}

/** "$20.00 a month", "$20.00, once". */
const words = (price, every) => `${price.text}${every === 'month' ? ' a month' : every === 'year' ? ' a year' : every === 'week' ? ' a week' : ''}`;

module.exports = { totalOf, amounts, distinct, same, show, words, everyOf, cents };
