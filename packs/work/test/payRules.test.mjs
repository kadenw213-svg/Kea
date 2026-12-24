// Pay codes in Work (packs/work/ui/payRules.ts, the rules the screens use), against the org engine in Kea: who sees
// which codes and rates, and which codes the pickers offer, with the engine agreeing on each. (Until Stage 13 this ran
// against a stand-in for an account server that hosted organizations.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHost, tmp, ok, makeOrg, memberCode } from './hostHelpers.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const T = Date.UTC(2026, 11, 7, 15);
let R, host, camp, dir, codes;
const cy = { id: 'acct-cy', name: 'Cy Owner' }, bo = { id: 'acct-bo', name: 'Bo Manager' }, ana = { id: 'acct-ana', name: 'Ana Guard' };
const as = async (who, method, p, body) => { const r = await host.call(camp.id, who, method, camp.O(p), body); if (r.status >= 400) throw Object.assign(new Error(r.body.error), { status: r.status }); return r.body; };
/** An org as Work holds it (refreshOrgs): the list entry with what GET /v1/orgs/:id says I can do. */
const orgAs = async (who) => { const d = await as(who, 'GET', ''); return { ...d.org, abilities: d.me.abilities, scopes: d.me.scopes, roles: d.me.roles }; };

before(async () => {
  const out = path.join(os.tmpdir(), `kea-payrules-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../ui/payRules.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  R = require(out);
  fs.rmSync(out, { force: true });
  dir = tmp('kea-work-payrules-');
  host = await createHost({ dir, now: () => T });
  camp = await makeOrg(host, cy, { name: 'Pine Camp', tz: 'America/Chicago', state: 'TX', position: 'Lifeguard', now: T });
  ok(await host.call(camp.id, ana, 'POST', '/v1/orgs/join', { code: await memberCode(camp) }));
  const mgr = ok(await camp.local('POST', '/codes', { role: 'manager', needsApproval: false }), 201).code.code;
  ok(await host.call(camp.id, bo, 'POST', '/v1/orgs/join', { code: mgr }));
  const make = async (name, rate) => ok(await camp.local('POST', '/pay-codes', { name, rate }), 201).code;
  codes = { guard: await make('Lifeguard', 15), swim: await make('Swim instructor', 18), old: await make('Old code', 10), desk: await make('Front desk', 12) };
  for (const c of [codes.guard, codes.swim, codes.old]) ok(await camp.local('POST', `/members/${ana.id}/pay-codes`, { codeId: c.id }));
  ok(await camp.local('POST', `/members/${ana.id}/pay-codes/${codes.guard.id}/default`, {}));
  ok(await camp.local('POST', `/pay-codes/${codes.old.id}`, { active: false }));
});
after(async () => {
  await host?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('a member sees only the codes they were given, with their own rates; the picker offers only those turned on', async () => {
  const my = await as(ana, 'GET', '/me/pay');
  assert.deepEqual(my.codes.map((c) => c.name).sort(), ['Lifeguard', 'Old code', 'Swim instructor']);
  assert.ok(!my.codes.some((c) => c.name === 'Front desk'), 'never a code they weren’t given');
  assert.deepEqual(R.pickable(my).map((c) => c.name).sort(), ['Lifeguard', 'Swim instructor'], 'a turned-off code isn’t offered');
  assert.equal(R.codeLabel(my.codes.find((c) => c.name === 'Lifeguard'), true), 'Lifeguard · $15.00/h', 'their own rate');
  // The organization's list and other people's codes stay closed to a member.
  await assert.rejects(as(ana, 'GET', '/pay-codes'), (e) => e.status === 403);
  await assert.rejects(as(ana, 'GET', `/members/${bo.id}/pay-codes`), (e) => e.status === 403);
  const member = await orgAs(ana);
  assert.equal(R.seesCodeList(member), false);
  assert.equal(R.seesRates(member), false);
  assert.equal(R.stubsOf(my), null, 'no stubs yet: nothing to show');
});

test('a manager without rates.view sees names only; the owner sees the rates', async () => {
  const mgr = await orgAs(bo);
  assert.equal(R.seesCodeList(mgr), true, 'scheduling sees the codes');
  assert.equal(R.seesRates(mgr), false);
  const list = await as(bo, 'GET', '/pay-codes');
  assert.ok(list.codes.every((c) => c.rate === undefined && c.rateCents === undefined), 'the engine sends no rates');
  const theirs = await as(bo, 'GET', `/members/${ana.id}/pay-codes`);
  assert.deepEqual(theirs.codes.map((c) => R.codeLabel(c, R.seesRates(mgr))).sort(), ['Lifeguard', 'Old code', 'Swim instructor']);
  // Even if a rate came along, Kea wouldn't show it without rates.view.
  assert.equal(R.codeLabel({ name: 'Lifeguard', rateCents: 1500 }, R.seesRates(mgr)), 'Lifeguard');
  assert.deepEqual(R.withoutRate({ id: 'x', name: 'Lifeguard', rate: 15, rateCents: 1500 }), { id: 'x', name: 'Lifeguard' });

  const owner = await orgAs(cy);
  assert.equal(R.seesRates(owner), true);
  const full = await as(cy, 'GET', `/members/${ana.id}/pay-codes`);
  assert.deepEqual(full.codes.map((c) => R.codeLabel(c, R.seesRates(owner))).sort(), ['Lifeguard · $15.00/h', 'Old code · $10.00/h', 'Swim instructor · $18.00/h']);
  const all = await as(cy, 'GET', '/pay-codes');
  assert.deepEqual(R.grantable(all.codes, full.codes).map((c) => c.name), ['Front desk'], 'only codes turned on and not theirs yet');
});

test('the shift and clock pickers: only my codes, the shift’s code or my default first, and the engine agrees', async () => {
  const my = await as(ana, 'GET', '/me/pay');
  const mine = R.pickable(my);
  assert.equal(R.hasChoice(mine), true);
  assert.equal(R.pickedCode(mine, codes.swim.id, my.defaultCodeId), codes.swim.id);
  assert.equal(R.pickedCode(mine, codes.desk.id, my.defaultCodeId), codes.guard.id, 'a code that isn’t mine falls back to my default');
  assert.equal(R.pickedCode(mine, codes.old.id, null), mine[0].id, 'nor a turned-off one');
  assert.equal(R.pickedCode([], null, null), '');
  assert.equal(R.hasChoice([mine[0]]), false, 'one code: no picker');
  // Clocking in: the picked code, else the shift's when it's mine, else none (the engine uses my default).
  assert.equal(R.clockInCode(mine, codes.swim.id, codes.guard.id), codes.swim.id);
  assert.equal(R.clockInCode(mine, null, codes.guard.id), codes.guard.id);
  assert.equal(R.clockInCode(mine, codes.desk.id, codes.desk.id), null);
  await assert.rejects(as(ana, 'POST', '/clock', { type: 'in', payCodeId: codes.desk.id }), (e) => e.status === 400);
  const p = await as(ana, 'POST', '/clock', { type: 'in', source: 'app', payCodeId: R.clockInCode(mine, codes.swim.id, null) });
  assert.equal(p.punch.payCodeId, codes.swim.id);
  // A manager building schedules picks among the assignee's codes only.
  const theirs = await as(bo, 'GET', `/members/${ana.id}/pay-codes`);
  assert.deepEqual(R.shiftChoices(theirs.codes).map((c) => c.name).sort(), ['Lifeguard', 'Swim instructor']);
});
