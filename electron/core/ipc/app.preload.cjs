// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer, webUtils, webFrame }) => ({
  platform: process.platform,
  setZoom: (f) => webFrame.setZoomFactor(f),
  setTitleOverlay: (color, symbolColor) => ipcRenderer.send('app:set-title-overlay', color, symbolColor),
  // A pipeline's teleprompter is open (true) or closed (false): the camera is allowed only in between.
  teleprompterCamera: (on) => ipcRenderer.invoke('media:camera', !!on),
  getPendingOpen: () => ipcRenderer.invoke('app:get-pending-open'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onOpenPaths: (cb) => {
    const fn = (_e, paths) => cb(paths);
    ipcRenderer.on('app:open-paths', fn);
    return () => ipcRenderer.removeListener('app:open-paths', fn);
  },
  onBeforeClose: (cb) => {
    const fn = () => cb();
    ipcRenderer.on('app:before-close', fn);
    return () => ipcRenderer.removeListener('app:before-close', fn);
  },
  confirmClose: () => ipcRenderer.send('app:confirm-close'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateHealth: () => ipcRenderer.invoke('update:health'),
  onUpdateHealth: (cb) => {
    const fn = (_e, h) => cb(h);
    ipcRenderer.on('update:health', fn);
    return () => ipcRenderer.removeListener('update:health', fn);
  },
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdateState: (cb) => {
    const fn = (_e, state) => cb(state);
    ipcRenderer.on('update:state', fn);
    return () => ipcRenderer.removeListener('update:state', fn);
  }
});
