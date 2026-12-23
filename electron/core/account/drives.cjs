// The drives on this computer Kea can sync through: the Kea account's own storage, an organization's server, OneDrive,
// Google Drive, Dropbox or any folder, and the one picked in Settings → Where your things sync (syncChoice.cjs).
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../settings.cjs');

/**
 * OneDrive accounts signed in on this computer, from OneDrive's own settings (the OneDrive environment variables aren't
 * always there for apps): [{ id, label, path, account }]. The account (email) shows which OneDrive it is, since two
 * computers only see each other's files when they're signed in to the same one.
 */
function oneDrives() {
  const out = [];
  try {
    const raw = require('child_process').execSync('reg query "HKCU\\Software\\Microsoft\\OneDrive\\Accounts" /s', { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    let cur = null;
    const accounts = [];
    for (const line of raw.split(/\r?\n/)) {
      const key = /\\Accounts\\([^\\]+)$/.exec(line.trim());
      if (key) accounts.push((cur = { key: key[1] }));
      const v = /^\s+(UserFolder|UserEmail|DisplayName)\s+REG_SZ\s+(.*)$/.exec(line);
      if (v && cur) cur[v[1]] = v[2].trim();
    }
    for (const a of accounts) {
      if (!a.UserFolder || !fs.existsSync(a.UserFolder)) continue;
      const personal = a.key === 'Personal';
      out.push({ id: personal ? 'onedrive' : `onedrive-${a.key.toLowerCase()}`, label: personal ? 'OneDrive' : `OneDrive (${a.DisplayName || 'work or school'})`, path: a.UserFolder, account: a.UserEmail || '' });
    }
  } catch {}
  const env = process.env.OneDriveConsumer || process.env.OneDrive;
  if (!out.length && env && fs.existsSync(env)) out.push({ id: 'onedrive', label: 'OneDrive', path: env, account: '' });
  return out;
}

let found = { at: 0, list: [] };
/** Cloud drives found on this computer: { id, label, path, account }. (Looked up at most once a minute.) */
function drives() {
  // (Looked up again at once when the Kea account signs in or out, so the Kea Hub drive appears or goes right away.)
  let hubIn = false;
  try {
    hubIn = require('./hub.cjs').signedIn();
  } catch {}
  if (Date.now() - found.at < 60000 && found.hubIn === hubIn) return [...found.list, ...keasDrives()];
  const out = [];
  // Worker mode: the only drive is the student's Kea folder on the Hub (mirrored by worker.cjs).
  const workerRoot = require('../packs/loader.cjs').ask('drives.workerRoot');
  if (workerRoot) {
    fs.mkdirSync(workerRoot, { recursive: true });
    return (found = { at: Date.now(), list: [{ id: 'kea-hub', label: 'Kea cloud', path: workerRoot, account: 'worker' }], hubIn }).list;
  }
  // The Kea Hub: signed in to a Kea account, Kea syncs through its own server (hubsync.cjs mirrors this folder).
  try {
    const hub = require('./hub.cjs');
    if (hub.signedIn()) {
      const root = hub.syncRoot();
      fs.mkdirSync(root, { recursive: true });
      out.push({ id: 'kea-hub', label: 'Kea cloud', path: root, account: hub.cached()?.email || '' });
    }
  } catch {}
  out.push(...oneDrives());
  // Google Drive for desktop: a drive letter with "My Drive", or the older folder in the home directory.
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const p = `${letter}:\\My Drive`;
    try {
      if (fs.existsSync(p)) {
        out.push({ id: 'google', label: 'Google Drive', path: p, account: `${letter}: drive` });
        break;
      }
    } catch {}
  }
  for (const gd of [path.join(os.homedir(), 'Google Drive', 'My Drive'), path.join(os.homedir(), 'My Drive'), path.join(os.homedir(), 'Google Drive')]) {
    if (!out.some((d) => d.id === 'google') && fs.existsSync(gd)) out.push({ id: 'google', label: 'Google Drive', path: gd, account: '' });
  }
  const db = path.join(os.homedir(), 'Dropbox');
  if (fs.existsSync(db)) out.push({ id: 'dropbox', label: 'Dropbox', path: db, account: '' });
  found = { at: Date.now(), list: out, hubIn };
  return [...out, ...keasDrives()];
}
/** KeaS servers this account joined (servers.cjs): each syncs through its own folder here, like the Kea Hub's. */
function keasDrives() {
  try {
    const choice = require('./syncChoice.cjs');
    return require('../connect/servers.cjs')
      .list()
      .filter((s) => !s.signedOut)
      .map((s) => {
        const root = choice.keasRoot(s.serverId);
        fs.mkdirSync(root, { recursive: true });
        return { id: `keas:${s.serverId}`, label: s.name || 'Your organization’s server', path: root, account: s.url };
      });
  } catch {
    return [];
  }
}

/** The drive Kea syncs through ({ id, label, path, account }), or null when syncing is off or that drive isn't here. */
function drive() {
  // (Picked in Settings → Where your things sync: syncChoice.cjs. Kea cloud unless picked otherwise.)
  const choice = settings.get('scholar.cloud', 'kea-hub');
  if (choice === 'off') return null;
  if (choice === 'custom') {
    const p = settings.get('scholar.cloudPath', '');
    return p && fs.existsSync(p) ? { id: 'custom', label: 'Your folder', path: p, account: '' } : null;
  }
  if (choice === 'auto') return autoDrive();
  return drives().find((d) => d.id === choice) || null;
}
/** Kea before the sync chooser ("Automatic"): the Kea Hub when signed in, otherwise OneDrive, otherwise Google Drive. */
function autoDrive() {
  const list = drives().filter((d) => !d.id.startsWith('keas:'));
  return list.find((d) => d.id === 'kea-hub') || list.find((d) => d.id === 'onedrive') || list.find((d) => d.id === 'google') || list[0] || null;
}
/** A drive Kea syncs through its own server (the Kea account's storage, or a KeaS server's), not a folder app. */
const serverDrive = (id) => id === 'kea-hub' || String(id || '').startsWith('keas:');

module.exports = { drives, drive, autoDrive, serverDrive };
