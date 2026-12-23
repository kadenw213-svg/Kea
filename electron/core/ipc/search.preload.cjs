// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  searchContent: (q, roots) => ipcRenderer.invoke('search:content', q, roots)
});
