// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The MCP control server (electron/core/tools): the main process asks the renderer to run an editor tool or read editor
  // state for a connected outside app, and the renderer answers on the same call id. Plus the Settings "Connect an
  // app" surface (turn the server on, mint/revoke per-app tokens) and an activity feed for the "controlling Kea" chip.
  control: {
    onRequest: (cb) => {
      const h = (_e, req) => cb(req);
      ipcRenderer.on('kea-control:req', h);
      return () => ipcRenderer.removeListener('kea-control:req', h);
    },
    respond: (callId, result) => ipcRenderer.send('kea-control:res', { callId, ...result }),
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
