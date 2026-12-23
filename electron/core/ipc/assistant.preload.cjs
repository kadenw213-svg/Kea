// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  assistant: {
    status: () => ipcRenderer.invoke('assistant:status'),
    setKey: (key) => ipcRenderer.invoke('assistant:set-key', key),
    send: (id, req) => ipcRenderer.invoke('assistant:send', id, req),
    rate: (r) => ipcRenderer.invoke('ai:rate', r),
    stop: (id) => ipcRenderer.invoke('assistant:stop', id),
    capture: (rect) => ipcRenderer.invoke('assistant:capture', rect),
    onEvent: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('assistant:event', h);
      return () => ipcRenderer.removeListener('assistant:event', h);
    },
    // On the student's Claude plan (Claude Code) instead of an API key.
    planStatus: () => ipcRenderer.invoke('assistant:plan-status'),
    planSignIn: () => ipcRenderer.invoke('assistant:plan-signin'),
    planSend: (id, req) => ipcRenderer.invoke('assistant:plan-send', id, req),
    planStop: (id) => ipcRenderer.invoke('assistant:plan-stop', id),
    planUsage: () => ipcRenderer.invoke('assistant:plan-usage-get'),
    planUsageRefresh: () => ipcRenderer.invoke('assistant:plan-usage-refresh'),
    connectors: () => ipcRenderer.invoke('assistant:connectors'),
    onPlanEvent: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('assistant:plan-event', h);
      return () => ipcRenderer.removeListener('assistant:plan-event', h);
    },
    onPlanUsage: (cb) => {
      const h = (_e, u) => cb(u);
      ipcRenderer.on('assistant:plan-usage', h);
      return () => ipcRenderer.removeListener('assistant:plan-usage', h);
    }
  }
});
