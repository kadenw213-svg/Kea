// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // KeaS servers joined with a server pass (electron/core/connect/servers.cjs), and where things sync (electron/core/account/syncChoice.cjs).
  servers: {
    list: () => ipcRenderer.invoke('servers:list'),
    join: (a) => ipcRenderer.invoke('servers:join', a),
    again: (serverId) => ipcRenderer.invoke('servers:again', { serverId }),
    remove: (serverId) => ipcRenderer.invoke('servers:remove', { serverId }),
    parse: (text) => ipcRenderer.invoke('servers:parse', { text }),
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('servers:changed', h);
      return () => ipcRenderer.removeListener('servers:changed', h);
    }
  }
});
