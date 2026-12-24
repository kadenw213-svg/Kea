// Opening and saving documents: the Open and Save dialogs, reading a file, writing one safely (the old contents go to
// version history first), renaming in place, and the list of recent files.
const { app, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { appOnly, handleApp } = require('../core/ipc/ipcGuard.cjs');
const settings = require('../core/settings.cjs');
const { log } = require('../core/app/log.cjs');
const win = require('../core/app/window.cjs');

// ---------- Recent files ----------
const RECENT_FILE = () => path.join(app.getPath('userData'), 'recent.json');
const MAX_RECENT = () => Math.max(0, Number(settings.get('files.recentMax', 30)) || 0);

function readRecent() {
  try {
    const list = JSON.parse(fs.readFileSync(RECENT_FILE(), 'utf8'));
    return Array.isArray(list) ? list.filter((r) => r && typeof r.path === 'string') : [];
  } catch {
    return [];
  }
}
function writeRecent(list) {
  try {
    fs.writeFileSync(RECENT_FILE(), JSON.stringify(list.slice(0, MAX_RECENT()), null, 2));
  } catch {}
}
/** A file or folder moved inside Kea (a space renamed): Recent follows it. */
function recentMoved(from, to) {
  const lc = (p) => path.resolve(p).toLowerCase();
  const list = readRecent().map((r) => (lc(r.path) === lc(from) || lc(r.path).startsWith(lc(from) + path.sep) ? { ...r, path: to + r.path.slice(from.length), name: path.basename(to + r.path.slice(from.length)) } : r));
  writeRecent(list);
}

function readFileEntry(p) {
  const data = fs.readFileSync(p);
  const stat = fs.statSync(p);
  return { path: p, name: path.basename(p), data: new Uint8Array(data), size: stat.size };
}

// ---------- IPC ----------
handleApp(ipcMain, 'dialog:open', async (_e, opts = {}) => {
  const res = await dialog.showOpenDialog(win.get(), {
    title: opts.title || 'Open',
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters: opts.filters
  });
  if (res.canceled) return [];
  // Video and audio are streamed by the video editor from disk (electron/editors/media.cjs), so only their paths are sent.
  const streamed = /\.(mp4|m4v|mov|webm|mkv|mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
  return res.filePaths.map((p) => (streamed.test(p) ? { path: p, name: path.basename(p), data: new Uint8Array(), size: fs.statSync(p).size } : readFileEntry(p)));
});

handleApp(ipcMain, 'dialog:save', async (_e, opts = {}) => {
  const res = await dialog.showSaveDialog(win.get(), {
    title: opts.title || 'Save',
    defaultPath:
      opts.defaultPath && !path.isAbsolute(opts.defaultPath)
        ? path.join(settings.get('files.defaultFolder', '') || app.getPath('documents'), opts.defaultPath)
        : opts.defaultPath,
    filters: opts.filters
  });
  return res.canceled ? null : res.filePath;
});

ipcMain.handle('file:read', appOnly((_e, p) => readFileEntry(p)));

ipcMain.handle('file:write', appOnly((_e, p, data) => {
  // Keep the previous contents in version history before replacing them.
  try {
    require('./history.cjs').snapshot(p);
  } catch (err) {
    log('history snapshot failed', err);
  }
  // Write to a temp file first so a crash mid-save never corrupts the original.
  const tmp = p + '.kea-tmp';
  const buf = Buffer.from(data);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(tmp, buf);
  // OneDrive and antivirus scanners can hold files briefly; retry before giving up.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, p);
      // (A document's kept AI conversation notes what it now holds, to find it again if it's moved outside Kea.)
      require('../core/chats/index.cjs').saved(p, buf);
      return true;
    } catch (err) {
      if (attempt < 4) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
    }
  }
  try {
    fs.writeFileSync(p, buf);
    return true;
  } catch (err) {
    throw new Error(err.code === 'EBUSY' || err.code === 'EPERM' ? 'The file is open in another program. Close it there and try again.' : err.message);
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}));

// Renaming a file in place (a .txt turned into .md): never over another file.
ipcMain.handle('file:rename', appOnly((_e, from, to) => {
  if (fs.existsSync(to)) throw new Error(`${path.basename(to)} already exists in that folder.`);
  fs.renameSync(from, to);
  require('../core/chats/index.cjs').renamed(from, to);
  return true;
}));

// The selection menu's Paste: the same as Ctrl+V in the focused editor (rich text and pictures included).
handleApp(ipcMain, 'edit:paste', (e) => {
  e.sender.paste();
  return true;
});

handleApp(ipcMain, 'file:exists', (_e, p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
});

ipcMain.handle('shell:show-in-folder', appOnly((_e, p) => shell.showItemInFolder(p)));

handleApp(ipcMain, 'recent:get', () => readRecent());
handleApp(ipcMain, 'recent:add', (_e, p) => {
  const list = readRecent().filter((r) => r.path !== p);
  list.unshift({ path: p, name: path.basename(p), openedAt: Date.now() });
  writeRecent(list);
  return list;
});
handleApp(ipcMain, 'recent:remove', (_e, p) => {
  const list = readRecent().filter((r) => r.path !== p);
  writeRecent(list);
  return list;
});
handleApp(ipcMain, 'recent:clear', () => {
  writeRecent([]);
  return [];
});

module.exports = { recentMoved, recent: readRecent };
