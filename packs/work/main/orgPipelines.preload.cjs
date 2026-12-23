// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Organization pipelines: this PC as an organization's main or backup runner, approving changes (packs/work/main/orgPipelines.cjs).
  orgPipelines: {
    overview: () => ipcRenderer.invoke('orgPipelines:overview'),
    setRole: (orgId, role) => ipcRenderer.invoke('orgPipelines:setRole', orgId, role),
    setBackupAfter: (orgId, minutes) => ipcRenderer.invoke('orgPipelines:setBackupAfter', orgId, minutes),
    approve: (orgId, pipelineId, sha) => ipcRenderer.invoke('orgPipelines:approve', orgId, pipelineId, sha),
    status: () => ipcRenderer.invoke('orgPipelines:status')
  }
});
