// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines' sending steps (electron/core/connect/outbound.cjs): Gmail and secret web addresses, read only in main.
  pipelinesOutbound: (op, args) => ipcRenderer.invoke('pipelines:outbound', op, args)
});
