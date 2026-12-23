// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  sync: {
    status: () => ipcRenderer.invoke('sync:status'),
    preview: (choice) => ipcRenderer.invoke('sync:preview', { choice }),
    choose: (choice, folder) => ipcRenderer.invoke('sync:choose', { choice, folder }),
    pickFolder: () => ipcRenderer.invoke('sync:pickFolder')
  }
});
