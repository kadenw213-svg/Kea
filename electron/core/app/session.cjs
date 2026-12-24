// What pages in Kea's own session may use (logins/appPermissions.cjs: the microphone, the camera only while a
// pipeline's teleprompter is open, the clipboard, full screen, and opening mailto: or web links. Everything else, and
// anything another page asks, is refused), and the spelling checker.
const { ipcMain, session } = require('electron');
const { handleApp } = require('../ipc/ipcGuard.cjs');
const settings = require('../settings.cjs');
const appPerms = require('../logins/appPermissions.cjs');
const { DEV_URL } = require('./dev.cjs');

const { isAppOrigin, appMayUse } = appPerms.makeGuard(DEV_URL);
function guardDefaultSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    // The window itself must be showing Kea's page too, not only the frame asking.
    let top = '';
    try {
      top = wc ? wc.getURL() : '';
    } catch {}
    let id;
    try {
      id = wc?.id;
    } catch {}
    callback(appMayUse(permission, details?.requestingUrl || '', details || {}, id) && isAppOrigin(top));
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    let id;
    try {
      id = wc?.id;
    } catch {}
    return appMayUse(permission, details?.requestingUrl || origin || '', details || {}, id);
  });
}

function register() {
  guardDefaultSession(session.defaultSession);
  const applySpell = () => session.defaultSession.setSpellCheckerEnabled(settings.get('general.spellcheck', true) !== false);
  applySpell();
  settings.onChange(applySpell);
}

module.exports = { register };
