// Payment cards in the password store (vault.cjs; docs/contracts/stage15.md, section 10). The person saves a card
// once; Kea fills it into a checkout only after they approved that one purchase (checkout.cjs).
// - A card is a line of the same store as the sign-ins: protected by Windows on this PC, and sealed with the sync
//   code's key before it travels (vaultSync.cjs), so the Kea account server keeps only bytes it can't read.
// - The security code (CVC) is kept only when the person chose that. By default it isn't, and Kea asks for it on
//   the approval card each time.
// - Nothing hands a card back: the window and every AI get the brand and the last four digits (`view`), and nothing
//   else. Only the main process reads a whole line (`secret` in vault.cjs), to fill a checkout the person approved.
// The rules here are pure: no Electron, no files.
'use strict';
const crypto = require('crypto');

const digits = (s) => String(s ?? '').replace(/\D/g, '');
const text = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The check every card number passes (Luhn). */
function luhn(number) {
  const d = digits(number);
  if (d.length < 12 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** The card's brand from its first digits ("Visa", "Mastercard"…); "Card" when Kea doesn't know it. */
function brandOf(number) {
  const d = digits(number);
  const two = Number(d.slice(0, 2));
  const four = Number(d.slice(0, 4));
  if (/^4/.test(d)) return 'Visa';
  if ((two >= 51 && two <= 55) || (four >= 2221 && four <= 2720)) return 'Mastercard';
  if (two === 34 || two === 37) return 'American Express';
  if (four === 6011 || two === 65 || (Number(d.slice(0, 3)) >= 644 && Number(d.slice(0, 3)) <= 649)) return 'Discover';
  if (two === 35) return 'JCB';
  if (two === 36 || two === 38 || (Number(d.slice(0, 3)) >= 300 && Number(d.slice(0, 3)) <= 305)) return 'Diners Club';
  if (two === 62) return 'UnionPay';
  return 'Card';
}

/** An expiry as typed ("4/27", "04 / 2027", "0427") → "04/27"; '' when it isn't one. */
function cleanExpiry(s) {
  const m = /^\s*(\d{1,2})\s*[/\-. ]?\s*(\d{2}|\d{4})\s*$/.exec(String(s ?? ''));
  if (!m) return '';
  const month = Number(m[1]);
  if (month < 1 || month > 12) return '';
  return `${String(month).padStart(2, '0')}/${m[2].slice(-2)}`;
}
/** Whether a card's month has passed. */
function expired(exp, now = Date.now()) {
  const m = /^(\d{2})\/(\d{2})$/.exec(String(exp || ''));
  if (!m) return true;
  // (Good through the last day of its month.)
  return now >= Date.UTC(2000 + Number(m[2]), Number(m[1]), 1);
}

const ADDRESS = ['line1', 'line2', 'city', 'region', 'postal', 'country'];
const cleanAddress = (a) => {
  const out = {};
  for (const k of ADDRESS) {
    const v = text(a && a[k], k === 'postal' ? 20 : 120);
    if (v) out[k] = v;
  }
  return out;
};

/**
 * A card as the store keeps it, from what the person typed. `was`: the line being changed (a box left empty keeps
 * what it had). Throws the words for the person.
 *   input: { number, exp, name, cvc, keepCvc, address: { line1, line2, city, region, postal, country } }
 */
function clean(input = {}, { was = null, now = Date.now(), id = '' } = {}) {
  const typed = digits(input.number);
  const number = typed || (was && was.number) || '';
  if (!number) throw new Error('Type the card number.');
  if (!luhn(number)) throw new Error('That card number isn’t right. Check it against the card.');
  const exp = input.exp ? cleanExpiry(input.exp) : (was && was.exp) || '';
  if (!exp) throw new Error(input.exp ? 'Type the expiry as month and year, like 04/27.' : 'Type the card’s expiry, like 04/27.');
  if (expired(exp, now)) throw new Error('That card has expired.');
  const name = text(input.name, 120) || (was && was.name) || '';
  if (!name) throw new Error('Type the name on the card.');
  const address = { ...((was && was.address) || {}), ...cleanAddress(input.address) };
  const brand = brandOf(number);
  // (The security code: only when the person chose to keep it. Unticking it later forgets the one that was kept.)
  const keep = input.keepCvc === undefined ? !!(was && was.cvc) : input.keepCvc === true;
  const cvcTyped = digits(input.cvc);
  if (cvcTyped && !/^\d{3,4}$/.test(cvcTyped)) throw new Error('The security code is the 3 or 4 digits on the card.');
  // (A new number is another card: the old one's code isn't its code.)
  const cvc = keep ? cvcTyped || (!typed || typed === (was && was.number) ? (was && was.cvc) || '' : '') : '';
  if (keep && !cvc) throw new Error('Type the security code to keep it with the card, or leave “Keep the security code” off.');
  const at = new Date(now).toISOString();
  return { card: id || (was && was.card) || `c${crypto.randomBytes(6).toString('hex')}`, number, exp, name, ...(Object.keys(address).length ? { address } : {}), ...(cvc ? { cvc } : {}), brand, last4: number.slice(-4), saved: (was && was.saved) || at, updated: at };
}

/** A card as the window and an AI may see it: the brand and the last four digits, and whether Kea keeps its code. */
const view = (line, now = Date.now()) => ({ id: line.card, brand: line.brand || brandOf(line.number), last4: String(line.last4 || line.number || '').slice(-4), keepsCvc: !!line.cvc, expired: expired(line.exp, now) });
/** "Visa ending 4242". */
const words = (v) => `${v.brand} ending ${v.last4}`;

module.exports = { clean, view, words, luhn, brandOf, cleanExpiry, expired, digits, ADDRESS };
