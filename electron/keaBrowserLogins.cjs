// Saved sign-ins for the Kea browser (Kea 0.185): a site, a user name and a password the person gave Kea, so it can
// sign in to that site by itself when a task needs it (keaBrowser.cjs signIn).
// - One file, kea-browser-logins.bin, encrypted with Windows' own protection (safeStorage). Without it nothing is saved:
//   never kept in plain text. Never synced: each PC has its own.
// - The window can save, list (site and user name only) and remove. Nothing hands a password back to the window or the
//   AI; only signIn in the main process uses one, and only on the site it was saved for.
'use strict';
const fs = require('fs');
const path = require('path');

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
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  return h === site || h.endsWith(`.${site}`);
};

function makeStore({ file, safe }) {
  const read = () => {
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
    fs.writeFileSync(file(), safe.encryptString(JSON.stringify(list)));
  };
  return {
    /** Sites and user names (never passwords). */
    list: () => read().map((x) => ({ site: x.site, username: x.username, saved: x.saved })),
    save(site, username, password) {
      const s = cleanSite(site);
      const u = String(username || '').trim().slice(0, 200);
      const p = String(password || '');
      if (!u) throw new Error('Give the user name or email for this sign-in.');
      if (!p) throw new Error('Give the password.');
      if (p.length > 500) throw new Error('That password is too long.');
      const list = read().filter((x) => !(x.site === s && x.username.toLowerCase() === u.toLowerCase()));
      list.push({ site: s, username: u, password: p, saved: new Date().toISOString() });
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
    /** The saved sign-in for a host (main process only). The newest one when there are several. */
    secretFor(host) {
      const hits = read().filter((x) => matches(x.site, host));
      return hits.length ? hits[hits.length - 1] : null;
    }
  };
}

let store = null;
function main() {
  if (!store) {
    const { app, safeStorage } = require('electron');
    store = makeStore({ file: () => path.join(app.getPath('userData'), 'kea-browser-logins.bin'), safe: safeStorage });
  }
  return store;
}

module.exports = { main, makeStore, cleanSite };
