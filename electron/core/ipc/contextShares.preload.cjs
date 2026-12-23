// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Sharing context folders with other Kea accounts (electron/core/vault/contextShares.cjs, Kea 0.102).
  contextShare: {
    available: () => ipcRenderer.invoke('contextShare:available'),
    preview: (dir) => ipcRenderer.invoke('contextShare:preview', { dir }),
    status: (dir) => ipcRenderer.invoke('contextShare:status', { dir }),
    share: (a) => ipcRenderer.invoke('contextShare:share', a),
    unshare: (a) => ipcRenderer.invoke('contextShare:unshare', a),
    withMe: () => ipcRenderer.invoke('contextShare:withMe'),
    add: (a) => ipcRenderer.invoke('contextShare:add', a),
    leave: (a) => ipcRenderer.invoke('contextShare:leave', a),
    removeFile: (file) => ipcRenderer.invoke('contextShare:removeFile', { file }),
    onProgress: (fn) => {
      const h = (_e, p) => fn(p);
      ipcRenderer.on('contextShare:progress', h);
      return () => ipcRenderer.removeListener('contextShare:progress', h);
    }
  }
});
