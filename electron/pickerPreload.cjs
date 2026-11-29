// The preload of Google's file picker window (drivePicker.cjs): two calls for the picker page on Kea's website, and
// nothing else. The main process answers only while the window is on that page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('keaPicker', {
  config: () => ipcRenderer.invoke('picker:config'),
  done: (result) => ipcRenderer.send('picker:done', result)
});
