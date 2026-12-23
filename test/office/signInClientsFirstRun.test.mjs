// A build with no sign-in client of its own (built by GitHub Actions, Kea 0.160.1) on a fresh profile: everything that
// needs the Google client asks the Kea account server for it first (oauthClients.ensure), so nothing says Google isn't
// available, or "Connect Google Drive again", while that answer is on its way. A local stand-in plays the Kea account
// server and Google's token endpoint. (Dummy values.)
// Run: node --test test/office/signInClientsFirstRun.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stub = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-signin-first-run-'));
stub._paths.userData = dir;
stub._paths.appData = dir;
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false }));

const ID = 'server-client.apps.googleusercontent.com';
const saved = path.join(dir, 'sign-in-clients.json');
let asked = 0;
let server;
const was = { ...process.env };
let google, hub;

before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/sign-in-clients') {
      asked++;
      return res.end(JSON.stringify({ google: { desktopClientId: ID, desktopClientSecret: 'server-secret' } }));
    }
    if (req.url === '/v1/health') return res.end(JSON.stringify({ ok: true }));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.KEA_HUB_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.KEA_BUILD_CONFIG = 'none'; // no client built in, like a CI build
  for (const k of ['KEA_GOOGLE_CLIENT_ID', 'KEA_GOOGLE_CLIENT_SECRET', 'KEA_MICROSOFT_CLIENT_ID', 'KEA_GOOGLE_PICKER_KEY']) delete process.env[k];
  // Google's token endpoint answers here; everything else goes to the local stand-in.
  stub.net.fetch = async (url, opts) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      const p = new URLSearchParams(String(opts.body));
      return new Response(JSON.stringify(p.get('client_id') === ID ? { access_token: 'fresh', expires_in: 3600 } : { error: 'invalid_client' }), { status: p.get('client_id') === ID ? 200 : 401 });
    }
    return fetch(url, opts);
  };
  google = require('../../electron/core/connect/google.cjs');
  hub = require('../../electron/core/account/hub.cjs');
});
after(() => {
  server?.close();
  for (const k of Object.keys(process.env)) if (!(k in was)) delete process.env[k];
  Object.assign(process.env, was);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a saved Drive connection renews on a fresh profile: the client comes from the server first', async () => {
  fs.rmSync(saved, { force: true });
  const before = asked;
  const s = await google.refreshed({ refresh_token: 'r', clientId: ID });
  assert.equal(s.access_token, 'fresh', 'renewed with the server’s client, not "Connect Google Drive again"');
  assert.ok(asked > before, 'the Kea account server was asked');
  assert.ok(fs.existsSync(saved), 'and its answer kept');
});

test('the account page lists Sign in with Google on a fresh profile', async () => {
  fs.rmSync(saved, { force: true });
  const st = await hub.refreshStatus();
  assert.equal(st.providers.google, true, 'not "Sign-in isn’t available in this copy of Kea"');
});

test('Drive settings say Google is available on a fresh profile', async () => {
  fs.rmSync(saved, { force: true });
  await google._drive.haveClient();
  assert.equal(google._drive.status().configured, true);
  // Once answered, nothing more is asked.
  const n = asked;
  await google._drive.haveClient();
  assert.equal(asked, n);
});
