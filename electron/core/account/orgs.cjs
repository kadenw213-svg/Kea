// The organizations this Kea account is in, wherever they are kept: on the Kea account server (signed in with the
// account itself, hub.cjs) and on any organization servers the account joined (connect/servers.cjs, signed in with a
// server pass). A caller names an organization; this file knows which server holds it and sends the call there, and
// puts the lists together from all of them. Shared folders (teamFolders.cjs), shared context (vault/contextShares.cjs)
// and the Work pack all go through here.
'use strict';
const hub = require('./hub.cjs');
const features = require('./features.cjs');
const servers = () => require('../connect/servers.cjs');

// ---------- which server holds what ----------
// 'hub' is the Kea account server; anything else is a joined server's id.
const HUB = 'hub';
const orgSource = new Map(); // org id -> source
const sourceInfo = new Map(); // source -> { id, name, url } (null for the Kea account server)
/** Where organizations can be: the Kea account server when signed in online, and every joined server. */
function sources() {
  const out = [];
  if (hub.signedIn()) out.push(HUB);
  for (const s of servers().list()) {
    sourceInfo.set(s.serverId, { id: s.serverId, name: s.name, url: s.url });
    out.push(s.serverId);
  }
  return out;
}
const serverList = () => {
  try {
    return servers().list();
  } catch {
    return [];
  }
};
const send = (src, method, p, body) => (src === HUB ? hub.req(method, p, body) : servers().req(src, method, p, body));
/** Every source at once: [{ src, ok, value | error }]. */
const all = (method, p, body) => Promise.all(sources().map((src) => send(src, method, p, body).then((value) => ({ src, ok: true, value }), (error) => ({ src, ok: false, error }))));
/** The first error worth showing when nothing answered (offline over anything else, so the calendar falls back). */
function noneAnswered(results) {
  const errs = results.filter((r) => !r.ok).map((r) => r.error);
  return errs.find((e) => e.status !== 0) ?? errs[0] ?? Object.assign(new Error('Sign in with Google to use Work.'), { status: 401 });
}
/** My organizations on every server, each with the server it's on (null: the Kea account server). */
async function listOrgs() {
  const [res, account] = await Promise.all([all('GET', '/v1/orgs'), hub.signedIn() ? features.accountInfo().catch(() => null) : null]);
  const orgs = [];
  for (const r of res) {
    if (!r.ok) continue;
    for (const o of r.value.orgs || []) {
      orgSource.set(o.id, r.src);
      // (hosted: on the Kea account server, signed in with the account itself.)
      orgs.push({ ...o, server: r.src === HUB ? null : sourceInfo.get(r.src) ?? { id: r.src }, ...(r.src === HUB && account?.hostedOrgs ? { hosted: true } : {}) });
    }
  }
  // (A Kea account server without organizations answers 404: that's simply none.)
  const failed = res.filter((r) => !r.ok && !(r.src === HUB && r.error.status === 404));
  if (!orgs.length && failed.length && failed.length === res.length) throw noneAnswered(res);
  const by = new Map(serverList().map((s) => [s.serverId, s]));
  return {
    orgs,
    account,
    servers: [...by.values()].map((s) => {
      const r = res.find((x) => x.src === s.serverId);
      return { ...s, offline: !!r && !r.ok && r.error.status === 0, signedOut: s.signedOut || (!!r && !r.ok && !!r.error.data?.signedOut), error: r && !r.ok && r.error.status !== 0 ? r.error.message : null };
    }),
  };
}
/** The server holding an organization (looked up again from the lists when Kea doesn't know it yet). */
async function sourceOf(orgId) {
  if (!orgSource.has(orgId)) await listOrgs().catch(() => null);
  return orgSource.get(orgId) ?? HUB;
}
module.exports = { HUB, sources, send, all, noneAnswered, listOrgs, sourceOf };
