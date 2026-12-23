// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Your own AI (electron/core/engine/ownAi.cjs): connections to the person's own AI providers and servers; keys stay in main.
  ownAi: (op, args) => ipcRenderer.invoke('ownai', op, args)
});
