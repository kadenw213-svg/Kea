// Where context cards are kept (src/lib/contextCardsCore.ts explains what they are). The window builds the cards; this
// only reads and writes their files, straight to disk: not through file:write, which would keep a version of every
// card in the file history.
//
// - Knowledge cards (save_card) for a context folder: <folder>\.kea-context\<id>.md plus index.md. Shared folders skip
//   every ".kea-" path (teamFoldersCore.cjs upload), so each person sharing a folder keeps their own.
// - Knowledge cards for a single file: %APPDATA%\Kea\context-cards\<key>\cards\, keyed by the file (its path, or
//   google:<id>), so they follow nothing anywhere else.
// - Map cards are rebuilt from the material without AI, so they're only a cache: %APPDATA%\Kea\context-cards\<key>\
//   map.json for a folder or a file. Never inside the folder: the drive may be slow, and Kea cloud would carry them.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CARD_MAX = 4000; // characters on disk (the window keeps cards to 1,500; a hand-edited one may be longer)
const MAP_MAX = 5_000_000;
const MAX_CARDS = 500;
const validId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.kea-tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, text, 'utf8');
    fs.rmSync(tmp, { force: true });
  }
}

/** The cards store under `dataRoot` (the app's own folder, or a test's temporary one). */
function createStore(dataRoot) {
  const keyDir = (key) => path.join(dataRoot, crypto.createHash('sha1').update(String(key).toLowerCase()).digest('hex').slice(0, 20));
  /** A scope is { dir } (a context folder: it must have its .kea-project.json) or { file } (a file's key). */
  function where(scope) {
    if (scope && typeof scope.dir === 'string') {
      const dir = scope.dir;
      if (!path.isAbsolute(dir) || !fs.existsSync(path.join(dir, '.kea-project.json'))) throw new Error('That isn’t a context folder.');
      return { cards: path.join(dir, '.kea-context'), map: path.join(keyDir(`dir:${dir}`), 'map.json') };
    }
    if (scope && typeof scope.file === 'string' && scope.file && !scope.file.startsWith('tab:')) {
      const base = keyDir(`file:${scope.file}`);
      return { cards: path.join(base, 'cards'), map: path.join(base, 'map.json') };
    }
    throw new Error('No place to keep cards for that.');
  }
  return {
    where,
    /** Every knowledge card in the scope: [{ id, text }]. */
    list(scope) {
      const dir = where(scope).cards;
      let names = [];
      try {
        names = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'index.md');
      } catch {
        return [];
      }
      const out = [];
      for (const n of names.slice(0, MAX_CARDS)) {
        const id = n.slice(0, -3);
        if (!validId(id)) continue;
        try {
          out.push({ id, text: fs.readFileSync(path.join(dir, n), 'utf8').slice(0, CARD_MAX) });
        } catch {}
      }
      return out;
    },
    /** Write one card (and the scope's index.md, built by the window so its format lives in one place). */
    save(scope, { id, text, index }) {
      if (!validId(id)) throw new Error('A card id is lower-case letters, numbers and dashes.');
      if (typeof text !== 'string' || !text.trim() || text.length > CARD_MAX) throw new Error('A card is at most 1,500 characters.');
      const dir = where(scope).cards;
      if (!fs.existsSync(path.join(dir, `${id}.md`)) && this.list(scope).length >= MAX_CARDS) throw new Error('There are too many cards here. Update an existing one instead.');
      writeAtomic(path.join(dir, `${id}.md`), text);
      if (typeof index === 'string') writeAtomic(path.join(dir, 'index.md'), index.slice(0, 200_000));
      return true;
    },
    remove(scope, { id, index }) {
      if (!validId(id)) return false;
      const dir = where(scope).cards;
      fs.rmSync(path.join(dir, `${id}.md`), { force: true });
      if (typeof index === 'string') writeAtomic(path.join(dir, 'index.md'), index.slice(0, 200_000));
      return true;
    },
    loadMap(scope) {
      try {
        return JSON.parse(fs.readFileSync(where(scope).map, 'utf8'));
      } catch {
        return null;
      }
    },
    saveMap(scope, data) {
      const text = JSON.stringify(data ?? null);
      if (text.length > MAP_MAX) return false;
      writeAtomic(where(scope).map, text);
      return true;
    }
  };
}

function register() {
  const { app, ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  let store = null;
  const s = () => (store ||= createStore(path.join(app.getPath('userData'), 'context-cards')));
  handleApp(ipcMain, 'cards:list', (_e, scope) => s().list(scope));
  handleApp(ipcMain, 'cards:save', (_e, scope, card) => s().save(scope, card || {}));
  handleApp(ipcMain, 'cards:remove', (_e, scope, card) => s().remove(scope, card || {}));
  handleApp(ipcMain, 'cards:loadMap', (_e, scope) => s().loadMap(scope));
  handleApp(ipcMain, 'cards:saveMap', (_e, scope, data) => s().saveMap(scope, data));
}

module.exports = { register, createStore };
