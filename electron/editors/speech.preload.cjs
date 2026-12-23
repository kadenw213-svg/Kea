// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  speech: {
    state: () => ipcRenderer.invoke('speech:state'),
    download: (id) => ipcRenderer.invoke('speech:download', id),
    pause: (id) => ipcRenderer.invoke('speech:pause', id),
    remove: (id) => ipcRenderer.invoke('speech:delete', id),
    onDownload: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('speech:download', fn);
      return () => ipcRenderer.removeListener('speech:download', fn);
    }
  }
});
