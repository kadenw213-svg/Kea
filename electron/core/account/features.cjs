// What the Kea account server says it can do (GET /v1/health `features`), and whether it could be reached. Every part
// of Kea that talks to the account server asks here before using a route an older server may not have.
'use strict';
const hub = require('./hub.cjs');

/**
 * What the Kea account server says it can do (GET /v1/health features), kept for 10 minutes. Offline: what it said
 * last (or nothing yet). An older server without the list answers [].
 */
let feats = { at: 0, list: null, offline: false };
async function accountFeatures() {
  if (feats.list && !feats.offline && Date.now() - feats.at < 10 * 60_000) return feats.list;
  try {
    const r = await hub.req('GET', '/v1/health', undefined, { auth: false });
    feats = { at: Date.now(), list: Array.isArray(r?.features) ? r.features.map(String) : [], offline: false };
  } catch (e) {
    // Unreachable (offline, or the server's computer is off): what it said last, and asked again next time. A failure
    // is never kept as "this server can't do anything", which read as "not available yet" for ten minutes.
    feats = { ...feats, offline: true };
    return feats.list ?? [];
  }
  return feats.list;
}
/** Whether the last look at the Kea account server couldn't reach it. */
const accountUnreachable = () => feats.offline;
/** Organizations on the Kea account server: does it host them (made by application), does it take applications. */
async function accountInfo() {
  const f = await accountFeatures();
  return { hostedOrgs: f.includes('hostedOrgs'), applications: f.includes('applications') || f.includes('hostedOrgs') };
}
module.exports = { accountFeatures, accountUnreachable, accountInfo, _resetFeatures: () => (feats = { at: 0, list: null, offline: false }) };
