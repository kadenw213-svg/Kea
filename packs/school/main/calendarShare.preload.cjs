// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  calendarShare: {
    status: () => ipcRenderer.invoke('calendarShare:status'),
    on: () => ipcRenderer.invoke('calendarShare:on'),
    off: () => ipcRenderer.invoke('calendarShare:off'),
    now: () => ipcRenderer.invoke('calendarShare:now')
  }
});
