// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  library: {
    open: () => ipcRenderer.invoke('library:open'),
    has: () => ipcRenderer.invoke('library:has')
  }
});
