// An Electron main process that does one thing for the tests: runs saved tools in Kea's real sandbox
// (electron/core/tools/saved/sandbox.cjs) for a test that itself runs in plain Node (sandboxClient.mjs).
// It talks to the test over a local socket, one JSON object a line:
//   test → here   { id, run: { mode, code, test, input, timeoutMs } }      { id, bridge, ok, value | error }
//   here → test   { id, bridge, op, args }  (what the tool's code asked)   { id, result }
// A throwaway profile, no window of Kea's, no account.
'use strict';
const net = require('net');
const path = require('path');
const { app } = require('electron');

app.setPath('userData', process.env.KEA_SANDBOX_HOST_DATA);
app.on('window-all-closed', () => {});
const sandbox = require(path.join(__dirname, '..', '..', '..', 'electron', 'core', 'tools', 'saved', 'sandbox.cjs'));

app.whenReady().then(() => {
  const sock = net.connect(Number(process.env.KEA_SANDBOX_HOST_PORT), '127.0.0.1');
  const waiting = new Map(); // "id:bridge" -> { resolve, reject }
  let n = 0;
  let buf = '';
  const send = (m) => sock.write(`${JSON.stringify(m)}\n`);
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      if (m.run) {
        const bridge = (op, args) =>
          new Promise((resolve, reject) => {
            const b = ++n;
            waiting.set(`${m.id}:${b}`, { resolve, reject });
            send({ id: m.id, bridge: b, op, args });
          });
        sandbox.run({ ...m.run, bridge }).then((result) => send({ id: m.id, result }));
      } else if (m.bridge) {
        const w = waiting.get(`${m.id}:${m.bridge}`);
        waiting.delete(`${m.id}:${m.bridge}`);
        if (w) m.ok ? w.resolve(m.value) : w.reject(new Error(m.error));
      }
    }
  });
  sock.on('close', () => app.quit());
  sock.on('error', () => app.quit());
  send({ ready: true });
});
