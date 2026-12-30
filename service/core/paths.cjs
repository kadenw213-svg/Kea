// Where Kea keeps its things on this PC. One folder per Windows user, never a synced one:
//   %LOCALAPPDATA%\KeaConnector\   (KEA_HOME replaces it: tests and development)
//     service.json   the running service: its pipe, its secret, its process id, its version
//     install.json   where the installed service's program is, so the plugin can start it
//     vault.bin      the saved sign-ins, encrypted by Windows for this user
//     Browser\       the profile folders of Kea's own Chrome or Edge window
//     updates\       a downloaded update, before it is installed
//     updating.json  written just before an update is installed: the plugin waits for the service to come back
// It is not %APPDATA%\Kea: that folder belongs to the Kea desktop app from before, and Kea never touches it.
// (plugin/server/bridge.cjs finds the same folder and pipe with its own copy of `home` and `pipeName`.)
'use strict';
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const home = () => process.env.KEA_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'KeaConnector');
/** The pipe the service listens on: one per home folder, so a test's service never meets the real one. */
const pipeName = (h = home()) => `\\\\.\\pipe\\kea-connector-${crypto.createHash('sha256').update(path.resolve(h).toLowerCase()).digest('hex').slice(0, 16)}`;
const file = (name) => path.join(home(), name);

module.exports = { home, pipeName, file };
