// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The feed of dated items every pack publishes into (electron/core/dates/index.cjs).
  dates: {
    items: (q) => ipcRenderer.invoke('dates:items', q),
    sources: () => ipcRenderer.invoke('dates:sources'),
    // cb(source): that publisher's items changed. Returns a function that stops listening.
    onChanged: (cb) => {
      const fn = (_e, source) => cb(source);
      ipcRenderer.on('dates:changed', fn);
      return () => ipcRenderer.removeListener('dates:changed', fn);
    }
  }
});
