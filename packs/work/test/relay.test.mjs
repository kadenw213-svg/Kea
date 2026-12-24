// Organizations in Kea, reached through the Kea account server (packs/work/main/host: orgHost, relay, standby), against
// a scratch account server (KeaC's own harness): a live call as the person KeaC names, the staff page with a personal
// link and PIN, the standby copy while this PC is off (no pay in it), punches and time-off requests queued with the
// account server's time and delivered in order with the same checks, conflicts flagged for the manager, and the copy
// running out after 14 days. Two different organizations run side by side.
//   KEAC_DIR=<KeaC checkout> node --test packs/work/test/relay.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHost, createRelay, scratchKeaC, reqAs, tmp, ok, makeOrg, memberCode, NO_KEAC } from './hostHelpers.mjs';

const DAY = 86400_000, HOUR = 3600_000;
let K, host, relay, boss, lee, mal, pool, camp, dir;
const now = () => K.clock.t;
const until = async (fn, what, ms = 4000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 25)); } };
/** A staff member's Kea: one org call through the account server. */
const staff = async (who, org, method, path, body) => ok(await K.call('POST', `/v1/work/orgs/${org.id}/call`, who.token, { method, path: path.startsWith('/v1/') ? path : org.O(path), body }));
const page = async (handle, method, path, { cookie, body } = {}) => {
  const r = await fetch(`${K.base}/w/${handle}/${path}`, { method, redirect: 'manual', headers: { ...K.freshIp(), ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json', 'x-kea-work': '1' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json ?? text, headers: r.headers };
};
const startRelay = () => { relay = createRelay({ host, req: reqAs(K, boss), account: () => ({ id: boss.id }), now, opts: { waitMs: 300, retryMs: 100, standbyDelayMs: 30 } }); relay.start(); return until(() => relay.status().connected, 'the relay connects'); };
/** The owner's PC goes off: the relay stops, and the account server stops counting it as here. */
const pcOff = async () => { await relay.stop(); K.clock.t += 5_000; };

before(async () => {
  if (NO_KEAC) return;
  K = await scratchKeaC(Date.UTC(2026, 11, 7, 15)); // Monday 2026-12-07, 8:00 in Denver
  boss = await K.person('boss@example.com', 'Bea Boss');
  lee = await K.person('lee@example.com', 'Lee Guard');
  mal = await K.person('mal@example.com', 'Mal Other');
  dir = tmp('kea-work-relay-');
  host = await createHost({ dir, now, publicBase: () => K.base });
  pool = await makeOrg(host, boss, { name: 'Canyon Pool', tz: 'America/Denver', state: 'CO', position: 'Lifeguard', now: now() });
  camp = await makeOrg(host, boss, { name: 'Pine Camp', tz: 'America/Chicago', state: 'TX', position: 'Counselor', now: now() });
});
after(async () => {
  await relay?.stop();
  await host?.close();
  await K?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('each organization is a folder of its own, with its database and keys', { skip: NO_KEAC }, () => {
  for (const o of [pool, camp]) for (const f of ['org.db', 'org-data.key']) assert.ok(fs.existsSync(`${dir}/${o.id}/${f}`), f);
  assert.deepEqual(host.list().map((o) => [o.name, o.state]).sort(), [['Canyon Pool', 'CO'], ['Pine Camp', 'TX']]);
  // One organization's people are not in the other's database.
  assert.equal(host.org(pool.id).h.get('SELECT COUNT(*) AS n FROM orgs').n, 1);
});

test('live: staff join with a code and work through the relay as who the account server says they are', { skip: NO_KEAC }, async () => {
  await startRelay();
  const handle = relay.status().orgs.find((o) => o.id === pool.id).handle;
  assert.match(handle, /^[A-Z0-9]{8}$/);
  const code = await memberCode(pool);
  // The code people are given: the organization's handle, then the engine's code.
  const found = ok(await K.call('GET', `/v1/work/find?code=${handle}-${code}`, lee.token));
  assert.equal(found.org.id, pool.id);
  const joined = await staff(lee, pool, 'POST', '/v1/orgs/join', { code });
  assert.equal(joined.online, true);
  assert.equal(joined.answer.status < 300, true, JSON.stringify(joined.answer));
  // Lee is Lee: the name and email came from the account server, not from anything Lee sent.
  const members = ok(await pool.local('GET', '/members')).members;
  assert.deepEqual(members.map((m) => m.name).sort(), ['Bea Boss', 'Lee Guard']);
  // A shift for Lee today 9:00 to 15:00 Denver, published.
  ok(await pool.local('POST', '/shifts', { scheduleId: pool.sched.id, positionId: pool.pos.id, accountId: lee.id, date: '2026-12-07', start: '09:00', end: '15:00', force: true }), 201);
  ok(await pool.local('POST', `/schedules/${pool.sched.id}/publish`, {}));
  const mine = await staff(lee, pool, 'GET', '/my-shifts');
  assert.equal(mine.answer.body.shifts.length, 1);
  // Someone who isn't a member gets the organization's own refusal, inside the answer (never as this server's status).
  const no = await staff(mal, pool, 'GET', '/my-shifts');
  assert.equal(no.online, true);
  assert.equal(no.answer.status, 404, 'to them the organization doesn’t exist');
  // Lee can't do a manager's things, and can't reach the other organization.
  assert.equal((await staff(lee, pool, 'POST', '/positions', { name: 'Boss' })).answer.status, 403);
  assert.equal((await K.call('POST', `/v1/work/orgs/${pool.id}/call`, lee.token, { method: 'GET', path: camp.O('/members') })).status, 400);
  assert.equal((await staff(lee, camp, 'GET', '/members')).answer.status, 404);
  // Nothing of a live call is stored on the account server.
  assert.equal(K.keac.h.get('SELECT COUNT(*) AS n FROM work_queue').n, 0);
});

test('the standby copy carries the schedule and the clock rules, and nothing of pay', { skip: NO_KEAC }, async () => {
  // Pay is set up in the organization: a pay code with a rate, granted to Lee.
  const pc = await pool.local('POST', '/pay-codes', { name: 'Guard hourly', rate: 18.5 });
  assert.ok(pc.status < 300, JSON.stringify(pc.body));
  await relay.pushStandby(pool.id);
  const raw = K.keac.h.get('SELECT body FROM work_standby WHERE org_id = ?', pool.id).body;
  const copy = JSON.parse(raw);
  assert.equal(copy.org.name, 'Canyon Pool');
  assert.equal(copy.people[lee.id].shifts.length, 1);
  assert.equal(copy.people[lee.id].shifts[0].position, 'Lifeguard');
  assert.ok(copy.page.files['index.html'] && copy.page.files['app.js'] && copy.page.files['app.css']);
  const { page: _page, ...rest } = copy;
  const text = JSON.stringify(rest);
  for (const word of ['1850', '18.5', 'rateCents', 'payCode', 'Guard hourly', 'ssn', 'bank', 'routing', 'stub', 'salary', 'wage', lee.email]) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `the copy has no “${word}”`);
  // Each person gets only their own part.
  const view = ok(await K.call('GET', `/v1/work/orgs/${pool.id}/standby`, lee.token)).standby;
  assert.equal(view.me.shifts.length, 1);
  assert.equal(ok(await K.call('GET', `/v1/work/orgs/${pool.id}/standby`, mal.token)).standby, null);
});

let link, cookie;
test('the staff page: a personal link and PIN, clocking in live', { skip: NO_KEAC }, async () => {
  const handle = host.org(camp.id).meta.get('handle');
  link = ok(await camp.local('POST', '/staff-links', { name: 'Ren Rivera' }), 201);
  assert.match(link.link, new RegExp(`/w/${handle}/#k=[\\w-]{20,}$`));
  assert.match(link.pin, /^\d{6}$/);
  const key = link.link.split('#k=')[1];
  // The page's files come from this Kea, with the content policy of that page only.
  const index = await page(handle, 'GET', '');
  assert.equal(index.status, 200);
  assert.match(index.body, /<script src="app\.js">/);
  assert.match(index.headers.get('content-security-policy'), new RegExp(`script-src ${K.base}/w/${handle}/;`));
  assert.equal((await page(handle, 'GET', 'app.js')).status, 200);
  assert.equal((await page(handle, 'GET', 'orgHost.cjs')).status, 404);
  // A wrong PIN is refused; the right one signs the phone in.
  assert.equal((await page(handle, 'POST', '_/signin', { body: { key, pin: link.pin === '000000' ? '111111' : '000000' } })).status, 401);
  const inn = await page(handle, 'POST', '_/signin', { body: { key, pin: link.pin } });
  assert.equal(inn.status, 200, JSON.stringify(inn.body));
  cookie = inn.headers.get('set-cookie').split(';')[0];
  const me = await page(handle, 'GET', 'api/me', { cookie });
  assert.equal(me.body.online, true);
  assert.equal(me.body.me.name, 'Ren Rivera');
  assert.equal(me.body.org.name, 'Pine Camp');
  const punched = await page(handle, 'POST', 'api/clock', { cookie, body: { type: 'in' } });
  assert.equal(punched.status, 200, JSON.stringify(punched.body));
  assert.equal((await page(handle, 'GET', 'api/me', { cookie })).body.me.clockedIn, true);
  assert.equal((await page(handle, 'POST', 'api/clock', { cookie, body: { type: 'in' } })).status, 400, 'already clocked in');
  // The page has three things. Nothing else of the organization answers there.
  for (const p of ['api/members', 'api/v1/orgs', 'api/pay-codes', 'api/timecards']) assert.equal((await page(handle, 'GET', p, { cookie })).status, 404, p);
  // The link's person is in the camp only, as a member.
  assert.equal(host.checkLink(pool.id, 'x'.repeat(64), link.pin), null);
});

test('offline: plain words, the saved copy, and punches queued with the account server’s time', { skip: NO_KEAC }, async () => {
  await until(async () => (await relay.pushStandby(camp.id)) && (await relay.pushStandby(pool.id)), 'copies pushed');
  await pcOff();
  // Lee, in Kea, 8:55: reads get the saved copy and the words; a punch is saved.
  K.clock.t = Date.UTC(2026, 11, 7, 15, 55);
  const read = await staff(lee, pool, 'GET', '/my-shifts');
  assert.equal(read.online, false);
  assert.equal(read.message, 'Your manager’s computer is offline.');
  assert.equal(read.standby.me.shifts.length, 1);
  const p1 = await staff(lee, pool, 'POST', '/clock', { type: 'in' });
  assert.equal(p1.queued, true);
  assert.match(p1.message, /manager’s computer is offline/);
  assert.equal(p1.at, K.clock.t, 'stamped with the account server’s time, not the phone’s');
  // 15:05: out. Then a time-off request. Then, by mistake, out again (not clocked in any more).
  K.clock.t = Date.UTC(2026, 11, 7, 22, 5);
  await staff(lee, pool, 'POST', '/clock', { type: 'out' });
  await staff(lee, pool, 'POST', '/time-off', { kind: 'vacation', startDate: '2026-12-21', endDate: '2026-12-23' });
  K.clock.t += 60_000;
  await staff(lee, pool, 'POST', '/clock', { type: 'out' });
  // Something that can't wait says so and is not saved.
  const swap = await staff(lee, pool, 'POST', '/positions', { name: 'X' });
  assert.equal(swap.queued, false);
  assert.equal(K.keac.h.get('SELECT COUNT(*) AS n FROM work_queue WHERE org_id = ?', pool.id).n, 4);
  // Ren, on the staff page: the same page (from the copy), signed in still, clocking out.
  const handle = host.org(camp.id).meta.get('handle');
  assert.match((await page(handle, 'GET', '')).body, /<script src="app\.js">/);
  const me = await page(handle, 'GET', 'api/me', { cookie });
  assert.equal(me.body.online, false);
  assert.equal(me.body.message, 'Your manager’s computer is offline.');
  assert.equal(me.body.me.clockedIn, true);
  const out = await page(handle, 'POST', 'api/clock', { cookie, body: { type: 'out' } });
  assert.equal(out.body.queued, true);
  assert.equal((await page(handle, 'GET', 'api/me', { cookie })).body.me.clockedIn, false, 'the waiting punch counts');
  // A new phone can sign in while the PC is off: the copy holds the PIN's check, never the PIN.
  const again = await page(handle, 'POST', '_/signin', { body: { key: link.link.split('#k=')[1], pin: link.pin } });
  assert.equal(again.status, 200);
  assert.ok(!K.keac.h.get('SELECT body FROM work_standby WHERE org_id = ?', camp.id).body.includes(`"${link.pin}"`));
});

test('back on: everything is delivered in order, at the time it was sent; what doesn’t fit is flagged', { skip: NO_KEAC }, async () => {
  K.clock.t = Date.UTC(2026, 11, 8, 14);
  await startRelay();
  await until(() => K.keac.h.get('SELECT COUNT(*) AS n FROM work_queue').n === 0, 'the queue is taken in');
  const punches = host.org(pool.id).h.all('SELECT type, at, source FROM org_punches WHERE account_id = ? ORDER BY at', lee.id);
  assert.deepEqual(punches.map((p) => [p.type, p.at]), [['in', Date.UTC(2026, 11, 7, 15, 55)], ['out', Date.UTC(2026, 11, 7, 22, 5)]]);
  // The punch was matched to the shift as it would have been live (in at 8:55 for a 9:00 shift).
  assert.ok(host.org(pool.id).h.get("SELECT shift_id FROM org_punches WHERE account_id = ? AND type = 'in'", lee.id).shift_id);
  assert.equal(ok(await pool.local('GET', '/time-off')).timeOff.filter((t) => t.startDate === '2026-12-21' && t.status === 'pending').length, 1);
  // The second "out" wasn't possible: kept for the manager, in their to-do box.
  const conflicts = ok(await pool.local('GET', '/offline-conflicts')).conflicts;
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].name, 'Lee Guard');
  assert.equal(conflicts[0].kind, 'punch');
  assert.match(conflicts[0].error, /not clocked in/);
  assert.ok(ok(await pool.local('GET', '/v1/todo')).items.some((i) => i.kind === 'offline' && i.orgId === pool.id));
  // Lee doesn't see it; they can't resolve it either.
  assert.equal((await staff(lee, pool, 'GET', '/offline-conflicts')).answer.status, 403);
  ok(await pool.local('POST', `/offline-conflicts/${conflicts[0].id}/resolve`, {}));
  assert.equal(ok(await pool.local('GET', '/offline-conflicts')).conflicts.length, 0);
  // Ren's clock-out from the page arrived in the camp.
  assert.deepEqual(host.org(camp.id).h.all('SELECT type FROM org_punches ORDER BY at').map((p) => p.type), ['in', 'out']);
  // Taking the queue in twice changes nothing.
  assert.deepEqual(await host.applyQueued(pool.id, { seq: 1, who: { id: lee.id }, method: 'POST', path: pool.O('/clock'), body: { type: 'in' }, at: now() }), { skipped: true });
});

test('a punch that would land before one already recorded is flagged, not inserted', { skip: NO_KEAC }, async () => {
  await pcOff();
  K.clock.t = Date.UTC(2026, 11, 9, 16);
  await staff(lee, pool, 'POST', '/clock', { type: 'in' });
  // Meanwhile at the PC, the manager fixed Lee's day by hand: a later punch pair is already in the records.
  const o = host.org(pool.id);
  ok(await host.call(pool.id, { id: lee.id }, 'POST', pool.O('/clock'), { type: 'in' }, { at: Date.UTC(2026, 11, 9, 17) }));
  ok(await host.call(pool.id, { id: lee.id }, 'POST', pool.O('/clock'), { type: 'out' }, { at: Date.UTC(2026, 11, 9, 20) }));
  K.clock.t = Date.UTC(2026, 11, 10, 14);
  await startRelay();
  await until(() => K.keac.h.get('SELECT COUNT(*) AS n FROM work_queue').n === 0, 'the queue is taken in');
  assert.equal(o.h.get('SELECT COUNT(*) AS n FROM org_punches WHERE account_id = ? AND at = ?', lee.id, Date.UTC(2026, 11, 9, 16)).n, 0);
  const c = ok(await pool.local('GET', '/offline-conflicts')).conflicts;
  assert.equal(c.length, 1);
  assert.match(c[0].error, /later clock punch/);
});

test('the copy runs out 14 days after this PC was last on; then nothing is taken', { skip: NO_KEAC }, async () => {
  await until(() => relay.pushStandby(pool.id), 'copy pushed');
  await pcOff();
  K.clock.t += 13 * DAY;
  assert.ok(ok(await K.call('GET', `/v1/work/orgs/${pool.id}/standby`, lee.token)).standby, 'day 13: still there');
  ok(await K.call('POST', `/v1/work/orgs/${pool.id}/call`, lee.token, { method: 'POST', path: pool.O('/clock'), body: { type: 'in' } }));
  K.clock.t += 1 * DAY + HOUR;
  assert.equal(ok(await K.call('GET', `/v1/work/orgs/${pool.id}/standby`, lee.token)).standby, null, 'day 14: gone');
  const r = await K.call('POST', `/v1/work/orgs/${pool.id}/call`, lee.token, { method: 'POST', path: pool.O('/clock'), body: { type: 'out' } });
  assert.equal(r.status, 503);
  assert.match(r.body.error, /offline for more than 14 days/);
  assert.equal(K.keac.h.get('SELECT COUNT(*) AS n FROM work_standby WHERE org_id = ?', pool.id).n, 0);
  // What was sent before it ran out is still delivered when the PC comes back.
  await startRelay();
  await until(() => K.keac.h.get('SELECT COUNT(*) AS n FROM work_queue').n === 0, 'the queue is taken in');
  assert.equal(host.org(pool.id).h.get("SELECT COUNT(*) AS n FROM org_punches WHERE account_id = ? AND type = 'in' AND at > ?", lee.id, Date.UTC(2026, 11, 20)).n, 1);
});

test('payroll never passes: not as a staff call, not from the page, not to the host directly', { skip: NO_KEAC }, async () => {
  for (const p of [pool.O('/pay-feed?from=2026-12-01&to=2026-12-14'), pool.O('/stubs'), '/v1/payroll/runs', '/v1/vault/unlock', pool.O('/payrun/1/finalize')]) {
    const r = await K.call('POST', `/v1/work/orgs/${pool.id}/call`, lee.token, { method: 'POST', path: p, body: {} });
    assert.ok([400, 403].includes(r.status), `${p}: ${r.status}`);
    // And if the account server ever let one through, this Kea refuses it itself.
    const direct = await host.call(pool.id, { id: boss.id }, 'POST', p, {});
    assert.ok([400, 403].includes(direct.status), `${p} at the host: ${direct.status}`);
    const answered = await relay.answer({ kind: 'call', orgId: pool.id, who: { id: boss.id }, method: 'POST', path: p, body: {} });
    assert.ok([400, 403].includes(answered.status));
  }
  const handle = host.org(camp.id).meta.get('handle');
  assert.equal((await page(handle, 'POST', 'api/payroll/finalize', { cookie, body: {} })).status, 403);
  assert.equal((await relay.answer({ kind: 'page', orgId: camp.id, who: { id: link.personId }, method: 'POST', path: 'api/payroll/finalize', body: {} })).status, 403);
});
