// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // The Kea engine (electron/editors/engine.cjs): native GPU/CPU compute in a utility process.
  engine: {
    status: () => ipcRenderer.invoke('engine:status'),
    resetGpu: () => ipcRenderer.invoke('engine:resetGpu'),
    segment: (type, id, rgba, width, height, accel) => ipcRenderer.invoke('engine:segment', type, id, rgba, width, height, accel),
    faces: (id, rgba, width, height, accel) => ipcRenderer.invoke('engine:faces', id, rgba, width, height, accel),
    transcribe: (repo, audio, englishOnly, timestamps) => ipcRenderer.invoke('engine:transcribe', repo, audio, englishOnly, timestamps)
  }
});
