// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Kea cloud: documents in the person's Kea storage (electron/core/account/keaCloud.cjs).
  keaCloud: {
    status: () => ipcRenderer.invoke('keaCloud:status'),
    states: (paths) => ipcRenderer.invoke('keaCloud:states', { paths }),
    newPath: (name) => ipcRenderer.invoke('keaCloud:newPath', { name }),
    rename: (path, name) => ipcRenderer.invoke('keaCloud:rename', { path, name }),
    remove: (path) => ipcRenderer.invoke('keaCloud:remove', { path }),
    syncNow: () => ipcRenderer.invoke('keaCloud:syncNow'),
    open: () => ipcRenderer.invoke('keaCloud:open'),
    keepCopy: (path) => ipcRenderer.invoke('keaCloud:keepCopy', { path }),
    log: () => ipcRenderer.invoke('keaCloud:log'),
    projects: () => ipcRenderer.invoke('keaCloud:projects'),
    /** Files another device changed came down (Kea 0.116): { files: [full paths] }. Returns an unsubscribe. */
    onChanged: (fn) => {
      const h = (_e, payload) => fn(payload);
      ipcRenderer.on('kea-cloud:changed', h);
      return () => ipcRenderer.removeListener('kea-cloud:changed', h);
    }
  }
});
