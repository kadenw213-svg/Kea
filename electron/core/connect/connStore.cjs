// Pipelines: the connections that aren't secrets (Kea 0.150), kept in the profile folder so they survive Kea closing,
// an update, or the window's storage being cleared:
//   - mcpServers: the MCP servers the person connected ({ url, name, connection, tools, addedAt }). Before 0.150 these
//     lived only in the window's localStorage (lib/pipelines/mcpServers.ts), which an update or a cleared cache could
//     lose; the window moves them here the first time it finds this file empty.
//   - apis: saved APIs made from an OpenAPI description or a curl command (lib/pipelines/apiImport.ts): a base address,
//     the Connection that signs in (its name only) and the operations.
// No key, token or secret address is ever written here: those stay in credentials.cjs (encrypted). Writes are atomic
// (a temporary file, then a rename), so a crash mid-write never leaves half a file.
'use strict';
const fs = require('fs');
const path = require('path');

const KINDS = ['mcpServers', 'apis'];
const MAX_ITEMS = 200;
const MAX_BYTES = 8 * 1024 * 1024;

function makeConnStore({ file }) {
  function readAll() {
    try {
      const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
      return j && typeof j === 'object' ? j : {};
    } catch {
      return {};
    }
  }
  function writeAll(all) {
    const text = JSON.stringify(all);
    if (text.length > MAX_BYTES) throw new Error('That’s too much to keep (over 8 MB). Remove a server or API you no longer use.');
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file());
  }
  const kindOf = (k) => {
    if (!KINDS.includes(k)) throw new Error('Kea doesn’t keep that kind of connection.');
    return k;
  };
  /** The list of one kind ([] when there's none yet). `exists`: whether this kind was ever saved here. */
  function get(kind) {
    const all = readAll();
    const list = all[kindOf(kind)];
    return { list: Array.isArray(list) ? list : [], exists: Array.isArray(list) };
  }
  /** Replace the list of one kind. Entries must be objects with a url (MCP) or a name (APIs). */
  function put(kind, list) {
    kindOf(kind);
    if (!Array.isArray(list)) throw new Error('Kea expected a list.');
    const clean = list.filter((x) => x && typeof x === 'object' && (kind === 'mcpServers' ? typeof x.url === 'string' && x.url : typeof x.name === 'string' && x.name)).slice(0, MAX_ITEMS);
    const all = readAll();
    all[kind] = clean;
    writeAll(all);
    return clean;
  }
  return { get, put };
}

let store = null;
function main() {
  if (!store) {
    const { app } = require('electron');
    store = makeConnStore({ file: () => path.join(app.getPath('userData'), 'pipeline-connections.json') });
  }
  return store;
}

module.exports = { makeConnStore, get: (k) => main().get(k), put: (k, l) => main().put(k, l), KINDS };
