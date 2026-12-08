// Pipelines: "Sign in with a service" Connections (Kea 0.138, gap audit #20). A generic OAuth 2 sign-in for any
// service that offers one (Microsoft 365, HubSpot, Dropbox, GitHub, Zoom, or one the person sets up), the same way
// google.cjs signs in to Google: the system browser, a loopback redirect to this PC (http://127.0.0.1:<port> or
// http://localhost:<port>) and PKCE (RFC 7636, S256), so no password ever passes through Kea and a stolen code is
// useless without the verifier that stays here.
//
// What it gives credentials.cjs: tokens { accessToken, refreshToken, expiresAt, scope }. credentials.cjs keeps them
// encrypted with the rest of the Connections, limits them to the connection's allowed hosts like any other kind, and
// calls refresh() here when the access token is about to run out.
//
// Pure apart from the loopback server: fetching is handed in (postForm), and so is opening the browser (open), so the
// tests run the whole flow against a fake provider on this PC (test/pipelines/integrations.test.mjs).
'use strict';
const http = require('http');
const crypto = require('crypto');

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** A PKCE pair: the verifier stays here, the challenge goes in the sign-in address. */
function pkcePair() {
  const verifier = b64url(crypto.randomBytes(48));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}

/**
 * Ready-made services. The person brings their own client id (made in the service's developer console, as a desktop
 * or "public" app with the redirect address http://127.0.0.1 or http://localhost), except where Kea has its own
 * client built in (`builtIn`: Microsoft, with Kea's sign-in client and incremental consent).
 */
const PRESETS = {
  microsoft: {
    label: 'Microsoft 365 (Outlook, Calendar, Excel)',
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    // (Mail.ReadWrite, Kea 0.139: "Reply to the email" can keep a reply as a draft and mark the email read. A
    // connection made before then still reads and replies; it signs in again for those two.)
    scopes: 'offline_access User.Read Mail.Send Mail.Read Mail.ReadWrite Calendars.ReadWrite Files.ReadWrite',
    hosts: ['graph.microsoft.com'],
    redirectHost: 'localhost',
    builtIn: 'microsoft',
    scopeInToken: true,
    extra: { prompt: 'select_account', response_mode: 'query' },
    help: 'Kea signs in with its own Microsoft app: you only choose your account and agree to what Kea may do. A work or school account may need your IT admin to allow it.',
    clientHelp: 'Optional: leave empty to use Kea’s own Microsoft app. Or paste the Application (client) id of an app you registered in Microsoft Entra (Mobile and desktop applications, redirect http://localhost).'
  },
  hubspot: {
    label: 'HubSpot',
    authUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
    scopes: 'crm.objects.contacts.read crm.objects.contacts.write',
    hosts: ['api.hubapi.com'],
    redirectHost: 'localhost',
    needsSecret: true,
    help: 'Make a public app in your HubSpot developer account with the redirect address http://localhost, then paste its client id and secret.'
  },
  dropbox: {
    label: 'Dropbox',
    authUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
    scopes: 'files.content.read files.content.write',
    hosts: ['api.dropboxapi.com', 'content.dropboxapi.com'],
    redirectHost: '127.0.0.1',
    extra: { token_access_type: 'offline' },
    help: 'Make an app in the Dropbox App Console, add the redirect address http://127.0.0.1, and paste its App key as the client id.'
  },
  github: {
    label: 'GitHub',
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: 'repo',
    hosts: ['api.github.com'],
    redirectHost: '127.0.0.1',
    needsSecret: true,
    help: 'Make an OAuth app in GitHub (Settings → Developer settings) with the callback http://127.0.0.1, then paste its client id and secret.'
  },
  zoom: {
    label: 'Zoom',
    authUrl: 'https://zoom.us/oauth/authorize',
    tokenUrl: 'https://zoom.us/oauth/token',
    scopes: '',
    hosts: ['api.zoom.us'],
    redirectHost: 'localhost',
    needsSecret: true,
    tokenAuth: 'basic',
    help: 'Make a General app in the Zoom App Marketplace with the redirect http://localhost, then paste its client id and secret.'
  },
  custom: {
    label: 'Another service',
    authUrl: '',
    tokenUrl: '',
    scopes: '',
    hosts: [],
    redirectHost: '127.0.0.1',
    help: 'Copy the sign-in (authorization) address, token address and client id from the service’s developer documentation. Use the redirect address http://127.0.0.1 there.'
  }
};

/** The presets for the page: no secrets, and whether Kea's own client is there for the built-in ones. */
function presetList(hasBuiltIn = () => false) {
  return Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label, authUrl: p.authUrl, tokenUrl: p.tokenUrl, scopes: p.scopes, hosts: p.hosts, needsSecret: !!p.needsSecret, builtIn: !!(p.builtIn && hasBuiltIn(p.builtIn)), help: p.help, ...(p.clientHelp ? { clientHelp: p.clientHelp } : {}) }));
}

/** An https address (http only to this computer, for testing). Returns the URL or throws in plain words. */
function checkEndpoint(raw, what) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new Error(`Paste the service’s ${what} (it starts with https://).`);
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error(`The ${what} must be a secure (https) address.`);
  if (u.username || u.password) throw new Error(`The ${what} has a user name or password in it.`);
  return u;
}

/**
 * A sign-in setup from what the person typed and the preset: { preset, authUrl, tokenUrl, clientId, clientSecret,
 * scopes, redirectHost, tokenAuth, scopeInToken, extra }. `builtInId(name)` gives Kea's own client id for a built-in
 * preset (empty when this copy of Kea has none). Throws in plain words.
 */
function setupOf(input = {}, builtInId = () => '') {
  const preset = PRESETS[input.preset] ? input.preset : 'custom';
  const p = PRESETS[preset];
  const authUrl = checkEndpoint(input.authUrl || p.authUrl, 'sign-in address').href;
  const tokenUrl = checkEndpoint(input.tokenUrl || p.tokenUrl, 'token address').href;
  let clientId = String(input.clientId || '').trim();
  let builtIn = false;
  if (!clientId && p.builtIn) {
    clientId = String(builtInId(p.builtIn) || '').trim();
    builtIn = !!clientId;
    if (!clientId) throw new Error(`This copy of Kea doesn’t have its own ${p.label.split(' (')[0]} app. Paste the client id of an app you registered.`);
  }
  if (!clientId) throw new Error('Paste the client id the service gave you.');
  const clientSecret = String(input.clientSecret || '').trim();
  if (p.needsSecret && !clientSecret && !builtIn) throw new Error(`${p.label} needs the client secret too.`);
  const scopes = String(input.scopes ?? p.scopes ?? '').split(/[\s,]+/).filter(Boolean).join(' ');
  const redirectHost = input.redirectHost === 'localhost' || input.redirectHost === '127.0.0.1' ? input.redirectHost : p.redirectHost || '127.0.0.1';
  const tokenAuth = input.tokenAuth === 'basic' || input.tokenAuth === 'body' ? input.tokenAuth : p.tokenAuth || 'body';
  return { preset, authUrl, tokenUrl, clientId, clientSecret, builtIn, scopes, redirectHost, tokenAuth, scopeInToken: !!p.scopeInToken, extra: { ...(p.extra || {}) } };
}

/** The address that opens the service's sign-in page. */
function authorizeUrl(setup, { port, challenge, state }) {
  const u = new URL(setup.authUrl);
  const params = {
    client_id: setup.clientId,
    redirect_uri: `http://${setup.redirectHost}:${port}/`,
    response_type: 'code',
    ...(setup.scopes ? { scope: setup.scopes } : {}),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    ...setup.extra
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

/** The token request's body and headers (client secret in the body, or as HTTP Basic: Zoom). */
function tokenBody(setup, params) {
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  const body = new URLSearchParams({ ...params, client_id: setup.clientId });
  if (setup.clientSecret) {
    if (setup.tokenAuth === 'basic') headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(setup.clientId)}:${encodeURIComponent(setup.clientSecret)}`).toString('base64')}`;
    else body.set('client_secret', setup.clientSecret);
  }
  if (setup.scopeInToken && setup.scopes) body.set('scope', setup.scopes);
  // (An MCP server's sign-in names the server it's for: RFC 8707 "resource", Kea 0.143.)
  if (setup.resource) body.set('resource', setup.resource);
  return { headers, body: body.toString() };
}

/** A token answer (JSON, or a form string: GitHub without Accept) as tokens, or throws its error in plain words. */
function readTokens(status, text, old = {}) {
  let j = {};
  try {
    j = JSON.parse(text);
  } catch {
    j = Object.fromEntries(new URLSearchParams(String(text || '')));
  }
  if (status >= 400 || j.error || !j.access_token) {
    const why = String(j.error_description || j.error || `the service answered ${status}`).slice(0, 200);
    throw Object.assign(new Error(why), { oauthError: String(j.error || ''), status });
  }
  const secs = Number(j.expires_in);
  return {
    accessToken: String(j.access_token),
    // (A refresh may not send a new refresh token: the old one stays good.)
    refreshToken: j.refresh_token ? String(j.refresh_token) : old.refreshToken || '',
    expiresAt: secs > 0 ? Date.now() + secs * 1000 : 0,
    scope: String(j.scope || old.scope || ''),
    tokenType: String(j.token_type || 'Bearer')
  };
}

/** POST a form with Node's fetch (the main process and the tests both have it). Resolves { status, text }. */
async function postForm(url, { headers, body }, timeoutMs = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: ctl.signal, redirect: 'error' });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    throw new Error(ctl.signal.aborted ? 'The service took too long to answer.' : `Kea couldn’t reach the service (${String(e?.cause?.code || e?.message || e)}).`);
  } finally {
    clearTimeout(t);
  }
}

/** Trade a refresh token for a new access token. Throws with `signInAgain` when the service won't any more. */
async function refresh(setup, tokens, post = postForm) {
  if (!tokens?.refreshToken) throw Object.assign(new Error('The sign-in ran out and the service gave Kea no way to renew it. Sign in again in Settings → Pipelines → Connections.'), { signInAgain: true });
  const r = await post(setup.tokenUrl, tokenBody(setup, { grant_type: 'refresh_token', refresh_token: tokens.refreshToken }));
  try {
    return readTokens(r.status, r.text, tokens);
  } catch (e) {
    if (/invalid_grant|invalid_token|unauthorized_client|invalid_client/.test(e.oauthError || '') || r.status === 400 || r.status === 401)
      throw Object.assign(new Error(`The service no longer accepts this sign-in (${e.message}). Sign in again in Settings → Pipelines → Connections.`), { signInAgain: true });
    throw new Error(`Kea couldn’t renew the sign-in: ${e.message}`);
  }
}

const page = (ok, msg) =>
  `<!doctype html><meta charset="utf-8"><title>Kea</title><body style="font-family:Segoe UI,system-ui,sans-serif;background:#131314;color:#e3e3e3;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="font-weight:500">${ok ? 'Signed in' : 'Sign-in did not finish'}</h2><p style="color:#9aa0a6">${String(msg).replace(/[<>&]/g, '')}</p></div></body>`;

let pending = null;
/**
 * Sign in: open the service's page in the browser (`open(url)`), wait for it to come back to this PC, and trade the
 * code for tokens. Resolves the tokens. One sign-in at a time (a newer one replaces the older).
 */
function signIn(setup, { open, post = postForm, timeoutMs = 5 * 60e3, prepare } = {}) {
  if (pending) pending.cancel();
  return new Promise((resolve, reject) => {
    const { verifier, challenge } = pkcePair();
    const state = b64url(crypto.randomBytes(16));
    let port = 0;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') return res.writeHead(404).end();
      const done = (ok, msg) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page(ok, msg));
      };
      // (Only the answer to this sign-in: anything else knocking on the port is ignored.)
      if (url.searchParams.get('state') !== state) return done(false, 'Please try again from Kea.');
      const code = url.searchParams.get('code');
      if (!code) {
        const err = url.searchParams.get('error_description') || url.searchParams.get('error') || '';
        done(false, 'You can close this tab and go back to Kea.');
        return finish(new Error(/access_denied|consent/i.test(err) ? 'You didn’t allow access, so nothing was saved.' : `The service didn’t finish the sign-in${err ? `: ${err.slice(0, 200)}` : ''}.`));
      }
      try {
        const r = await post(setup.tokenUrl, tokenBody(setup, { grant_type: 'authorization_code', code, redirect_uri: `http://${setup.redirectHost}:${port}/`, code_verifier: verifier }));
        const tokens = readTokens(r.status, r.text);
        done(true, 'You can close this tab and go back to Kea.');
        // (The setup a prepare() completed, e.g. the client id an MCP server gave, for saving with the tokens.)
        if (prepare) Object.defineProperty(tokens, 'setup', { value: setup, enumerable: false });
        finish(null, tokens);
      } catch (e) {
        done(false, String(e.message || e));
        finish(new Error(`The service didn’t give Kea access: ${e.message}`));
      }
    });
    const timer = setTimeout(() => finish(new Error('The sign-in didn’t finish in time. Try again.')), timeoutMs);
    timer.unref?.();
    const finish = (err, val) => {
      clearTimeout(timer);
      if (pending?.server === server) pending = null;
      setTimeout(() => server.close(), 300).unref?.();
      err ? reject(err) : resolve(val);
    };
    pending = { server, cancel: () => finish(new Error('Replaced by a newer sign-in.')) };
    server.on('error', (e) => finish(new Error(`Kea couldn’t wait for the sign-in on this PC (${e.code || e.message}).`)));
    server.listen(0, '127.0.0.1', async () => {
      port = server.address().port;
      try {
        // (Kea 0.143: an MCP server's own sign-in registers Kea as an app for exactly this return address first.)
        if (prepare) setup = { ...setup, ...(await prepare(`http://${setup.redirectHost}:${port}/`)) };
        await open(authorizeUrl(setup, { port, challenge, state }));
      } catch (e) {
        finish(new Error(e?.prepare ? e.message : `Kea couldn’t open the sign-in page: ${e.message || e}`));
      }
    });
  });
}

module.exports = { PRESETS, presetList, setupOf, authorizeUrl, tokenBody, readTokens, refresh, signIn, postForm, pkcePair, checkEndpoint };
