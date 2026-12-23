// Updates (GitHub Releases): looking for a new version, downloading it, and installing it when it disturbs no one.
const { app, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { handleApp } = require('../ipc/ipcGuard.cjs');
const settings = require('../settings.cjs');
const { log } = require('./log.cjs');
const win = require('./window.cjs');

let updater = null;
// The version downloaded and waiting to install, if any.
let downloaded = null;
// The updater's last word, for a window opened later (Kea started in the background, or the page reloaded).
let lastUpdate = { status: 'idle' };
/**
 * Look for a new version soon after Kea starts (also when it started in the background at sign-in, before any window),
 * then every few hours, in every mode, and download it unless the person turned that off. A downloaded update installs
 * by itself once Kea's window is closed (Kea in the notification area) and no scan is running, so every computer stays
 * on the same version without anyone being restarted mid-work; otherwise the title bar says "Restart to update".
 */
function updateLoop() {
  if (!canSelfUpdate()) return;
  // (A hidden copy running one shared-Claude job never updates or installs anything itself.)
  if (process.env.KEA_WORKER_JOB) return;
  const check = () => {
    if (settings.get('updates.autoCheck', true) === false) return;
    // (Already downloaded: nothing more to fetch until Kea restarts into it.)
    if (downloaded) return;
    const u = getUpdater();
    u.autoDownload = settings.get('updates.autoDownload', true) !== false;
    u.allowPrerelease = settings.get('updates.prerelease', false) === true;
    u.checkForUpdates().catch((err) => log('update check', err));
  };
  setTimeout(check, 20e3);
  setInterval(check, 4 * 3600e3);
  setInterval(() => {
    if (!downloaded || settings.get('updates.autoInstall', true) === false) return;
    const mainWindow = win.get();
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) return;
    let busy = false;
    try {
      busy = require('../packs/loader.cjs').askAll('busy').some(Boolean);
    } catch {}
    if (busy) return;
    log(`installing update ${downloaded} (Kea was in the background)`);
    win.letClose();
    getUpdater().quitAndInstall(true, true);
  }, 5 * 60e3);
}
function getUpdater() {
  if (updater) return updater;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  const send = (state) => {
    lastUpdate = state;
    const mainWindow = win.get();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', state);
  };
  // (Every check and its answer also go to update-health.json, so a feed that keeps failing or an update that keeps
  // waiting is said in the title bar and Settings > About instead of Kea going quietly stale: updateHealth.cjs.)
  const H = require('../account/updateHealth.cjs').health();
  autoUpdater.on('checking-for-update', () => (H.checking(), send({ status: 'checking' })));
  autoUpdater.on('update-available', (info) => (H.found(info.version), send({ status: 'available', version: info.version, notes: info.releaseNotes || '' })));
  autoUpdater.on('update-not-available', () => (H.ok(), send({ status: 'latest' })));
  autoUpdater.on('download-progress', (p) => send({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    downloaded = info.version;
    H.downloaded(info.version);
    send({ status: 'ready', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    log('updater error', err);
    H.failed(friendlyUpdateError(err));
    send({ status: 'error', message: friendlyUpdateError(err) });
  });
  updater = autoUpdater;
  return updater;
}

/**
 * Only an installed Kea can update itself: the installer leaves app-update.yml beside the app. A portable or unzipped
 * copy (or a test build) has none, so it says so in a sentence instead of failing with a file error.
 */
function canSelfUpdate() {
  if (!app.isPackaged) return false;
  try {
    return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

function friendlyUpdateError(err) {
  const msg = String((err && err.message) || err);
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|net::ERR/i.test(msg)) return "You're offline, or GitHub can't be reached. Kea tries again later.";
  if (/ENOENT|app-update\.yml/i.test(msg)) return "This copy of Kea can't update itself.";
  if (/404|latest\.yml/i.test(msg)) return 'No published releases were found yet.';
  return msg.split('\n')[0].slice(0, 200);
}

handleApp(ipcMain, 'app:version', () => app.getVersion());
// Whether Kea is staying up to date (updateHealth.cjs): the last checks, failures, a waiting update, and what the
// servers say (the newest Kea, or that this one is too old). Sent again whenever it changes.
handleApp(ipcMain, 'update:health', () => ({ ...require('../account/updateHealth.cjs').health().get(), canSelfUpdate: canSelfUpdate(), packaged: app.isPackaged }));
require('../account/updateHealth.cjs').health.onChange((h) => {
  const mainWindow = win.get();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:health', { ...h, canSelfUpdate: canSelfUpdate(), packaged: app.isPackaged });
});
// (A downloaded update is always reported as ready, whatever was said after it.)
handleApp(ipcMain, 'update:status', () => (downloaded ? { status: 'ready', version: downloaded } : lastUpdate));
handleApp(ipcMain, 'update:check', async () => {
  if (!app.isPackaged) return { status: 'dev' };
  if (!canSelfUpdate()) return { status: 'manual' };
  try {
    const u = getUpdater();
    u.autoDownload = settings.get('updates.autoDownload', true) !== false;
    u.allowPrerelease = settings.get('updates.prerelease', false) === true;
    await u.checkForUpdates();
    return { status: 'started' };
  } catch (err) {
    return { status: 'error', message: friendlyUpdateError(err) };
  }
});
handleApp(ipcMain, 'update:download', async () => {
  try {
    await getUpdater().downloadUpdate();
    return true;
  } catch (err) {
    return false;
  }
});
ipcMain.on('update:install', () => {
  // The renderer has already asked about unsaved work.
  win.letClose();
  log('installing update');
  // Silent install, then relaunch: no installer wizard to get stuck behind.
  setImmediate(() => getUpdater().quitAndInstall(true, true));
});

module.exports = { register: updateLoop };
