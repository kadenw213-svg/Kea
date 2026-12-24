// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Kea's chats, kept on this PC by project (electron/core/chats, docs/contracts/stage5.md). One channel; the answer
  // is { ok, value } or { ok: false, error }.
  chats: (op, args) => ipcRenderer.invoke('chats:op', op, args),
  // { type: 'changed', id? }. Returns a function that stops listening.
  onChats: (cb) => {
    const fn = (_e, ev) => cb(ev);
    ipcRenderer.on('chats:event', fn);
    return () => ipcRenderer.removeListener('chats:event', fn);
  }
});
