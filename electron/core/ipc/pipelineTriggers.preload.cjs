// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Pipelines: triggers on this PC (electron/core/jobs/pipelineTriggers.cjs) and Connections (electron/core/connect/credentials.cjs; the
  // page can add, list names and remove, never read a secret back).
  pipelineTriggers: {
    setActive: (p, on) => ipcRenderer.invoke('pipelines:triggers:setActive', p, on),
    status: (p) => ipcRenderer.invoke('pipelines:triggers:status', p),
    list: () => ipcRenderer.invoke('pipelines:triggers:list'),
    log: (n) => ipcRenderer.invoke('pipelines:triggers:log', n),
    forget: (p) => ipcRenderer.invoke('pipelines:triggers:forget', p),
    sample: (p, node) => ipcRenderer.invoke('pipelines:triggers:sample', p, node),
    pickGoogle: (kind) => ipcRenderer.invoke('pipelines:triggers:pickGoogle', kind),
    mailAccess: (modify) => ipcRenderer.invoke('pipelines:triggers:mailAccess', modify),
    hello: () => ipcRenderer.invoke('pipelines:triggers:hello'),
    took: (id) => ipcRenderer.invoke('pipelines:triggers:took', id),
    needs: (id, message, name) => ipcRenderer.invoke('pipelines:triggers:needs', id, message, name),
    finished: (id, r) => ipcRenderer.invoke('pipelines:triggers:finished', id, r),
    notify: (a) => ipcRenderer.invoke('pipelines:triggers:notify', a),
    failed: (info) => ipcRenderer.invoke('pipelines:triggers:failed', info),
    onFire: (cb) => {
      const fn = (_e, ev) => cb(ev);
      ipcRenderer.on('pipelines:fire', fn);
      return () => ipcRenderer.removeListener('pipelines:fire', fn);
    },
    onChanged: (cb) => {
      const fn = () => cb();
      ipcRenderer.on('pipelines:triggers-changed', fn);
      return () => ipcRenderer.removeListener('pipelines:triggers-changed', fn);
    },
    onFocus: (cb) => {
      const fn = (_e, p) => cb(p);
      ipcRenderer.on('pipelines:focus', fn);
      return () => ipcRenderer.removeListener('pipelines:focus', fn);
    },
    onStop: (cb) => {
      const fn = (_e, id) => cb(id);
      ipcRenderer.on('pipelines:stop', fn);
      return () => ipcRenderer.removeListener('pipelines:stop', fn);
    }
  }
});
