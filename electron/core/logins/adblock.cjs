// Ad and tracker blocking in every Kea browser: the class-site window, the Kea browser's tabs (the AI's hidden tabs,
// Connect's windows, a page handed to the person) and pipelines' hidden windows. uBlock Origin itself can't run in
// Kea (it needs browser extension features Electron doesn't have), so Kea uses Ghostery's open-source blocker, which
// reads the same filter lists (EasyList, EasyPrivacy, uBlock Origin's own). The compiled lists are downloaded once
// and kept for a week in Kea's data folder. One switch turns it off everywhere (Settings → AI & tools).
// - enable(ses): the class-site window's sessions, where the blocker also hides ad spaces in the page.
// - filter(ses, check): a session with an address check of Kea's own (the Kea browser): one request filter does both,
//   because a session keeps only one.
// - pipelineBlocker(): the full lists for pipelines' windows (core/connect/web.cjs runs it in its own filter).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const settings = require('../settings.cjs');

const cache = () => path.join(app.getPath('userData'), 'adblock-engine.bin');
const WEEK = 7 * 864e5;
let blocker = null;
let loading = null;
const sessions = new Set();

function load() {
  if (blocker) return Promise.resolve(blocker);
  if (!loading) {
    try {
      if (Date.now() - fs.statSync(cache()).mtimeMs > WEEK) fs.rmSync(cache(), { force: true });
    } catch {}
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    loading = ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, { path: cache(), read: fs.promises.readFile, write: fs.promises.writeFile })
      .then((b) => (blocker = b))
      .catch((err) => {
        console.error('Ad blocking', err);
        loading = null;
        return null;
      });
  }
  return loading;
}

/** Block ads and trackers in this session (when the setting is on). */
async function enable(ses) {
  sessions.add(ses);
  if (settings.get('sites.adblock', true) === false) return;
  const b = await load();
  if (!b || b.isBlockingEnabled?.(ses)) return;
  try {
    b.enableBlockingInSession(ses);
  } catch (err) {
    console.error('Ad blocking', err);
  }
}

/**
 * One request filter for a session: Kea's own check of the address first (`check(details)` returns false or throws to
 * stop the request), then the blocker, when blocking is on and the lists are there. Requests go through unblocked
 * until the lists have loaded: a page never waits for them.
 */
function filter(ses, check) {
  if (settings.get('sites.adblock', true) !== false) load();
  ses.webRequest.onBeforeRequest((details, cb) => {
    try {
      if (check(details) === false) return cb({ cancel: true });
    } catch {
      return cb({ cancel: true });
    }
    if (blocker && settings.get('sites.adblock', true) !== false) {
      try {
        return blocker.onBeforeRequest(details, cb);
      } catch {}
    }
    cb({ cancel: false });
  });
}

// Pipelines' hidden windows (Kea 0.137) use the full lists: ads and trackers plus EasyList Cookie and uBlock Origin's
// cookie and annoyance lists, which hide cookie and consent banners without answering them (nothing is accepted for
// the person). Class sites keep the ads-and-trackers lists above. core/connect/web.cjs applies this blocker in its own
// request filter (alongside Kea's address checks) and hides banners with its CSS, so nothing here touches a session.
const cacheFull = () => path.join(app.getPath('userData'), 'adblock-engine-full.bin');
let full = null;
let loadingFull = null;
function loadFull() {
  if (full) return Promise.resolve(full);
  if (!loadingFull) {
    try {
      if (Date.now() - fs.statSync(cacheFull()).mtimeMs > WEEK) fs.rmSync(cacheFull(), { force: true });
    } catch {}
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    loadingFull = ElectronBlocker.fromPrebuiltFull(fetch, { path: cacheFull(), read: fs.promises.readFile, write: fs.promises.writeFile })
      .then((b) => (full = b))
      .catch((err) => {
        console.error('Ad blocking (full lists)', err);
        loadingFull = null;
        return null;
      });
  }
  return loadingFull;
}
/** Whether blocking is on (one switch for every Kea browser). */
const pipelineOn = () => settings.get('sites.adblock', true) !== false;
/** The full-lists blocker for pipelines' windows, or null when blocking is off or the lists can't be had. */
const pipelineBlocker = () => (pipelineOn() ? loadFull() : Promise.resolve(null));

function disable(ses) {
  try {
    if (blocker?.isBlockingEnabled?.(ses)) blocker.disableBlockingInSession(ses);
  } catch {}
}

// Turned on or off in Settings: applied to the open sessions at once.
let last = settings.get('sites.adblock', true) !== false;
settings.onChange(() => {
  const on = settings.get('sites.adblock', true) !== false;
  if (on === last) return;
  last = on;
  for (const ses of sessions) on ? enable(ses) : disable(ses);
});

module.exports = { enable, filter, pipelineBlocker, pipelineOn, _setFull: (b) => ((full = b), (loadingFull = null)), _set: (b) => ((blocker = b), (loading = null)) };
