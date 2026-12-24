// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines: triggers on this PC (electron/core/jobs/pipelineTriggers.cjs). The runs themselves are background jobs in
  // main (packs/pipelines/main/run.cjs); the window only shows them.
  pipelineTriggers: {
    setActive: (p, on) => ipcRenderer.invoke('pipelines:triggers:setActive', p, on),
    status: (p) => ipcRenderer.invoke('pipelines:triggers:status', p),
    list: () => ipcRenderer.invoke('pipelines:triggers:list'),
    log: (n) => ipcRenderer.invoke('pipelines:triggers:log', n),
    forget: (p) => ipcRenderer.invoke('pipelines:triggers:forget', p),
    sample: (p, node) => ipcRenderer.invoke('pipelines:triggers:sample', p, node),
    pickGoogle: (kind) => ipcRenderer.invoke('pipelines:triggers:pickGoogle', kind),
    mailAccess: (modify) => ipcRenderer.invoke('pipelines:triggers:mailAccess', modify),
    failed: (info) => ipcRenderer.invoke('pipelines:triggers:failed', info),
    onChanged: (cb) => {
      const fn = () => cb();
      ipcRenderer.on('pipelines:triggers-changed', fn);
      return () => ipcRenderer.removeListener('pipelines:triggers-changed', fn);
    },
    onFocus: (cb) => {
      const fn = (_e, p) => cb(p);
      ipcRenderer.on('pipelines:focus', fn);
      return () => ipcRenderer.removeListener('pipelines:focus', fn);
    }
  }
});
