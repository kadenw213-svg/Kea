// kea:// links, from the command line Kea was started with or handed over by a second copy:
//   kea://join?s=<address>&c=<code>   a join link for an organization's server: Work opens with it filled in;
//   kea://pair?c=<code>               a phone's sign-in code (its QR, scanned with the computer's camera app):
//                                     Settings → Account opens with the code filled in, for Approve;
//   kea://open?i=<item>&d=<day>       an item from Google Calendar's "Open in Kea" (Kea 0.194): its panel on Kea's
//                                     calendar.
// A link that arrives before the window is up waits here until the page asks for it.
const { ipcMain } = require('electron');
const { handleApp } = require('../ipc/ipcGuard.cjs');

const KINDS = [
  { re: /^kea:\/\/pair\?/i, channel: 'hub:pairLink', ask: 'hub:pendingPair' },
  { re: /^kea:\/\/open\?/i, channel: 'scholar:openLink', ask: 'scholar:pendingOpenLink' },
  { re: /^kea:\/\/join\?/i, channel: 'work:joinLink', ask: 'work:pendingJoin' }
];
const find = (kind, argv) => argv.find((a) => kind.re.test(String(a))) || null;
const pending = new Map(KINDS.map((k) => [k, find(k, process.argv)]));

/**
 * The links in a second copy's command line. One the open window can take now is sent to it (true: nothing else of
 * that command line is looked at); the others wait for the page to ask.
 */
function fromArgv(argv, win, bringToFront) {
  for (const k of KINDS) {
    const link = find(k, argv);
    if (link && win && !win.isDestroyed()) {
      bringToFront(win);
      win.webContents.send(k.channel, link);
      return true;
    }
    if (link) pending.set(k, link);
  }
  return false;
}

function register() {
  for (const k of KINDS)
    handleApp(ipcMain, k.ask, () => {
      const link = pending.get(k);
      pending.set(k, null);
      return link;
    });
}

module.exports = { fromArgv, register };
