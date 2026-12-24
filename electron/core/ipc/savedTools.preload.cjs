// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => {
  const on = (channel) => (cb) => {
    const fn = (_e, ev) => cb(ev);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  };
  return {
    // Tools the AI built and saved (electron/core/tools/saved, docs/contracts/stage7.md): the list for Connections.
    // Every call answers { ok: true, value } or { ok: false, error }.
    savedTools: {
      list: () => ipcRenderer.invoke('savedTools:list'),
      remove: (id) => ipcRenderer.invoke('savedTools:remove', id),
      retest: (id) => ipcRenderer.invoke('savedTools:retest', id),
      onEvent: on('savedTools:event')
    },
    // What each connection may do and may spend (electron/core/connect/caps.cjs).
    connectionLimits: {
      list: () => ipcRenderer.invoke('connLimits:list'),
      get: (name) => ipcRenderer.invoke('connLimits:get', name),
      set: (name, change) => ipcRenderer.invoke('connLimits:set', name, change),
      onEvent: on('connLimits:event')
    },
    // What Kea couldn't do (electron/core/tools/gaps.cjs).
    gaps: {
      list: (a) => ipcRenderer.invoke('gaps:list', a),
      remove: (id) => ipcRenderer.invoke('gaps:remove', id),
      onEvent: on('gaps:event')
    }
  };
};
