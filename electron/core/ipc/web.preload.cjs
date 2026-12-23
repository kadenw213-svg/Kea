// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines' web steps (electron/core/connect/web.cjs): HTTP, Fetch page, the Web agent's browser. Sign-in values stay
  // in the main process.
  pipelinesWeb: (op, args) => ipcRenderer.invoke('pipelines:web', op, args)
});
