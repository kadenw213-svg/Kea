// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  google: {
    status: () => ipcRenderer.invoke('google:status'),
    signIn: () => ipcRenderer.invoke('google:sign-in'),
    connectAll: () => ipcRenderer.invoke('google:connect-all'),
    signOut: () => ipcRenderer.invoke('google:sign-out'),
    open: (p) => ipcRenderer.invoke('google:open', p),
    openById: (id) => ipcRenderer.invoke('google:openById', id),
    create: (a) => ipcRenderer.invoke('google:create', a),
    linkInfo: (link) => ipcRenderer.invoke('google:linkInfo', link),
    exportText: (id) => ipcRenderer.invoke('google:exportText', id),
    save: (id, ext, data, base) => ipcRenderer.invoke('google:save', id, ext, data, base),
    list: (opts) => ipcRenderer.invoke('google:list', opts),
    copyInto: (a) => ipcRenderer.invoke('google:copyInto', a),
    pickForFolder: (a) => ipcRenderer.invoke('google:pickForFolder', a)
  }
});
