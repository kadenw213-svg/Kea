// What Kea's small windows may ask of the service: hand back the person's answer, and list or remove saved
// sign-ins (never read a password).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kea', {
  answer: (value) => ipcRenderer.send('kea:answer', value),
  vaultList: () => ipcRenderer.invoke('kea:vault-list'),
  vaultRemove: (site, username) => ipcRenderer.invoke('kea:vault-remove', site, username)
});
