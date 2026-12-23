// Pipelines, Work steps against a real, throwaway KeaS org server (its own test helpers: a scratch data folder and a
// fake Kea account server handing out passes), every call sent through Kea's own Work bridge (packs/work/main/hubOrg.cjs),
// as the screens send them:
//   - "Read from Work" (packs/pipelines/lib/workSpecs.ts): availability, shifts, clock, timecards, certs, people,
//     requests; a member without permission gets a plain error; members' pay rates never come back;
//   - "Do in Work": nothing changes without an explicit yes; a test run never asks and never changes anything;
//   - the "Work event" trigger (packs/work/main/pipelineKeas.cjs): cursors (first look silent, each new thing once);
//   - payroll: never asked for, read or write.
// The KeaS checkout is found at KEAS_ORG_DIR, beside this repo, or on the PROJECTS drive (read only; nothing in it
// changes). Without one, the tests are skipped with the reason.
//   node --test packs/pipelines/test/work.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = [process.env.KEAS_ORG_DIR, path.resolve(here, '../../../KeaS'), 'D:/PROJECTS/Kea Suite/repos/KeaS', 'E:/PROJECTS/Kea Suite/repos/KeaS'].find((p) => p && fs.existsSync(path.join(p, 'org', 'clock.mjs')) && fs.existsSync(path.join(p, 'test', 'org', 'helpers.mjs')));
const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-work-pipes-'));

let H, W, K, org, boss, mgr, ana, ben, pos, who, call, sent;
const O = (p) => `/v1/orgs/${org.id}${p}`;
// Wednesday 2 December 2026, 9:20 in Denver (16:20 UTC).
const T0 = Date.UTC(2026, 11, 2, 16, 20);
const now = () => new Date(H.t.now);
let skip = ROOT ? '' : 'No KeaS checkout with the org engine (set KEAS_ORG_DIR)';

/** Whether a require is for this file of electron/core, whoever asks for it. */
const isCore = (req, parent, tail) => {
  try {
    return Module._resolveFilename(req, parent).replace(/\\/g, '/').endsWith('/electron/core/' + tail);
  } catch {
    return false;
  }
};
before(async () => {
  if (skip) return;
  try {
    ({ startHub: H } = await import(pathToFileURL(path.join(ROOT, 'test', 'org', 'helpers.mjs')).href));
    H = await H({ prefix: 'kea-work-pipes-hub-', clock: Date.UTC(2026, 10, 25, 15) });
  } catch (e) {
    skip = `The KeaS checkout doesn’t start here: ${e.message}`;
    return;
  }
  [boss, mgr, ana, ben] = await Promise.all([H.person('boss@w.org', 'Bea Boss'), H.person('mgr@w.org', 'Mo Manager'), H.person('ana@w.org', 'Ana Guard'), H.person('ben@w.org', 'Ben Guard')]);
  org = await H.orgWith(boss, 'Westside Pool', [[mgr, 'manager'], [ana, 'member'], [ben, 'member']]);
  pos = H.ok(await H.call('POST', O('/positions'), boss.token, { name: 'Guard' }), 201).position;
  for (const u of [ana, ben]) H.ok(await H.call('POST', O(`/members/${u.id}`), boss.token, { positionIds: [pos.id] }));

  // Kea's Work bridge, signed in as whoever `who` is, against the scratch server.
  who = mgr;
  sent = [];
  const handlers = {};
  const load = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'electron') return { app: { getPath: () => dir }, ipcMain: { handle: (n, f) => (handlers[n] = f) }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] }, shell: {} };
    if (isCore(req, parent, 'account/hub.cjs'))
      return {
        signedIn: () => true,
        cached: () => ({ id: who.id }),
        req: async (method, p, body) => {
          sent.push(`${method} ${p}`);
          const r = await fetch(H.base + p, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status, data: j });
          return j;
        }
      };
    if (isCore(req, parent, 'connect/servers.cjs')) return { list: () => [], req: () => Promise.reject(new Error('none')) };
    return load.call(this, req, parent, ...rest);
  };
  delete require.cache[require.resolve('../../work/main/hubOrg.cjs')];
  for (const f of ['orgs', 'features']) delete require.cache[require.resolve(`../../../electron/core/account/${f}.cjs`)];
  require('../../work/main/hubOrg.cjs').register({ handle: (n, f) => (handlers[n] = f) });
  Module._load = load;
  // (The renderer's api.hubOrg.call, unwrapped as nodes/work.ts does.)
  call = async (method, p, body) => {
    const r = await handlers['hubOrg:call'](APP, { method, path: p, body });
    if (!r.ok) throw Object.assign(new Error(r.error), { status: r.status ?? undefined, data: r.data });
    return r.value;
  };

  const out = path.join(os.tmpdir(), `kea-work-specs-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: "export * from './core'; export * from './workSpecs';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  W = require(out);
  fs.rmSync(out, { force: true });
  K = require('../../work/main/pipelineKeas.cjs');

  // The organization's week: a published schedule, a request of each kind, a certification, an open availability form.
  const sched = H.ok(await H.call('POST', O('/schedules'), mgr.token, { periodStart: '2026-12-01', periodEnd: '2026-12-31' }), 201).schedule;
  const add = async (u, date, start, end) => H.ok(await H.call('POST', O('/shifts'), mgr.token, { scheduleId: sched.id, positionId: pos.id, accountId: u.id, date, start, end }), 201).shift;
  await add(ana, '2026-12-02', '09:00', '13:00');
  await add(ben, '2026-12-02', '08:00', '12:00');
  const tomorrow = await add(ana, '2026-12-03', '09:00', '13:00');
  H.ok(await H.call('POST', O(`/schedules/${sched.id}/publish`), mgr.token, {}));
  H.t.now = T0;
  H.ok(await H.call('POST', O('/clock'), ana.token, { type: 'in' }), 201);
  const swap = H.ok(await H.call('POST', O(`/shifts/${tomorrow.id}/swap`), ana.token, { note: 'Dentist' }), 201).swap;
  H.ok(await H.call('POST', O(`/swaps/${swap.id}/claim`), ben.token, {}));
  H.ok(await H.call('POST', O('/time-off'), ana.token, { kind: 'vacation', startDate: '2027-01-04', endDate: '2027-01-05' }), 201);
  const type = H.ok(await H.call('POST', O('/cert-types'), boss.token, { name: 'Lifeguard', validMonths: 24 }), 201).certType;
  H.ok(await H.call('POST', O('/certs'), boss.token, { accountId: ana.id, typeId: type.id, issuedOn: '2024-12-20', expiresOn: '2026-12-20' }), 201);
  H.ok(await H.call('POST', O('/certs'), boss.token, { accountId: ben.id, typeId: type.id, issuedOn: '2026-06-01', expiresOn: '2028-05-31' }), 201);
  const form = H.ok(await H.call('POST', O('/forms'), mgr.token, { periodStart: '2027-01-01', periodEnd: '2027-01-31', deadline: Date.UTC(2026, 11, 10, 6, 59), blocks: [{ start: '09:00', end: '13:00', weekday: 1, label: 'Morning' }], open: true }), 201).form;
  assert.equal(form.status, 'open');
});
after(async () => {
  if (H) await H.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Read from Work: availability, shifts, clock, timecards, certifications, people, requests', async (t) => {
  if (skip) return t.skip(skip);
  who = mgr;
  const read = (what, o = {}) => W.readWork(call, '', { what, now: now(), ...o });
  const missing = await read('missing');
  assert.ok(['Ana Guard', 'Ben Guard'].every((n) => missing.some((i) => i.json.name === n)), JSON.stringify(missing.map((i) => i.json.name)));
  assert.ok(missing.some((i) => i.json.name === 'Ana Guard' && i.json.formId && i.json.org === 'Westside Pool'), 'Ana hasn’t answered');
  const shifts = await read('shifts', { from: '2026-12-02', days: 2 });
  assert.deepEqual(shifts.map((s) => [s.json.name, s.json.date, s.json.start]), [['Ben Guard', '2026-12-02', shifts[0].json.start], ['Ana Guard', '2026-12-02', shifts[1].json.start], ['Ana Guard', '2026-12-03', shifts[2].json.start]]);
  assert.ok(!('payCodeId' in shifts[0].json), 'no pay codes on shifts');
  assert.deepEqual((await read('clockedin')).map((s) => s.json.name), ['Ana Guard']);
  // (Ana clocked in 20 minutes late; Ben hasn't come in.)
  assert.deepEqual((await read('clockedin', { which: 'late' })).map((s) => [s.json.name, s.json.state]), [['Ben Guard', 'late'], ['Ana Guard', 'clocked_in']]);
  const certs = await read('certs', { withinDays: 30 });
  assert.deepEqual(certs.map((c) => [c.json.name, c.json.certification, c.json.daysLeft]), [['Ana Guard', 'Lifeguard', 18]]);
  const people = await read('members');
  assert.ok(people.length >= 4 && people.every((p) => !('costRate' in p.json) && !('birthdate' in p.json) && !('desiredMin' in p.json)), 'no pay rates or birthdates');
  const reqs = await read('requests');
  assert.deepEqual(reqs.map((r) => [r.json.kind, r.json.name, r.json.status]).sort(), [['swap', 'Ana Guard', 'claimed'], ['timeoff', 'Ana Guard', 'pending']]);
  // Timecards for the period: hours only (nothing about pay).
  const tc = await read('timecards');
  assert.ok(tc.length >= 1 && tc.every((p) => Object.keys(p.json).every((k) => !/pay|rate|wage|amount/i.test(k))), JSON.stringify(tc[0]?.json));
});

test('Read from Work: a member without permission is told plainly, in the organization’s name', async (t) => {
  if (skip) return t.skip(skip);
  who = ana;
  await assert.rejects(W.readWork(call, '', { what: 'timecards', now: now() }), /You don’t have permission to see timecards in Westside Pool/);
  await assert.rejects(W.readWork(call, '', { what: 'missing', now: now() }), /You don’t have permission to see who has answered the availability form in Westside Pool/);
  // What a member may see works: their own shifts, their own requests.
  assert.equal((await W.readWork(call, '', { what: 'shifts', mine: true, from: '2026-12-02', days: 3, now: now() })).length, 2);
  assert.deepEqual((await W.readWork(call, '', { what: 'requests', now: now() })).map((r) => r.json.kind).sort(), ['swap', 'timeoff']);
  who = mgr;
});

test('payroll is never asked for: refused before anything leaves Kea', async (t) => {
  if (skip) return t.skip(skip);
  sent.length = 0;
  const g = W.guarded(call);
  for (const p of [O('/pay-feed?from=2026-11-01&to=2026-11-14'), O('/timecards/approve'), O('/punches/x/pay-code'), O('/payroll/runs'), O('/rates'), O('/pay-codes')]) {
    await assert.rejects(g('GET', p), /never touch payroll/);
    await assert.rejects(g('POST', p, {}), /never touch payroll/);
  }
  await assert.rejects(g('POST', O('/members/x/remove'), {}), /can’t make that call/);
  assert.deepEqual(sent, [], 'nothing was sent');
  for (const p of ['/v1/orgs/o/pay-feed', '/v1/orgs/o/timecards/approve-many', '/v1/orgs/o/budgets']) assert.equal(K.allowed(p), false, p);
  assert.equal(W.allowedCall('GET', '/v1/orgs/o/timecards/period'), true, 'hours for a period are readable');
  assert.equal(W.allowedCall('POST', '/v1/orgs/o/timecards/period'), false);
});

test('Do in Work: nothing changes without an explicit yes; a test run never asks', async (t) => {
  if (skip) return t.skip(skip);
  who = mgr;
  const reqs = (await W.readWork(call, '', { what: 'requests', kind: 'timeoff', now: now() })).map((i) => i);
  assert.equal(reqs.length, 1);
  const asked = [];
  // (The shared approval card: one row per change; 'Yes, do it' approves every row, anything else rejects them.)
  const ctx = (answer, dry = false) => ({ dry, note: () => {}, ask: async (r) => (asked.push(r), { files: [], approval: { decisions: Object.fromEntries(r.approve.rows.map((row) => [row.key, answer === 'Yes, do it' ? 'approve' : 'reject'])) } }) });
  const said = (r) => `${r.message}\n${r.approve.rows.map((x) => x.title).join('\n')}`;
  // No.
  let out = await W.doWork(call, '', reqs, { action: 'decide', decision: 'approve' }, ctx('No, skip it'));
  assert.equal(out[0].json.declined, true);
  assert.match(said(asked[0]), /Approve 1 time-off request in Westside Pool\?/);
  assert.match(said(asked[0]), /Approve time-off request: Ana Guard: vacation 2027-01-04 to 2027-01-05/);
  assert.match(said(asked[0]), /Nothing changes in Work until you approve/);
  assert.equal(asked[0].approve.kind, 'items');
  assert.equal((await call('GET', O('/time-off?status=pending'))).timeOff.length, 1, 'still pending');
  // A test run: not asked, not changed.
  asked.length = 0;
  out = await W.doWork(call, '', reqs, { action: 'decide', decision: 'approve' }, ctx('Yes, do it', true));
  assert.equal(asked.length, 0);
  assert.equal((await call('GET', O('/time-off?status=pending'))).timeOff.length, 1, 'still pending after a test run');
  // Yes.
  out = await W.doWork(call, '', reqs, { action: 'decide', decision: 'approve' }, ctx('Yes, do it'));
  assert.deepEqual([out[0].json.done, out[0].json.error], [true, undefined]);
  assert.equal((await call('GET', O('/time-off?status=pending'))).timeOff.length, 0, 'approved');
  // The swap someone took: approved after a yes.
  const swaps = await W.readWork(call, '', { what: 'requests', kind: 'swap', now: now() });
  out = await W.doWork(call, '', swaps, { action: 'decide', decision: 'approve' }, ctx('Yes, do it'));
  assert.equal(out[0].json.done, true, JSON.stringify(out[0].json));
  // A draft shift (not published), and Work's own availability reminder to the people listed.
  out = await W.doWork(call, '', [{ json: {} }], { action: 'shift', date: '2026-12-05', start: '10:00', end: '14:00', position: 'guard', person: 'Ben Guard', now: now() }, ctx('Yes, do it'));
  assert.equal(out[0].json.done, true, JSON.stringify(out[0].json));
  assert.match(said(asked[asked.length - 1]), /A draft Guard shift on 2026-12-05, 10:00–14:00 for Ben Guard/);
  const missing = await W.readWork(call, '', { what: 'missing', now: now() });
  out = await W.doWork(call, '', missing.filter((i) => i.json.name === 'Ana Guard'), { action: 'nudge', onlyListed: true }, ctx('Yes, do it'));
  assert.deepEqual([out[0].json.done, out[0].json.nudged], [true, 1]);
  // A member can't decide: the change is listed as not done, in plain words.
  who = ben;
  out = await W.doWork(call, '', [{ json: { kind: 'timeoff', id: reqs[0].json.id, name: 'Ana Guard' } }], { action: 'decide', decision: 'decline' }, ctx('Yes, do it'));
  assert.equal(out[0].json.done, false);
  assert.match(out[0].json.error, /permission/);
  who = mgr;
});

test('Work event trigger: first look learns what’s there; each new thing fires once', async (t) => {
  if (skip) return t.skip(skip);
  who = mgr;
  const route = (m, p) => call(m, p);
  let st = {};
  // New requests.
  let r = await K.pollWork(route, { event: 'request', kind: 'all' }, st, now());
  assert.equal(r.items.length, 0, 'the first look is silent');
  st = r.state;
  who = ben;
  H.ok(await H.call('POST', O('/time-off'), ben.token, { kind: 'vacation', startDate: '2027-02-01' }), 201);
  who = mgr;
  r = await K.pollWork(route, { event: 'request', kind: 'all' }, st, now());
  assert.deepEqual(r.items.map((x) => [x.item.json.kind, x.item.json.name]), [['timeoff', 'Ben Guard']]);
  assert.match(r.items[0].key, /^timeoff:/);
  st = r.state;
  r = await K.pollWork(route, { event: 'request', kind: 'all' }, st, now());
  assert.equal(r.items.length, 0, 'not again');
  // "Also the ones already there".
  r = await K.pollWork(route, { event: 'request', kind: 'timeoff', start: 'all' }, {}, now());
  assert.equal(r.items.length, 1);
  // Clock alerts: Ben hasn't come in.
  r = await K.pollWork(route, { event: 'clock', start: 'all' }, {}, now());
  assert.deepEqual(r.items.map((x) => [x.item.json.name, x.item.json.alert, x.item.json.resolved]), [['Ana Guard', 'late', true], ['Ben Guard', 'late', false]]);
  // A certification within 30 days (Ana's, 18 days left), once.
  r = await K.pollWork(route, { event: 'cert', withinDays: 30, start: 'all' }, {}, now());
  assert.deepEqual(r.items.map((x) => [x.item.json.name, x.item.json.daysLeft]), [['Ana Guard', 18]]);
  // The availability deadline: nothing before it; after it, one run listing who's missing.
  st = (await K.pollWork(route, { event: 'missing' }, {}, now())).state;
  H.t.now = Date.UTC(2026, 11, 10, 8, 0);
  r = await K.pollWork(route, { event: 'missing' }, st, now());
  assert.equal(r.items.length, 1);
  assert.ok(r.items[0].item.json.missing >= 2 && /Ben Guard/.test(r.items[0].item.json.names), JSON.stringify(r.items[0].item.json));
  r = await K.pollWork(route, { event: 'missing' }, r.state, now());
  assert.equal(r.items.length, 0, 'one deadline fires once');
  // A schedule published.
  st = (await K.pollWork(route, { event: 'published' }, {}, now())).state;
  const jan = H.ok(await H.call('POST', O('/schedules'), mgr.token, { periodStart: '2027-01-01', periodEnd: '2027-01-31' }), 201).schedule;
  H.ok(await H.call('POST', O('/shifts'), mgr.token, { scheduleId: jan.id, positionId: pos.id, accountId: ana.id, date: '2027-01-04', start: '09:00', end: '13:00' }), 201);
  H.ok(await H.call('POST', O(`/schedules/${jan.id}/publish`), mgr.token, {}));
  r = await K.pollWork(route, { event: 'published' }, st, now());
  assert.deepEqual(r.items.map((x) => x.item.json.id), [jan.id]);
  H.t.now = T0;
});

test('Work event trigger: no permission pauses it with a plain reason', async (t) => {
  if (skip) return t.skip(skip);
  who = ana;
  await assert.rejects(K.pollWork((m, p) => call(m, p), { event: 'clock' }, {}, now()), (e) => {
    const w = K.workProblem(e, 'Westside Pool');
    assert.equal(w.pause, true);
    assert.match(w.text, /You don’t have permission to see this in Westside Pool/);
    return true;
  });
  who = mgr;
});
