// Authenticator codes (TOTP, RFC 6238): the six digits an authenticator app shows for an account's two-step secret.
// An account Kea makes gets its two-step this way: the secret is kept with the sign-in in the password store
// (vault.cjs) and Kea types the code itself (keaBrowser.cjs). Neither the secret nor a code is ever given to an AI.
// No Electron in here.
'use strict';
const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** A base32 secret as bytes (spaces, dashes and padding ignored). Throws when it isn't base32. */
function fromBase32(s) {
  const clean = String(s || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error('That isn’t an authenticator secret.');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

/**
 * What a site gives to set an authenticator up: a secret ("JBSW Y3DP EHPK 3PXP") or the address behind its QR code
 * ("otpauth://totp/Site:me?secret=…&digits=6&period=30&algorithm=SHA1").
 * → { secret (base32, no spaces), digits, period, algorithm }, or null when it is neither.
 */
function parse(text) {
  const t = String(text || '').trim();
  let secret = t;
  let digits = 6;
  let period = 30;
  let algorithm = 'SHA1';
  if (/^otpauth:\/\//i.test(t)) {
    let u;
    try {
      u = new URL(t);
    } catch {
      return null;
    }
    if (u.hostname.toLowerCase() !== 'totp') return null;
    secret = u.searchParams.get('secret') || '';
    digits = Number(u.searchParams.get('digits')) || 6;
    period = Number(u.searchParams.get('period')) || 30;
    algorithm = String(u.searchParams.get('algorithm') || 'SHA1').toUpperCase();
  }
  secret = secret.toUpperCase().replace(/[\s=-]/g, '');
  if (secret.length < 16 || secret.length > 128 || /[^A-Z2-7]/.test(secret)) return null;
  if (![6, 7, 8].includes(digits) || !(period >= 15 && period <= 120) || !['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) return null;
  return { secret, digits, period, algorithm };
}

/** The code for a secret at a time. `t`: what parse() gave, or a bare secret. */
function code(t, now = Date.now()) {
  const p = typeof t === 'string' ? parse(t) : t;
  if (!p) throw new Error('That isn’t an authenticator secret.');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / (p.period || 30))));
  const mac = crypto.createHmac(String(p.algorithm || 'SHA1').toLowerCase(), fromBase32(p.secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 0x0f;
  const n = ((mac[at] & 0x7f) << 24) | (mac[at + 1] << 16) | (mac[at + 2] << 8) | mac[at + 3];
  const digits = p.digits || 6;
  return String(n % 10 ** digits).padStart(digits, '0');
}

/** How long the code for `now` still holds, in ms (a code about to change is waited out before it is typed). */
const left = (t, now = Date.now()) => {
  const period = ((typeof t === 'string' ? parse(t) : t)?.period || 30) * 1000;
  return period - (now % period);
};

module.exports = { parse, code, left, fromBase32 };
