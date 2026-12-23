// What pages in Kea's own session may use (from core/app/session.cjs): only Kea's own page (app://kea, or the dev server while
// developing), and only what it uses: the microphone (voice typing), the camera while a pipeline's teleprompter is open,
// the clipboard (paste in the sheet and photo editors), full screen (presenting, focus mode), and opening a mailto: or
// web link in the user's own apps. Everything else, and anything asked by another page in this session (a Google
// sign-in window, a presenter page), is refused. (Without a handler, Electron grants everything.)
'use strict';

const APP_PERMISSIONS = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'openExternal']);

// The camera is used only by a pipeline's teleprompter ("Do a task: record", Kea P9). The page says when one opens and
// closes; the camera is allowed only in between (audit L9: it was allowed to Kea's page at any time). By window, so a
// window that reloads or closes with a teleprompter open doesn't leave the camera allowed.
const cameraOpen = new Map(); // webContents id → open teleprompters
function setCamera(wcId, on) {
  const n = Math.max(0, (cameraOpen.get(wcId) || 0) + (on ? 1 : -1));
  if (n) cameraOpen.set(wcId, n);
  else cameraOpen.delete(wcId);
  return n > 0;
}
const forgetWindow = (wcId) => cameraOpen.delete(wcId);
/** Whether a window (or, with no id, any window) has a teleprompter open. */
const cameraAllowed = (wcId) => (wcId === undefined || wcId === null ? cameraOpen.size > 0 : (cameraOpen.get(wcId) || 0) > 0);

function makeGuard(devUrl = '') {
  function isAppOrigin(url) {
    const u = String(url || '');
    return u.startsWith('app://kea/') || u === 'app://kea' || (!!devUrl && u.startsWith(new URL(devUrl).origin));
  }
  /** `wcId`: the window asking (the camera is allowed only to a window with a teleprompter open). */
  function appMayUse(permission, url, details = {}, wcId) {
    if (!APP_PERMISSIONS.has(permission) || !isAppOrigin(url)) return false;
    if (permission === 'media') {
      const types = details.mediaTypes || (details.mediaType ? [details.mediaType] : []);
      if (!types.length || !types.every((t) => t === 'audio' || t === 'video' || t === 'unknown')) return false;
      // Voice typing listens at any time; the camera only while a teleprompter is open. Windows' own camera setting
      // still applies.
      if (types.includes('video') && !cameraAllowed(wcId)) return false;
      return true;
    }
    if (permission === 'openExternal') return /^(https?|mailto):/i.test(String(details.externalURL || ''));
    return true;
  }
  return { isAppOrigin, appMayUse };
}

module.exports = { makeGuard, setCamera, forgetWindow, cameraAllowed, APP_PERMISSIONS };
