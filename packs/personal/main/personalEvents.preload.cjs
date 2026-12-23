// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  personal: {
    list: () => ipcRenderer.invoke('personal:list'),
    save: (e) => ipcRenderer.invoke('personal:save', e),
    remove: (id) => ipcRenderer.invoke('personal:delete', id)
  }
});
