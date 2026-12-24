// The Work pack's main entry (docs/contracts/stage4.md, section 3; docs/contracts/stage13.md). Everything Work does in
// the main process starts here when the pack is turned on, and is taken back when it is turned off: the organizations
// that live on this PC (the org engine, one database each), the connection that lets their staff reach them through
// the Kea account server, Payroll, the page's calls, and Work's dated items in the core's feed.
'use strict';
const path = require('path');
const api = require('../../../electron/core/packs/api.cjs');

module.exports = {
  activate(ctx) {
    const hubOrg = require('./hubOrg.cjs');
    const hub = api.hub;
    // The page: window.api.hubOrg (organizations, the to-do box, shifts).
    hubOrg.register(ctx.ipc);
    // Shifts, the organization's class sessions and expiring certifications, for any calendar that draws the feed.
    ctx.dates.provide(() => hubOrg.datedItems());

    let W = null, win = null, stopped = false;
    const log = (...a) => ctx.log?.(...a);
    const signedIn = () => { try { return !!hub.signedIn(); } catch { return false; } };
    const ready = (async () => {
      const { createHost } = require('./host/orgHost.cjs');
      const { createRelay } = require('./host/relay.cjs');
      const { createVaults } = require('./host/vault.cjs');
      const dir = ctx.dataDir();
      const host = await createHost({ dir: ctx.dataDir('orgs'), log, publicBase: () => { try { return hub.url(); } catch { return null; } } });
      const relay = createRelay({ host, log, signedIn, account: () => hub.cached?.() ?? null, req: (m, p, body, o) => hub.req(m, p, body, o) });
      const vaults = createVaults({ host, log, onLocked: () => win?.close() });
      if (stopped) { await host.close(); return null; }
      W = { host, relay, vaults, dir };
      hubOrg.setWork(W);
      relay.start();
      ctx.tools?.add('work', require('./tools.cjs').records({ host, vaults }));
      return W;
    })().catch((e) => { log('Work couldn’t start its organizations:', e?.stack || e); return null; });
    const need = async () => (await ready) || (() => { throw new Error('Work couldn’t open the organizations on this computer. Restart Kea; if it keeps happening, send a problem report.'); })();
    const payrollWindow = async () => {
      const w = await need();
      // (Electron's parts only here, so the rest of Work loads in the tests without a window.)
      return (win ||= require('./host/payrollWindow.cjs').createPayrollWindow({ vaults: w.vaults, host: w.host, log }));
    };

    // Kea stays in the notification area while an organization lives here, so its staff can reach it.
    ctx.provide?.('background.wanted', () => (W?.host.list().length && api.settings.get('work.background', true) !== false ? 'keeping your organization reachable' : ''));

    const wrap = (fn) => async (_e, arg) => {
      try {
        return { ok: true, value: await fn(arg || {}) };
      } catch (e) {
        return { ok: false, error: String(e.message || e), status: e.status ?? null, data: e.data ?? null };
      }
    };
    const handle = (name, fn) => api.ipcGuard.handleApp(ctx.ipc, name, wrap(fn));
    const mine = (w, orgId) => { if (!w.host.has(String(orgId))) throw Object.assign(new Error('That organization isn’t on this computer.'), { status: 404 }); return String(orgId); };
    // Where the organizations on this PC stand: reachable by staff or not, and each one's staff page.
    handle('work:host', async () => { const w = await need(); return { ...w.relay.status(), here: w.host.list().map((o) => ({ id: o.id, name: o.name, handle: o.handle })) }; });
    // Payroll: its own window. The passphrase is typed in Kea's window and goes no further than the vault's memory.
    handle('work:payroll:status', async ({ orgId }) => { const w = await need(); return w.vaults.status(mine(w, orgId)); });
    handle('work:payroll:open', async ({ orgId }) => { const w = await need(); return (await payrollWindow()).open(mine(w, orgId)); });
    handle('work:payroll:setup', async ({ orgId, passphrase }) => { const w = await need(); return (await payrollWindow()).setup(mine(w, orgId), { passphrase: String(passphrase ?? '') }); });
    handle('work:payroll:unlock', async ({ orgId, passphrase }) => { const w = await need(); return (await payrollWindow()).unlock(mine(w, orgId), { passphrase: String(passphrase ?? '') }); });
    // Moving an organization to another PC: one file out, one file in.
    handle('work:org:export', async ({ orgId, move }) => {
      const w = await need();
      const id = mine(w, orgId);
      const { dialog, BrowserWindow, app } = require('electron');
      const name = w.host.org(id).row().name;
      const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], { title: `Export ${name}`, defaultPath: path.join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]+/g, ' ')}.keaorg`), filters: [{ name: 'Kea organization', extensions: ['keaorg'] }] });
      if (r.canceled || !r.filePath) return null;
      if (move) win?.close();
      return require('./host/transfer.cjs').exportOrg(w, id, r.filePath, { move: !!move });
    });
    handle('work:org:import', async () => {
      const w = await need();
      const { dialog, BrowserWindow } = require('electron');
      const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], { title: 'Import an organization', properties: ['openFile'], filters: [{ name: 'Kea organization', extensions: ['keaorg'] }] });
      if (r.canceled || !r.filePaths?.[0]) return null;
      return require('./host/transfer.cjs').importOrg(w, r.filePaths[0]);
    });

    ctx.onUnload(() => {
      stopped = true;
      hubOrg.setWork(null);
      win?.close();
      const w = W;
      W = null;
      if (w) w.relay.stop().then(() => w.vaults.close()).then(() => w.host.close()).catch(() => {});
    });
    return ready;
  }
};
