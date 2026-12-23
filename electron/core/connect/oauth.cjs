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
// tests run the whole flow against a fake provider on this PC (packs/pipelines/test/integrations.test.mjs).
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
    // (Kea 0.150, the connection doctor: a free read-only call that shows the sign-in still works.)
    check: { url: 'https://graph.microsoft.com/v1.0/me' },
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
    // (Kea 0.150: HubSpot's v1 token address stops on 2027-02-16; the dated one replaces it. refresh() moves saved ones.)
    tokenUrl: 'https://api.hubapi.com/oauth/2026-03/token',
    scopes: 'crm.objects.contacts.read crm.objects.contacts.write',
    hosts: ['api.hubapi.com'],
    check: { url: 'https://api.hubapi.com/account-info/v3/details' },
    redirectHost: 'localhost',
    // (HubSpot matches the redirect address exactly: Kea always waits on this one port for it.)
    port: 53682,
    needsSecret: true,
    help: 'In your HubSpot developer account, make an app with OAuth, set its redirect URL to exactly http://localhost:53682/ and add the scopes crm.objects.contacts.read and crm.objects.contacts.write. Then paste its client id and secret here.'
  },
  dropbox: {
    label: 'Dropbox',
    authUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
    scopes: 'files.content.read files.content.write',
    hosts: ['api.dropboxapi.com', 'content.dropboxapi.com'],
    check: { url: 'https://api.dropboxapi.com/2/users/get_current_account', method: 'POST', body: 'null', type: 'application/json' },
    redirectHost: '127.0.0.1',
    // (Dropbox matches the redirect address exactly, port included: Kea always waits on this one port for it.)
    port: 53682,
    extra: { token_access_type: 'offline' },
    help: 'In the Dropbox App Console (dropbox.com/developers/apps) press Create app (Scoped access). On Permissions tick files.content.read and files.content.write and press Submit. On Settings keep “Allow public clients” on and add the redirect URI exactly http://127.0.0.1:53682/. Paste its App key here as the client id.'
  },
  github: {
    label: 'GitHub',
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: 'repo',
    hosts: ['api.github.com'],
    check: { url: 'https://api.github.com/user' },
    redirectHost: '127.0.0.1',
    needsSecret: true,
    help: 'On github.com/settings/developers press OAuth Apps → New OAuth App, set the callback URL to http://127.0.0.1/ (any port works), register it, press “Generate a new client secret”, then paste the client id and secret here.'
  },
  zoom: {
    label: 'Zoom',
    authUrl: 'https://zoom.us/oauth/authorize',
    tokenUrl: 'https://zoom.us/oauth/token',
    scopes: '',
    hosts: ['api.zoom.us'],
    check: { url: 'https://api.zoom.us/v2/users/me' },
    // (Kea 0.150: Zoom ignores the port only for 127.0.0.1, and a public client (PKCE, no secret) works too.)
    redirectHost: '127.0.0.1',
    tokenAuth: 'basic',
    help: 'On marketplace.zoom.us press Develop → Build App → General App. Under OAuth set the redirect URL and allow list to http://127.0.0.1/, turn on “Use Public Client OAuth” (then no secret is needed), add the scopes you need (for example user:read:user), and paste the client id here (and the secret, if you made one).'
  },
  // ---------- Social media (2026-12-11, the post queue: electron/social/). Read from each platform's developer docs on
  // 2026-12-11. Posting goes only through the queue, after the person's Approve. ----------
  youtube: {
    setupUrl: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
    label: 'YouTube',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    // (Upload; read stats and comments, reply to comments (force-ssl); watch time (YouTube Analytics).)
    scopes: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly',
    hosts: ['www.googleapis.com', 'youtube.googleapis.com', 'youtubeanalytics.googleapis.com'],
    check: { url: 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true' },
    redirectHost: '127.0.0.1',
    builtIn: 'google',
    extra: { access_type: 'offline', prompt: 'consent' },
    help: 'Kea signs in with its own Google app. Choose the Google account that owns your channel.',
    clientHelp: 'Optional: leave empty to use Kea’s own Google app. Or paste the client id (and secret) of a “Desktop app” OAuth client from your own Google Cloud project with YouTube Data API v3 and YouTube Analytics API turned on (console.cloud.google.com → APIs & Services).'
  },
  instagram: {
    setupUrl: 'https://developers.facebook.com/apps',
    label: 'Instagram (professional account)',
    authUrl: 'https://www.instagram.com/oauth/authorize',
    tokenUrl: 'https://api.instagram.com/oauth/access_token',
    scopes: 'instagram_business_basic instagram_business_content_publish instagram_business_manage_comments instagram_business_manage_insights',
    hosts: ['graph.instagram.com'],
    check: { url: 'https://graph.instagram.com/me?fields=user_id,username,account_type' },
    redirectHost: 'localhost',
    port: 53682,
    needsSecret: true,
    scopeComma: true,
    // (Instagram gives a one-hour token; Kea trades it for the 60-day one and renews that before it runs out.)
    exchange: {
      url: 'https://graph.instagram.com/access_token',
      params: (setup, token) => ({ grant_type: 'ig_exchange_token', client_secret: setup.clientSecret, access_token: token }),
      refreshUrl: 'https://graph.instagram.com/refresh_access_token',
      refreshParams: (_setup, token) => ({ grant_type: 'ig_refresh_token', access_token: token })
    },
    help: 'Instagram posts only to a Business or Creator account. At developers.facebook.com/apps press Create app, add the Instagram product and choose “API setup with Instagram login”. Under Business login settings add the redirect URL exactly http://localhost:53682/ and add your Instagram account as an Instagram tester (App roles). Paste the Instagram app ID and Instagram app secret here.'
  },
  facebook: {
    setupUrl: 'https://developers.facebook.com/apps',
    label: 'Facebook Page',
    authUrl: 'https://www.facebook.com/v24.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v24.0/oauth/access_token',
    scopes: 'pages_show_list pages_read_engagement pages_manage_posts pages_manage_engagement read_insights publish_video',
    hosts: ['graph.facebook.com', 'graph-video.facebook.com', 'rupload.facebook.com'],
    check: { url: 'https://graph.facebook.com/v24.0/me/accounts?fields=id,name&limit=1' },
    redirectHost: 'localhost',
    port: 53682,
    needsSecret: true,
    scopeComma: true,
    exchange: {
      url: 'https://graph.facebook.com/v24.0/oauth/access_token',
      params: (setup, token) => ({ grant_type: 'fb_exchange_token', client_id: setup.clientId, client_secret: setup.clientSecret, fb_exchange_token: token })
    },
    help: 'At developers.facebook.com/apps press Create app (type Business), add Facebook Login for Business, and under its settings add the redirect URL exactly http://localhost:53682/. You need to be an admin of the Page (or have “create content” on it). Paste the App ID and App secret here.'
  },
  threads: {
    setupUrl: 'https://developers.facebook.com/apps',
    label: 'Threads',
    authUrl: 'https://threads.com/oauth/authorize',
    tokenUrl: 'https://graph.threads.com/oauth/access_token',
    scopes: 'threads_basic threads_content_publish threads_read_replies threads_manage_replies threads_manage_insights',
    hosts: ['graph.threads.com', 'graph.threads.net'],
    check: { url: 'https://graph.threads.com/v1.0/me?fields=id,username' },
    redirectHost: 'localhost',
    port: 53682,
    needsSecret: true,
    scopeComma: true,
    exchange: {
      url: 'https://graph.threads.com/access_token',
      params: (setup, token) => ({ grant_type: 'th_exchange_token', client_secret: setup.clientSecret, access_token: token }),
      refreshUrl: 'https://graph.threads.com/refresh_access_token',
      refreshParams: (_setup, token) => ({ grant_type: 'th_refresh_token', access_token: token })
    },
    help: 'At developers.facebook.com/apps press Create app and choose the “Access the Threads API” use case. Add the redirect URL exactly http://localhost:53682/, and add your Threads account as a Threads tester (App roles; accept it in Threads → Settings → Account → Website permissions). Paste the Threads app ID and Threads app secret here.'
  },
  tiktok: {
    setupUrl: 'https://developers.tiktok.com/apps',
    label: 'TikTok',
    authUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: 'user.info.basic video.publish video.upload video.list',
    hosts: ['open.tiktokapis.com', 'open-upload.tiktokapis.com'],
    check: { url: 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', method: 'GET' },
    redirectHost: '127.0.0.1',
    port: 53682,
    needsSecret: true,
    scopeComma: true,
    // (TikTok calls the client id "client_key", and its desktop sign-in wants the PKCE challenge as hex.)
    clientIdParam: 'client_key',
    pkceHex: true,
    help: 'At developers.tiktok.com press Manage apps → Connect an app. Add Login Kit (platform Desktop, redirect URI exactly http://127.0.0.1:53682/) and the Content Posting API with Direct Post turned on, plus the scopes user.info.basic, video.publish, video.upload and video.list. Paste the Client key and Client secret here. Until TikTok audits the app, posts can only go to a private account and stay “Only me”.'
  },
  linkedin: {
    setupUrl: 'https://www.linkedin.com/developers/apps',
    label: 'LinkedIn',
    authUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: 'openid profile w_member_social',
    hosts: ['api.linkedin.com'],
    check: { url: 'https://api.linkedin.com/v2/userinfo' },
    redirectHost: '127.0.0.1',
    port: 53682,
    needsSecret: true,
    help: 'At linkedin.com/developers/apps press Create app (it needs a LinkedIn Page to belong to). On Products add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”. On Auth add the redirect URL exactly http://127.0.0.1:53682/. Paste the Client ID and Primary client secret here. LinkedIn’s sign-in lasts 60 days, then you sign in again.'
  },
  x: {
    setupUrl: 'https://console.x.com',
    label: 'X (Twitter)',
    authUrl: 'https://x.com/i/oauth2/authorize',
    tokenUrl: 'https://api.x.com/2/oauth2/token',
    scopes: 'tweet.read tweet.write users.read media offline.access',
    hosts: ['api.x.com', 'upload.x.com'],
    check: { url: 'https://api.x.com/2/users/me' },
    redirectHost: '127.0.0.1',
    port: 53682,
    help: 'At console.x.com make a New App. Under User authentication settings choose OAuth 2.0, type “Native App”, and set the callback URL exactly http://127.0.0.1:53682/. Buy credits (X bills each post). Paste the OAuth 2.0 Client ID here: no secret is needed.'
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
  return Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label, authUrl: p.authUrl, tokenUrl: p.tokenUrl, scopes: p.scopes, hosts: p.hosts, needsSecret: !!p.needsSecret, builtIn: !!(p.builtIn && hasBuiltIn(p.builtIn)), help: p.help, ...(p.clientHelp ? { clientHelp: p.clientHelp } : {}), ...(p.setupUrl ? { setupUrl: p.setupUrl } : {}) }));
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
  let builtInSecret = '';
  if (!clientId && p.builtIn) {
    // (Kea's own client: an id, or { id, secret } for Google's "Desktop app" client, whose secret isn't confidential.)
    const b = builtInId(p.builtIn);
    clientId = String((b && typeof b === 'object' ? b.id : b) || '').trim();
    builtInSecret = b && typeof b === 'object' ? String(b.secret || '') : '';
    builtIn = !!clientId;
    if (!clientId) throw new Error(`This copy of Kea doesn’t have its own ${p.label.split(' (')[0]} app. Paste the client id of an app you registered.`);
  }
  if (!clientId) throw new Error('Paste the client id the service gave you.');
  const clientSecret = String(input.clientSecret || '').trim() || (builtIn ? builtInSecret : '');
  if (p.needsSecret && !clientSecret && !builtIn) throw new Error(`${p.label} needs the client secret too.`);
  const scopes = String(input.scopes ?? p.scopes ?? '').split(/[\s,]+/).filter(Boolean).join(' ');
  const redirectHost = input.redirectHost === 'localhost' || input.redirectHost === '127.0.0.1' ? input.redirectHost : p.redirectHost || '127.0.0.1';
  const tokenAuth = input.tokenAuth === 'basic' || input.tokenAuth === 'body' ? input.tokenAuth : p.tokenAuth || 'body';
  return { preset, authUrl, tokenUrl, clientId, clientSecret, builtIn, scopes, redirectHost, tokenAuth, scopeInToken: !!p.scopeInToken, extra: { ...(p.extra || {}) }, ...(p.clientIdParam ? { clientIdParam: p.clientIdParam } : {}), ...(p.pkceHex ? { pkceHex: true } : {}), ...(p.scopeComma ? { scopeComma: true } : {}) };
}

/** The address that opens the service's sign-in page. */
function authorizeUrl(setup, { port, challenge, state }) {
  const u = new URL(setup.authUrl);
  const params = {
    [setup.clientIdParam || 'client_id']: setup.clientId,
    redirect_uri: `http://${setup.redirectHost}:${port}/`,
    response_type: 'code',
    // (Meta and TikTok separate scopes with commas.)
    ...(setup.scopes ? { scope: setup.scopeComma ? setup.scopes.split(' ').join(',') : setup.scopes } : {}),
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
  const body = new URLSearchParams({ ...params, [setup.clientIdParam || 'client_id']: setup.clientId });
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

/** GET a JSON answer (the long-lived token exchanges). Resolves { status, text }. */
async function getJson(url, timeoutMs = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: ctl.signal, redirect: 'error' });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    throw new Error(ctl.signal.aborted ? 'The service took too long to answer.' : `Kea couldn’t reach the service (${String(e?.cause?.code || e?.message || e)}).`);
  } finally {
    clearTimeout(t);
  }
}
/** A token traded at `url` (a GET with these params) for a longer one; keeps what the new answer leaves out. */
async function exchangeToken(setup, tokens, url, params, get = getJson) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await get(u.toString());
  const t = readTokens(r.status, r.text, tokens);
  // (No expiry given: Facebook's long-lived user token lasts about 60 days.)
  return t.expiresAt ? t : { ...t, expiresAt: Date.now() + 60 * 24 * 3600e3 };
}

/** Trade a refresh token for a new access token. Throws with `signInAgain` when the service won't any more. */
async function refresh(setup0, tokens, post = postForm, get = getJson) {
  // (HubSpot's old v1 token address, saved in sign-ins made before Kea 0.150, ends on 2027-02-16: use the new one.)
  const setup = /^https:\/\/api\.hubapi\.com\/oauth\/v1\/token$/.test(String(setup0?.tokenUrl || '')) ? { ...setup0, tokenUrl: PRESETS.hubspot.tokenUrl } : setup0;
  // (Instagram and Threads renew the long-lived token itself, while it still works.)
  const ex = PRESETS[setup?.preset]?.exchange;
  if (ex?.refreshUrl && tokens?.accessToken && (!tokens.expiresAt || tokens.expiresAt > Date.now())) {
    try {
      return await exchangeToken(setup, tokens, ex.refreshUrl, ex.refreshParams(setup, tokens.accessToken), get);
    } catch (e) {
      throw Object.assign(new Error(`Kea couldn’t renew the sign-in (${e.message}). Sign in again in Settings → Connections.`), { signInAgain: true });
    }
  }
  if (!tokens?.refreshToken) throw Object.assign(new Error('The sign-in ran out and the service gave Kea no way to renew it. Sign in again in Settings → Connections.'), { signInAgain: true });
  const r = await post(setup.tokenUrl, tokenBody(setup, { grant_type: 'refresh_token', refresh_token: tokens.refreshToken }));
  try {
    return readTokens(r.status, r.text, tokens);
  } catch (e) {
    if (/invalid_grant|invalid_token|unauthorized_client|invalid_client/.test(e.oauthError || '') || r.status === 400 || r.status === 401)
      throw Object.assign(new Error(`The service no longer accepts this sign-in (${e.message}). Sign in again in Settings → Connections.`), { signInAgain: true });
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
function signIn(setup, { open, post = postForm, get = getJson, timeoutMs = 5 * 60e3, prepare } = {}) {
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
        let tokens = readTokens(r.status, r.text);
        // (Instagram, Threads and Facebook: the short token traded for the long-lived one.)
        const ex = PRESETS[setup.preset]?.exchange;
        if (ex) tokens = await exchangeToken(setup, tokens, ex.url, ex.params(setup, tokens.accessToken), get);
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
    pending = { server, cancel: (why) => finish(new Error(why || 'Replaced by a newer sign-in.')) };
    server.on('error', (e) => finish(new Error(e.code === 'EADDRINUSE' ? 'Another sign-in or program is using the port Kea waits on for this service (53682). Close it and try again.' : `Kea couldn’t wait for the sign-in on this PC (${e.code || e.message}).`)));
    // (A service that matches the redirect address exactly, port included (Dropbox, HubSpot), gets its fixed port.)
    const fixed = Number(setup.port || PRESETS[setup.preset]?.port) || 0;
    server.listen(fixed, '127.0.0.1', async () => {
      port = server.address().port;
      try {
        // (Kea 0.143: an MCP server's own sign-in registers Kea as an app for exactly this return address first.)
        if (prepare) setup = { ...setup, ...(await prepare(`http://${setup.redirectHost}:${port}/`)) };
        // (TikTok's desktop sign-in takes the challenge as hex, not base64url.)
        await open(authorizeUrl(setup, { port, challenge: setup.pkceHex ? crypto.createHash('sha256').update(verifier).digest('hex') : challenge, state }));
      } catch (e) {
        finish(new Error(e?.prepare ? e.message : `Kea couldn’t open the sign-in page: ${e.message || e}`));
      }
    });
  });
}

/** End the sign-in that is waiting (the person shut its window), with the words its caller is told. */
const cancel = (why) => !!pending && (pending.cancel(why), true);

module.exports = { PRESETS, presetList, setupOf, authorizeUrl, tokenBody, readTokens, refresh, signIn, cancel, postForm, getJson, exchangeToken, pkcePair, checkEndpoint };
