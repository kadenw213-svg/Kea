// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Voice everywhere (electron/core/voice/index.cjs, docs/contracts/stage19.md): the keys and the buttons in Kea's
  // other windows reach the voice code in this window through here.
  voice: {
    hello: () => ipcRenderer.invoke('voice:hello'),
    state: (s) => ipcRenderer.invoke('voice:state', s),
    front: () => ipcRenderer.invoke('voice:front'),
    onCmd: (cb) => {
      const fn = (_e, cmd) => cb(cmd);
      ipcRenderer.on('voice:cmd', fn);
      return () => ipcRenderer.removeListener('voice:cmd', fn);
    }
  }
});
