// Kea's chats on this PC (docs/contracts/stage5.md): the store over the profile's core/chats folder, the window's one
// channel ('chats:op') and the event the list on the left draws from ('chats:event'). The store itself is chats.cjs,
// which knows nothing of Electron.
'use strict';
const path = require('path');
const { createChats } = require('./chats.cjs');

let store = null;
let send = () => {};
function main() {
  if (!store) {
    const { app } = require('electron');
    store = createChats({
      dir: () => path.join(app.getPath('userData'), 'core', 'chats'),
      // (A document's chat is listed with the workspace its document is in.)
      projectOfPath(p) {
        const spaces = require('../vault/spaces.cjs');
        return spaces.spaceOf(spaces.homeHere(), p) || '';
      }
    });
  }
  return store;
}

/** One operation for the window. */
function op(name, a = {}) {
  const s = main();
  const changed = (v, id) => (send({ type: 'changed', ...(id ? { id } : {}) }), v);
  switch (name) {
    case 'list':
      return s.list({ ...(typeof a.project === 'string' ? { project: a.project } : {}), limit: Number(a.limit) || 0 });
    case 'get':
      return s.get(String(a.id || ''));
    case 'forFile':
      return s.forFile(String(a.key || ''));
    case 'put': {
      const m = s.put(a.id ? String(a.id) : '', a.rec || {}, { ...(typeof a.project === 'string' ? { project: a.project } : {}), ...(a.title ? { title: String(a.title), named: !!a.named } : {}), ...(a.about !== undefined ? { about: a.about } : {}) });
      return changed(m, m ? m.id : a.id);
    }
    case 'rename':
      return changed(s.rename(String(a.id || ''), String(a.title || '')), a.id);
    case 'move':
      return changed(s.move(String(a.id || ''), String(a.project || '')), a.id);
    case 'remove':
      return changed(s.remove(String(a.id || '')), a.id);
    case 'removeAll':
      return changed(s.removeAll({ about: a.about ? String(a.about) : undefined }));
    case 'fileMoved':
      return changed(s.fileMoved(String(a.from || ''), String(a.to || ''), { copy: !!a.copy }));
    default:
      throw new Error(`Unknown request: ${name}`);
  }
}

function register({ getWindow } = {}) {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  send = (ev) => {
    try {
      const w = getWindow && getWindow();
      if (w && !w.isDestroyed()) w.webContents.send('chats:event', ev);
    } catch {}
  };
  handleApp(ipcMain, 'chats:op', (_e, name, a) => {
    try {
      return { ok: true, value: op(String(name || ''), a || {}) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
}

/** For editors/openSave.cjs and the workspaces: a save or a rename (never fails the save itself). */
function saved(p, buf) {
  try {
    return main().saved(p, buf);
  } catch {
    return false;
  }
}
function renamed(from, to) {
  try {
    const r = main().fileMoved(from, to);
    if (r) send({ type: 'changed' });
    return r;
  } catch {
    return false;
  }
}

module.exports = { register, op, saved, renamed };
