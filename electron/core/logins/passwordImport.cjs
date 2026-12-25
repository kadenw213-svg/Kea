// Bringing the person's saved passwords in from Chrome, Edge or Firefox (Settings → AI & tools → Advanced), so Kea
// rarely has to ask for one. Each of those browsers writes its saved passwords to a .csv file from its own password
// page (Chrome and Edge: Passwords → Export; Firefox: Passwords → Export passwords); Kea reads that file.
// (Reading the browsers' own stores directly isn't possible: Chrome and Edge lock theirs to the browser itself.)
// - The sign-ins go straight into the password store (vault.cjs addMany); one Kea already has is left as it is.
// - The file holds every password in plain text, so once it has been read Kea moves it to the Recycle Bin.
// Nothing here gives a password to the window or to an AI: only counts come back.
// The parsing has no Electron in it.
'use strict';

/** A .csv file's rows (quoted fields, doubled quotes, line breaks inside quotes). */
function rows(text) {
  const out = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const t = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x !== '')) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) out.push(row);
  return out;
}

const COLS = { site: ['url', 'origin', 'website', 'login_uri', 'hostname', 'web site'], username: ['username', 'login_username', 'user', 'login', 'usernamevalue'], password: ['password', 'login_password', 'passwordvalue'] };
/**
 * The sign-ins in a browser's exported passwords file. → { items: [{ site, username, password }], skipped } where
 * `skipped` counts rows that aren't a website sign-in (an app's, one with no user name or no password).
 * Throws when the file isn't a passwords export.
 */
function parse(text) {
  const all = rows(text);
  if (!all.length) throw new Error('That file is empty.');
  const head = all[0].map((h) => String(h).trim().toLowerCase());
  const at = (names) => head.findIndex((h) => names.includes(h));
  const [s, u, p] = [at(COLS.site), at(COLS.username), at(COLS.password)];
  if (s < 0 || u < 0 || p < 0) throw new Error('That isn’t a passwords file from Chrome, Edge or Firefox. In the browser, open its saved passwords and choose Export.');
  const items = [];
  let skipped = 0;
  for (const r of all.slice(1)) {
    const username = String(r[u] || '').trim();
    const password = String(r[p] || '');
    let site = '';
    try {
      const url = new URL(String(r[s] || '').trim());
      if (/^https?:$/.test(url.protocol)) site = url.hostname.toLowerCase().replace(/^www\./, '');
    } catch {}
    if (!site || !username || !password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site)) {
      skipped++;
      continue;
    }
    items.push({ site, username, password });
  }
  return { items, skipped };
}

/** Read the file, keep its sign-ins, and move the file to the Recycle Bin. → { added, kept, skipped, removed }. */
async function importFile(file, { store, fs = require('fs'), trash } = {}) {
  const { items, skipped } = parse(fs.readFileSync(file, 'utf8'));
  const r = store.addMany(items);
  let removed = false;
  try {
    if (trash) {
      await trash(file);
      removed = true;
    }
  } catch {}
  return { added: r.added, kept: r.kept, skipped: skipped + r.skipped, removed };
}

module.exports = { parse, rows, importFile };
