// Moving an organization to another PC (packs/work/main/host/transfer.cjs): one file out, one file in. Everything
// arrives (people, punches, staff links, the keys, the payroll vault still sealed with its passphrase); the old PC
// stops running it without deleting anything; a damaged file, or one for an organization already here, changes nothing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHost, sha, tmp, ok, makeOrg } from './hostHelpers.mjs';

const require = createRequire(import.meta.url);
const { exportOrg, importOrg, readExport } = require('../main/host/transfer.cjs');
const { createVaults } = require('../main/host/vault.cjs');
const JSZip = require('jszip');

const PASS = 'orchard ledger quiet harbor';
const T = Date.UTC(2026, 11, 7, 15);
const pcA = tmp('kea-work-pcA-'), pcB = tmp('kea-work-pcB-'), out = tmp('kea-work-out-');
const closers = [];
after(async () => {
  for (const c of closers.reverse()) await c().catch(() => {});
  for (const d of [pcA, pcB, out]) fs.rmSync(d, { recursive: true, force: true });
});

test('export, then import on another PC: the whole organization, its links and its payroll arrive', async () => {
  const A = await createHost({ dir: pcA, now: () => T, publicBase: () => 'https://account.test' });
  closers.push(() => A.close());
  const camp = await makeOrg(A, { id: 'acct-tess', name: 'Tess Owner', email: 'tess@example.com' }, { name: 'Pine Camp', tz: 'America/Chicago', state: 'TX', position: 'Counselor', now: T });
  A.setRegistered(camp.id, { handle: 'PINECAMP', account: 'acct-tess' });
  const link = ok(await camp.local('POST', '/staff-links', { name: 'Ren Rivera' }), 201);
  ok(await A.call(camp.id, { id: link.personId }, 'POST', camp.O('/clock'), { type: 'in', source: 'phone' }), 201);
  const vaultsA = createVaults({ host: A, now: () => T });
  closers.push(() => vaultsA.close());
  await vaultsA.setup(camp.id, { passphrase: PASS });

  // A backup copy: the organization keeps running here.
  const backup = path.join(out, 'backup.keaorg');
  const b = await exportOrg({ host: A, vaults: vaultsA, now: () => T }, camp.id, backup);
  assert.deepEqual([b.name, b.moved, A.has(camp.id)], ['Pine Camp', null, true]);
  const { manifest } = await readExport(backup);
  assert.deepEqual(Object.keys(manifest.files).sort(), ['identity.pem', 'org-data.key', 'org.db', 'payroll/payroll-vault.db']);
  ok(await camp.local('GET', '/members'));

  // Moving: saved, then it stops here. Nothing is deleted.
  const file = path.join(out, 'Pine Camp.keaorg');
  const removed = [];
  const m = await exportOrg({ host: A, vaults: vaultsA, relay: { remove: async (id) => removed.push(id) }, now: () => T }, camp.id, file, { move: true });
  assert.equal(A.has(camp.id), false);
  assert.deepEqual(removed, [camp.id], 'the account server is told it left this PC');
  assert.ok(fs.existsSync(path.join(m.moved, 'org.db')) && !fs.existsSync(path.join(pcA, camp.id)), 'the folder is renamed, not deleted');
  assert.match(path.basename(m.moved), /\.moved-2026-12-07-/);
  // (A restart of Kea on the old PC doesn't pick the moved folder up again.)
  const A2 = await createHost({ dir: pcA, now: () => T });
  assert.deepEqual(A2.list(), []);
  await A2.close();

  // The other PC.
  const B = await createHost({ dir: pcB, now: () => T, publicBase: () => 'https://account.test' });
  closers.push(() => B.close());
  let woke = 0;
  const got = await importOrg({ host: B, relay: { wake: () => woke++ } }, file);
  assert.deepEqual([got.orgId, got.name, got.payroll, woke], [camp.id, 'Pine Camp', true, 1]);
  const members = ok(await B.callLocal(camp.id, 'GET', camp.O('/members'))).members;
  assert.deepEqual(members.map((x) => [x.name, x.role]).sort(), [['Ren Rivera', 'member'], ['Tess Owner', 'owner']]);
  assert.equal(B.org(camp.id).h.get('SELECT COUNT(*) AS n FROM org_punches').n, 1);
  assert.deepEqual(B.list().map((o) => [o.name, o.state, o.handle]), [['Pine Camp', 'TX', 'PINECAMP']]);
  // The staff link and PIN still work; pay codes sealed with the organization's key still open.
  assert.equal(B.checkLink(camp.id, sha(link.link.split('#k=')[1]), link.pin)?.name, 'Ren Rivera');
  // Payroll: the same passphrase opens it, with a token signed by the key that came along.
  const vaultsB = createVaults({ host: B, now: () => T });
  closers.push(() => vaultsB.close());
  assert.deepEqual(await vaultsB.open(camp.id), { need: 'unlock' });
  await assert.rejects(vaultsB.unlock(camp.id, { passphrase: 'something else entirely' }));
  const s = await vaultsB.unlock(camp.id, { passphrase: PASS });
  const me = await (await fetch(`${s.origin}/v1/me`, { headers: { authorization: `Bearer ${s.session.token}` } })).json();
  assert.equal(me.person.name, 'Tess Owner');

  // Importing it twice is refused, and the one that is here is untouched.
  await assert.rejects(importOrg({ host: B }, file), /already on this computer/);
  assert.equal(ok(await B.callLocal(camp.id, 'GET', camp.O('/members'))).members.length, 2);
});

test('a damaged or foreign file is refused whole', async () => {
  const C = await createHost({ dir: tmp('kea-work-pcC-'), now: () => T });
  closers.push(async () => { await C.close(); fs.rmSync(C.dir, { recursive: true, force: true }); });
  const good = path.join(out, 'backup.keaorg');
  const cases = {
    'not a zip': Buffer.from('hello'),
    'cut off': fs.readFileSync(good).subarray(0, 2000),
  };
  // One byte of the database changed inside an otherwise good file.
  const zip = await JSZip.loadAsync(fs.readFileSync(good));
  const db = await zip.file('org.db').async('nodebuffer');
  db[db.length - 5] ^= 0xff;
  zip.file('org.db', db);
  cases['changed inside'] = await zip.generateAsync({ type: 'nodebuffer' });
  // Something extra slipped in.
  const zip2 = await JSZip.loadAsync(fs.readFileSync(good));
  const man = JSON.parse(await zip2.file('manifest.json').async('string'));
  man.files['../../evil.cjs'] = { sha256: 'x', bytes: 1 };
  zip2.file('manifest.json', JSON.stringify(man));
  cases['an unexpected file'] = await zip2.generateAsync({ type: 'nodebuffer' });
  for (const [name, data] of Object.entries(cases)) {
    const f = path.join(out, `bad-${name.replace(/\W+/g, '-')}.keaorg`);
    fs.writeFileSync(f, data);
    await assert.rejects(importOrg({ host: C }, f), (e) => e.status === 400, name);
    assert.deepEqual(fs.readdirSync(C.dir), [], `${name}: nothing was written`);
  }
  // The good one still comes in.
  assert.equal((await importOrg({ host: C }, good)).name, 'Pine Camp');
});

test('an organization that is closed (Kea quitting, or moved away) leaves no timer asking its database', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const errors = t.mock.method(console, 'error', () => {});
  const d = tmp('kea-work-pcD-');
  const D = await createHost({ dir: d, now: () => T });
  await makeOrg(D, { id: 'acct-tess', name: 'Tess Owner' }, { name: 'Pine Camp', tz: 'America/Chicago', state: 'TX', position: 'Counselor', now: T });
  await D.close();
  t.mock.timers.tick(5 * 60_000);
  assert.equal(errors.mock.callCount(), 0, String(errors.mock.calls[0]?.arguments[0]));
  fs.rmSync(d, { recursive: true, force: true });
});
