// Small rolling log in the user data folder (kea.log), for diagnosing problems on real machines.
// Errors from Kea's background work (scans, sync, checks) are kept in it too, so a problem can be found later.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

function log(...parts) {
  try {
    if (require('../settings.cjs').get('privacy.log', true) === false) return;
    const file = path.join(app.getPath('userData'), 'kea.log');
    const line = `[${new Date().toISOString()}] ${parts.map((p) => (p instanceof Error ? p.stack : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}
`;
    if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.renameSync(file, file + '.old');
    fs.appendFileSync(file, line);
  } catch {}
}

/** console.error and the warnings that say something failed go to the log too, and so does anything uncaught. */
function hook() {
  for (const level of ['error', 'warn']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      if (level === 'error' || /fail|error|couldn/i.test(String(args[0]))) log(level, ...args);
    };
  }
  process.on('uncaughtException', (err) => log('uncaughtException', err));
  process.on('unhandledRejection', (err) => log('unhandledRejection', err));
}

module.exports = { log, hook };
