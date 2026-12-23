// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  fontFile: (family, bold, italic) => ipcRenderer.invoke('fonts:file', family, bold, italic)
});
