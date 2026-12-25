// The password store: every website sign-in Kea keeps for the person, in one store. Every Kea browser signs in with
// it (keaBrowser.cjs signIn: the AI's tabs, Connect's windows, the class-site window), the connect flow makes
// accounts with it (core/connect/connectAgent.cjs), and a sign-in the person types in a Kea browser window is kept
// here too (browserPreload.cjs).
// - One file on this PC, logins-vault.bin, encrypted with Windows' own protection (safeStorage). Without it nothing is
//   saved: never kept in plain text.
// - Between the person's PCs it travels through the Kea account, encrypted on this PC with a key the Kea account
//   server never gets (vaultSync.cjs). What makes two PCs agree: every sign-in carries when it last changed, and a
//   removed one leaves a line saying when it went (`gone`), so the newer of the two wins.
// - An account's two-step secret (an authenticator's, totp.cjs) is kept with its sign-in. Kea types the codes itself.
// - Payment cards are lines of the same store (cards.cjs): saved, synced and protected like a sign-in. The window
//   and an AI get a card's brand and last four digits only.
// - The window can list (site and user name only), save and remove. Nothing hands a password, a secret or a code back
//   to the window or to an AI; only the main process uses one, and only on the site it was saved for.
// - The sign-ins an older Kea kept for its browser (kea-browser-logins.bin, Kea 0.185 to 0.200) are the same list:
//   the first read takes that file over under the new name.
// - generate(): a password Kea makes for an account it opens for the person. It goes into the page and into this
//   store, and nowhere else.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cards = require('./cards.cjs');

const cleanSite = (s) => {
  let h = String(s || '').trim().toLowerCase();
  try {
    if (/^https?:\/\//.test(h)) h = new URL(h).hostname;
  } catch {}
  h = h.replace(/^www\./, '').replace(/:\d+$/, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) throw new Error('Give the site as its address, like example.com.');
  return h;
};
const matches = (site, host) => {
  const h = String(host || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  return h === site || h.endsWith(`.${site}`);
};

// (No look-alike characters: a person may have to read one out of Settings one day. Every password has a lower-case
// letter, a capital, a digit and a sign, which is what sign-up forms ask for.)
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGIT = '23456789';
const SIGN = '!@#$%*-_+=';
/** A new password: 20 characters by default, from the system's own random source. */
function generate(length = 20) {
  const n = Math.max(12, Math.min(64, Number(length) || 20));
  const pick = (set) => set[crypto.randomInt(set.length)];
  const all = LOWER + UPPER + DIGIT + SIGN;
  const out = [pick(LOWER), pick(UPPER), pick(DIGIT), pick(SIGN)];
  while (out.length < n) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join('');
}

// (A line is a sign-in, { site, username, password }, or a payment card, { card, number, … }: cards.cjs.)
const keyOf = (x) => (x.card ? `card\n${x.card}` : `${x.site}\n${String(x.username || '').toLowerCase()}`);
/** Whether a line is one the store keeps: a sign-in, a card, or the note that one of them was removed. */
const isLine = (x) => !!x && ((!!x.site && !!(x.password || x.gone)) || (!!x.card && !!(x.number || x.gone)));
/** When a line last changed: a sign-in's `updated` (or `saved`, from before it had one), a removed one's `gone`. */
const stampOf = (x) => Date.parse(x.gone || x.updated || x.saved || '') || 0;
const GONE_KEPT_MS = 180 * 864e5;
/**
 * Two lists as one (pure): for each site and user name (and each card) the line that changed last wins, whether it
 * is a sign-in, a card or the note that one was removed. → { list, changed } (`changed`: `mine` differs from the result).
 */
function merge(mine, theirs, now = Date.now()) {
  const by = new Map();
  for (const x of [...(mine || []), ...(theirs || [])]) {
    if (!isLine(x)) continue;
    const was = by.get(keyOf(x));
    if (!was || stampOf(x) > stampOf(was)) by.set(keyOf(x), x);
  }
  const list = [...by.values()].filter((x) => !x.gone || now - stampOf(x) < GONE_KEPT_MS).sort((a, b) => stampOf(a) - stampOf(b));
  const flat = (l) => JSON.stringify((l || []).map((x) => [keyOf(x), stampOf(x), !!x.gone]).sort());
  return { list, changed: flat(list) !== flat(mine) };
}

/** `file()`: the store. `older()`: the older Kea browser file to take over, when there is one. `now()`: tests. */
function makeStore({ file, safe, older, now = () => Date.now() }) {
  const listeners = new Set();
  const adopt = () => {
    try {
      if (older && !fs.existsSync(file()) && fs.existsSync(older())) fs.renameSync(older(), file());
    } catch {}
  };
  /** Every line: sign-ins and the notes of removed ones. */
  const readAll = () => {
    adopt();
    try {
      if (!fs.existsSync(file())) return [];
      const raw = fs.readFileSync(file());
      const list = JSON.parse(safe.decryptString(raw));
      return Array.isArray(list) ? list.filter(isLine) : [];
    } catch {
      return [];
    }
  };
  const read = () => readAll().filter((x) => x.site && x.password && !x.gone);
  const cardLines = () => readAll().filter((x) => x.card && x.number && !x.gone);
  const write = (list, { quiet = false } = {}) => {
    if (!safe.isEncryptionAvailable()) throw new Error('Windows can’t protect saved passwords on this PC right now, so Kea won’t save one.');
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safe.encryptString(JSON.stringify(list)));
    fs.renameSync(tmp, file());
    if (!quiet) for (const f of [...listeners]) setImmediate(f);
  };
  const iso = () => new Date(now()).toISOString();
  const same = (x, s, u) => x.site === s && String(x.username || '').toLowerCase() === u.toLowerCase();
  return {
    /** Sites and user names (never passwords). `made`: Kea opened the account itself. `twoStep`: Kea has its authenticator. */
    list: () => read().map((x) => ({ site: x.site, username: x.username, saved: x.saved, ...(x.made ? { made: true } : {}), ...(x.totp ? { twoStep: true } : {}) })),
    /** Whether Windows can protect a password right now (nothing is saved without it). */
    available: () => !!safe.isEncryptionAvailable(),
    save(site, username, password, { made = false, totp = '' } = {}) {
      const s = cleanSite(site);
      const u = String(username || '').trim().slice(0, 200);
      const p = String(password || '');
      if (!u) throw new Error('Give the user name or email for this sign-in.');
      if (!p) throw new Error('Give the password.');
      if (p.length > 500) throw new Error('That password is too long.');
      const all = readAll();
      const was = all.find((x) => same(x, s, u) && !x.gone);
      const list = all.filter((x) => !same(x, s, u));
      // (A password that changed keeps what the account already had: that Kea made it, and its authenticator.)
      const secret = totp || (was && was.totp) || '';
      list.push({ site: s, username: u, password: p, saved: (was && was.saved) || iso(), updated: iso(), ...(made || (was && was.made) ? { made: true } : {}), ...(secret ? { totp: secret } : {}) });
      write(list);
      return { site: s, username: u };
    },
    /** Keep an account's authenticator secret with its sign-in (totp.cjs parse() says whether it is one). */
    setTotp(site, username, secret) {
      const s = cleanSite(site);
      const all = readAll();
      const x = all.find((e) => same(e, s, String(username || '')) && !e.gone);
      if (!x) throw new Error('There’s no saved sign-in to keep that with.');
      x.totp = String(secret || '');
      if (!x.totp) delete x.totp;
      x.updated = iso();
      write(all);
      return { site: s, username: x.username };
    },
    remove(site, username) {
      const s = cleanSite(site);
      const all = readAll();
      let n = 0;
      const left = all.map((x) => {
        if (x.gone || x.site !== s || (username && String(x.username).toLowerCase() !== String(username).toLowerCase())) return x;
        n++;
        return { site: x.site, username: x.username, gone: iso() };
      });
      if (n) write(left);
      return n;
    },
    /** The saved sign-in for a host (main process only). The newest one when there are several; `username`: that one's. */
    secretFor(host, username) {
      const hits = read().filter((x) => matches(x.site, host) && (!username || x.username.toLowerCase() === String(username).toLowerCase()));
      return hits.length ? hits[hits.length - 1] : null;
    },
    /**
     * Sign-ins from somewhere else (a browser's exported list: passwordImport.cjs). One Kea already has for the same
     * site and user name is left as it is. → { added, kept, skipped }.
     */
    addMany(items) {
      const all = readAll();
      let added = 0;
      let kept = 0;
      let skipped = 0;
      for (const it of items || []) {
        let s;
        try {
          s = cleanSite(it.site);
        } catch {
          skipped++;
          continue;
        }
        const u = String(it.username || '').trim().slice(0, 200);
        const p = String(it.password || '');
        if (!u || !p || p.length > 500) {
          skipped++;
          continue;
        }
        if (all.some((x) => same(x, s, u) && !x.gone)) {
          kept++;
          continue;
        }
        const at = all.findIndex((x) => same(x, s, u));
        if (at >= 0) all.splice(at, 1);
        all.push({ site: s, username: u, password: p, saved: iso(), updated: iso() });
        added++;
      }
      if (added) write(all);
      return { added, kept, skipped };
    },
    /**
     * The person's payment cards (cards.cjs). The window and an AI get the brand and the last four digits only;
     * `secret` is for the main process, to fill a checkout the person approved (checkout.cjs).
     */
    cards: {
      list: () => cardLines().map((x) => cards.view(x, now())),
      /** Save a new card, or change one (`id`; a box left empty keeps what it had). → the card as it may be shown. */
      save(input, id = '') {
        const all = readAll();
        const was = id ? all.find((x) => x.card === id && !x.gone) : null;
        if (id && !was) throw new Error('That card isn’t saved any more.');
        const line = cards.clean(input, { was, now: now() });
        // (The same number saved twice is one card.)
        const twin = all.find((x) => x.card && !x.gone && x.number === line.number && x.card !== line.card);
        if (twin) line.card = twin.card;
        // (A card changed to the number of another saved card becomes that card. Its own line stays as a note that
        // it went, like a removed card's, so the sync doesn't bring it back from another PC.)
        const merged = was && was.card !== line.card ? [{ card: was.card, gone: iso() }] : [];
        write([...all.filter((x) => x.card !== line.card && x.card !== (was && was.card)), ...merged, line]);
        return cards.view(line, now());
      },
      remove(id) {
        const all = readAll();
        if (!all.some((x) => x.card === id && !x.gone)) return false;
        write(all.map((x) => (x.card === id && !x.gone ? { card: x.card, gone: iso() } : x)));
        return true;
      },
      /** A whole card (main process only). null when it isn't saved. */
      secret: (id) => cardLines().find((x) => x.card === id) || null
    },
    /** Every line as it is kept, for the sync between the person's PCs (vaultSync.cjs; main process only). */
    snapshot: () => readAll(),
    /** Take in another PC's list. → whether anything here changed. Says nothing to the listeners (the sync is the caller). */
    mergeIn(theirs) {
      const mine = readAll();
      const r = merge(mine, theirs, now());
      if (r.changed) write(r.list, { quiet: true });
      return r.changed;
    },
    /** Hear when the store changed on this PC: f(). → a function that stops listening. */
    onChange: (f) => (listeners.add(f), () => listeners.delete(f)),
    generate
  };
}

let store = null;
function main() {
  if (!store) {
    const { app, safeStorage } = require('electron');
    const dir = () => app.getPath('userData');
    store = makeStore({ file: () => path.join(dir(), 'logins-vault.bin'), older: () => path.join(dir(), 'kea-browser-logins.bin'), safe: safeStorage });
  }
  return store;
}

module.exports = { main, makeStore, cleanSite, matches, generate, merge, isLine };
