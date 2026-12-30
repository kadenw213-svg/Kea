// The password vault: every website sign-in Kea keeps for the person.
// - One file on this PC, vault.bin, encrypted with Windows' own protection for this user (Electron's safeStorage,
//   which is DPAPI). When Windows can't protect it, nothing is saved: never kept in plain text.
// - Only the service reads a password, and it types it only into a page of the site it was saved for. Nothing here
//   hands a password to Claude: `list()` gives site names, and `secretFor()` is called by browser.cjs alone.
'use strict';
const fs = require('fs');
const path = require('path');

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;
/**
 * The site an address belongs to, as the vault names it: the host without "www.". A site on this PC keeps its port
 * (two programs on localhost are two sites). '' when the address isn't a web page.
 */
function siteOf(urlOrHost) {
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(urlOrHost)) ? String(urlOrHost) : `https://${urlOrHost}`);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(u.protocol)) return '';
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!host) return '';
  return LOCAL.test(host) ? `${host}${u.port ? `:${u.port}` : ''}` : host;
}
/** Is this address a page of the saved site? The site itself or a host under it; a site on this PC only itself. */
function matches(site, url) {
  const at = siteOf(url);
  if (!at || !site) return false;
  if (at === site) return true;
  return !LOCAL.test(site.replace(/:\d+$/, '')) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(site) && at.endsWith(`.${site}`);
}
/** May Kea type a password into this address? https, or a page on this PC. */
function safeToFill(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.test(u.hostname));
  } catch {
    return false;
  }
}

/** `file()`: where the vault is. `safe`: { isEncryptionAvailable(), encryptString(s) → Buffer, decryptString(Buffer) → s }. */
function makeVault({ file, safe, now = () => Date.now() }) {
  const read = () => {
    try {
      if (!fs.existsSync(file())) return [];
      const list = JSON.parse(safe.decryptString(fs.readFileSync(file())));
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
  const same = (x, s, u) => x.site === s && String(x.username || '').toLowerCase() === String(u || '').toLowerCase();
  return {
    available: () => !!safe.isEncryptionAvailable(),
    /** The sites Kea has a sign-in for. Never a password. */
    list: () => read().map((x) => ({ site: x.site, username: x.username, saved: x.saved })),
    sites: () => [...new Set(read().map((x) => x.site))].sort(),
    save(urlOrSite, username, password) {
      const site = siteOf(urlOrSite);
      const user = String(username || '').trim().slice(0, 200);
      const pass = String(password || '');
      if (!site) throw new Error('Give the site as its address, like example.com.');
      if (!user) throw new Error('Give the user name or email for this sign-in.');
      if (!pass) throw new Error('Give the password.');
      if (pass.length > 500) throw new Error('That password is too long.');
      const all = read();
      const was = all.find((x) => same(x, site, user));
      const iso = new Date(now()).toISOString();
      write([...all.filter((x) => !same(x, site, user)), { site, username: user, password: pass, saved: (was && was.saved) || iso, updated: iso }]);
      return { site, username: user };
    },
    remove(site, username) {
      const all = read();
      const left = all.filter((x) => !(x.site === site && (!username || same(x, site, username))));
      if (left.length !== all.length) write(left);
      return all.length - left.length;
    },
    /** The saved sign-in for a page (the service only). The one saved last when there are several. */
    secretFor(url) {
      const hits = read().filter((x) => matches(x.site, url));
      // (The site's own sign-in before one saved for the domain above it.)
      hits.sort((a, b) => a.site.length - b.site.length || String(a.updated).localeCompare(String(b.updated)));
      return hits.length ? hits[hits.length - 1] : null;
    }
  };
}

module.exports = { makeVault, siteOf, matches, safeToFill };
