// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The Kea browser (electron/core/logins/keaBrowser.cjs, Kea 0.185): open, read, click, type, sign in, show; saved sign-ins (never read back).
  keaBrowser: (op, args) => ipcRenderer.invoke('keaBrowser:op', op, args)
});
