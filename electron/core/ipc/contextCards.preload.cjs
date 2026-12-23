// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Context cards for Kea's AI (electron/core/vault/contextCards.cjs).
  contextCards: {
    list: (scope) => ipcRenderer.invoke('cards:list', scope),
    save: (scope, card) => ipcRenderer.invoke('cards:save', scope, card),
    remove: (scope, card) => ipcRenderer.invoke('cards:remove', scope, card),
    loadMap: (scope) => ipcRenderer.invoke('cards:loadMap', scope),
    saveMap: (scope, data) => ipcRenderer.invoke('cards:saveMap', scope, data)
  }
});
