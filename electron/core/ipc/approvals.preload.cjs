// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Approvals on the phone (electron/core/tools/outbox/approvals/index.cjs): a decision is taken only from a real click here, or the
  // phone app's signed answer.
  approvals: {
    open: (input) => ipcRenderer.invoke('approvals:open', input),
    decide: (id, d) => ipcRenderer.invoke('approvals:decide', id, d),
    cancel: (id) => ipcRenderer.invoke('approvals:cancel', id),
    get: (id) => ipcRenderer.invoke('approvals:get', id),
    list: () => ipcRenderer.invoke('approvals:list'),
    phones: () => ipcRenderer.invoke('approvals:phones'),
    trustPhone: (code) => ipcRenderer.invoke('approvals:trust-phone', code),
    forgetPhone: (code) => ipcRenderer.invoke('approvals:forget-phone', code),
    onDecided: (fn) => {
      const h = (_e, r) => fn(r);
      ipcRenderer.on('approvals:decided', h);
      return () => ipcRenderer.removeListener('approvals:decided', h);
    },
    onChanged: (fn) => {
      const h = () => fn();
      ipcRenderer.on('approvals:changed', h);
      return () => ipcRenderer.removeListener('approvals:changed', h);
    }
  }
});
