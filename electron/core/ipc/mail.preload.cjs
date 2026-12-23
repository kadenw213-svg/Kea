// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Messages Claude drafted, sent after the person approves (electron/core/connect/mail.cjs).
  mail: {
    status: () => ipcRenderer.invoke('mail:status'),
    connect: () => ipcRenderer.invoke('mail:connect'),
    disconnect: () => ipcRenderer.invoke('mail:disconnect'),
    send: (a) => ipcRenderer.invoke('mail:send', a),
    compose: (a) => ipcRenderer.invoke('mail:compose', a)
  }
});
