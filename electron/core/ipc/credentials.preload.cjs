// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
  credentials: {
    list: () => ipcRenderer.invoke('credentials:list'),
    set: (input) => ipcRenderer.invoke('credentials:set', input),
    remove: (name) => ipcRenderer.invoke('credentials:remove', name),
    // (Sign in with a service: the browser opens, and the tokens stay in the main process.)
    oauthPresets: () => ipcRenderer.invoke('credentials:oauth-presets'),
    oauthConnect: (input) => ipcRenderer.invoke('credentials:oauth-connect', input),
    // (Kea 0.143: paste any key, and connect an MCP server by its address, signing in when it asks.)
    services: () => ipcRenderer.invoke('credentials:services'),
    recognize: (text) => ipcRenderer.invoke('credentials:recognize', text),
    quickAdd: (input) => ipcRenderer.invoke('credentials:quick-add', input),
    mcpConnect: (input) => ipcRenderer.invoke('credentials:mcp-connect', input),
    mcpKnown: () => ipcRenderer.invoke('credentials:mcp-known'),
    // (Kea 0.150: a key for one site, MCP servers and saved APIs kept in the profile, and the connection doctor.)
    addForSite: (input) => ipcRenderer.invoke('credentials:add-for-site', input),
    storeGet: (kind) => ipcRenderer.invoke('credentials:store-get', kind),
    storePut: (kind, list) => ipcRenderer.invoke('credentials:store-put', kind, list),
    doctor: (only) => ipcRenderer.invoke('credentials:doctor', only)
  }
});
