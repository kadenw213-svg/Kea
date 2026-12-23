// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines' "On this PC" models (electron/core/engine/local.cjs): the one list, downloads, Kokoro voice, text models.
  pipelinesLocal: (op, args) => ipcRenderer.invoke('pipelines:local', op, args),
  onPipelinesLocalState: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('pipelines:local-state', h);
    return () => ipcRenderer.removeListener('pipelines:local-state', h);
  }
});
