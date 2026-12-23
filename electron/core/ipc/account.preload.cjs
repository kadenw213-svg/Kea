// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  account: {
    get: () => ipcRenderer.invoke('account:get'),
    avatar: (clear) => ipcRenderer.invoke('account:avatar', !!clear),
    crop: (c) => ipcRenderer.invoke('account:crop', c)
  }
});
