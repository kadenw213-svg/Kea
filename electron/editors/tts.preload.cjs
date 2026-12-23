// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  tts: {
    voices: () => ipcRenderer.invoke('tts:voices'),
    speak: (text, voice, rate) => ipcRenderer.invoke('tts:speak', text, voice, rate),
    stop: () => ipcRenderer.invoke('tts:stop')
  }
});
