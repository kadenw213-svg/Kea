// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Webhook and Kea form triggers, and the PCs that run pipelines while this one is off (electron/core/account/pipelineRemote.cjs).
  pipelineRemote: {
    availability: () => ipcRenderer.invoke('pipelines:remote:availability'),
    create: (a) => ipcRenderer.invoke('pipelines:remote:create', a),
    info: (id) => ipcRenderer.invoke('pipelines:remote:info', id),
    rotate: (id) => ipcRenderer.invoke('pipelines:remote:rotate', id),
    setSigned: (id, on) => ipcRenderer.invoke('pipelines:remote:setSigned', id, on),
    remove: (id) => ipcRenderer.invoke('pipelines:remote:remove', id),
    test: (id) => ipcRenderer.invoke('pipelines:remote:test', id),
    runners: () => ipcRenderer.invoke('pipelines:remote:runners'),
    setRunner: (on, name) => ipcRenderer.invoke('pipelines:remote:setRunner', on, name),
    removeRunner: (id) => ipcRenderer.invoke('pipelines:remote:removeRunner', id),
    runs: (n) => ipcRenderer.invoke('pipelines:remote:runs', n),
    sendRun: (a) => ipcRenderer.invoke('pipelines:remote:sendRun', a),
    jobs: (n) => ipcRenderer.invoke('pipelines:remote:jobs', n),
    cancelJob: (id) => ipcRenderer.invoke('pipelines:remote:cancelJob', id),
    setTakeRuns: (on) => ipcRenderer.invoke('pipelines:remote:setTakeRuns', on)
  }
});
