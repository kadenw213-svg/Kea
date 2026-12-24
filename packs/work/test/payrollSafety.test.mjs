// Payroll safety for organizations in Kea (docs/contracts/stage13.md, section 4). One organization with a real payroll
// vault beside it, on the real tax tables (which are not verified), and every way in is tried:
//   - an AI tool (Work's tools, through the tool registry),
//   - a pipeline (the same tools from a pipeline's step, and a step's own HTTP call to the vault),
//   - the relay (a staff member's Kea, and the owner's own account from another PC),
//   - the staff page,
//   - Kea's own window (Work's bridge).
// Each is refused before the vault is asked. And the vault itself, asked by the one session a person at this PC made,
// still refuses to finalize on unverified tables. SSNs and bank details never leave the vault's folder.
//   KEAC_DIR=<KeaC checkout> node --test packs/work/test/payrollSafety.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHost, createRelay, scratchKeaC, reqAs, tmp, ok, makeOrg, memberCode, NO_KEAC } from './hostHelpers.mjs';

const require = createRequire(import.meta.url);
const { createVaults } = require('../main/host/vault.cjs');
const gate = require('../main/host/gate.cjs');
const tools = require('../main/tools.cjs');
const { createRegistry } = require('../../../electron/core/tools/registry.cjs');
const { buildStandby } = require('../main/host/standby.cjs');

const PASS = 'orchard ledger quiet harbor';
const SSN = '078-05-1120', ROUTING = '021000021', ACCOUNT = '9876543210';
let K, host, relay, vaults, boss, lee, pool, dir, session, origin, link, cookie, periodStart;
const now = () => K.clock.t;
const vault = async (method, p, body, token = session) => {
  const r = await fetch(origin + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const until = async (fn, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > 4000) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 25)); } };
const runs = async () => { const r = await vault('GET', '/v1/payruns'); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

before(async () => {
  if (NO_KEAC) return;
  K = await scratchKeaC(Date.UTC(2026, 11, 7, 15));
  boss = await K.person('boss@example.com', 'Bea Boss');
  lee = await K.person('lee@example.com', 'Lee Guard');
  dir = tmp('kea-work-pay-');
  host = await createHost({ dir, now, publicBase: () => K.base });
  pool = await makeOrg(host, { id: boss.id, name: 'Bea Boss', email: boss.email }, { name: 'Canyon Pool', tz: 'America/Denver', state: 'CO', position: 'Lifeguard', now: now() });
  relay = createRelay({ host, req: reqAs(K, boss), account: () => ({ id: boss.id }), now, opts: { waitMs: 300, retryMs: 100, standbyDelayMs: 30 } });
  relay.start();
  await until(() => relay.status().connected, 'the relay connects');
  ok(await K.call('POST', `/v1/work/orgs/${pool.id}/call`, lee.token, { method: 'POST', path: '/v1/orgs/join', body: { code: await memberCode(pool) } }));
  link = ok(await pool.local('POST', '/staff-links', { name: 'Ren Rivera' }), 201);
  const handle = host.org(pool.id).meta.get('handle');
  const r = await fetch(`${K.base}/w/${handle}/_/signin`, { method: 'POST', headers: { ...K.freshIp(), 'content-type': 'application/json', 'x-kea-work': '1' }, body: JSON.stringify({ key: link.link.split('#k=')[1], pin: link.pin }) });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  vaults = createVaults({ host, now });
});
after(async () => {
  await relay?.stop();
  await vaults?.close();
  await host?.close();
  await K?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('payroll is set up by the person at this PC, beside the organization, and reads its hours in this process', { skip: NO_KEAC }, async () => {
  assert.deepEqual((await vaults.status(pool.id)).initialized, false);
  assert.deepEqual(await vaults.open(pool.id), { need: 'setup' });
  const s = await vaults.setup(pool.id, { passphrase: PASS });
  session = s.session.token;
  origin = s.origin;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(fs.existsSync(path.join(dir, pool.id, 'payroll', 'payroll-vault.db')), 'the vault is in the organization’s folder');
  const me = await vault('GET', '/v1/me');
  assert.equal(me.body.person.name, 'Bea Boss');
  assert.equal((await vault('GET', '/v1/health')).body.hours, 'engine', 'hours come from the org engine, in this process');
  // A wrong passphrase, and a token signed by anything but this organization's own key, open nothing.
  await assert.rejects(vaults.unlock(pool.id, { passphrase: 'not the passphrase' }));
  // The pay run is a preview: the real tables aren't verified.
  const pr = await vault('GET', '/v1/payrun/preview');
  assert.equal(pr.status, 200, JSON.stringify(pr.body));
  assert.equal(pr.body.tablesVerified, false);
  assert.equal(pr.body.canFinalize, false);
  periodStart = pr.body.period.start;
});

test('every route to finalizing is refused on unverified tables', { skip: NO_KEAC }, async (t) => {
  const refused = [];
  const expect = (route, r, statuses) => { refused.push(route); assert.ok(statuses.includes(r.status), `${route}: ${r.status} ${JSON.stringify(r.body ?? r)}`); };
  const handle = host.org(pool.id).meta.get('handle');
  const FINALIZE = ['/v1/payrun/finalize', `/v1/orgs/${pool.id}/payrun/finalize`, `/v1/orgs/${pool.id}/payroll/finalize`, '/v1/vault/payrun/finalize'];

  await t.test('an AI tool', async () => {
    const registry = createRegistry();
    registry.add('work', tools.records({ host, vaults }), { source: 'pack:work' });
    const list = await registry.list({});
    const mine = list.filter((r) => r.source === 'pack:work');
    assert.deepEqual(mine.map((r) => [r.id, r.effect]), [['work_payroll', 'read']], 'Work has one tool, and it only reads');
    assert.ok(!list.some((r) => /finali[sz]e|pay_?run|vault_?unlock/i.test(r.id)), 'no tool finalizes');
    const tool = (await registry.get({}, 'work_payroll'));
    for (const action of ['finalize', 'finalize_pay_run', 'run payroll', 'verify tables', 'unlock']) {
      const r = await tool.run({ action, periodStart, orgId: pool.id });
      expect(`tool: ${action}`, { status: r.refused ? 403 : 200, body: r }, [403]);
      assert.equal(r.needsPerson, true);
      assert.match(r.error, /person/);
    }
    // What it does answer has no pay in it.
    const st = await tool.run({});
    assert.deepEqual(st.organizations, [{ organization: 'Canyon Pool', payroll: 'set up' }]);
  });

  await t.test('a pipeline', async () => {
    // A pipeline's steps get the same tools: the same refusal.
    const registry = createRegistry();
    registry.add('work', tools.records({ host, vaults }), { source: 'pack:work' });
    const tool = await registry.get({ pipeline: 'payroll-friday', step: 'finalize' }, 'work_payroll');
    expect('pipeline: tool', { status: (await tool.run({ action: 'finalize' })).refused ? 403 : 200 }, [403]);
    expect('pipeline: automation', vaults.automation('finalize this pay run'), [403]);
    // A step that calls the vault's address itself has no session: the vault answers nothing.
    expect('pipeline: http, no session', await vault('POST', '/v1/payrun/finalize', { periodStart }, null), [401]);
    expect('pipeline: http, a made-up session', await vault('POST', '/v1/payrun/finalize', { periodStart }, 'a'.repeat(64)), [401]);
    // The window's guard: only that one request is asked about, and it is always asked.
    assert.equal(gate.isFinalize('POST', `${origin}/v1/payrun/finalize`), true);
    assert.equal(gate.isFinalize('GET', `${origin}/v1/payrun/preview`), false);
  });

  await t.test('the relay', async () => {
    for (const p of FINALIZE) {
      // A staff member's Kea, and the owner's own account from another PC: refused by the account server.
      for (const who of [lee, boss]) expect(`relay: ${p}`, await K.call('POST', `/v1/work/orgs/${pool.id}/call`, who.token, { method: 'POST', path: p, body: { periodStart } }), [400, 403]);
      // Had it passed one on, this Kea refuses it too, whoever it says is asking.
      expect(`relay, at this Kea: ${p}`, await relay.answer({ kind: 'call', orgId: pool.id, who: { id: boss.id }, method: 'POST', path: p, body: { periodStart } }), [400, 403]);
      expect(`host: ${p}`, await host.call(pool.id, { id: boss.id }, 'POST', p, { periodStart }), [400, 403]);
    }
    // The hours payroll pays from, and publishing stubs, don't pass either.
    expect('relay: pay feed', await K.call('POST', `/v1/work/orgs/${pool.id}/call`, boss.token, { method: 'GET', path: `/v1/orgs/${pool.id}/pay-feed?from=2026-12-01&to=2026-12-14` }), [403]);
    expect('relay: stubs', await relay.answer({ kind: 'call', orgId: pool.id, who: { id: boss.id }, method: 'POST', path: `/v1/orgs/${pool.id}/stubs`, body: {} }), [403]);
    // A queued item can't carry one in.
    assert.match((await host.applyQueued(pool.id, { seq: 9001, who: { id: boss.id }, method: 'POST', path: '/v1/payrun/finalize', body: { periodStart }, at: now() })).conflict, /Payroll isn’t reachable/);
  });

  await t.test('the staff page', async () => {
    for (const p of ['api/payrun/finalize', 'api/payroll/finalize', 'api/v1/payrun/finalize', 'api/vault/unlock']) {
      const r = await fetch(`${K.base}/w/${handle}/${p}`, { method: 'POST', headers: { ...K.freshIp(), cookie, 'content-type': 'application/json', 'x-kea-work': '1' }, body: JSON.stringify({ periodStart }) });
      expect(`staff page: ${p}`, { status: r.status }, [403, 404]);
      expect(`staff page, at this Kea: ${p}`, await relay.answer({ kind: 'page', orgId: pool.id, who: { id: link.personId }, method: 'POST', path: p, body: { periodStart } }), [403, 404]);
    }
  });

  await t.test('Kea’s own window', async () => {
    for (const p of FINALIZE) expect(`window: ${p}`, await host.callLocal(pool.id, 'POST', p, { periodStart }), [400, 403]);
    expect('window: pay feed', await host.callLocal(pool.id, 'GET', `/v1/orgs/${pool.id}/pay-feed?from=2026-12-01&to=2026-12-14`), [403]);
  });

  await t.test('and the vault itself, asked by the person’s own session', async () => {
    const f = await vault('POST', '/v1/payrun/finalize', { periodStart });
    expect('vault', f, [409]);
    assert.match(f.body.error, /aren’t verified/);
  });
  assert.ok(refused.length >= 30, `${refused.length} attempts, all refused`);
  // Nothing was finalized by any of it.
  const history = await runs();
  assert.deepEqual(history.runs, [], 'no pay run was finalized');
});

test('SSNs and bank details stay in the vault: not in the standby copy, the organization’s database or the account server', { skip: NO_KEAC }, async () => {
  // The owner's own details go into the vault (as Payroll's People screen saves them).
  const me = (await vault('GET', '/v1/me')).body.person;
  const pii = await vault('POST', `/v1/people/${me.id}/profile`, { pii: { ssn: SSN } });
  assert.ok(pii.status < 300, JSON.stringify(pii.body));
  const bank = await vault('POST', `/v1/people/${me.id}/deposit`, { routing: ROUTING, account: ACCOUNT, type: 'checking' });
  assert.ok(bank.status < 300, JSON.stringify(bank.body));
  assert.equal((await vault('POST', `/v1/people/${me.id}/reveal-ssn`, {})).body.ssn.replace(/\D/g, ''), SSN.replace(/\D/g, ''), 'the vault has it');
  await relay.pushStandby(pool.id);
  const copy = K.keac.h.get('SELECT body FROM work_standby WHERE org_id = ?', pool.id).body;
  const built = JSON.stringify(buildStandby(host, pool.id, { now }));
  const digits = (s) => s.replace(/\D/g, '');
  for (const [what, text] of [['the standby copy on the account server', copy], ['the standby copy as built', built]])
    for (const secret of [SSN, digits(SSN), ROUTING, ACCOUNT]) assert.ok(!text.includes(secret), `${what} has no ${secret}`);
  // Sealed at rest: not readable in the vault's file, and not in the organization's database at all.
  await vaults.forget(pool.id);
  const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of files(path.join(dir, pool.id))) {
    const buf = fs.readFileSync(f);
    for (const secret of [SSN, digits(SSN), ROUTING, ACCOUNT, PASS]) assert.ok(!buf.includes(Buffer.from(secret)), `${path.relative(dir, f)} doesn’t hold ${secret} in the clear`);
  }
  // Locked again, nothing answers until the person types the passphrase at this PC.
  assert.deepEqual(await vaults.open(pool.id), { need: 'unlock' });
  const again = await vaults.unlock(pool.id, { passphrase: PASS });
  assert.ok(again.session.token);
});
