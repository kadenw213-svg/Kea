// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Approximate Claude usage on this PC (electron/core/governor/usageTally.cjs, Kea 0.101).
  usage: {
    summary: (days) => ipcRenderer.invoke('usage:summary', days),
    add: (a) => ipcRenderer.invoke('usage:add', a),
    forget: () => ipcRenderer.invoke('usage:forget')
  }
});
