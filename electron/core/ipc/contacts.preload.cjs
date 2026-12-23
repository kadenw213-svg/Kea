// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  contacts: {
    status: () => ipcRenderer.invoke('contacts:status'),
    connect: () => ipcRenderer.invoke('contacts:connect'),
    disconnect: () => ipcRenderer.invoke('contacts:disconnect'),
    search: (q) => ipcRenderer.invoke('contacts:search', q)
  }
});
