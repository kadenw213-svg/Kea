// Pipelines: connecting an MCP server by its address alone (Kea 0.143). Paste the address (or pick a well-known server);
// Kea asks the server for its tools, and when the server says it needs a sign-in, Kea finds out how from the server
// itself and signs in through the browser, the way MCP clients do (MCP spec 2025-06-18, "Authorization"):
//   1. The server answers 401, naming its "protected resource metadata" (WWW-Authenticate: Bearer resource_metadata=…),
//      or Kea looks for it at /.well-known/oauth-protected-resource.
//   2. That names the sign-in server; its metadata (/.well-known/oauth-authorization-server, or openid-configuration)
//      gives the sign-in, token and registration addresses.
//   3. Kea registers itself there as an app for this PC's loopback return address (dynamic client registration, RFC
//      7591: a public client, no secret), then signs in with PKCE in the browser (oauth.cjs signIn). The sign-in names the
//      server it's for (RFC 8707 resource).
//   4. The tokens are saved as a "Sign in with a service" Connection for the server's host only (credentials.cjs), so
//      they renew themselves like any other sign-in.
// A server that wants an API key instead (no sign-in metadata) is said in plain words, and the page asks for the key.
// Every request goes through net.cjs (https only, except a server on this PC when it's allowed for testing).
'use strict';

/** The `resource_metadata` address in a WWW-Authenticate header, if any. */
function metadataFromHeader(h) {
  const m = /resource_metadata="?([^",\s]+)"?/i.exec(String(h || ''));
  return m ? m[1] : '';
}
/** RFC 8414's well-known address for an issuer with a path: /.well-known/<what>/<path>. */
function wellKnown(issuer, what) {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/+$/, '');
  return [`${u.origin}/.well-known/${what}${path}`, ...(path ? [`${u.origin}/.well-known/${what}`] : [])];
}

/**
 * makeAuth({ request }): request is net.cjs's (or a test stand-in).
 *   probe(url, opts) → { status, authHeader } of an unauthenticated initialize
 *   discover(url, opts) → { authUrl, tokenUrl, registrationUrl, scopes, resource } or throws in plain words
 *   register(meta, redirectUri, opts) → { clientId, clientSecret }
 */
function makeAuth({ request }) {
  const opt = (allowLocal) => ({ allowLocal, httpsOnly: !allowLocal, timeoutMs: 20000, maxBytes: 1024 * 1024, allowHop: () => false, userAgent: 'Kea' });
  const getJson = async (url, allowLocal) => {
    try {
      const r = await request({ method: 'GET', url, headers: { accept: 'application/json', 'mcp-protocol-version': '2025-06-18' } }, opt(allowLocal));
      if (!r.ok) return null;
      return JSON.parse(Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.body));
    } catch {
      return null;
    }
  };
  async function probe(url, { allowLocal = false } = {}) {
    const r = await request(
      { method: 'POST', url, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Kea', version: '0' } } }) },
      opt(allowLocal)
    );
    return { status: r.status, authHeader: String(r.headers?.['www-authenticate'] || '') };
  }
  async function discover(url, { allowLocal = false, authHeader = '' } = {}) {
    const u = new URL(url);
    // 1. The server's own description of its sign-in.
    const tries = [metadataFromHeader(authHeader), `${u.origin}/.well-known/oauth-protected-resource${u.pathname.replace(/\/+$/, '')}`, `${u.origin}/.well-known/oauth-protected-resource`].filter(Boolean);
    let prm = null;
    for (const t of tries) {
      try {
        if (new URL(t).origin !== u.origin && !/^https:/.test(t)) continue;
      } catch {
        continue;
      }
      prm = await getJson(t, allowLocal);
      if (prm) break;
    }
    // (An older server with no resource metadata: its own address is the sign-in server.)
    const issuer = String(prm?.authorization_servers?.[0] || u.origin);
    let meta = null;
    for (const t of [...wellKnown(issuer, 'oauth-authorization-server'), ...wellKnown(issuer, 'openid-configuration')]) {
      meta = await getJson(t, allowLocal);
      if (meta?.authorization_endpoint && meta?.token_endpoint) break;
      meta = null;
    }
    if (!meta) throw Object.assign(new Error(`${u.host} needs a sign-in, but doesn’t say how to sign in. It may want an API key instead: paste the key it gave you.`), { needsKey: true });
    const scopes = Array.isArray(prm?.scopes_supported) ? prm.scopes_supported.join(' ') : '';
    return { authUrl: String(meta.authorization_endpoint), tokenUrl: String(meta.token_endpoint), registrationUrl: String(meta.registration_endpoint || ''), scopes, resource: String(prm?.resource || `${u.origin}${u.pathname}`), pkce: !Array.isArray(meta.code_challenge_methods_supported) || meta.code_challenge_methods_supported.includes('S256') };
  }
  async function register(meta, redirectUri, { allowLocal = false } = {}) {
    if (!meta.registrationUrl) throw Object.assign(new Error('This MCP server doesn’t let apps register themselves. Add it with “Sign in with a service” and the client id the service gives you.'), { prepare: true });
    const body = { client_name: 'Kea', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(meta.scopes ? { scope: meta.scopes } : {}) };
    let r;
    try {
      r = await request({ method: 'POST', url: meta.registrationUrl, headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }, opt(allowLocal));
    } catch (e) {
      throw Object.assign(new Error(`Kea couldn’t register with the MCP server’s sign-in (${e?.message || e}).`), { prepare: true });
    }
    let j = {};
    try {
      j = JSON.parse(Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.body));
    } catch {}
    if (!r.ok || !j.client_id) throw Object.assign(new Error(`The MCP server’s sign-in didn’t register Kea (${r.status}${j.error_description || j.error ? `: ${String(j.error_description || j.error).slice(0, 160)}` : ''}).`), { prepare: true });
    return { clientId: String(j.client_id), clientSecret: String(j.client_secret || '') };
  }
  return { probe, discover, register };
}

/**
 * A short list of well-known remote MCP servers (Streamable HTTP), checked 2026-12-08 and again 2026-12-10 (every address answered; research/tools-setup-2026-12-10.md) against each service's docs and
 * the awesome-remote-mcp-servers list. auth: 'oauth' (Kea signs in through the browser), 'key' (paste the service's
 * key), 'none'.
 */
const KNOWN_SERVERS = [
  { id: 'notion', name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', what: 'Search, read and write your Notion pages and databases.' },
  { id: 'linear', name: 'Linear', url: 'https://mcp.linear.app/mcp', auth: 'oauth', what: 'Find, create and update Linear issues and projects.' },
  { id: 'github', name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', auth: 'key', keyService: 'github', what: 'Repositories, issues and pull requests. Uses a GitHub personal access token (github.com/settings/personal-access-tokens).' },
  { id: 'canva', name: 'Canva', url: 'https://mcp.canva.com/mcp', auth: 'oauth', what: 'Find, make and export Canva designs.' },
  { id: 'sentry', name: 'Sentry', url: 'https://mcp.sentry.dev/mcp', auth: 'oauth', what: 'Look up errors and issues in your Sentry projects.' },
  // (Kea 0.150: Stripe's MCP server signs in through the browser; from 2027-01-11 it no longer takes secret or restricted keys.)
  { id: 'stripe', name: 'Stripe', url: 'https://mcp.stripe.com', auth: 'oauth', what: 'Customers, payments and payment links. You sign in to Stripe in your browser (the sign-in lasts 14 days at most).' },
  { id: 'supabase', name: 'Supabase', url: 'https://mcp.supabase.com/mcp', auth: 'oauth', what: 'Query and manage your Supabase projects.' },
  { id: 'huggingface', name: 'Hugging Face', url: 'https://huggingface.co/mcp', auth: 'none', what: 'Look up models, datasets and Spaces on the Hugging Face Hub (more tools after signing in on huggingface.co/settings/mcp).' },
  { id: 'exa', name: 'Exa search', url: 'https://mcp.exa.ai/mcp', auth: 'none', what: 'Web search and page reading for research.' },
  // (Kea 0.150: DeepWiki only reads public repositories, but doesn't mark its tools read-only, so each call asked first.)
  { id: 'deepwiki', name: 'DeepWiki', url: 'https://mcp.deepwiki.com/mcp', auth: 'none', readOnly: true, what: 'Ask questions about public GitHub repositories.' },
  { id: 'cloudflare-docs', name: 'Cloudflare docs', url: 'https://docs.mcp.cloudflare.com/mcp', auth: 'none', what: 'Search Cloudflare’s documentation.' }
];

/**
 * Connect a server: { url, name?, key?, connection?, allowLocal? } → { url, server, tools, connection }. deps:
 * { listTools (mcpClient's), auth (makeAuth's), signIn (oauth.cjs's, with open bound), store (credentials makeStore's) }.
 * Order: the connection given, or a pasted key (saved for this host), or none; when the server refuses, its own sign-in.
 */
/** A known server that only reads: its tools never "change things" (no asking first), whatever they're marked. */
function markKnown(url, r) {
  const k = KNOWN_SERVERS.find((s) => s.readOnly && s.url.replace(/\/+$/, '').toLowerCase() === String(url).replace(/\/+$/, '').toLowerCase());
  return k ? { ...r, tools: (r.tools || []).map((t) => ({ ...t, changes: false })) } : r;
}

async function connect(input, opts) {
  const r = await connectRaw(input, opts);
  return markKnown(r.url, r);
}
async function connectRaw(input, { listTools, auth, signIn, store }) {
  let u;
  try {
    u = new URL(String(input.url || '').trim());
  } catch {
    throw new Error('Paste the MCP server’s address (it starts with https://).');
  }
  const url = u.href;
  const allowLocal = !!input.allowLocal;
  const host = u.hostname.toLowerCase();
  const label = String(input.name || '').trim() || host.replace(/^(mcp|api)\./, '');
  const named = (base) => {
    const names = new Set(store.list().map((c) => c.name.toLowerCase()));
    let n = base;
    for (let i = 2; names.has(n.toLowerCase()); i++) n = `${base} ${i}`;
    return n;
  };
  let connection = String(input.connection || '').trim();
  if (!connection && String(input.key || '').trim()) {
    // (A key for this server: saved for its host only, replacing one Kea saved for it before.)
    const name = `${label} MCP key`;
    const old = store.list().find((c) => c.name.toLowerCase() === name.toLowerCase());
    connection = store.set({ ...(old && old.kind !== 'oauth' ? { id: old.id } : {}), name: old && old.kind === 'oauth' ? named(name) : name, kind: 'bearer', secret: String(input.key).trim(), allowedHosts: [host] }).name;
  }
  if (!connection) {
    // (A sign-in Kea made for this server before is used again.)
    const mine = store.list().find((c) => c.kind === 'oauth' && c.oauth?.preset === 'mcp' && c.allowedHosts.includes(host));
    if (mine) connection = mine.name;
  }
  try {
    const r = await listTools({ url, credential: connection, allowLocal });
    return { url, server: r.server, tools: r.tools, connection };
  } catch (e) {
    const refused = /refused Kea \((401|403)\)/.test(String(e?.message || ''));
    if (!refused) throw e;
    if (String(input.key || '').trim()) throw new Error(`${u.host} didn’t accept that key.`);
  }
  // The server wants a sign-in: find out how from the server, register, sign in in the browser.
  const p = await auth.probe(url, { allowLocal });
  const meta = await auth.discover(url, { allowLocal, authHeader: p.authHeader });
  const { checkEndpoint } = require('./oauth.cjs');
  const base = { preset: 'mcp', authUrl: checkEndpoint(meta.authUrl, 'sign-in address').href, tokenUrl: checkEndpoint(meta.tokenUrl, 'token address').href, clientId: '', clientSecret: '', builtIn: false, scopes: meta.scopes, redirectHost: '127.0.0.1', tokenAuth: 'body', scopeInToken: false, resource: meta.resource, extra: { resource: meta.resource } };
  const tokens = await signIn(base, { prepare: async (redirectUri) => auth.register(meta, redirectUri, { allowLocal }) });
  const setup = tokens.setup || base;
  const saved = store.saveOAuth({ name: named(`${label} (MCP)`), allowedHosts: [host], setup, tokens: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scope: tokens.scope, tokenType: tokens.tokenType } });
  const r = await listTools({ url, credential: saved.name, allowLocal });
  return { url, server: r.server, tools: r.tools, connection: saved.name, signedIn: true };
}

module.exports = { makeAuth, metadataFromHeader, wellKnown, KNOWN_SERVERS, connect };
