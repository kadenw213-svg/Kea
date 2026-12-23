// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Kea's own web search for an AI that can't search (electron/core/tools/builtin/freeSearch.cjs, Kea 0.186).
  freeSearch: (query, o) => ipcRenderer.invoke('freeSearch:search', query, o)
});
