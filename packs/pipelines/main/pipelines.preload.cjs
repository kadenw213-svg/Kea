// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The Pipelines pack (packs/pipelines/main/index.cjs): one call with the name of what to do, and its events.
  // → { ok: true, value } or { ok: false, error }.
  pipelinesPack: {
    op: (name, args) => ipcRenderer.invoke('pipelines:op', name, args),
    onEvent: (cb) => {
      const fn = (_e, ev) => cb(ev);
      ipcRenderer.on('pipelines:event', fn);
      return () => ipcRenderer.removeListener('pipelines:event', fn);
    }
  }
});
