// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Other apps using Kea (electron/core/tools/server.cjs): the Settings "Connect an app" surface (turn the server on,
  // mint/revoke per-app tokens) and an activity feed for the "controlling Kea" chip.
  control: {
    status: () => ipcRenderer.invoke('control:status'),
    setEnabled: (on) => ipcRenderer.invoke('control:set-enabled', on),
    addClient: (name) => ipcRenderer.invoke('control:add-client', name),
    revokeClient: (id) => ipcRenderer.invoke('control:revoke-client', id),
    onActivity: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('control:activity', h);
      return () => ipcRenderer.removeListener('control:activity', h);
    }
  }
});
