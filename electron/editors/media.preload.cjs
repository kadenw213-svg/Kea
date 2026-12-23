// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The video editor: stream big media files from disk, and write exports as they're rendered (electron/editors/media.cjs).
  video: {
    mediaUrl: (p) => ipcRenderer.sendSync('video:media-url', p),
    openWrite: (p) => ipcRenderer.invoke('video:open-write', p),
    writeAt: (id, position, data) => ipcRenderer.invoke('video:write-at', id, position, data),
    closeWrite: (id, abort) => ipcRenderer.invoke('video:close-write', id, abort),
    indexGet: (key) => ipcRenderer.invoke('video:index-get', key),
    indexSet: (key, json) => ipcRenderer.invoke('video:index-set', key, json)
  }
});
