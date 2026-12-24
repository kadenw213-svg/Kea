// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => {
  const on = (channel) => (cb) => {
    const fn = (_e, ev) => cb(ev);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  };
  // Stage 11 (electron/core/brain, core/playbooks, core/tools/outbox; docs/contracts/stage11.md). Every call answers
  // { ok: true, value } or { ok: false, error }.
  return {
    // Research runs: background jobs whose findings are kept in the project's notes.
    research: {
      list: (a) => ipcRenderer.invoke('research:list', a),
      get: (id) => ipcRenderer.invoke('research:get', id),
      start: (input, chat) => ipcRenderer.invoke('research:start', input, chat),
      onEvent: on('research:event')
    },
    // The project brain: what it last tidied in a project's notes (with the run to undo), and a pass now.
    brain: {
      status: (a) => ipcRenderer.invoke('brain:status', a),
      tidy: (a) => ipcRenderer.invoke('brain:tidy', a),
      onEvent: on('brain:event')
    },
    // The daily briefing's data: what's due and what ran since the person last looked.
    briefing: {
      get: (q) => ipcRenderer.invoke('briefing:get', q),
      seen: () => ipcRenderer.invoke('briefing:seen')
    },
    // Playbooks: the rules Kea answers people by, with their draft-only days, limits and the kill switch.
    playbooks: {
      list: (a) => ipcRenderer.invoke('playbooks:list', a),
      get: (a) => ipcRenderer.invoke('playbooks:get', a),
      save: (a) => ipcRenderer.invoke('playbooks:save', a),
      switch: (a) => ipcRenderer.invoke('playbooks:switch', a),
      onEvent: on('playbooks:event')
    },
    // The outbox: everything that waits for the person's yes before it goes out, in one list.
    outbox: {
      list: (q) => ipcRenderer.invoke('outbox:list', q),
      decide: (id, d) => ipcRenderer.invoke('outbox:decide', id, d),
      edit: (id, text) => ipcRenderer.invoke('outbox:edit', id, text),
      retry: (id) => ipcRenderer.invoke('outbox:retry', id),
      remove: (id) => ipcRenderer.invoke('outbox:remove', id),
      onEvent: on('outbox:event')
    }
  };
};
