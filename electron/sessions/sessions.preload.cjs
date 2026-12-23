// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  // Claude Code and Codex sessions (electron/sessions/index.cjs; opt-in, refused while off).
  sessions: (op, args) => ipcRenderer.invoke('sessions', op, args),
  onSessions: (cb) => {
    const chans = ['sessions:run', 'sessions:removed', 'sessions:prompt', 'sessions:open'];
    const hs = chans.map((c) => {
      const h = (_e, p) => cb(c.slice(9), p);
      ipcRenderer.on(c, h);
      return [c, h];
    });
    return () => hs.forEach(([c, h]) => ipcRenderer.removeListener(c, h));
  }
});
