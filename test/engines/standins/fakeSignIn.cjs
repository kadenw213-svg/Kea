// Stand-ins for the sign-in of Claude Code and Codex, for the checks of Kea signing a program in
// (test/engines/setup-electron.test.mjs). No real program and no real account: they speak the way the real ones do
// (checked against Claude Code 2.1.358 and Codex 0.180: electron/core/engine/signIn.cjs) and "sign in" at the local
// stand-in maker's site (test/connect/fixtures/fakeService.cjs, /vendor/…).
//
//   node fakeSignIn.cjs claude auth login [--email <email>]
//       prints the page to visit inside a terminal link, then waits for "code#state" on its input. With BROWSER unset
//       (the person's own browser) it also listens on this PC and writes the page it would open to FAKE_OPENED.
//   node fakeSignIn.cjs codex app-server
//       JSON lines: initialize, account/login/start { type: 'chatgpt' } → { loginId, authUrl }, then
//       account/login/completed when the page comes back to its address on this PC.
// FAKE_VENDOR: the stand-in site. FAKE_STATE: the file the sign-in is kept in ({ loggedIn, email, plan }), which the
// harness's status check reads.
'use strict';
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const [who, ...args] = process.argv.slice(2);
const VENDOR = process.env.FAKE_VENDOR;
const keep = (o) => fs.writeFileSync(process.env.FAKE_STATE, JSON.stringify(o));
const redeem = async (id, code) => {
  const r = await fetch(`${VENDOR}/vendor/${id}/redeem?code=${encodeURIComponent(code)}`);
  return r.ok ? r.json() : null;
};
/** Listens on this PC for the page coming back with ?code. → the address. */
const listen = (path, onCode) =>
  new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== path) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Signed in</title><h1>Signed in. You can close this window.</h1>');
      await onCode(u.searchParams.get('code') || '');
      server.close();
    });
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}${path}`));
  });

async function claude() {
  if (args[0] !== 'auth' || args[1] !== 'login') return process.exit(2);
  const email = args[2] === '--email' ? args[3] : '';
  const state = crypto.randomBytes(16).toString('hex');
  const finish = async (code) => {
    const got = await redeem('claude', code);
    if (!got) {
      process.stdout.write('Login failed: that code isn’t right.\n');
      return process.exit(1);
    }
    keep({ loggedIn: true, email: got.email, plan: got.plan });
    process.stdout.write('Login successful.\n');
    process.exit(0);
  };
  const hint = email ? `&login_hint=${encodeURIComponent(email)}` : '';
  const manual = `${VENDOR}/vendor/claude/authorize?style=code&state=${state}${hint}`;
  if (!process.env.BROWSER) {
    const back = await listen('/callback', finish);
    fs.writeFileSync(process.env.FAKE_OPENED, `${VENDOR}/vendor/claude/authorize?style=redirect&state=${state}&redirect_uri=${encodeURIComponent(back)}${hint}`);
  }
  process.stdout.write(`Opening browser to sign in…\nIf the browser didn't open, visit:\n \x1b]8;;${manual}\x07${manual}\x1b]8;;\x07\nPaste code here if prompted > `);
  let buf = '';
  process.stdin.on('data', (d) => {
    buf += d;
    const i = buf.indexOf('\n');
    if (i < 0) return;
    const [code, st] = buf.slice(0, i).trim().split('#');
    if (st !== state) {
      process.stdout.write('Login failed: wrong state.\n');
      return process.exit(1);
    }
    void finish(code);
  });
}

async function codex() {
  if (args[0] !== 'app-server') return process.exit(2);
  const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  let buf = '';
  process.stdin.on('data', async (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.method === 'initialize') say({ id: m.id, result: { userAgent: 'codex-standin/0.180.0' } });
      else if (m.method === 'account/login/start') {
        const loginId = crypto.randomUUID();
        const back = await listen('/auth/callback', async (code) => {
          const got = await redeem('chatgpt', code);
          if (got) keep({ loggedIn: true, email: got.email, plan: got.plan });
          say({ method: 'account/login/completed', params: { loginId, success: !!got, error: got ? null : 'The sign-in was refused.' } });
        });
        say({ id: m.id, result: { type: 'chatgpt', loginId, authUrl: `${VENDOR}/vendor/chatgpt/authorize?style=redirect&state=${crypto.randomBytes(8).toString('hex')}&redirect_uri=${encodeURIComponent(back)}` } });
      } else if (m.method === 'account/login/cancel') {
        say({ id: m.id, result: {} });
        process.exit(0);
      }
    }
  });
}

({ claude, codex })[who]?.() ?? process.exit(2);
