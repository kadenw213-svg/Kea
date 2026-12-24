// Work's bridge (packs/work/main/hubOrg.cjs): which routes the page may call, organizations on this PC and on their
// owners' PCs through the Kea account server, the calendar copy kept on this PC, and the calendar file.
//   KEAC_DIR=<KeaC checkout> node --test packs/work/test/hubOrg.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { createHost, createRelay, scratchKeaC, reqAs, ok, NO_KEAC } from './hostHelpers.mjs';
const APP = { senderFrame: { url: 'app://kea/index.html', parent: null } }; // a call from Kea's own page

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-work-'));
const handlers = {};
const sent = [];
let signedInAs = null;
let hubReq = async () => ({});
/** The Kea account server's relay, standing in: one joined organization "o" whose owner's Kea answers with fn(method, path). */
const relayAnswers = (fn) => {
  hubReq = async (method, p, body) => {
    sent.push({ method, p, body });
    if (method === 'POST' && p === '/v1/work/orgs/o/call') return { online: true, answer: { status: 200, body: await fn(body.method, body.path) } };
    throw Object.assign(new Error('Not found.'), { status: 404 });
  };
};
// Stand-ins for Electron and hub.cjs.
const fakeElectron = { app: { getPath: () => dir }, ipcMain: { handle: (n, f) => (handlers[n] = f) }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] }, shell: {} };
/** Whether a require is for this file of electron/core, whoever asks for it. */
const isCore = (req, parent, tail) => {
  try {
    return Module._resolveFilename(req, parent).replace(/\\/g, '/').endsWith('/electron/core/' + tail);
  } catch {
    return false;
  }
};
const load = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === 'electron') return fakeElectron;
  if (isCore(req, parent, 'account/hub.cjs')) return { req: (...a) => hubReq(...a), cached: () => signedInAs, signedIn: () => !!signedInAs, url: () => 'https://account.test' };
  return load.call(this, req, parent, ...rest);
};
const hubOrg = require('../main/hubOrg.cjs');
hubOrg.register({ handle: (n, f) => (handlers[n] = f) });
const call = (method, p, body) => handlers['hubOrg:call'](APP, { method, path: p, body });
/** This Kea with no organization of its own, joined to "o" as `me`. */
const NO_HOST = { list: () => [], has: () => false };
const joinedAs = (me, orgs = [{ id: 'o', name: 'Pool', handle: 'ABCDEFGH' }]) => {
  signedInAs = me;
  hubOrg.setWork({ host: NO_HOST, relay: { wake() {} }, dir });
  fs.writeFileSync(path.join(dir, 'joined.json'), JSON.stringify({ account: me?.id ?? null, orgs }));
};

const closers = [];
after(async () => {
  Module._load = load;
  for (const c of closers.reverse()) await c();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only org routes pass, each to its organization; payroll never does', async () => {
  joinedAs({ id: 'ana' });
  relayAnswers(async (m, p) => (p.startsWith('/v1/todo') ? { items: [], snoozed: [] } : p.startsWith('/v1/orgs-calendar') ? { events: [] } : { org: { id: 'o', name: 'Pool' }, forms: [] }));
  for (const p of ['/v1/orgs', '/v1/orgs/o/forms', '/v1/todo', '/v1/todo/snooze', '/v1/orgs/o/clock']) {
    const r = await call(p.includes('clock') || p.includes('snooze') ? 'POST' : 'GET', p, {});
    assert.equal(r.ok, true, `${p}: ${r.error}`);
  }
  const before = sent.length;
  for (const [m, p] of [['GET', '/v1/me'], ['GET', '/v1/files/kea/x'], ['POST', '/v1/auth/logout'], ['GET', '/v1/orgs/../me'], ['DELETE', '/v1/orgs'], ['GET', '/v1/orgsX'], ['GET', 'http://evil/v1/orgs'], ['GET', '/v1/calendar'], ['POST', '/v1/apply'],
    ['GET', '/v1/orgs/o/pay-feed?from=2026-11-01&to=2026-11-14'], ['POST', '/v1/orgs/o/stubs'], ['POST', '/v1/payrun/finalize'], ['POST', '/v1/orgs/o/payroll/finalize'], ['GET', '/v1/vault/status']]) {
    const r = await call(m, p, {});
    assert.equal(r.ok, false, `${m} ${p}`);
  }
  assert.equal(sent.length, before, 'none of those left this PC');
  assert.match((await call('POST', '/v1/payrun/finalize', {})).error, /Payroll isn’t reachable from here/);
  // Every call that did leave went to the relay, for the organization it named.
  assert.ok(sent.every((s) => s.p === '/v1/work/orgs/o/call' && s.body.path.startsWith('/v1/')));
  assert.ok(!sent.some((s) => /pay-feed|stubs|payrun|vault/.test(s.body.path)));
});

test('calendar file: one event per shift, times in UTC, text escaped', () => {
  const ics = hubOrg.toIcs([{ id: 'shift:1', title: 'Lifeguard', orgName: 'Westside, Pool', start: '2026-12-01T11:45:00.000Z', end: '2026-12-01T16:00:00.000Z', location: 'Pool; deck' }]);
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261201T114500Z\r\n/);
  assert.match(ics, /SUMMARY:Lifeguard \(Westside\\, Pool\)\r\n/);
  assert.match(ics, /LOCATION:Pool\\; deck\r\n/);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
});

test('calendar file: line breaks in any field (meeting link included) never start a new property or event', () => {
  const evil = 'x\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Pay here\rATTACH:https://evil.example/a\nX';
  const ics = hubOrg.toIcs([
    { id: `shift:1${evil}`, title: `Lifeguard${evil}`, orgName: `Pool${evil}`, start: '2026-12-01T11:45:00.000Z', end: '2026-12-01T16:00:00.000Z', location: `Deck;${evil}`, meetingUrl: `https://meet.jit.si/room${evil}` },
    { id: 'shift:2', title: 'Swim', orgName: 'Pool', start: '2026-12-02T11:45:00.000Z', end: '2026-12-02T16:00:00.000Z', meetingUrl: 'javascript:alert(1)' },
    { id: 'shift:3', title: 'Swim', orgName: 'Pool', start: '2026-12-03T11:45:00.000Z', end: '2026-12-03T16:00:00.000Z', meetingUrl: 'https://meet.jit.si/a,b;c' }
  ]);
  // Unfold, then every line is a known property: no injected END/BEGIN/ATTACH.
  const lines = ics.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
  assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 3);
  assert.equal(lines.filter((l) => l === 'END:VEVENT').length, 3);
  for (const l of lines) assert.match(l, /^(BEGIN|END|VERSION|PRODID|CALSCALE|UID|DTSTAMP|DTSTART|DTEND|SUMMARY|LOCATION|URL):/, l);
  assert.ok(!/[\r\n]/.test(ics.replace(/\r\n/g, '')), 'no bare CR or LF');
  assert.ok(lines.some((l) => l.startsWith('SUMMARY:Lifeguardx\\nEND:VEVENT\\nBEGIN:VEVENT\\nSUMMARY:Pay here\\nATTACH:https://evil.example/a\\nX')));
  // Only https meeting links, written as the parsed address (the line break and spaces percent-encoded or dropped).
  const urls = lines.filter((l) => l.startsWith('URL:'));
  assert.equal(urls.length, 2);
  assert.ok(urls.every((u) => /^URL:https:\/\/meet\.jit\.si\/\S+$/.test(u)), urls.join(' | '));
  // Long lines are folded at 75 octets.
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
});

test('shifts are kept on this PC for when the organization can’t be reached', async () => {
  const ev = { id: 'shift:9', kind: 'shift', orgId: 'o', orgName: 'Pool', title: 'Lifeguard', start: '2026-12-02T12:00:00.000Z', end: '2026-12-02T16:00:00.000Z', date: '2026-12-02' };
  joinedAs({ id: 'ana' });
  relayAnswers(async () => ({ events: [ev] }));
  const live = await handlers['hubOrg:events'](APP, { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' });
  assert.deepEqual([live.ok, live.value.offline, live.value.events.length], [true, false, 1]);
  hubReq = async () => { throw Object.assign(new Error("Can't reach the Kea Hub"), { status: 0 }); };
  const off = await handlers['hubOrg:events'](APP, { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' });
  assert.deepEqual([off.ok, off.value.offline, off.value.events[0].id], [true, true, 'shift:9']);
  hubReq = async () => { throw Object.assign(new Error('Sign in again.'), { status: 401 }); };
  assert.equal((await handlers['hubOrg:events'](APP, {})).ok, false, 'other errors are not hidden');
});

test('the saved shifts belong to the account that fetched them', async () => {
  const ev = { id: 'shift:7', kind: 'shift', orgId: 'o', orgName: 'Pool', title: 'Lifeguard', start: '2026-12-03T12:00:00.000Z', end: '2026-12-03T16:00:00.000Z', date: '2026-12-03' };
  const range = { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' };
  joinedAs({ id: 'ana' });
  relayAnswers(async () => ({ events: [ev] }));
  await handlers['hubOrg:events'](APP, range);
  hubReq = async () => { throw Object.assign(new Error("Can't reach the Kea Hub"), { status: 0 }); };
  assert.deepEqual((await handlers['hubOrg:events'](APP, range)).value.events.map((e) => e.id), ['shift:7']);
  // Someone else signed in on this PC, offline: nothing of Ana's.
  signedInAs = { id: 'max' };
  assert.deepEqual((await handlers['hubOrg:events'](APP, range)).value.events, []);
});

test('dated items for the core\u2019s feed: shifts, class sessions and expiring certifications, from the copy on this PC', async () => {
  joinedAs({ id: 'ana' });
  const events = [
    { id: 'shift:1', kind: 'shift', orgId: 'o', orgName: 'Pool', title: 'Lifeguard', start: '2026-12-02T12:00:00.000Z', end: '2026-12-02T16:00:00.000Z', date: '2026-12-02', location: 'Deck' },
    { id: 'class:2', kind: 'class', orgId: 'o', orgName: 'Pool', title: 'CPR renewal', start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T19:00:00.000Z', date: '2026-12-03', meetingUrl: 'https://meet.example/x' },
    { id: 'cert:3', kind: 'cert', orgId: 'o', orgName: 'Pool', title: 'Lifeguard certification expires', date: '2026-12-20', start: '2026-12-20T00:00:00.000Z', end: '2026-12-20T00:00:00.000Z' }
  ];
  relayAnswers(async () => ({ events }));
  await handlers['hubOrg:events'](APP, { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' });
  // (The copy is what is read; the background refresh may fail without changing the answer.)
  hubReq = async () => { throw Object.assign(new Error("Can't reach the Kea Hub"), { status: 0 }); };
  const got = hubOrg.datedItems();
  assert.deepEqual(got, [
    { id: 'shift:1', kind: 'shift', title: 'Lifeguard', start: '2026-12-02T12:00:00.000Z', end: '2026-12-02T16:00:00.000Z', location: 'Deck', links: [], group: 'Pool', groupId: 'work:o', open: { place: 'work' } },
    { id: 'class:2', kind: 'class', title: 'CPR renewal', start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T19:00:00.000Z', location: 'Online', links: [{ label: 'Join the meeting', url: 'https://meet.example/x', kind: 'meeting' }], group: 'Pool', groupId: 'work:o', open: { place: 'work' } },
    { id: 'cert:3', kind: 'cert', title: 'Lifeguard certification expires', start: '2026-12-20', description: 'Renew it with Pool before this date.', group: 'Pool', groupId: 'work:o', open: { place: 'work' } }
  ]);
  // Through the feed: each is a whole dated item (a day, all day or timed), stamped with who gave it.
  const dates = require('../../../electron/core/dates/index.cjs');
  dates._test.reset();
  dates._test.packs(() => [{ pack: 'work', fn: () => hubOrg.datedItems() }]);
  const feed = await dates.items({ from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(feed.map((i) => [i.pack, i.id, i.allDay]), [['work', 'shift:1', false], ['work', 'class:2', false], ['work', 'cert:3', true]]);
  // Someone else signed in on this PC: nothing of Ana's.
  signedInAs = { id: 'max' };
  assert.deepEqual(hubOrg.datedItems(), []);
});

test('live: set one up here, a staff member joins with its code from their Kea, and sees it offline when this PC is off', { skip: NO_KEAC }, async () => {
  const K = await scratchKeaC(Date.UTC(2026, 11, 7, 15));
  closers.push(() => K.close());
  const boss = await K.person('boss@example.com', 'Bea Boss');
  const lee = await K.person('lee@example.com', 'Lee Guard');
  const now = () => K.clock.t;
  // The owner's Kea: Work's bridge over a real org host, its relay to the scratch account server.
  const bossDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-work-boss-'));
  const host = await createHost({ dir: path.join(bossDir, 'orgs'), now, publicBase: () => K.base });
  const relay = createRelay({ host, req: reqAs(K, boss), account: () => ({ id: boss.id }), now, opts: { waitMs: 300, retryMs: 100, standbyDelayMs: 30 } });
  closers.push(async () => { await relay.stop(); await host.close(); fs.rmSync(bossDir, { recursive: true, force: true }); });
  const asBoss = () => { signedInAs = { id: boss.id, name: 'Bea Boss', email: boss.email }; hubReq = reqAs(K, boss); hubOrg.setWork({ host, relay, dir: bossDir }); };
  const leeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-work-lee-'));
  closers.push(() => fs.rmSync(leeDir, { recursive: true, force: true }));
  const asLee = () => { signedInAs = { id: lee.id, name: 'Lee Guard', email: lee.email }; hubReq = reqAs(K, lee); hubOrg.setWork({ host: NO_HOST, relay: { wake() {} }, dir: leeDir }); };
  const good = async (m, p, body) => { const r = await call(m, p, body); assert.equal(r.ok, true, `${m} ${p}: ${r.error}`); return r.value; };

  asBoss();
  // Signed out, nobody can set one up (staff couldn't reach it).
  signedInAs = null;
  assert.match((await call('POST', '/v1/orgs', { name: 'Canyon Pool' })).error, /Sign in to your Kea account first/);
  asBoss();
  const org = (await good('POST', '/v1/orgs', { name: 'Canyon Pool', tz: 'America/Denver', state: 'CO' })).org;
  assert.deepEqual([org.name, org.role, org.state], ['Canyon Pool', 'owner', 'CO']);
  assert.ok(fs.existsSync(path.join(bossDir, 'orgs', org.id, 'org.db')), 'it is a folder in Work’s data');
  relay.start();
  for (let i = 0; i < 200 && !relay.status().connected; i++) await new Promise((r) => setTimeout(r, 20));
  const mine = (await good('GET', '/v1/orgs')).orgs;
  assert.deepEqual(mine.map((o) => [o.name, o.here, /^[A-Z0-9]{8}$/.test(o.handle)]), [['Canyon Pool', true, true]]);
  const O = (p) => `/v1/orgs/${org.id}${p}`;
  const pos = (await good('POST', O('/positions'), { name: 'Lifeguard' })).position;
  const sched = (await good('POST', O('/schedules'), { periodStart: '2026-12-01', periodEnd: '2026-12-31' })).schedule;
  // A join code carries the organization's letters in front; revoking takes it as shown.
  const code = (await good('POST', O('/codes'), { role: 'member', needsApproval: false })).code.code;
  assert.equal(code.length, 20);
  assert.ok(code.startsWith(mine[0].handle));
  assert.deepEqual((await good('GET', O('/codes'))).codes.map((c) => c.code), [code]);
  const spare = (await good('POST', O('/codes'), { role: 'member' })).code.code;
  await good('POST', O(`/codes/${spare}/revoke`), {});
  assert.equal((await good('GET', O('/codes'))).codes.length, 1);

  // Lee's Kea: joins with the code as written on paper, then works through the relay.
  asLee();
  assert.match((await call('POST', '/v1/orgs/join', { code: 'ABCD-EFGH' })).error, /too short/);
  const joined = await good('POST', '/v1/orgs/join', { code: `${code.slice(0, 4)}-${code.slice(4, 8)} ${code.slice(8).toLowerCase()}` });
  assert.equal(joined.org.name, 'Canyon Pool');
  let list = (await good('GET', '/v1/orgs')).orgs;
  assert.deepEqual(list.map((o) => [o.name, o.role, !!o.here, !!o.offline, o.abilities.includes('clock.self')]), [['Canyon Pool', 'member', false, false, true]]);
  asBoss();
  await good('POST', O('/shifts'), { scheduleId: sched.id, positionId: pos.id, accountId: lee.id, date: '2026-12-07', start: '09:00', end: '15:00', force: true });
  await good('POST', O(`/schedules/${sched.id}/publish`), {});
  await relay.pushStandby(org.id);
  asLee();
  assert.equal((await good('GET', O('/my-shifts'))).shifts.length, 1);
  const cal = (await handlers['hubOrg:events'](APP, { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' })).value;
  assert.deepEqual([cal.offline, cal.events.map((e) => e.title)], [false, ['Lifeguard']]);
  assert.match((await call('GET', O('/positions/x/y'))).error, /./, 'the organization’s own refusals come back as errors');
  assert.equal((await call('POST', O('/positions'), { name: 'Boss' })).status, 403);

  // The owner's PC goes off.
  await relay.stop();
  K.clock.t += 5_000;
  list = (await good('GET', '/v1/orgs')).orgs;
  assert.deepEqual([list[0].offline, list[0].standby.me.shifts.length, list[0].standby.me.clockedIn], [true, 1, false]);
  const read = await call('GET', O('/my-shifts'));
  assert.deepEqual([read.ok, read.error, read.status], [false, 'Your manager’s computer is offline.', 503]);
  const punch = await good('POST', O('/clock'), { type: 'in' });
  assert.deepEqual([punch.queued, punch.offline], [true, true]);
  assert.match(punch.message, /^Saved\. Your manager’s computer is offline/);
  assert.equal((await good('GET', '/v1/orgs')).orgs[0].standby.me.clockedIn, true, 'the waiting punch counts');
  // The calendar still has the shift, from the copy on this PC.
  const off = (await handlers['hubOrg:events'](APP, { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' })).value;
  assert.deepEqual([off.offline, off.events.map((e) => e.title)], [true, ['Lifeguard']]);
  assert.equal((await good('GET', '/v1/todo')).items.length, 0, 'the to-do box stays calm');
});
