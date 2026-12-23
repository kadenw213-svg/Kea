// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The post queue (electron/core/tools/builtin/social/index.cjs): posting only after a real Approve.
  social: {
    platforms: () => ipcRenderer.invoke('social:platforms'),
    folders: () => ipcRenderer.invoke('social:folders'),
    list: (folder) => ipcRenderer.invoke('social:list', folder),
    add: (folder, item) => ipcRenderer.invoke('social:add', folder, item),
    approve: (folder, id) => ipcRenderer.invoke('social:approve', folder, id),
    approveDay: (folder, day) => ipcRenderer.invoke('social:approve-day', folder, day),
    reject: (folder, id) => ipcRenderer.invoke('social:reject', folder, id),
    editCaption: (folder, id, caption) => ipcRenderer.invoke('social:edit-caption', folder, id, caption),
    reschedule: (folder, id, at) => ipcRenderer.invoke('social:reschedule', folder, id, at),
    retry: (folder, id) => ipcRenderer.invoke('social:retry', folder, id),
    allowAuto: (folder, id, perDay) => ipcRenderer.invoke('social:allow-auto', folder, id, perDay),
    stopAuto: (id) => ipcRenderer.invoke('social:stop-auto', id),
    autoList: () => ipcRenderer.invoke('social:auto-list'),
    stats: (folder) => ipcRenderer.invoke('social:stats', folder),
    pollNow: (folder) => ipcRenderer.invoke('social:poll-now', folder),
    onChanged: (fn) => {
      const h = (_e, p) => fn(p);
      ipcRenderer.on('social:changed', h);
      return () => ipcRenderer.removeListener('social:changed', h);
    }
  }
});
