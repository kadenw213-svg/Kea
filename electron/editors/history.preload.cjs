// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  history: {
    list: (p) => ipcRenderer.invoke('history:list', p),
    read: (p, id) => ipcRenderer.invoke('history:read', p, id),
    snapshot: (p, label) => ipcRenderer.invoke('history:snapshot', p, label),
    label: (p, id, label) => ipcRenderer.invoke('history:label', p, id, label),
    remove: (p, id) => ipcRenderer.invoke('history:delete', p, id),
    usage: () => ipcRenderer.invoke('history:usage'),
    clear: () => ipcRenderer.invoke('history:clear'),
    openFolder: () => ipcRenderer.invoke('history:open-folder')
  },
  recovery: {
    put: (meta, data) => ipcRenderer.invoke('recovery:put', meta, data),
    drop: (tabId) => ipcRenderer.invoke('recovery:drop', tabId),
    list: () => ipcRenderer.invoke('recovery:list'),
    read: (tabId) => ipcRenderer.invoke('recovery:read', tabId)
  }
});
