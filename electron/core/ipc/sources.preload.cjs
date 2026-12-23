// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  sources: {
    search: (q) => ipcRenderer.invoke('sources:search', q),
    verify: (q) => ipcRenderer.invoke('sources:verify', q)
  }
});
