// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  listDir: (dir, opts) => ipcRenderer.invoke('fs:list', dir, opts),
  searchDir: (dir, q, opts) => ipcRenderer.invoke('fs:search', dir, q, opts),
  statMany: (paths) => ipcRenderer.invoke('fs:stat-many', paths),
  knownFolders: () => ipcRenderer.invoke('fs:known-folders'),
  testRunFolder: () => ipcRenderer.invoke('fs:test-run-folder'),
  openFolderDialog: () => ipcRenderer.invoke('dialog:open-folder'),
  // Context folders (Kea 0.101.2): add and remove their files in Kea.
  context: {
    pickFiles: (opts) => ipcRenderer.invoke('context:pick-files', opts),
    copyIn: (dir, paths) => ipcRenderer.invoke('context:copy-in', dir, paths),
    trash: (p) => ipcRenderer.invoke('context:trash', p)
  },
  openPath: (p) => ipcRenderer.invoke('shell:open-path', p),
  clearPreviews: () => ipcRenderer.invoke('preview:clear'),
  clearMeta: () => ipcRenderer.invoke('meta:clear'),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  sysinfo: () => ipcRenderer.invoke('app:sysinfo'),
  getPreview: (p) => ipcRenderer.invoke('preview:get', p),
  setPreview: (p, preview) => ipcRenderer.invoke('preview:set', p, preview),
  getMeta: () => ipcRenderer.invoke('meta:all'),
  setMeta: (p, patch) => ipcRenderer.invoke('meta:set', p, patch),
  homeSettings: () => ipcRenderer.invoke('home:settings'),
  setHomeSettings: (patch) => ipcRenderer.invoke('home:set-settings', patch),
  detectDrives: () => ipcRenderer.invoke('drives:detect'),
  connectDrive: (id) => ipcRenderer.invoke('drives:connect', id),
  onDriveProgress: (cb) => {
    const fn = (_e, m) => cb(m);
    ipcRenderer.on('drives:progress', fn);
    return () => ipcRenderer.removeListener('drives:progress', fn);
  }
});
