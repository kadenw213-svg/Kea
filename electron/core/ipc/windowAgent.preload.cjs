// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  windowAgent: {
    read: () => ipcRenderer.invoke('window:read'),
    click: (text) => ipcRenderer.invoke('window:click', text),
    type: (label, value) => ipcRenderer.invoke('window:type', label, value)
  }
});
