// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => {
  const on = (channel) => (cb) => {
    const fn = (_e, ev) => cb(ev);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  };
  return {
    // Background jobs (electron/core/jobs, docs/contracts/stage10.md): work a chat handed off so it can keep talking.
    // Every call answers { ok: true, value } or { ok: false, error }.
    jobs: {
      list: (a) => ipcRenderer.invoke('jobs:list', a),
      status: (id) => ipcRenderer.invoke('jobs:status', id),
      start: (input, chat) => ipcRenderer.invoke('jobs:start', input, chat),
      send: (id, message, a) => ipcRenderer.invoke('jobs:send', id, message, a),
      stop: (id) => ipcRenderer.invoke('jobs:stop', id),
      answer: (id, text) => ipcRenderer.invoke('jobs:answer', id, text),
      adopt: (id, chat) => ipcRenderer.invoke('jobs:adopt', id, chat),
      // { type, job, text? }: started, progress, question, done… Returns a function that stops listening.
      onEvent: on('jobs:event')
    },
    // The governor (electron/core/governor): each engine's limits, the budget for the chat, the Usage page's data.
    governor: {
      state: () => ipcRenderer.invoke('governor:state'),
      usage: (days) => ipcRenderer.invoke('governor:usage', days),
      onEvent: on('governor:event')
    },
    // The run log (electron/core/runlog): what each run did and changed, and undo for a run or a step.
    runs: {
      list: (a) => ipcRenderer.invoke('runlog:list', a),
      get: (id) => ipcRenderer.invoke('runlog:get', id),
      undo: (id, a) => ipcRenderer.invoke('runlog:undo', id, a),
      onEvent: on('runlog:event')
    }
  };
};
