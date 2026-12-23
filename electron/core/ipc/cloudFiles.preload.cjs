// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // (Kea 0.160: new and edited files in Microsoft 365 and Dropbox, through the person's own Connections. cloudFiles.cjs.)
  cloud: {
    status: () => ipcRenderer.invoke('cloud:status'),
    create: (a) => ipcRenderer.invoke('cloud:create', a),
    open: (a) => ipcRenderer.invoke('cloud:open', a),
    save: (a) => ipcRenderer.invoke('cloud:save', a),
    folders: (a) => ipcRenderer.invoke('cloud:folders', a)
  }
});
