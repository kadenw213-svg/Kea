// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines' Generate steps (electron/core/tools/builtin/generate/): provider jobs; keys stay in the main process.
  pipelinesGen: (op, args) => ipcRenderer.invoke('pipelines:gen', op, args)
});
