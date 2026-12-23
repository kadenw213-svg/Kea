// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Connect (electron/core/connect/connectFlow.cjs): connect a service by itself, in a Kea window. `run` answers when
  // it ends; its lines arrive on onEvent as { id, ev } meanwhile. No key or password ever comes back.
  connect: {
    run: (id, input) => ipcRenderer.invoke('connect:run', id, input),
    stop: (id) => ipcRenderer.invoke('connect:stop', id),
    answer: (id, askId, value) => ipcRenderer.invoke('connect:answer', id, askId, value),
    onEvent: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('connect:event', h);
      return () => ipcRenderer.removeListener('connect:event', h);
    }
  }
});
