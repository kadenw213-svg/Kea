// The password vault: every website sign-in Kea keeps for the person, in one store on this PC. The Kea browser signs
// in with it (keaBrowser.cjs signIn), the connect flow signs in and makes accounts with it (core/connect/
// connectAgent.cjs), and a sign-in the person types in a Kea browser window is kept here too (browserPreload.cjs).
// - One file, logins-vault.bin, encrypted with Windows' own protection (safeStorage). Without it nothing is saved:
//   never kept in plain text. Never synced: each PC has its own.
// - The window can list (site and user name only), save and remove. Nothing hands a password back to the window or
//   to an AI; only the main process uses one, and only on the site it was saved for.
// - The sign-ins an older Kea kept for its browser (kea-browser-logins.bin, Kea 0.185 to 0.200) are the same list:
//   the first read takes that file over under the new name.
// - generate(): a password Kea makes for an account it opens for the person. It goes into the page and into this
//   store, and nowhere else.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

/** `file()`: the vault. `older()`: the older Kea browser file to take over, when there is one. */
function makeStore({ file, safe, older }) {
  const adopt = () => {
    try {
      if (older && !fs.existsSync(file()) && fs.existsSync(older())) fs.renameSync(older(), file());
    } catch {}
  };
  const read = () => {
    adopt();
    try {
      if (!fs.existsSync(file())) return [];
      const raw = fs.readFileSync(file());
      const list = JSON.parse(safe.decryptString(raw));
      return Array.isArray(list) ? list.filter((x) => x && x.site && x.password) : [];
    } catch {
      return [];
    }
  };
  const write = (list) => {
    if (!safe.isEncryptionAvailable()) throw new Error('Windows can’t protect saved passwords on this PC right now, so Kea won’t save one.');
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safe.encryptString(JSON.stringify(list)));
    fs.renameSync(tmp, file());
  };
  return {
    /** Sites and user names (never passwords). `made`: Kea opened the account itself. */
    list: () => read().map((x) => ({ site: x.site, username: x.username, saved: x.saved, ...(x.made ? { made: true } : {}) })),
    /** Whether Windows can protect a password right now (nothing is saved without it). */
    available: () => !!safe.isEncryptionAvailable(),
    save(site, username, password, { made = false } = {}) {
      const s = cleanSite(site);
      const u = String(username || '').trim().slice(0, 200);
      const p = String(password || '');
      if (!u) throw new Error('Give the user name or email for this sign-in.');
      if (!p) throw new Error('Give the password.');
      if (p.length > 500) throw new Error('That password is too long.');
      const list = read().filter((x) => !(x.site === s && x.username.toLowerCase() === u.toLowerCase()));
      list.push({ site: s, username: u, password: p, saved: new Date().toISOString(), ...(made ? { made: true } : {}) });
      write(list);
      return { site: s, username: u };
    },
    remove(site, username) {
      const s = cleanSite(site);
      const list = read();
      const left = list.filter((x) => !(x.site === s && (!username || x.username.toLowerCase() === String(username).toLowerCase())));
      if (left.length !== list.length) write(left);
      return list.length - left.length;
    },
    /** The saved sign-in for a host (main process only). The newest one when there are several; `username`: that one's. */
    secretFor(host, username) {
      const hits = read().filter((x) => matches(x.site, host) && (!username || x.username.toLowerCase() === String(username).toLowerCase()));
      return hits.length ? hits[hits.length - 1] : null;
    },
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

module.exports = { main, makeStore, cleanSite, matches, generate };
