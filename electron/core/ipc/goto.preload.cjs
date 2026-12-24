// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // "Take me to …" (electron/core/goto/index.cjs, docs/contracts/stage18.md): what was said, answered from the list of
  // everything Kea can open. The answer is { ok, value } or { ok: false, error }.
  goto: (a) => ipcRenderer.invoke('goto:resolve', a)
});
