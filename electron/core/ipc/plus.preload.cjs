// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Kea Plus (electron/core/account/plus.cjs): this account's Plus; paying and managing it open Stripe's pages in the browser.
  plus: {
    status: (a) => ipcRenderer.invoke('plus:status', a || {}),
    checkout: () => ipcRenderer.invoke('plus:checkout'),
    portal: () => ipcRenderer.invoke('plus:portal'),
    cancelWait: () => ipcRenderer.invoke('plus:cancelWait'),
    // Payments setup (the owner's account only): the Stripe key goes to main and on to the Kea account server; nothing is kept.
    owner: () => ipcRenderer.invoke('plus:owner'),
    ownerKey: (a) => ipcRenderer.invoke('plus:ownerKey', a),
    ownerSettings: (a) => ipcRenderer.invoke('plus:ownerSettings', a),
    ownerWebhook: (a) => ipcRenderer.invoke('plus:ownerWebhook', a),
    ownerForget: (a) => ipcRenderer.invoke('plus:ownerForget', a),
    ownerReauth: () => ipcRenderer.invoke('plus:ownerReauth'),
    onChanged: (cb) => {
      const h = (_e, s) => cb(s);
      ipcRenderer.on('plus:changed', h);
      return () => ipcRenderer.removeListener('plus:changed', h);
    }
  }
});
