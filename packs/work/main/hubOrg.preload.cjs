// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Work mode: organizations on the Kea Hub (packs/work/main/hubOrg.cjs).
  hubOrg: {
    call: (method, path, body) => ipcRenderer.invoke('hubOrg:call', { method, path, body }),
    saveCsv: (orgId, formId, format) => ipcRenderer.invoke('hubOrg:saveCsv', { orgId, formId, format }),
    events: (from, to) => ipcRenderer.invoke('hubOrg:events', { from, to }),
    saveIcs: (from, to) => ipcRenderer.invoke('hubOrg:saveIcs', { from, to })
  },
  work: {
    pendingJoin: () => ipcRenderer.invoke('work:pendingJoin'),
    onJoinLink: (cb) => {
      const h = (_e, link) => cb(link);
      ipcRenderer.on('work:joinLink', h);
      return () => ipcRenderer.removeListener('work:joinLink', h);
    }
  }
});
