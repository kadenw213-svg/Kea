// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Kea Hub classes (packs/school/main/hubClasses.cjs): each call takes one object and resolves to { ok, value } or { ok: false, error }.
  hubClasses: {
    call: (name, arg) => {
      if (!/^[a-zA-Z]+$/.test(String(name))) throw new Error('bad call');
      return ipcRenderer.invoke(`hubc:${name}`, arg || {});
    },
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('hubc:changed', h);
      return () => ipcRenderer.removeListener('hubc:changed', h);
    },
    onOpen: (cb) => {
      const h = (_e, classId) => cb(classId);
      ipcRenderer.on('hubc:open', h);
      return () => ipcRenderer.removeListener('hubc:open', h);
    }
  }
});
