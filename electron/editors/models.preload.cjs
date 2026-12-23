// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // On-device AI models (segmentation, …): download/cache/run locally (electron/editors/models.cjs).
  models: {
    state: (type) => ipcRenderer.invoke('models:state', type),
    download: (type, id) => ipcRenderer.invoke('models:download', type, id),
    pause: (type, id) => ipcRenderer.invoke('models:pause', type, id),
    remove: (type, id) => ipcRenderer.invoke('models:delete', type, id),
    onDownload: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('models:download', h);
      return () => ipcRenderer.removeListener('models:download', h);
    }
  }
});
