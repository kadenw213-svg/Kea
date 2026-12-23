// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  ai: {
    state: () => ipcRenderer.invoke('ai:state'),
    setSettings: (patch) => ipcRenderer.invoke('ai:set-settings', patch),
    resetSettings: () => ipcRenderer.invoke('ai:reset-settings'),
    download: (tier) => ipcRenderer.invoke('ai:download', tier),
    pauseDownload: (tier) => ipcRenderer.invoke('ai:pause-download', tier),
    deleteModel: (tier) => ipcRenderer.invoke('ai:delete-model', tier),
    generate: (req) => ipcRenderer.invoke('ai:generate', req),
    stop: (id) => ipcRenderer.invoke('ai:stop', id),
    count: (text) => ipcRenderer.invoke('ai:count', text),
    benchmark: () => ipcRenderer.invoke('ai:benchmark'),
    onEvent: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('ai:event', fn);
      return () => ipcRenderer.removeListener('ai:event', fn);
    },
    onDownload: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('ai:download', fn);
      return () => ipcRenderer.removeListener('ai:download', fn);
    }
  }
});
