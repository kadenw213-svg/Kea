// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Purchases the person approves (electron/core/logins/checkout.cjs): the approval card's answer is taken only from a
  // real press on Kea's own window. Nothing here carries a card: cards go through keaBrowser('saveCard').
  pay: {
    list: () => ipcRenderer.invoke('pay:list'),
    get: (id) => ipcRenderer.invoke('pay:get', id),
    decide: (id, d) => ipcRenderer.invoke('pay:decide', id, d),
    shown: (id, box) => ipcRenderer.invoke('pay:shown', id, box),
    history: () => ipcRenderer.invoke('pay:history'),
    onChanged: (fn) => {
      const h = (_e, v) => fn(v);
      ipcRenderer.on('pay:changed', h);
      return () => ipcRenderer.removeListener('pay:changed', h);
    }
  }
});
