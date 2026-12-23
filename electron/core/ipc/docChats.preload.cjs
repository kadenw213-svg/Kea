// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Each document's sidebar conversation, kept on this PC (electron/core/chat/docChats.cjs).
  docChats: (op, args) => ipcRenderer.invoke('docchats', op, args)
});
