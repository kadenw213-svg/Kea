// Saved tools on this PC (docs/contracts/stage7.md): the store over the vault's _tools, the sandbox, the network and
// the connections' keys put together, the two registry families, and the window's calls ("savedTools:*").
// The parts know nothing of Electron (store.cjs, bridge.cjs, tools.cjs); the sandbox is the one that does.
'use strict';
const path = require('path');
const { createStore } = require('./store.cjs');
const { createSaved, when } = require('./tools.cjs');

let here = null;
let deps = { getWindow: () => null, log: () => {} };
const get = () => here;

/**
 * Put the parts together and add the families to a registry.
 *   o.root()      the vault's root          o.profile     the profile folder
 *   o.sandbox     (run) => result           o.registry    core/tools registry
 *   o.connected(name), o.connection(name, host), o.caps, o.request, o.applyAuth, o.log, o.onChange()
 */
function open(o) {
  const net = require('../../connect/net.cjs');
  const store = createStore({ root: o.root, profile: o.profile, now: o.now });
  const saved = createSaved({
    store,
    sandbox: o.sandbox,
    request: o.request || net.request,
    applyAuth: o.applyAuth || net.applyAuth,
    connection: o.connection,
    connected: o.connected,
    caps: o.caps,
    scratch: () => path.join(o.profile, 'core', 'saved-tools', 'scratch'),
    log: o.log
  });
  // (After a save, an edit or a removal the window's list is told.)
  const told = (r) => (o.onChange?.(), r);
  const manage = saved.manage.map((t) => (t.effect === 'read' ? t : { ...t, run: async (input, ctx) => told(await t.run(input, ctx)) }));
  o.registry.add('saved-tools', manage, { tags: ['saved'], when });
  // (Listed each time: a tool saved a moment ago, in any chat, is there for the next call.)
  o.registry.add('saved', () => saved.toolRecords(), { host: 'sandbox', source: 'saved', tags: ['saved'], when });
  return { store, ...saved };
}

function register(ipcMain, o = {}) {
  deps = { ...deps, ...o };
  const { app } = require('electron');
  const { handleApp } = require('../../ipc/ipcGuard.cjs');
  const tools = require('../index.cjs');
  const credAdapter = require('../../connect/credAdapter.cjs');
  const names = () => {
    try {
      return require('../../connect/credentials.cjs').list().map((c) => String(c.name).toLowerCase());
    } catch {
      return [];
    }
  };
  const changed = () => {
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('savedTools:event', { type: 'changed' });
  };
  here = open({
    root: () => require('../../vault/spaces.cjs').homeHere(),
    profile: app.getPath('userData'),
    sandbox: (run) => require('./sandbox.cjs').run(run),
    registry: tools.registry,
    connected: (name) => names().includes(String(name).toLowerCase()),
    connection: (name, host) => credAdapter.getConnection(name, host),
    caps: require('../../connect/caps.cjs').main(),
    log: deps.log,
    onChange: changed
  });

  const wrap = (f) => async (_e, ...a) => {
    try {
      return { ok: true, value: await f(...a) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  };
  // (For the Connections place: what was saved, removing one, testing one again. Writing one is the AI's, in a chat.)
  handleApp(ipcMain, 'savedTools:list', wrap(() => here.list()));
  handleApp(ipcMain, 'savedTools:remove', wrap((id) => (here.remove(String(id || '')), changed(), true)));
  handleApp(ipcMain, 'savedTools:retest', wrap(async (id) => (await here.retest(String(id || '')), changed(), here.list().find((t) => t.id === String(id)) || null)));
  // Tools that arrived by sync, or were changed by hand, are tested once Kea is up. Never in a hidden worker copy.
  if (!process.env.KEA_WORKER_JOB)
    setTimeout(() => {
      try {
        here.refresh();
      } catch (e) {
        deps.log('saved-tools', 'the saved tools couldn’t be checked:', String((e && e.message) || e));
      }
    }, 5000).unref?.();
}

module.exports = { register, open, get };
