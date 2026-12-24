// The one thing a saved tool's sandbox page can reach outside itself: a single call to Kea's main process, which
// answers only what the tool declared (saved/bridge.cjs). Strings in, strings out: nothing of Kea's is handed over.
// (A sandboxed preload: it can load nothing but 'electron'.)
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__keaBridge', {
  call: (op, json) => ipcRenderer.invoke('savedTools:bridge', String(op), String(json))
});
