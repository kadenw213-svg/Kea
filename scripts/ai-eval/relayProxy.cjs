// A local stand-in for the Anthropic API that sends each request through Kea's AI (the Kea account's relay) as the
// account signed in to Kea on this PC, for the AI quality checks in scripts/ai-eval. Run with Kea's Electron:
//   npx electron scripts/ai-eval/relayProxy.cjs
// It prints `PORT <n>` and serves POST /v1/messages on 127.0.0.1 only. The sign-in is read from Kea's profile
// (hub-session.bin, opened with Windows' protection the same way Kea does) and kept in this process: it is never
// printed, written anywhere, or sent anywhere but the Kea account server. Usage is recorded on that account as usual.
'use strict';
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const http = require('http');

const DEFAULT_HUB_URL = 'https://kadensdesktop.tailc64e1d.ts.net';
// A private copy of just what's needed from Kea's profile (Windows' key for its protected files, the saved sign-in and
// the settings), so this never writes into the profile of a Kea that's running. The copy is deleted on exit.
const kea = process.env.KEA_USERDATA || path.join(app.getPath('appData'), 'Kea');
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kea-eval-profile-'));
for (const f of ['Local State', 'hub-session.bin', 'settings.json']) try { fs.copyFileSync(path.join(kea, f), path.join(tmp, f)); } catch {}
app.setPath('userData', tmp);
const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { cleanup(); process.exit(0); });
app.disableHardwareAcceleration();

app.whenReady().then(() => {
  let token = '';
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'hub-session.bin'));
    token = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
  } catch {}
  if (!token) {
    console.error('Not signed in to a Kea account in this profile.');
    app.exit(2);
    return;
  }
  let hub = DEFAULT_HUB_URL;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
    if (s['hub.url']) hub = String(s['hub.url']).replace(/\/+$/, '');
  } catch {}
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !/^\/v1\/messages\b/.test(req.url || '')) {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try {
      const up = await fetch(`${hub}/v1/ai/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'x-kea': '1',
          'x-kea-kind': String(req.headers['x-kea-kind'] || 'panel'),
          ...(req.headers['anthropic-beta'] ? { 'anthropic-beta': String(req.headers['anthropic-beta']) } : {})
        },
        body: Buffer.concat(chunks)
      });
      res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
      res.end(Buffer.from(await up.arrayBuffer()));
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { message: String(e?.message || e) } }));
    }
  });
  // (The runner deletes the copy after stopping this: Windows ends a killed process without its exit handlers.)
  server.listen(0, '127.0.0.1', () => console.log(`PROFILE ${tmp}
PORT ${server.address().port}`));
});
app.on('window-all-closed', (e) => e.preventDefault());
