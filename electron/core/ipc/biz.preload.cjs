// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Business steps (electron/core/tools/builtin/biz.cjs): Google Sheets rows, Drive upload, calendar items, named folders.
  pipelinesBiz: (op, args) => ipcRenderer.invoke('pipelines:biz', op, args)
});
