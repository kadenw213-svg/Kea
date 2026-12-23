// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  present: {
    screens: () => ipcRenderer.invoke('present:screens'),
    open: (html, start) => ipcRenderer.invoke('present:open', html, start),
    goto: (i, type, dur, dir) => ipcRenderer.invoke('present:goto', i, type, dur, dir),
    close: () => ipcRenderer.invoke('present:close'),
    onClosed: (cb) => {
      const fn = () => cb();
      ipcRenderer.on('present:closed', fn);
      return () => ipcRenderer.removeListener('present:closed', fn);
    }
  }
});
