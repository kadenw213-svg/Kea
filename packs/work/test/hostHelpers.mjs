// Shared by Work's host tests: a scratch Kea account server (KeaC's own test harness, from KEAC_DIR, which
// scripts/test.cjs sets from the Kea Suite folder), an org host on a throwaway folder, and the two example
// organizations (a Colorado pool, a Texas summer camp). Nothing here touches a real profile or a real account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
export const { createHost, sha } = require('../main/host/orgHost.cjs');
export const { createRelay } = require('../main/host/relay.cjs');

/** The KeaC checkout with the Work relay (server/work.mjs), or null. */
export const KEAC = [process.env.KEAC_DIR, path.resolve(here, '../../../../KeaC')].find((p) => p && fs.existsSync(path.join(p, 'server', 'work.mjs')) && fs.existsSync(path.join(p, 'test', 'harness.mjs'))) ?? null;
export const NO_KEAC = !KEAC && 'No KeaC checkout with the Work relay (server/work.mjs). Set KEAC_DIR.';

export async function scratchKeaC(start = Date.UTC(2026, 11, 7, 15)) {
  const { startKeaC } = await import(pathToFileURL(path.join(KEAC, 'test', 'harness.mjs')).href);
  return startKeaC({ work: { waitMs: 300, answerMs: 2500, onlineMs: 500 } }, { start });
}
/** hub.cjs's req, against the scratch account server, as `person` (K.person). */
export const reqAs = (K, person) => async (method, p, body) => {
  const r = await K.call(method, p, person.token, body);
  if (r.status >= 400) throw Object.assign(new Error(r.body?.error || String(r.status)), { status: r.status, data: r.body });
  return r.body;
};
export const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
export const ok = (r, status = null) => { assert.ok(status ? r.status === status : r.status < 400, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };

/**
 * An organization on `host`, owned by `owner` ({ id, name, email }): a position, a schedule for the weeks around
 * `now`, and whatever else the test adds. Returns { id, O(path), pos, sched, local(method, path, body) }.
 */
export async function makeOrg(host, owner, { name, tz, state, position, now }) {
  const org = await host.createOrg(owner, { name, tz, state });
  const O = (p) => `/v1/orgs/${org.id}${p}`;
  const local = (method, p, body) => host.callLocal(org.id, method, p.startsWith('/v1/') ? p : O(p), body);
  const pos = ok(await local('POST', '/positions', { name: position }), 201).position;
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const sched = ok(await local('POST', '/schedules', { periodStart: day(now - 7 * 86400_000), periodEnd: day(now + 28 * 86400_000) }), 201).schedule;
  return { id: org.id, O, local, pos, sched };
}
/** A join code for members, without approval. */
export const memberCode = async (org) => ok(await org.local('POST', '/codes', { role: 'member', needsApproval: false }), 201).code.code;
