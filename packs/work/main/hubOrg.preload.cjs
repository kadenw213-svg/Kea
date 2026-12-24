// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Work mode: organizations, on this PC or on their owner's (packs/work/main/hubOrg.cjs).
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
    },
    // Organizations that live on this PC (packs/work/main/index.cjs): whether staff can reach them, Payroll's window,
    // and moving one to another PC.
    host: () => ipcRenderer.invoke('work:host'),
    payroll: {
      status: (orgId) => ipcRenderer.invoke('work:payroll:status', { orgId }),
      open: (orgId) => ipcRenderer.invoke('work:payroll:open', { orgId }),
      setup: (orgId, passphrase) => ipcRenderer.invoke('work:payroll:setup', { orgId, passphrase }),
      unlock: (orgId, passphrase) => ipcRenderer.invoke('work:payroll:unlock', { orgId, passphrase })
    },
    exportOrg: (orgId, move) => ipcRenderer.invoke('work:org:export', { orgId, move }),
    importOrg: () => ipcRenderer.invoke('work:org:import')
  }
});
