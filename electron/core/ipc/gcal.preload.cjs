// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  gcal: {
    status: () => ipcRenderer.invoke('gcal:status'),
    connect: () => ipcRenderer.invoke('gcal:connect'),
    disconnect: () => ipcRenderer.invoke('gcal:disconnect'),
    sync: () => ipcRenderer.invoke('gcal:sync')
  }
});
