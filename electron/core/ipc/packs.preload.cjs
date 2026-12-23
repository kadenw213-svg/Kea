// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Packs (electron/core/packs/loader.cjs): which are in this copy of Kea, which are on, and the switch.
  packs: {
    op: (op, args) => ipcRenderer.invoke('packs:op', op, args),
    onChanged: (cb) => {
      const fn = (_e, list) => cb(list);
      ipcRenderer.on('packs:changed', fn);
      return () => ipcRenderer.removeListener('packs:changed', fn);
    }
  }
});
